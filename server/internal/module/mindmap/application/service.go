package application

import (
	"encoding/json"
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
	assets   AssetStore
}

type AssetRef struct {
	Hash, OrigName string
	Width, Height  *int
}

type AssetStore interface {
	StoreBytes(string, []byte) (*AssetRef, error)
	ReadOriginal(string) ([]byte, string, string, string, error)
}

func New(dir string, files document.Files, assets AssetStore) *Service {
	return &Service{dir, files, assets}
}

// TreeNode represents a folder or *.mm.json file inside vault/mindmaps/.
type TreeNode struct {
	Name     string     `json:"name"`
	Path     string     `json:"path"`
	Type     string     `json:"type"`
	Mtime    int64      `json:"mtime"`
	Size     int64      `json:"size,omitempty"`
	Children []TreeNode `json:"children,omitempty"`
}

func (h *Service) mindmapsRoot() string {
	return filepath.Join(h.vaultDir, "mindmaps")
}

func (h *Service) resolveSafePath(raw string) (string, string, error) {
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

func (h *Service) GetTree(sortMode string) (*Tree, error) {
	if sortMode != "mtime" {
		sortMode = "name"
	}

	root := h.mindmapsRoot()
	if err := h.files.MkdirAll(root, 0o755); err != nil {
		return nil, errors.New("failed to access mindmaps root")
	}

	nodes, err := h.readTreeDir(root, "", sortMode)
	if err != nil {
		return nil, errors.New("failed to scan mindmaps directory")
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

func (h *Service) ReadFile(path string) (*File, error) {
	relSlash, absPath, err := h.resolveSafePath(path)
	if err != nil {
		return nil, document.Invalid(err.Error())
	}

	info, err := h.files.Stat(absPath)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, document.Missing("mind map not found")
		}
		return nil, errors.New("failed to stat mind map")
	}
	if info.IsDir() {
		return nil, document.Invalid("path is a folder")
	}

	data, err := h.files.ReadFile(absPath)
	if err != nil {
		return nil, errors.New("failed to read mind map")
	}

	var doc MindMapDoc
	if err := json.Unmarshal(data, &doc); err != nil {
		return nil, errors.New("mind map file is invalid JSON")
	}
	if len(doc.Sheets) == 0 {
		doc = NewDefaultDoc(displayTitleFromFilename(filepath.Base(absPath)))
	}

	return &File{
		Path:  relSlash,
		Name:  filepath.Base(absPath),
		Doc:   doc,
		Mtime: info.ModTime().UnixMilli(),
		Size:  info.Size(),
	}, nil
}

type CreateRequest struct {
	Path string      `json:"path"`
	Type string      `json:"type"`
	Doc  *MindMapDoc `json:"doc"`
}

func (h *Service) CreateFile(req CreateRequest) (*TreeNode, error) {
	entryType := strings.ToLower(strings.TrimSpace(req.Type))
	if entryType == "" {
		entryType = "file"
	}
	if entryType != "file" && entryType != "folder" {
		return nil, document.Invalid("type must be 'file' or 'folder'")
	}

	relSlash, absPath, err := h.resolveSafePath(req.Path)
	if err != nil {
		return nil, document.Invalid(err.Error())
	}

	if entryType == "file" {
		relSlash, absPath = ensureMindMapSuffix(relSlash, absPath)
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

	var doc MindMapDoc
	if req.Doc != nil && len(req.Doc.Sheets) > 0 {
		doc = *req.Doc
		doc.Version = 1
	} else {
		doc = NewDefaultDoc(displayTitleFromFilename(filepath.Base(absPath)))
	}

	raw, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return nil, errors.New("failed to serialize mind map")
	}

	if err := h.files.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		return nil, errors.New("failed to create parent directory")
	}
	if err := h.files.Write(absPath, raw); err != nil {
		return nil, errors.New("failed to write mind map")
	}

	info, _ := h.files.Stat(absPath)
	var mtime, size int64
	if info != nil {
		mtime = info.ModTime().UnixMilli()
		size = info.Size()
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
	Path string     `json:"path"`
	Doc  MindMapDoc `json:"doc"`
}

func (h *Service) WriteFile(req WriteRequest) (*Saved, error) {
	relSlash, absPath, err := h.resolveSafePath(req.Path)
	if err != nil {
		return nil, document.Invalid(err.Error())
	}
	if !strings.HasSuffix(strings.ToLower(relSlash), FileSuffix) {
		return nil, document.Invalid("mind map path must end with .mm.json")
	}
	if len(req.Doc.Sheets) == 0 {
		return nil, document.Invalid("mind map must contain at least one sheet")
	}

	req.Doc.Version = 1
	raw, err := json.MarshalIndent(req.Doc, "", "  ")
	if err != nil {
		return nil, errors.New("failed to serialize mind map")
	}

	if err := h.files.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		return nil, errors.New("failed to create parent directory")
	}
	if err := h.files.Write(absPath, raw); err != nil {
		return nil, errors.New("failed to save mind map")
	}

	info, _ := h.files.Stat(absPath)
	var mtime, size int64
	if info != nil {
		mtime = info.ModTime().UnixMilli()
		size = info.Size()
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
	fromRel, fromAbs, err := h.resolveSafePath(req.From)
	if err != nil {
		return nil, document.Invalid("invalid 'from' path: " + err.Error())
	}
	toRel, toAbs, err := h.resolveSafePath(req.To)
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

	if !info.IsDir() {
		toRel, toAbs = ensureMindMapSuffix(toRel, toAbs)
	}

	if fromRel == toRel {
		return &Moved{From: fromRel, To: toRel}, nil
	}
	if info.IsDir() && strings.HasPrefix(toRel, fromRel+"/") {
		return nil, document.Invalid("cannot move a folder into itself")
	}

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

	return &Moved{From: fromRel, To: toRel}, nil
}

func (h *Service) DeleteFile(path string) (*Deleted, error) {
	relSlash, absPath, err := h.resolveSafePath(path)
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

	return &Deleted{Deleted: relSlash}, nil
}

type Tree struct {
	Sort  string     `json:"sort"`
	Items []TreeNode `json:"items"`
}

type File struct {
	Path  string     `json:"path"`
	Name  string     `json:"name"`
	Doc   MindMapDoc `json:"doc"`
	Mtime int64      `json:"mtime"`
	Size  int64      `json:"size"`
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
func (h *Service) ImportXMindBytes(filename string, zipBytes []byte, parentRaw string) (*ImportXMindResult, error) {
	return h.ImportXMindBytesWithProgress(filename, zipBytes, parentRaw, nil)
}

// ImportXMindBytesWithProgress parses raw .xmind archive bytes while optionally reporting progress updates.
func (h *Service) ImportXMindBytesWithProgress(filename string, zipBytes []byte, parentRaw string, onProgress ImportProgressFunc) (*ImportXMindResult, error) {
	var storeFn AssetStoreFunc
	if h.assets != nil {
		storeFn = h.assets.StoreBytes
	}

	doc, importedAssets, err := ParseXMindWithProgress(zipBytes, storeFn, onProgress)
	if err != nil {
		return nil, document.Invalid(err.Error())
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
			return nil, document.Invalid("invalid parent folder: " + err.Error())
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
			return nil, document.Invalid(err.Error())
		}
		if _, statErr := h.files.Stat(a); errors.Is(statErr, fs.ErrNotExist) {
			candidateRel = r
			candidateAbs = a
			break
		}
	}
	if candidateAbs == "" {
		return nil, document.Conflict("could not allocate unique filename")
	}

	raw, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return nil, errors.New("failed to serialize imported mind map")
	}
	if err := h.files.MkdirAll(filepath.Dir(candidateAbs), 0o755); err != nil {
		return nil, errors.New("failed to create parent directory")
	}
	if err := h.files.Write(candidateAbs, raw); err != nil {
		return nil, errors.New("failed to save imported mind map")
	}

	info, _ := h.files.Stat(candidateAbs)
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
	}, nil
}

type Archive struct {
	Name string
	Data []byte
}

func (h *Service) ExportXMind(path string) (*Archive, error) {
	_, absPath, err := h.resolveSafePath(path)
	if err != nil {
		return nil, document.Invalid(err.Error())
	}

	data, err := h.files.ReadFile(absPath)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, document.Missing("mind map not found")
		}
		return nil, errors.New("failed to read mind map")
	}

	var doc MindMapDoc
	if err := json.Unmarshal(data, &doc); err != nil {
		return nil, errors.New("mind map file is invalid JSON")
	}

	var readFn AssetReadFunc
	if h.assets != nil {
		readFn = h.assets.ReadOriginal
	}

	zipBytes, err := BuildXMind(doc, readFn)
	if err != nil {
		return nil, errors.New("failed to build xmind archive")
	}

	downloadName := displayTitleFromFilename(filepath.Base(absPath)) + ".xmind"

	return &Archive{downloadName, zipBytes}, nil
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
