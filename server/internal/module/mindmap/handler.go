package mindmap

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/module/assets"
)

// TreeNode represents a folder or *.mm.json file inside vault/mindmaps/.
type TreeNode struct {
	Name     string     `json:"name"`
	Path     string     `json:"path"`
	Type     string     `json:"type"`
	Mtime    int64      `json:"mtime"`
	Size     int64      `json:"size,omitempty"`
	Children []TreeNode `json:"children,omitempty"`
}

// Handler serves mind map CRUD and bidirectional .xmind import/export backed by vault/mindmaps.
type Handler struct {
	vaultDir      string
	assetsHandler *assets.Handler
}

func NewHandler(vaultDir string, assetsHandler *assets.Handler) *Handler {
	return &Handler{
		vaultDir:      vaultDir,
		assetsHandler: assetsHandler,
	}
}

func (h *Handler) mindmapsRoot() string {
	return filepath.Join(h.vaultDir, "mindmaps")
}

func (h *Handler) Register(rg *gin.RouterGroup) {
	rg.GET("/tree", h.getTree)
	rg.GET("/file", h.readFile)
	rg.POST("/file", h.createFile)
	rg.PUT("/file", h.writeFile)
	rg.PATCH("/move", h.moveEntry)
	rg.DELETE("/file", h.deleteFile)
	rg.POST("/import-xmind", h.importXMind)
	rg.GET("/export-xmind", h.exportXMind)
}

func (h *Handler) resolveSafePath(raw string) (string, string, error) {
	if strings.ContainsRune(raw, 0) {
		return "", "", errors.New("invalid path: contains null byte")
	}
	cleaned := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	if cleaned == "" {
		return "", "", errors.New("path is required")
	}
	if strings.HasPrefix(cleaned, "/") {
		return "", "", errors.New("absolute paths are not allowed")
	}
	if len(cleaned) >= 2 && ((cleaned[0] >= 'a' && cleaned[0] <= 'z') || (cleaned[0] >= 'A' && cleaned[0] <= 'Z')) && cleaned[1] == ':' {
		return "", "", errors.New("drive-letter paths are not allowed")
	}

	parts := strings.Split(cleaned, "/")
	safeParts := make([]string, 0, len(parts))
	for _, p := range parts {
		if p == "" || p == "." {
			continue
		}
		if p == ".." {
			return "", "", errors.New("path traversal is not allowed")
		}
		safeParts = append(safeParts, p)
	}
	if len(safeParts) == 0 {
		return "", "", errors.New("path is required")
	}

	relSlash := strings.Join(safeParts, "/")
	rootAbs, err := filepath.Abs(h.mindmapsRoot())
	if err != nil {
		return "", "", errors.New("failed to resolve mindmaps root")
	}
	targetAbs, err := filepath.Abs(filepath.Join(rootAbs, filepath.FromSlash(relSlash)))
	if err != nil {
		return "", "", errors.New("failed to resolve target path")
	}

	relCheck, err := filepath.Rel(rootAbs, targetAbs)
	if err != nil || relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(filepath.Separator)) {
		return "", "", errors.New("path escapes mindmaps root")
	}

	return relSlash, targetAbs, nil
}

func ensureMindMapSuffix(rel, abs string) (string, string) {
	if strings.HasSuffix(strings.ToLower(rel), FileSuffix) {
		return rel, abs
	}
	if strings.HasSuffix(strings.ToLower(rel), ".json") {
		base := rel[:len(rel)-len(".json")]
		absBase := abs[:len(abs)-len(".json")]
		return base + FileSuffix, absBase + FileSuffix
	}
	return rel + FileSuffix, abs + FileSuffix
}

func displayTitleFromFilename(name string) string {
	lower := strings.ToLower(name)
	if strings.HasSuffix(lower, FileSuffix) {
		return name[:len(name)-len(FileSuffix)]
	}
	return strings.TrimSuffix(name, filepath.Ext(name))
}

func (h *Handler) getTree(c *gin.Context) {
	sortMode := c.DefaultQuery("sort", "name")
	if sortMode != "mtime" {
		sortMode = "name"
	}

	root := h.mindmapsRoot()
	if err := os.MkdirAll(root, 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to access mindmaps root"})
		return
	}

	nodes, err := readTreeDir(root, "", sortMode)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to scan mindmaps directory"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"sort":  sortMode,
		"items": nodes,
	})
}

func readTreeDir(absDir, relPrefix, sortMode string) ([]TreeNode, error) {
	entries, err := os.ReadDir(absDir)
	if err != nil {
		return nil, err
	}

	nodes := make([]TreeNode, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		relPath := name
		if relPrefix != "" {
			relPath = relPrefix + "/" + name
		}

		if entry.IsDir() {
			children, err := readTreeDir(filepath.Join(absDir, name), relPath, sortMode)
			if err != nil {
				continue
			}
			nodes = append(nodes, TreeNode{
				Name:     name,
				Path:     relPath,
				Type:     "folder",
				Mtime:    info.ModTime().UnixMilli(),
				Children: children,
			})
			continue
		}

		if !strings.HasSuffix(strings.ToLower(name), FileSuffix) {
			continue
		}

		nodes = append(nodes, TreeNode{
			Name:  name,
			Path:  relPath,
			Type:  "file",
			Mtime: info.ModTime().UnixMilli(),
			Size:  info.Size(),
		})
	}

	sort.Slice(nodes, func(i, j int) bool {
		if nodes[i].Type != nodes[j].Type {
			return nodes[i].Type == "folder"
		}
		if sortMode == "mtime" && nodes[i].Mtime != nodes[j].Mtime {
			return nodes[i].Mtime > nodes[j].Mtime
		}
		return strings.ToLower(nodes[i].Name) < strings.ToLower(nodes[j].Name)
	})

	return nodes, nil
}

func (h *Handler) readFile(c *gin.Context) {
	relSlash, absPath, err := h.resolveSafePath(c.Query("path"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	info, err := os.Stat(absPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			c.JSON(http.StatusNotFound, gin.H{"error": "mind map not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to stat mind map"})
		return
	}
	if info.IsDir() {
		c.JSON(http.StatusBadRequest, gin.H{"error": "path is a folder"})
		return
	}

	data, err := os.ReadFile(absPath)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to read mind map"})
		return
	}

	var doc MindMapDoc
	if err := json.Unmarshal(data, &doc); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "mind map file is invalid JSON"})
		return
	}
	if len(doc.Sheets) == 0 {
		doc = NewDefaultDoc(displayTitleFromFilename(filepath.Base(absPath)))
	}

	c.JSON(http.StatusOK, gin.H{
		"path":  relSlash,
		"name":  filepath.Base(absPath),
		"doc":   doc,
		"mtime": info.ModTime().UnixMilli(),
		"size":  info.Size(),
	})
}

type createRequest struct {
	Path string      `json:"path"`
	Type string      `json:"type"`
	Doc  *MindMapDoc `json:"doc"`
}

func (h *Handler) createFile(c *gin.Context) {
	var req createRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}

	entryType := strings.ToLower(strings.TrimSpace(req.Type))
	if entryType == "" {
		entryType = "file"
	}
	if entryType != "file" && entryType != "folder" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "type must be 'file' or 'folder'"})
		return
	}

	relSlash, absPath, err := h.resolveSafePath(req.Path)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if entryType == "file" {
		relSlash, absPath = ensureMindMapSuffix(relSlash, absPath)
	}

	if _, err := os.Stat(absPath); err == nil {
		c.JSON(http.StatusConflict, gin.H{"error": "entry already exists"})
		return
	}

	if entryType == "folder" {
		if err := os.MkdirAll(absPath, 0o755); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create folder"})
			return
		}
		info, _ := os.Stat(absPath)
		var mtime int64
		if info != nil {
			mtime = info.ModTime().UnixMilli()
		}
		c.JSON(http.StatusCreated, TreeNode{
			Name:     filepath.Base(absPath),
			Path:     relSlash,
			Type:     "folder",
			Mtime:    mtime,
			Children: []TreeNode{},
		})
		return
	}

	var doc MindMapDoc
	if req.Doc != nil && len(req.Doc.Sheets) > 0 {
		doc = *req.Doc
		doc.Version = 1
	} else {
		doc = NewDefaultDoc(displayTitleFromFilename(filepath.Base(absPath)))
	}

	raw, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to serialize mind map"})
		return
	}

	if err := os.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create parent directory"})
		return
	}
	if err := atomicWriteFile(absPath, raw); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to write mind map"})
		return
	}

	info, _ := os.Stat(absPath)
	var mtime, size int64
	if info != nil {
		mtime = info.ModTime().UnixMilli()
		size = info.Size()
	}

	c.JSON(http.StatusCreated, TreeNode{
		Name:  filepath.Base(absPath),
		Path:  relSlash,
		Type:  "file",
		Mtime: mtime,
		Size:  size,
	})
}

type writeRequest struct {
	Path string     `json:"path"`
	Doc  MindMapDoc `json:"doc"`
}

func (h *Handler) writeFile(c *gin.Context) {
	var req writeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if strings.TrimSpace(req.Path) == "" {
		req.Path = c.Query("path")
	}

	relSlash, absPath, err := h.resolveSafePath(req.Path)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if !strings.HasSuffix(strings.ToLower(relSlash), FileSuffix) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "mind map path must end with .mm.json"})
		return
	}
	if len(req.Doc.Sheets) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "mind map must contain at least one sheet"})
		return
	}

	req.Doc.Version = 1
	raw, err := json.MarshalIndent(req.Doc, "", "  ")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to serialize mind map"})
		return
	}

	if err := os.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create parent directory"})
		return
	}
	if err := atomicWriteFile(absPath, raw); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to save mind map"})
		return
	}

	info, _ := os.Stat(absPath)
	var mtime, size int64
	if info != nil {
		mtime = info.ModTime().UnixMilli()
		size = info.Size()
	}

	c.JSON(http.StatusOK, gin.H{
		"path":  relSlash,
		"mtime": mtime,
		"size":  size,
	})
}

type moveRequest struct {
	From string `json:"from"`
	To   string `json:"to"`
}

func (h *Handler) moveEntry(c *gin.Context) {
	var req moveRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}

	fromRel, fromAbs, err := h.resolveSafePath(req.From)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid 'from' path: " + err.Error()})
		return
	}
	toRel, toAbs, err := h.resolveSafePath(req.To)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid 'to' path: " + err.Error()})
		return
	}

	info, err := os.Stat(fromAbs)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			c.JSON(http.StatusNotFound, gin.H{"error": "source entry not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to stat source entry"})
		return
	}

	if !info.IsDir() {
		toRel, toAbs = ensureMindMapSuffix(toRel, toAbs)
	}

	if fromRel == toRel {
		c.JSON(http.StatusOK, gin.H{"from": fromRel, "to": toRel})
		return
	}
	if info.IsDir() && strings.HasPrefix(toRel, fromRel+"/") {
		c.JSON(http.StatusBadRequest, gin.H{"error": "cannot move a folder into itself"})
		return
	}

	sameCaseInsensitive := strings.EqualFold(fromAbs, toAbs)
	if !sameCaseInsensitive {
		if _, err := os.Stat(toAbs); err == nil {
			c.JSON(http.StatusConflict, gin.H{"error": "destination already exists"})
			return
		}
	}

	if err := os.MkdirAll(filepath.Dir(toAbs), 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create destination parent directory"})
		return
	}
	if err := os.Rename(fromAbs, toAbs); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to move entry"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"from": fromRel, "to": toRel})
}

func (h *Handler) deleteFile(c *gin.Context) {
	relSlash, absPath, err := h.resolveSafePath(c.Query("path"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if _, err := os.Stat(absPath); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			c.JSON(http.StatusNotFound, gin.H{"error": "entry not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to stat entry"})
		return
	}

	if err := os.RemoveAll(absPath); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to delete entry"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"deleted": relSlash})
}

// ImportXMindResult describes a newly imported mind map document.
type ImportXMindResult struct {
	Path           string      `json:"path"`
	Name           string      `json:"name"`
	Doc            *MindMapDoc `json:"doc"`
	Mtime          int64       `json:"mtime"`
	Size           int64       `json:"size"`
	ImportedAssets int         `json:"importedAssets"`
}

// ImportXMindBytes parses raw .xmind archive bytes, saves extracted assets losslessly,
// writes the resulting .mm.json file into the vault, and returns the created document metadata.
func (h *Handler) ImportXMindBytes(filename string, zipBytes []byte, parentRaw string) (*ImportXMindResult, int, error) {
	return h.ImportXMindBytesWithProgress(filename, zipBytes, parentRaw, nil)
}

// ImportXMindBytesWithProgress parses raw .xmind archive bytes while optionally reporting progress updates.
func (h *Handler) ImportXMindBytesWithProgress(filename string, zipBytes []byte, parentRaw string, onProgress ImportProgressFunc) (*ImportXMindResult, int, error) {
	var storeFn AssetStoreFunc
	if h.assetsHandler != nil {
		storeFn = h.assetsHandler.StoreBytes
	}

	doc, importedAssets, err := ParseXMindWithProgress(zipBytes, storeFn, onProgress)
	if err != nil {
		return nil, http.StatusBadRequest, err
	}

	if onProgress != nil {
		onProgress(ImportProgress{
			Phase:   "saving",
			Percent: 92,
		})
	}

	// Derive non-colliding filename inside optional parent folder
	baseName := strings.TrimSpace(filepath.Base(filename))
	baseName = strings.TrimSuffix(baseName, filepath.Ext(baseName))
	if baseName == "" || baseName == "." {
		if len(doc.Sheets) > 0 && doc.Sheets[0].Title != "" {
			baseName = doc.Sheets[0].Title
		} else {
			baseName = "Imported"
		}
	}
	// Strip unsafe path characters
	baseName = sanitizeFilename(baseName)

	parentRaw = strings.TrimSpace(parentRaw)
	var parentRel string
	if parentRaw != "" {
		pr, _, err := h.resolveSafePath(parentRaw)
		if err != nil {
			return nil, http.StatusBadRequest, errors.New("invalid parent folder: " + err.Error())
		}
		parentRel = pr
	}

	candidateRel := ""
	candidateAbs := ""
	for i := 0; i < 1000; i++ {
		name := baseName + FileSuffix
		if i > 0 {
			name = baseName + "-" + intToString(i+1) + FileSuffix
		}
		rel := name
		if parentRel != "" {
			rel = parentRel + "/" + name
		}
		r, a, err := h.resolveSafePath(rel)
		if err != nil {
			return nil, http.StatusBadRequest, err
		}
		if _, statErr := os.Stat(a); errors.Is(statErr, os.ErrNotExist) {
			candidateRel = r
			candidateAbs = a
			break
		}
	}
	if candidateAbs == "" {
		return nil, http.StatusConflict, errors.New("could not allocate unique filename")
	}

	raw, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return nil, http.StatusInternalServerError, errors.New("failed to serialize imported mind map")
	}
	if err := os.MkdirAll(filepath.Dir(candidateAbs), 0o755); err != nil {
		return nil, http.StatusInternalServerError, errors.New("failed to create parent directory")
	}
	if err := atomicWriteFile(candidateAbs, raw); err != nil {
		return nil, http.StatusInternalServerError, errors.New("failed to save imported mind map")
	}

	info, _ := os.Stat(candidateAbs)
	var mtime, size int64
	if info != nil {
		mtime = info.ModTime().UnixMilli()
		size = info.Size()
	}

	if onProgress != nil {
		onProgress(ImportProgress{
			Phase:   "done",
			Percent: 100,
		})
	}

	return &ImportXMindResult{
		Path:           candidateRel,
		Name:           filepath.Base(candidateAbs),
		Doc:            &doc,
		Mtime:          mtime,
		Size:           size,
		ImportedAssets: importedAssets,
	}, http.StatusCreated, nil
}

func (h *Handler) importXMind(c *gin.Context) {
	fileHeader, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing form file field 'file'"})
		return
	}

	src, err := fileHeader.Open()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to open uploaded xmind file"})
		return
	}
	defer src.Close()

	zipBytes, err := io.ReadAll(io.LimitReader(src, 128<<20)) // 128 MB cap
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to read uploaded xmind file"})
		return
	}

	res, status, err := h.ImportXMindBytes(fileHeader.Filename, zipBytes, c.PostForm("parent"))
	if err != nil {
		c.JSON(status, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusCreated, res)
}

func (h *Handler) exportXMind(c *gin.Context) {
	_, absPath, err := h.resolveSafePath(c.Query("path"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	data, err := os.ReadFile(absPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			c.JSON(http.StatusNotFound, gin.H{"error": "mind map not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to read mind map"})
		return
	}

	var doc MindMapDoc
	if err := json.Unmarshal(data, &doc); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "mind map file is invalid JSON"})
		return
	}

	var readFn AssetReadFunc
	if h.assetsHandler != nil {
		readFn = h.assetsHandler.ReadOriginal
	}

	zipBytes, err := BuildXMind(doc, readFn)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to build xmind archive"})
		return
	}

	downloadName := displayTitleFromFilename(filepath.Base(absPath)) + ".xmind"
	encodedName := url.PathEscape(downloadName)
	c.Header("Content-Type", "application/vnd.xmind.workbook")
	c.Header("Content-Disposition", "attachment; filename=\""+sanitizeASCII(downloadName)+"\"; filename*=UTF-8''"+encodedName)
	c.Data(http.StatusOK, "application/vnd.xmind.workbook", zipBytes)
}

func sanitizeFilename(name string) string {
	replacer := strings.NewReplacer(
		"/", "-",
		"\\", "-",
		":", "-",
		"*", "-",
		"?", "-",
		"\"", "'",
		"<", "(",
		">", ")",
		"|", "-",
	)
	out := strings.TrimSpace(replacer.Replace(name))
	if out == "" {
		return "MindMap"
	}
	return out
}

func sanitizeASCII(name string) string {
	var b strings.Builder
	for _, r := range name {
		if r >= 0x20 && r <= 0x7e && r != '"' && r != '\\' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	res := b.String()
	if res == "" || res == ".xmind" {
		return "mindmap.xmind"
	}
	return res
}

func intToString(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}

func atomicWriteFile(path string, data []byte) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".oc-mm-tmp-*")
	if err != nil {
		return os.WriteFile(path, data, 0o644)
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return os.WriteFile(path, data, 0o644)
	}
	return nil
}
