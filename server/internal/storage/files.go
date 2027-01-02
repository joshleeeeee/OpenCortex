package storage

import (
	"io/fs"
	"os"
	"path/filepath"
)

type Files struct{}

func (Files) Stat(p string) (fs.FileInfo, error)       { return os.Stat(p) }
func (Files) ReadDir(p string) ([]fs.DirEntry, error)  { return os.ReadDir(p) }
func (Files) ReadFile(p string) ([]byte, error)        { return os.ReadFile(p) }
func (Files) MkdirAll(p string, m fs.FileMode) error   { return os.MkdirAll(p, m) }
func (Files) Rename(a, b string) error                 { return os.Rename(a, b) }
func (Files) RemoveAll(p string) error                 { return os.RemoveAll(p) }
func (Files) WalkDir(p string, f fs.WalkDirFunc) error { return filepath.WalkDir(p, f) }
func (Files) Write(path string, data []byte) error {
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
