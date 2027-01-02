package application

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"strings"
)

type Index interface {
	Times() (map[string]int64, error)
	Upsert(string, string, int64) error
	Delete(string) error
	DeletePrefix(string) error
	Count() (int, error)
	Search(string, int) ([]SearchResult, error)
}

// resolveSafePath normalizes a user-supplied relative note path and guards against path traversal.
// Empty path returns an error unless allowEmpty is true.
func (h *Service) resolveSafePath(raw string, allowEmpty bool) (relSlash string, absPath string, err error) {
	cleaned := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	if strings.ContainsRune(cleaned, 0) {
		return "", "", errors.New("invalid path: contains null byte")
	}
	if strings.HasPrefix(cleaned, "/") {
		return "", "", errors.New("invalid path: absolute path not allowed")
	}
	cleaned = strings.TrimSuffix(cleaned, "/")

	if cleaned == "" || cleaned == "." {
		if allowEmpty {
			absRoot, rErr := filepath.Abs(h.notesRoot())
			if rErr != nil {
				return "", "", rErr
			}
			return "", absRoot, nil
		}
		return "", "", errors.New("path is required")
	}

	// Reject Windows drive letters like "C:/..."
	if len(cleaned) >= 2 && cleaned[1] == ':' {
		return "", "", errors.New("invalid path: absolute drive path not allowed")
	}

	segments := strings.Split(cleaned, "/")
	cleanSegs := make([]string, 0, len(segments))
	for _, seg := range segments {
		if seg == "" || seg == "." {
			continue
		}
		if seg == ".." {
			return "", "", errors.New("invalid path: parent traversal not allowed")
		}
		cleanSegs = append(cleanSegs, seg)
	}
	if len(cleanSegs) == 0 {
		return "", "", errors.New("path is required")
	}

	relSlash = strings.Join(cleanSegs, "/")
	absRoot, err := filepath.Abs(h.notesRoot())
	if err != nil {
		return "", "", err
	}
	absPath, err = filepath.Abs(filepath.Join(absRoot, filepath.FromSlash(relSlash)))
	if err != nil {
		return "", "", err
	}

	relCheck, err := filepath.Rel(absRoot, absPath)
	if err != nil {
		return "", "", err
	}
	if relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(filepath.Separator)) {
		return "", "", errors.New("invalid path: escapes notes root")
	}

	return relSlash, absPath, nil
}

// SyncIndex reconciles vault/notes/*.md on disk with the notes_index FTS5 table.
func (h *Service) SyncIndex() error {
	absRoot, err := filepath.Abs(h.notesRoot())
	if err != nil {
		return err
	}
	if err := h.files.MkdirAll(absRoot, 0o755); err != nil {
		return err
	}

	existing, err := h.index.Times()
	if err != nil {
		return err
	}

	seen := make(map[string]struct{})
	err = h.files.WalkDir(absRoot, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if path == absRoot {
			return nil
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		if !strings.EqualFold(filepath.Ext(name), ".md") {
			return nil
		}

		rel, relErr := filepath.Rel(absRoot, path)
		if relErr != nil {
			return nil
		}
		relSlash := filepath.ToSlash(rel)
		seen[relSlash] = struct{}{}

		info, infoErr := d.Info()
		if infoErr != nil {
			return nil
		}
		mtime := info.ModTime().UnixMilli()

		if prevMtime, ok := existing[relSlash]; ok && prevMtime == mtime {
			return nil
		}

		data, readErr := h.files.ReadFile(path)
		if readErr != nil {
			return nil
		}
		return h.index.Upsert(relSlash, string(data), mtime)
	})
	if err != nil {
		return fmt.Errorf("walk notes dir: %w", err)
	}

	// Remove entries whose files no longer exist on disk.
	for p := range existing {
		if _, ok := seen[p]; !ok {
			if err := h.index.Delete(p); err != nil {
				return err
			}
		}
	}
	return nil
}

func (h *Service) reindexFolder(relSlash, absDir string) error {
	if err := h.index.DeletePrefix(relSlash); err != nil {
		return err
	}
	absRoot, err := filepath.Abs(h.notesRoot())
	if err != nil {
		return err
	}
	return h.files.WalkDir(absDir, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() || !strings.EqualFold(filepath.Ext(name), ".md") {
			return nil
		}
		rel, rErr := filepath.Rel(absRoot, path)
		if rErr != nil {
			return nil
		}
		info, iErr := d.Info()
		if iErr != nil {
			return nil
		}
		data, readErr := h.files.ReadFile(path)
		if readErr != nil {
			return nil
		}
		return h.index.Upsert(filepath.ToSlash(rel), string(data), info.ModTime().UnixMilli())
	})
}

type SearchResult struct {
	Path    string `json:"path"`
	Title   string `json:"title"`
	Mtime   int64  `json:"mtime"`
	Line    int    `json:"line"`
	Snippet string `json:"snippet"`
}
