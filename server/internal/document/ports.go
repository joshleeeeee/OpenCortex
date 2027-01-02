package document

import "io/fs"

// Files is the filesystem used by document services. Paths are resolved inside the active vault.
type Files interface {
	Stat(string) (fs.FileInfo, error)
	ReadDir(string) ([]fs.DirEntry, error)
	ReadFile(string) ([]byte, error)
	Write(string, []byte) error
	MkdirAll(string, fs.FileMode) error
	Rename(string, string) error
	RemoveAll(string) error
	WalkDir(string, fs.WalkDirFunc) error
}

type Invalid string

func (e Invalid) Error() string { return string(e) }

type Missing string

func (e Missing) Error() string { return string(e) }

type Conflict string

func (e Conflict) Error() string { return string(e) }
