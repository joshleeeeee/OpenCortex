package assets

import (
	"net/http"
	"strconv"
	"strings"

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
	rg.GET("/stats", h.stats)
	rg.POST("/gc", h.gc)
	rg.GET("/:hash", h.serve)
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
