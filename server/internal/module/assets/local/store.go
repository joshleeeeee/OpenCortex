package local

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
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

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
		"image/png":        ".png",
		"image/jpeg":       ".jpg",
		"image/gif":        ".gif",
		"image/webp":       ".webp",
		"image/svg+xml":    ".svg",
		"image/avif":       ".avif",
		"image/bmp":        ".bmp",
		"video/mp4":        ".mp4",
		"video/webm":       ".webm",
		"video/quicktime":  ".mov",
		"video/x-matroska": ".mkv",
		"video/ogg":        ".ogv",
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

type Store struct {
	vaultDir string
	db       *sql.DB
}

func NewStore(vaultDir string, db *sql.DB) *Store {
	return &Store{vaultDir: vaultDir, db: db}
}

func (h *Store) originalsDir() string {
	return filepath.Join(h.vaultDir, "assets", "originals")
}

func (h *Store) thumbsDir() string {
	return filepath.Join(h.vaultDir, "assets", "thumbs")
}

func (h *Store) originalPath(hash, ext string) string {
	return filepath.Join(h.originalsDir(), hash[:2], hash+ext)
}

// StoreBytes saves raw media bytes losslessly into the SHA-256 deduplicated asset store,
// generating a thumbnail for raster images and recording metadata in assets_meta.
func (h *Store) StoreBytes(origName string, data []byte) (*AssetResponse, error) {
	if len(data) == 0 {
		return nil, errors.New("empty asset data")
	}

	sum := sha256.Sum256(data)
	hash := hex.EncodeToString(sum[:])
	if existing := h.existingAsset(hash); existing != nil {
		return existing, nil
	}
	origName = filepath.Base(strings.TrimSpace(origName))
	if origName == "." || origName == string(filepath.Separator) {
		origName = hash[:12] + ".bin"
	}
	mimeType := detectMimeType(origName, data[:min(len(data), 512)], "")
	return h.persist(hash, origName, mimeType, int64(len(data)), func(target string) error {
		tmp, err := os.CreateTemp(filepath.Dir(target), ".store-*")
		if err != nil {
			return os.WriteFile(target, data, 0644)
		}
		defer os.Remove(tmp.Name())
		_, err = bytes.NewReader(data).WriteTo(tmp)
		closeErr := tmp.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
		return moveFile(tmp.Name(), target)
	})
}

// ReadOriginal loads the lossless original bytes and metadata for a stored asset hash.
func (h *Store) ReadOriginal(hash string) (data []byte, origName string, ext string, mimeType string, err error) {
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

func (h *Store) existingAsset(hash string) *AssetResponse {
	rec, ok := h.lookupAsset(hash)
	if !ok || !fileExists(h.originalPath(hash, rec.ext)) {
		return nil
	}
	out := buildResponse(hash, rec.origName, rec.mimeType, rec.size, rec.width, rec.height)
	return &out
}

func (h *Store) StoreStream(filename, declared string, src io.Reader) (*AssetResponse, error) {
	if err := os.MkdirAll(h.originalsDir(), 0o755); err != nil {
		return nil, errors.New("failed to prepare originals directory")
	}

	tmpFile, err := os.CreateTemp(h.originalsDir(), ".upload-*")
	if err != nil {
		return nil, errors.New("failed to create temp file")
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
				return nil, errors.New("failed to write asset data")
			}
			_, _ = hasher.Write(buf[:n])
			size += int64(n)
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return nil, errors.New("failed to read uploaded stream")
		}
	}

	if err := tmpFile.Close(); err != nil {
		return nil, errors.New("failed to finalize temp file")
	}

	hash := hex.EncodeToString(hasher.Sum(nil))
	origName := filepath.Base(strings.TrimSpace(filename))
	if origName == "" || origName == "." || origName == string(filepath.Separator) {
		origName = hash[:12]
	}

	mimeType := detectMimeType(origName, headerBuf[:headerLen], declared)

	if existing := h.existingAsset(hash); existing != nil {
		return existing, nil
	}

	return h.persist(hash, origName, mimeType, size, func(target string) error {
		if err := moveFile(tmpPath, target); err != nil {
			return err
		}
		keepTmp = true
		return nil
	})
}

func (h *Store) persist(hash, origName, mimeType string, size int64, write func(string) error) (*AssetResponse, error) {
	ext := sanitizeExtension(filepath.Ext(origName), mimeType)
	targetPath := h.originalPath(hash, ext)
	if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
		return nil, errors.New("failed to create shard directory")
	}

	if !fileExists(targetPath) {
		if err := write(targetPath); err != nil {
			return nil, errors.New("failed to store original asset")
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
	`, hash, origName, ext, mimeType, size, wVal, hVal, now)
	if err != nil {
		return nil, errors.New("failed to save asset metadata")
	}

	out := buildResponse(hash, origName, mimeType, size, widthPtr, heightPtr)
	return &out, nil
}

func (h *Store) assetDiskSize(hash, ext string, fallback int64) int64 {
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

func (h *Store) lookupAsset(hash string) (assetRecord, bool) {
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

func (h *Store) findThumb(hash string) (string, string, bool) {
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

func (h *Store) inspectAndGenerateThumb(origPath, hash, mimeType string) (int, int, error) {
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

func RemoteImageName(baseName, contentType string) string {
	ext := strings.ToLower(filepath.Ext(baseName))
	if _, ok := extMimeMap[ext]; !ok {
		if mapped, ok := mimeExtMap[contentType]; ok {
			baseName = strings.TrimSuffix(baseName, ext) + mapped
		} else {
			baseName = baseName + ".png"
		}
	}

	return baseName
}
