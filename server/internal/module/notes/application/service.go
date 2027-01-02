package application

import (
	"errors"
	"io/fs"
	"path/filepath"
	"sort"
	"strings"

	"github.com/opencortex-dev/opencortex/server/internal/document"
)

type Service struct {
	vaultDir string
	files    document.Files
	index    Index
}

func New(dir string, files document.Files, index Index) *Service { return &Service{dir, files, index} }

// TreeNode represents a folder or Markdown file inside vault/notes/.
type TreeNode struct {
	Name     string     `json:"name"`
	Path     string     `json:"path"`
	Type     string     `json:"type"`
	Mtime    int64      `json:"mtime"`
	Size     int64      `json:"size,omitempty"`
	Children []TreeNode `json:"children,omitempty"`
}

func (h *Service) notesRoot() string {
	return filepath.Join(h.vaultDir, "notes")
}

func (h *Service) GetTree(sortMode string) (*Tree, error) {
	if sortMode != "mtime" {
		sortMode = "name"
	}

	root := h.notesRoot()
	if err := h.files.MkdirAll(root, 0o755); err != nil {
		return nil, errors.New("failed to access notes root")
	}

	nodes, err := h.readTreeDir(root, "", sortMode)
	if err != nil {
		return nil, errors.New("failed to scan notes directory")
	}

	return &Tree{
		Sort:  sortMode,
		Items: nodes,
	}, nil
}

func (h *Service) readTreeDir(absDir, relPrefix, sortMode string) ([]TreeNode, error) {
	entries, err := h.files.ReadDir(absDir)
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
			children, err := h.readTreeDir(filepath.Join(absDir, name), relPath, sortMode)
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

func (h *Service) ReadFile(path string) (*File, error) {
	relSlash, absPath, err := h.resolveSafePath(path, false)
	if err != nil {
		return nil, document.Invalid(err.Error())
	}

	info, err := h.files.Stat(absPath)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, document.Missing("note not found")
		}
		return nil, errors.New("failed to stat note")
	}
	if info.IsDir() {
		return nil, document.Invalid("path is a folder, not a note file")
	}

	data, err := h.files.ReadFile(absPath)
	if err != nil {
		return nil, errors.New("failed to read note")
	}

	return &File{
		Path:    relSlash,
		Name:    filepath.Base(absPath),
		Content: string(data),
		Mtime:   info.ModTime().UnixMilli(),
		Size:    info.Size(),
	}, nil
}

type CreateRequest struct {
	Path    string `json:"path"`
	Type    string `json:"type"`
	Content string `json:"content"`
}

func (h *Service) CreateFile(req CreateRequest) (*TreeNode, error) {
	entryType := strings.ToLower(strings.TrimSpace(req.Type))
	if entryType == "" {
		entryType = "file"
	}
	if entryType != "file" && entryType != "folder" {
		return nil, document.Invalid("type must be 'file' or 'folder'")
	}

	relSlash, absPath, err := h.resolveSafePath(req.Path, false)
	if err != nil {
		return nil, document.Invalid(err.Error())
	}

	if entryType == "file" && !strings.EqualFold(filepath.Ext(relSlash), ".md") {
		relSlash += ".md"
		absPath += ".md"
	}

	if _, err := h.files.Stat(absPath); err == nil {
		return nil, document.Conflict("entry already exists")
	}

	if entryType == "folder" {
		if err := h.files.MkdirAll(absPath, 0o755); err != nil {
			return nil, errors.New("failed to create folder")
		}
		info, _ := h.files.Stat(absPath)
		var mtime int64
		if info != nil {
			mtime = info.ModTime().UnixMilli()
		}
		return &TreeNode{
			Name:     filepath.Base(absPath),
			Path:     relSlash,
			Type:     "folder",
			Mtime:    mtime,
			Children: []TreeNode{},
		}, nil
	}

	if err := h.files.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		return nil, errors.New("failed to create parent directory")
	}
	if err := h.files.Write(absPath, []byte(req.Content)); err != nil {
		return nil, errors.New("failed to create note file")
	}

	info, err := h.files.Stat(absPath)
	var mtime, size int64
	if err == nil {
		mtime = info.ModTime().UnixMilli()
		size = info.Size()
	}

	if err := h.index.Upsert(relSlash, req.Content, mtime); err != nil {
		return nil, errors.New("failed to index new note")
	}

	return &TreeNode{
		Name:  filepath.Base(absPath),
		Path:  relSlash,
		Type:  "file",
		Mtime: mtime,
		Size:  size,
	}, nil
}

type WriteRequest struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

func (h *Service) WriteFile(req WriteRequest) (*Saved, error) {
	relSlash, absPath, err := h.resolveSafePath(req.Path, false)
	if err != nil {
		return nil, document.Invalid(err.Error())
	}
	if !strings.EqualFold(filepath.Ext(relSlash), ".md") {
		return nil, document.Invalid("note path must end with .md")
	}

	if err := h.files.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		return nil, errors.New("failed to create parent directory")
	}
	if err := h.files.Write(absPath, []byte(req.Content)); err != nil {
		return nil, errors.New("failed to save note")
	}

	info, err := h.files.Stat(absPath)
	var mtime, size int64
	if err == nil {
		mtime = info.ModTime().UnixMilli()
		size = info.Size()
	}

	if err := h.index.Upsert(relSlash, req.Content, mtime); err != nil {
		return nil, errors.New("failed to update search index")
	}

	return &Saved{
		Path:  relSlash,
		Mtime: mtime,
		Size:  size,
	}, nil
}

type MoveRequest struct {
	From string `json:"from"`
	To   string `json:"to"`
}

func (h *Service) MoveEntry(req MoveRequest) (*Moved, error) {
	fromRel, fromAbs, err := h.resolveSafePath(req.From, false)
	if err != nil {
		return nil, document.Invalid("invalid 'from' path: " + err.Error())
	}
	toRel, toAbs, err := h.resolveSafePath(req.To, false)
	if err != nil {
		return nil, document.Invalid("invalid 'to' path: " + err.Error())
	}

	info, err := h.files.Stat(fromAbs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, document.Missing("source entry not found")
		}
		return nil, errors.New("failed to stat source entry")
	}

	if !info.IsDir() && !strings.EqualFold(filepath.Ext(toRel), ".md") {
		toRel += ".md"
		toAbs += ".md"
	}

	if fromRel == toRel {
		return &Moved{From: fromRel, To: toRel}, nil
	}

	if info.IsDir() && strings.HasPrefix(toRel, fromRel+"/") {
		return nil, document.Invalid("cannot move a folder into itself")
	}

	// Allow case-only rename on Windows when paths match case-insensitively.
	sameCaseInsensitive := strings.EqualFold(fromAbs, toAbs)
	if !sameCaseInsensitive {
		if _, err := h.files.Stat(toAbs); err == nil {
			return nil, document.Conflict("destination already exists")
		}
	}

	if err := h.files.MkdirAll(filepath.Dir(toAbs), 0o755); err != nil {
		return nil, errors.New("failed to create destination parent directory")
	}

	if err := h.files.Rename(fromAbs, toAbs); err != nil {
		return nil, errors.New("failed to move entry")
	}

	if info.IsDir() {
		if err := h.reindexFolder(fromRel, toAbs); err != nil {
			return nil, errors.New("moved folder but failed to update index")
		}
	} else {
		if err := h.index.Delete(fromRel); err != nil {
			return nil, errors.New("moved note but failed to update index")
		}
		data, err := h.files.ReadFile(toAbs)
		if err != nil {
			return nil, errors.New("moved note but failed to read it for indexing")
		}
		if err := h.index.Upsert(toRel, string(data), info.ModTime().UnixMilli()); err != nil {
			return nil, errors.New("moved note but failed to update index")
		}
	}

	return &Moved{From: fromRel, To: toRel}, nil
}

func (h *Service) DeleteFile(path string) (*Deleted, error) {
	relSlash, absPath, err := h.resolveSafePath(path, false)
	if err != nil {
		return nil, document.Invalid(err.Error())
	}

	if _, err := h.files.Stat(absPath); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, document.Missing("entry not found")
		}
		return nil, errors.New("failed to stat entry")
	}

	if err := h.files.RemoveAll(absPath); err != nil {
		return nil, errors.New("failed to delete entry")
	}

	if err := h.index.DeletePrefix(relSlash); err != nil {
		return nil, errors.New("deleted entry but failed to clean index")
	}

	return &Deleted{Deleted: relSlash}, nil
}

func (h *Service) Search(q string, limit int) (*Matches, error) {
	results, err := h.index.Search(q, limit)
	if err != nil {
		return nil, errors.New("search failed")
	}

	return &Matches{
		Query:   strings.TrimSpace(q),
		Results: results,
	}, nil
}

func (h *Service) Reindex() (*IndexStats, error) {
	if err := h.SyncIndex(); err != nil {
		return nil, errors.New("failed to rebuild search index")
	}

	count, err := h.index.Count()
	if err != nil {
		return nil, errors.New("failed to count indexed notes")
	}

	return &IndexStats{
		Ok:      true,
		Indexed: count,
	}, nil
}

type Tree struct {
	Sort  string     `json:"sort"`
	Items []TreeNode `json:"items"`
}

type File struct {
	Path    string `json:"path"`
	Name    string `json:"name"`
	Content string `json:"content"`
	Mtime   int64  `json:"mtime"`
	Size    int64  `json:"size"`
}

type Saved struct {
	Path  string `json:"path"`
	Mtime int64  `json:"mtime"`
	Size  int64  `json:"size"`
}

type Moved struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type Deleted struct {
	Deleted string `json:"deleted"`
}

type Matches struct {
	Query   string         `json:"query"`
	Results []SearchResult `json:"results"`
}

type IndexStats struct {
	Ok      bool `json:"ok"`
	Indexed int  `json:"indexed"`
}
