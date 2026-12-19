package notes

import (
	"database/sql"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

// TreeNode represents a folder or Markdown file inside vault/notes/.
type TreeNode struct {
	Name     string     `json:"name"`
	Path     string     `json:"path"`
	Type     string     `json:"type"`
	Mtime    int64      `json:"mtime"`
	Size     int64      `json:"size,omitempty"`
	Children []TreeNode `json:"children,omitempty"`
}

// Handler serves Markdown note operations backed by vault/notes and FTS5 index.
type Handler struct {
	vaultDir string
	db       *sql.DB
}

func NewHandler(vaultDir string, db *sql.DB) *Handler {
	return &Handler{vaultDir: vaultDir, db: db}
}

func (h *Handler) notesRoot() string {
	return filepath.Join(h.vaultDir, "notes")
}

func (h *Handler) Register(rg *gin.RouterGroup) {
	rg.GET("/tree", h.getTree)
	rg.GET("/file", h.readFile)
	rg.PUT("/file", h.writeFile)
	rg.POST("/file", h.createFile)
	rg.PATCH("/move", h.moveEntry)
	rg.DELETE("/file", h.deleteFile)
	rg.GET("/search", h.search)
	rg.POST("/reindex", h.reindex)
}

func (h *Handler) getTree(c *gin.Context) {
	sortMode := c.DefaultQuery("sort", "name")
	if sortMode != "mtime" {
		sortMode = "name"
	}

	root := h.notesRoot()
	if err := os.MkdirAll(root, 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to access notes root"})
		return
	}

	nodes, err := readTreeDir(root, "", sortMode)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to scan notes directory"})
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

		if !strings.EqualFold(filepath.Ext(name), ".md") {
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
		if sortMode == "mtime" {
			if nodes[i].Mtime != nodes[j].Mtime {
				return nodes[i].Mtime > nodes[j].Mtime
			}
		}
		return strings.ToLower(nodes[i].Name) < strings.ToLower(nodes[j].Name)
	})

	return nodes, nil
}

func (h *Handler) readFile(c *gin.Context) {
	relSlash, absPath, err := h.resolveSafePath(c.Query("path"), false)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	info, err := os.Stat(absPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			c.JSON(http.StatusNotFound, gin.H{"error": "note not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to stat note"})
		return
	}
	if info.IsDir() {
		c.JSON(http.StatusBadRequest, gin.H{"error": "path is a folder, not a note file"})
		return
	}

	data, err := os.ReadFile(absPath)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to read note"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"path":    relSlash,
		"name":    filepath.Base(absPath),
		"content": string(data),
		"mtime":   info.ModTime().UnixMilli(),
		"size":    info.Size(),
	})
}

type createRequest struct {
	Path    string `json:"path"`
	Type    string `json:"type"`
	Content string `json:"content"`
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

	relSlash, absPath, err := h.resolveSafePath(req.Path, false)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if entryType == "file" && !strings.EqualFold(filepath.Ext(relSlash), ".md") {
		relSlash += ".md"
		absPath += ".md"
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

	if err := os.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create parent directory"})
		return
	}
	if err := atomicWriteFile(absPath, []byte(req.Content)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create note file"})
		return
	}

	info, err := os.Stat(absPath)
	var mtime, size int64
	if err == nil {
		mtime = info.ModTime().UnixMilli()
		size = info.Size()
	}

	if err := h.upsertIndex(relSlash, req.Content, mtime); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to index new note"})
		return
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
	Path    string `json:"path"`
	Content string `json:"content"`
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

	relSlash, absPath, err := h.resolveSafePath(req.Path, false)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if !strings.EqualFold(filepath.Ext(relSlash), ".md") {
		c.JSON(http.StatusBadRequest, gin.H{"error": "note path must end with .md"})
		return
	}

	if err := os.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create parent directory"})
		return
	}
	if err := atomicWriteFile(absPath, []byte(req.Content)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to save note"})
		return
	}

	info, err := os.Stat(absPath)
	var mtime, size int64
	if err == nil {
		mtime = info.ModTime().UnixMilli()
		size = info.Size()
	}

	if err := h.upsertIndex(relSlash, req.Content, mtime); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update search index"})
		return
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

	fromRel, fromAbs, err := h.resolveSafePath(req.From, false)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid 'from' path: " + err.Error()})
		return
	}
	toRel, toAbs, err := h.resolveSafePath(req.To, false)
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

	if !info.IsDir() && !strings.EqualFold(filepath.Ext(toRel), ".md") {
		toRel += ".md"
		toAbs += ".md"
	}

	if fromRel == toRel {
		c.JSON(http.StatusOK, gin.H{"from": fromRel, "to": toRel})
		return
	}

	if info.IsDir() && strings.HasPrefix(toRel, fromRel+"/") {
		c.JSON(http.StatusBadRequest, gin.H{"error": "cannot move a folder into itself"})
		return
	}

	// Allow case-only rename on Windows when paths match case-insensitively.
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

	if info.IsDir() {
		if err := h.reindexFolder(fromRel, toAbs); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "moved folder but failed to update index"})
			return
		}
	} else {
		_, _ = h.db.Exec(`DELETE FROM notes_index WHERE path = ?`, fromRel)
		if data, readErr := os.ReadFile(toAbs); readErr == nil {
			if newInfo, sErr := os.Stat(toAbs); sErr == nil {
				_ = h.upsertIndex(toRel, string(data), newInfo.ModTime().UnixMilli())
			}
		}
	}

	c.JSON(http.StatusOK, gin.H{"from": fromRel, "to": toRel})
}

func (h *Handler) deleteFile(c *gin.Context) {
	relSlash, absPath, err := h.resolveSafePath(c.Query("path"), false)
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

	if err := h.deleteIndexPrefix(relSlash); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "deleted entry but failed to clean index"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"deleted": relSlash})
}

func (h *Handler) search(c *gin.Context) {
	q := c.Query("q")
	limit := 30
	if raw := c.Query("limit"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	results, err := h.searchNotes(q, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "search failed"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"query":   strings.TrimSpace(q),
		"results": results,
	})
}

func (h *Handler) reindex(c *gin.Context) {
	if err := h.SyncIndex(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to rebuild search index"})
		return
	}

	var count int
	if err := h.db.QueryRow(`SELECT COUNT(*) FROM notes_index`).Scan(&count); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to count indexed notes"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"ok":      true,
		"indexed": count,
	})
}

func atomicWriteFile(path string, data []byte) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".oc-tmp-*")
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
		// Windows fallback when destination is briefly locked by indexers/AV.
		return os.WriteFile(path, data, 0o644)
	}
	return nil
}
