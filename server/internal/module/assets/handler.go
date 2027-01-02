package assets

import (
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/document/httpapi"
	"github.com/opencortex-dev/opencortex/server/internal/module/assets/local"
)

type AssetResponse = local.AssetResponse
type StorageStatsResponse = local.StorageStatsResponse

// Handler serves lossless original media uploads, generated thumbnails, and HTTP Range video streams.
type Handler struct{ *local.Store }

func NewHandler(store *local.Store) *Handler { return &Handler{store} }
func (h *Handler) Register(rg *gin.RouterGroup) {
	rg.POST("/upload", h.upload)
	rg.POST("/import-url", h.importURL)
	rg.GET("/stats", h.stats)
	rg.POST("/gc", h.gc)
	rg.GET("/:hash", h.serve)
}

func isDisallowedRemoteIP(ip net.IP) bool {
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified()
}

func (h *Handler) importURL(c *gin.Context) {
	var body struct {
		URL string `json:"url"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	rawURL := strings.TrimSpace(body.URL)
	parsed, err := url.Parse(rawURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid image URL"})
		return
	}
	host := parsed.Hostname()
	if strings.EqualFold(host, "localhost") {
		c.JSON(http.StatusBadRequest, gin.H{"error": "local URLs are not allowed"})
		return
	}
	if ips, err := net.LookupIP(host); err == nil {
		for _, ip := range ips {
			if isDisallowedRemoteIP(ip) {
				c.JSON(http.StatusBadRequest, gin.H{"error": "private network URLs are not allowed"})
				return
			}
		}
	}

	client := &http.Client{Timeout: 15 * time.Second}
	req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodGet, parsed.String(), nil)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")
	req.Header.Set("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
	req.Header.Set("Referer", fmt.Sprintf("%s://%s/", parsed.Scheme, parsed.Host))

	res, err := client.Do(req)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": fmt.Sprintf("failed to fetch remote image: %v", err)})
		return
	}
	defer res.Body.Close()

	if res.StatusCode < 200 || res.StatusCode >= 300 {
		c.JSON(http.StatusBadGateway, gin.H{"error": fmt.Sprintf("remote server returned HTTP %d", res.StatusCode)})
		return
	}

	const maxRemoteImageBytes = 25 << 20
	data, err := io.ReadAll(io.LimitReader(res.Body, maxRemoteImageBytes+1))
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "failed to read remote image"})
		return
	}
	if len(data) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "remote image is empty"})
		return
	}
	if len(data) > maxRemoteImageBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "remote image exceeds 25 MB limit"})
		return
	}

	contentType := strings.ToLower(strings.TrimSpace(strings.Split(res.Header.Get("Content-Type"), ";")[0]))
	if !strings.HasPrefix(contentType, "image/") {
		sniffed := strings.ToLower(strings.TrimSpace(strings.Split(http.DetectContentType(data), ";")[0]))
		if strings.HasPrefix(sniffed, "image/") {
			contentType = sniffed
		} else {
			c.JSON(http.StatusBadRequest, gin.H{"error": "remote URL did not return an image"})
			return
		}
	}

	baseName := filepath.Base(parsed.Path)
	if baseName == "" || baseName == "/" || baseName == "." {
		baseName = "image"
	}
	baseName = local.RemoteImageName(baseName, contentType)
	asset, err := h.StoreBytes(baseName, data)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, asset)
}

func (h *Handler) upload(c *gin.Context) {
	fileHeader, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing form file field 'file'"})
		return
	}
	src, err := fileHeader.Open()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to open uploaded file"})
		return
	}
	defer src.Close()
	out, err := h.StoreStream(fileHeader.Filename, fileHeader.Header.Get("Content-Type"), src)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, out)
}

func (h *Handler) serve(c *gin.Context) {
	f, err := h.Open(c.Param("hash"), c.DefaultQuery("type", "original"))
	if err != nil {
		httpapi.Respond(c, http.StatusOK, nil, err)
		return
	}
	defer f.Close()
	serveName, contentType := f.Name, f.ContentType
	stat, err := f.Stat()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to stat asset file"})
		return
	}
	if contentType != "" {
		c.Header("Content-Type", contentType)
	}
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeContent(c.Writer, c.Request, serveName, stat.ModTime(), f)
}

func (h *Handler) stats(c *gin.Context) {
	out, err := h.Stats()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, out)
}

func (h *Handler) gc(c *gin.Context) {
	graceSeconds := 60
	if raw := strings.TrimSpace(c.Query("graceSeconds")); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "graceSeconds must be a non-negative integer"})
			return
		}
		graceSeconds = parsed
	}
	out, err := h.Collect(graceSeconds)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, out)
}
