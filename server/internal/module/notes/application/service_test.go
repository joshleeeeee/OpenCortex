package application

import (
	"errors"
	"io/fs"
	"testing"

	"github.com/opencortex-dev/opencortex/server/internal/document"
)

type failedWrite struct{ document.Files }

func (failedWrite) MkdirAll(string, fs.FileMode) error { return nil }
func (failedWrite) Write(string, []byte) error         { return errors.New("disk full") }
func TestFailedWriteSkipsIndex(t *testing.T) {
	s := New("vault", failedWrite{}, nil)
	_, err := s.WriteFile(WriteRequest{Path: "example.md", Content: "new text"})
	if err == nil || err.Error() != "failed to save note" {
		t.Fatalf("unexpected write result: %v", err)
	}
}
