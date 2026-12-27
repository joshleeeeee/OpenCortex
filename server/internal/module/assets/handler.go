package assets

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	maxThumbDimension = 800
	jpegThumbQuality  = 85
)

var (
	sha256HexRe    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	assetRefHashRe = regexp.MustCompile(`(?:/api/assets/|"assetHash"\s*:\s*")([0-9a-f]{64})`)

	extMimeMap = map[string]string{
		".png":  "image/png",
		".jpg":  "image/jpeg",
		".jpeg": "image/jpeg",
		".gif":  "image/gif",
		".webp": "image/webp",
		".svg":  "image/svg+xml",
		".avif": "image/avif",
		".bmp":  "image/bmp",
		".mp4":  "video/mp4",
		".m4v":  "video/mp4",
		".webm": "video/webm",
		".mov":  "video/quicktime",
		".mkv":  "video/x-matroska",
		".ogv":  "video/ogg",
		".ogg":  "video/ogg",
	}

	mimeExtMap = map[string]string{
		"image/png":       ".png",
		"image/jpeg":      ".jpg",
		"image/gif":       ".gif",
		"image/webp":      ".webp",
		"image/svg+xml":   ".svg",
		"image/avif":      ".avif",
		"image/bmp":       ".bmp",
		"video/mp4":       ".mp4",
		"video/webm":      ".webm",
		"video/quicktime": ".mov",
		"video/x-matroska": ".mkv",
		"video/ogg":       ".ogv",
	}
)

// AssetResponse describes an uploaded or retrieved asset.
type AssetResponse struct {
	Hash     string `json:"hash"`
	OrigName string `json:"origName"`
	MimeType string `json:"mimeType"`
	Size     int64  `json:"size"`
	Width    *int   `json:"width,omitempty"`
	Height   *int   `json:"height,omitempty"`
	Kind     string `json:"kind"`
	URL      string `json:"url"`
	ThumbURL string `json:"thumbUrl"`
}

// Handler serves lossless original media uploads, generated thumbnails, and HTTP Range video streams.
type Handler struct {
	vaultDir string
	db       *sql.DB
}

func NewHandler(vaultDir string, db *sql.DB) *Handler {
	return &Handler{vaultDir: vaultDir, db: db}
}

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
	ext := strings.ToLower(filepath.Ext(baseName))
	if _, ok := extMimeMap[ext]; !ok {
		if mapped, ok := mimeExtMap[contentType]; ok {
			baseName = strings.TrimSuffix(baseName, ext) + mapped
		} else {
			baseName = baseName + ".png"
		}
	}

	asset, err := h.StoreBytes(baseName, data)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, asset)
}

func (h *Handler) originalsDir() string {
	return filepath.Join(h.vaultDir, "assets", "originals")
}

func (h *Handler) thumbsDir() string {
	return filepath.Join(h.vaultDir, "assets", "thumbs")
}

func (h *Handler) originalPath(hash, ext string) string {
	return filepath.Join(h.originalsDir(), hash[:2], hash+ext)
}

// StoreBytes saves raw media bytes losslessly into the SHA-256 deduplicated asset store,
// generating a thumbnail for raster images and recording metadata in assets_meta.
func (h *Handler) StoreBytes(origName string, data []byte) (*AssetResponse, error) {
	if len(data) == 0 {
		return nil, errors.New("empty asset data")
	}

	if err := os.MkdirAll(h.originalsDir(), 0o755); err != nil {
		return nil, fmt.Errorf("prepare originals dir: %w", err)
	}

	sum := sha256.Sum256(data)
	hash := hex.EncodeToString(sum[:])

	cleanName := filepath.Base(strings.TrimSpace(origName))
	if cleanName == "" || cleanName == "." || cleanName == string(filepath.Separator) {
		cleanName = hash[:12] + ".bin"
	}

	headerLen := len(data)
	if headerLen > 512 {
		headerLen = 512
	}
	mimeType := detectMimeType(cleanName, data[:headerLen], "")
	ext := sanitizeExtension(filepath.Ext(cleanName), mimeType)

	// Deduplicate if already present on disk & in DB.
	if existing, ok := h.lookupAsset(hash); ok {
		if existingOrig := h.originalPath(hash, existing.ext); fileExists(existingOrig) {
			resp := buildResponse(hash, existing.origName, existing.mimeType, existing.size, existing.width, existing.height)
			return &resp, nil
		}
	}

	targetPath := h.originalPath(hash, ext)
	if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
		return nil, fmt.Errorf("create shard dir: %w", err)
	}

	if !fileExists(targetPath) {
		tmpFile, err := os.CreateTemp(h.originalsDir(), ".store-*")
		if err != nil {
			if wErr := os.WriteFile(targetPath, data, 0o644); wErr != nil {
				return nil, wErr
			}
		} else {
			tmpPath := tmpFile.Name()
			if _, wErr := bytes.NewReader(data).WriteTo(tmpFile); wErr != nil {
				_ = tmpFile.Close()
				_ = os.Remove(tmpPath)
				return nil, wErr
			}
			if cErr := tmpFile.Close(); cErr != nil {
				_ = os.Remove(tmpPath)
				return nil, cErr
			}
			if mErr := moveFile(tmpPath, targetPath); mErr != nil {
				_ = os.Remove(tmpPath)
				return nil, mErr
			}
		}
	}

	var widthPtr, heightPtr *int
	if isRasterImage(mimeType) {
		w, ht, thumbErr := h.inspectAndGenerateThumb(targetPath, hash, mimeType)
		if w > 0 && ht > 0 {
			widthPtr = &w
			heightPtr = &ht
		}
		if thumbErr != nil {
			log.Printf("assets: thumbnail generation skipped for %s (%s): %v", hash, mimeType, thumbErr)
		}
	}

	now := time.Now().UnixMilli()
	var wVal, hVal sql.NullInt64
	if widthPtr != nil {
		wVal = sql.NullInt64{Int64: int64(*widthPtr), Valid: true}
	}
	if heightPtr != nil {
		hVal = sql.NullInt64{Int64: int64(*heightPtr), Valid: true}
	}

	_, err := h.db.Exec(`
		INSERT INTO assets_meta (hash, orig_name, ext, mime_type, size, width, height, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(hash) DO UPDATE SET
			orig_name = excluded.orig_name,
			ext = excluded.ext,
			mime_type = excluded.mime_type,
			size = excluded.size,
			width = COALESCE(excluded.width, assets_meta.width),
			height = COALESCE(excluded.height, assets_meta.height)
	`, hash, cleanName, ext, mimeType, int64(len(data)), wVal, hVal, now)
	if err != nil {
		return nil, fmt.Errorf("save asset metadata: %w", err)
	}

	resp := buildResponse(hash, cleanName, mimeType, int64(len(data)), widthPtr, heightPtr)
	return &resp, nil
}

// ReadOriginal loads the lossless original bytes and metadata for a stored asset hash.
func (h *Handler) ReadOriginal(hash string) (data []byte, origName string, ext string, mimeType string, err error) {
	if !sha256HexRe.MatchString(hash) {
		return nil, "", "", "", errors.New("invalid asset hash")
	}
	rec, ok := h.lookupAsset(hash)
	if !ok {
		return nil, "", "", "", os.ErrNotExist
	}
	origPath := h.originalPath(hash, rec.ext)
	data, err = os.ReadFile(origPath)
	if err != nil {
		return nil, "", "", "", err
	}
	return data, rec.origName, rec.ext, rec.mimeType, nil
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

	if err := os.MkdirAll(h.originalsDir(), 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to prepare originals directory"})
		return
	}

	tmpFile, err := os.CreateTemp(h.originalsDir(), ".upload-*")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create temp file"})
		return
	}
	tmpPath := tmpFile.Name()
	keepTmp := false
	defer func() {
		_ = tmpFile.Close()
		if !keepTmp {
			_ = os.Remove(tmpPath)
		}
	}()

	hasher := sha256.New()
	headerBuf := make([]byte, 512)
	headerLen := 0
	var size int64

	buf := make([]byte, 32*1024)
	for {
		n, readErr := src.Read(buf)
		if n > 0 {
			if headerLen < len(headerBuf) {
				copyN := len(headerBuf) - headerLen
				if n < copyN {
					copyN = n
				}
				copy(headerBuf[headerLen:], buf[:copyN])
				headerLen += copyN
			}
			if _, wErr := tmpFile.Write(buf[:n]); wErr != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to write asset data"})
				return
			}
			_, _ = hasher.Write(buf[:n])
			size += int64(n)
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to read uploaded stream"})
			return
		}
	}

	if err := tmpFile.Close(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to finalize temp file"})
		return
	}

	hash := hex.EncodeToString(hasher.Sum(nil))
	origName := filepath.Base(strings.TrimSpace(fileHeader.Filename))
	if origName == "" || origName == "." || origName == string(filepath.Separator) {
		origName = hash[:12]
	}

	mimeType := detectMimeType(origName, headerBuf[:headerLen], fileHeader.Header.Get("Content-Type"))
	ext := sanitizeExtension(filepath.Ext(origName), mimeType)

	// Deduplicate: return existing metadata if hash and original file already exist.
	if existing, ok := h.lookupAsset(hash); ok {
		if existingOrig := h.originalPath(hash, existing.ext); fileExists(existingOrig) {
			c.JSON(http.StatusOK, buildResponse(hash, existing.origName, existing.mimeType, existing.size, existing.width, existing.height))
			return
		}
	}

	targetPath := h.originalPath(hash, ext)
	if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create shard directory"})
		return
	}

	if !fileExists(targetPath) {
		if err := moveFile(tmpPath, targetPath); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to store original asset"})
			return
		}
		keepTmp = true // Already moved to targetPath.
	}

	var widthPtr, heightPtr *int
	if isRasterImage(mimeType) {
		w, ht, thumbErr := h.inspectAndGenerateThumb(targetPath, hash, mimeType)
		if w > 0 && ht > 0 {
			widthPtr = &w
			heightPtr = &ht
		}
		if thumbErr != nil {
			log.Printf("assets: thumbnail generation skipped for %s (%s): %v", hash, mimeType, thumbErr)
		}
	}

	now := time.Now().UnixMilli()
	var wVal, hVal sql.NullInt64
	if widthPtr != nil {
		wVal = sql.NullInt64{Int64: int64(*widthPtr), Valid: true}
	}
	if heightPtr != nil {
		hVal = sql.NullInt64{Int64: int64(*heightPtr), Valid: true}
	}

	_, err = h.db.Exec(`
		INSERT INTO assets_meta (hash, orig_name, ext, mime_type, size, width, height, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(hash) DO UPDATE SET
			orig_name = excluded.orig_name,
			ext = excluded.ext,
			mime_type = excluded.mime_type,
			size = excluded.size,
			width = COALESCE(excluded.width, assets_meta.width),
			height = COALESCE(excluded.height, assets_meta.height)
	`, hash, origName, ext, mimeType, size, wVal, hVal, now)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to save asset metadata"})
		return
	}

	c.JSON(http.StatusOK, buildResponse(hash, origName, mimeType, size, widthPtr, heightPtr))
}

func (h *Handler) serve(c *gin.Context) {
	hash := c.Param("hash")
	if !sha256HexRe.MatchString(hash) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid asset hash"})
		return
	}

	rec, ok := h.lookupAsset(hash)
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "asset not found"})
		return
	}

	assetType := c.DefaultQuery("type", "original")
	servePath := h.originalPath(hash, rec.ext)
	contentType := rec.mimeType
	serveName := rec.origName

	if assetType == "thumb" {
		if thumbPath, thumbMime, found := h.findThumb(hash); found {
			servePath = thumbPath
			contentType = thumbMime
			serveName = hash + filepath.Ext(thumbPath)
		}
	}

	f, err := os.Open(servePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			c.JSON(http.StatusNotFound, gin.H{"error": "asset file missing on disk"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to open asset file"})
		return
	}
	defer f.Close()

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

// StorageStatsResponse summarizes vault note and media usage.
type StorageStatsResponse struct {
	NoteCount   int   `json:"noteCount"`
	NoteBytes   int64 `json:"noteBytes"`
	AssetCount  int   `json:"assetCount"`
	AssetBytes  int64 `json:"assetBytes"`
	OrphanCount int   `json:"orphanCount"`
	OrphanBytes int64 `json:"orphanBytes"`
}

func (h *Handler) stats(c *gin.Context) {
	noteCount, noteBytes := scanNotesUsage(h.vaultDir)
	refs := findReferencedHashes(h.vaultDir)

	rows, err := h.db.Query(`SELECT hash, orig_name, ext, mime_type, size FROM assets_meta`)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to query assets"})
		return
	}
	defer rows.Close()

	resp := StorageStatsResponse{
		NoteCount: noteCount,
		NoteBytes: noteBytes,
	}

	for rows.Next() {
		var hash, origName, ext, mimeType string
		var dbSize int64
		if err := rows.Scan(&hash, &origName, &ext, &mimeType, &dbSize); err != nil {
			continue
		}
		if !sha256HexRe.MatchString(hash) {
			continue
		}
		if ext == "" {
			ext = sanitizeExtension(filepath.Ext(origName), mimeType)
		}

		totalSize := h.assetDiskSize(hash, ext, dbSize)
		resp.AssetCount++
		resp.AssetBytes += totalSize
		if !refs[hash] {
			resp.OrphanCount++
			resp.OrphanBytes += totalSize
		}
	}

	c.JSON(http.StatusOK, resp)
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

	refs := findReferencedHashes(h.vaultDir)
	cutoffMs := time.Now().UnixMilli() - int64(graceSeconds)*1000

	type candidate struct {
		hash     string
		origName string
		ext      string
		mimeType string
	}

	rows, err := h.db.Query(`SELECT hash, orig_name, ext, mime_type, created_at FROM assets_meta`)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to query assets"})
		return
	}

	var orphans []candidate
	for rows.Next() {
		var hash, origName, ext, mimeType string
		var createdAt int64
		if err := rows.Scan(&hash, &origName, &ext, &mimeType, &createdAt); err != nil {
			continue
		}
		if !sha256HexRe.MatchString(hash) {
			continue
		}
		if refs[hash] {
			continue
		}
		if graceSeconds > 0 && createdAt > cutoffMs {
			continue
		}
		if ext == "" {
			ext = sanitizeExtension(filepath.Ext(origName), mimeType)
		}
		orphans = append(orphans, candidate{
			hash:     hash,
			origName: origName,
			ext:      ext,
			mimeType: mimeType,
		})
	}
	_ = rows.Close()

	deletedCount := 0
	var freedBytes int64
	for _, item := range orphans {
		var removedBytes int64
		origPath := h.originalPath(item.hash, item.ext)
		if info, err := os.Stat(origPath); err == nil && !info.IsDir() {
			if err := os.Remove(origPath); err == nil {
				removedBytes += info.Size()
			} else {
				log.Printf("assets gc: failed to remove %s: %v", origPath, err)
				continue
			}
		}

		if thumbPath, _, found := h.findThumb(item.hash); found {
			if info, err := os.Stat(thumbPath); err == nil && !info.IsDir() {
				if err := os.Remove(thumbPath); err == nil {
					removedBytes += info.Size()
				} else {
					log.Printf("assets gc: failed to remove thumb %s: %v", thumbPath, err)
				}
			}
		}

		if _, err := h.db.Exec(`DELETE FROM assets_meta WHERE hash = ?`, item.hash); err != nil {
			log.Printf("assets gc: failed to delete metadata for %s: %v", item.hash, err)
			continue
		}

		deletedCount++
		freedBytes += removedBytes
	}

	c.JSON(http.StatusOK, gin.H{
		"deletedCount": deletedCount,
		"freedBytes":   freedBytes,
	})
}

func (h *Handler) assetDiskSize(hash, ext string, fallback int64) int64 {
	var total int64
	origPath := h.originalPath(hash, ext)
	if info, err := os.Stat(origPath); err == nil && !info.IsDir() {
		total += info.Size()
	} else {
		total += fallback
	}
	if thumbPath, _, found := h.findThumb(hash); found {
		if info, err := os.Stat(thumbPath); err == nil && !info.IsDir() {
			total += info.Size()
		}
	}
	return total
}

func scanNotesUsage(vaultDir string) (int, int64) {
	notesRoot := filepath.Join(vaultDir, "notes")
	count := 0
	var totalBytes int64
	_ = filepath.WalkDir(notesRoot, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() && path != notesRoot {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() || !strings.EqualFold(filepath.Ext(d.Name()), ".md") {
			return nil
		}
		if info, err := d.Info(); err == nil {
			count++
			totalBytes += info.Size()
		}
		return nil
	})
	return count, totalBytes
}

func findReferencedHashes(vaultDir string) map[string]bool {
	refs := make(map[string]bool)
	targets := []struct {
		dir string
		ext string
	}{
		{filepath.Join(vaultDir, "notes"), ".md"},
		{filepath.Join(vaultDir, "mindmaps"), ".json"},
	}

	for _, t := range targets {
		_ = filepath.WalkDir(t.dir, func(path string, d os.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if d.IsDir() {
				if strings.HasPrefix(d.Name(), ".") && path != t.dir {
					return filepath.SkipDir
				}
				return nil
			}
			if !strings.EqualFold(filepath.Ext(d.Name()), t.ext) {
				return nil
			}
			data, err := os.ReadFile(path)
			if err != nil {
				return nil
			}
			matches := assetRefHashRe.FindAllSubmatch(data, -1)
			for _, m := range matches {
				if len(m) >= 2 {
					refs[string(m[1])] = true
				}
			}
			return nil
		})
	}
	return refs
}

type assetRecord struct {
	origName string
	ext      string
	mimeType string
	size     int64
	width    *int
	height   *int
}

func (h *Handler) lookupAsset(hash string) (assetRecord, bool) {
	var (
		rec    assetRecord
		width  sql.NullInt64
		height sql.NullInt64
	)
	err := h.db.QueryRow(
		`SELECT orig_name, ext, mime_type, size, width, height FROM assets_meta WHERE hash = ?`,
		hash,
	).Scan(&rec.origName, &rec.ext, &rec.mimeType, &rec.size, &width, &height)
	if err != nil {
		return assetRecord{}, false
	}
	if width.Valid {
		w := int(width.Int64)
		rec.width = &w
	}
	if height.Valid {
		ht := int(height.Int64)
		rec.height = &ht
	}
	if rec.ext == "" {
		rec.ext = sanitizeExtension(filepath.Ext(rec.origName), rec.mimeType)
	}
	return rec, true
}

func (h *Handler) findThumb(hash string) (string, string, bool) {
	prefix := hash[:2]
	candidates := []struct {
		ext  string
		mime string
	}{
		{".png", "image/png"},
		{".jpg", "image/jpeg"},
	}
	for _, cand := range candidates {
		p := filepath.Join(h.thumbsDir(), prefix, hash+cand.ext)
		if fileExists(p) {
			return p, cand.mime, true
		}
	}
	return "", "", false
}

func (h *Handler) inspectAndGenerateThumb(origPath, hash, mimeType string) (int, int, error) {
	f, err := os.Open(origPath)
	if err != nil {
		return 0, 0, err
	}
	defer f.Close()

	src, _, err := image.Decode(f)
	if err != nil {
		return 0, 0, fmt.Errorf("decode image: %w", err)
	}

	bounds := src.Bounds()
	w, ht := bounds.Dx(), bounds.Dy()
	if w <= 0 || ht <= 0 {
		return 0, 0, fmt.Errorf("invalid image dimensions %dx%d", w, ht)
	}

	tw, th := fitDimensions(w, ht, maxThumbDimension)
	var dstImg image.Image
	if tw == w && th == ht {
		dstImg = src
	} else {
		dst := image.NewRGBA(image.Rect(0, 0, tw, th))
		draw.CatmullRom.Scale(dst, dst.Bounds(), src, bounds, draw.Over, nil)
		dstImg = dst
	}

	thumbExt := ".png"
	if mimeType == "image/jpeg" {
		thumbExt = ".jpg"
	}

	thumbPath := filepath.Join(h.thumbsDir(), hash[:2], hash+thumbExt)
	if err := os.MkdirAll(filepath.Dir(thumbPath), 0o755); err != nil {
		return w, ht, err
	}

	out, err := os.Create(thumbPath)
	if err != nil {
		return w, ht, err
	}

	var encErr error
	if thumbExt == ".jpg" {
		encErr = jpeg.Encode(out, dstImg, &jpeg.Options{Quality: jpegThumbQuality})
	} else {
		encErr = png.Encode(out, dstImg)
	}
	closeErr := out.Close()
	if encErr != nil {
		_ = os.Remove(thumbPath)
		return w, ht, encErr
	}
	if closeErr != nil {
		_ = os.Remove(thumbPath)
		return w, ht, closeErr
	}

	return w, ht, nil
}

func fitDimensions(w, h, maxSide int) (int, int) {
	if w <= maxSide && h <= maxSide {
		return w, h
	}
	if w >= h {
		nh := h * maxSide / w
		if nh < 1 {
			nh = 1
		}
		return maxSide, nh
	}
	nw := w * maxSide / h
	if nw < 1 {
		nw = 1
	}
	return nw, maxSide
}

func detectMimeType(filename string, header []byte, declared string) string {
	ext := strings.ToLower(filepath.Ext(filename))
	if mime, ok := extMimeMap[ext]; ok {
		return mime
	}
	if len(header) > 0 {
		detected := http.DetectContentType(header)
		if detected != "" && detected != "application/octet-stream" {
			// Strip optional parameters like "; charset=utf-8"
			if idx := strings.IndexByte(detected, ';'); idx > 0 {
				detected = strings.TrimSpace(detected[:idx])
			}
			return detected
		}
	}
	if declared != "" && declared != "application/octet-stream" {
		if idx := strings.IndexByte(declared, ';'); idx > 0 {
			declared = strings.TrimSpace(declared[:idx])
		}
		return declared
	}
	return "application/octet-stream"
}

func sanitizeExtension(rawExt, mimeType string) string {
	ext := strings.ToLower(strings.TrimSpace(rawExt))
	if ext != "" && strings.HasPrefix(ext, ".") && len(ext) <= 10 {
		valid := true
		for _, r := range ext[1:] {
			if !((r >= 'a' && r <= 'z') || (r >= '0' && r <= '9')) {
				valid = false
				break
			}
		}
		if valid && len(ext) > 1 {
			return ext
		}
	}
	if mapped, ok := mimeExtMap[mimeType]; ok {
		return mapped
	}
	return ".bin"
}

func isRasterImage(mimeType string) bool {
	switch mimeType {
	case "image/png", "image/jpeg", "image/gif", "image/webp":
		return true
	default:
		return false
	}
}

func buildResponse(hash, origName, mimeType string, size int64, width, height *int) AssetResponse {
	kind := "file"
	if strings.HasPrefix(mimeType, "image/") {
		kind = "image"
	} else if strings.HasPrefix(mimeType, "video/") {
		kind = "video"
	}
	return AssetResponse{
		Hash:     hash,
		OrigName: origName,
		MimeType: mimeType,
		Size:     size,
		Width:    width,
		Height:   height,
		Kind:     kind,
		URL:      "/api/assets/" + hash + "?type=original",
		ThumbURL: "/api/assets/" + hash + "?type=thumb",
	}
}

func fileExists(p string) bool {
	info, err := os.Stat(p)
	return err == nil && !info.IsDir()
}

func moveFile(src, dst string) error {
	if err := os.Rename(src, dst); err == nil {
		return nil
	}
	// Fallback copy across filesystems if rename fails.
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		_ = os.Remove(dst)
		return err
	}
	if err := out.Close(); err != nil {
		_ = os.Remove(dst)
		return err
	}
	_ = os.Remove(src)
	return nil
}
