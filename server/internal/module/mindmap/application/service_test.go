package application

import (
	"testing"

	"github.com/opencortex-dev/opencortex/server/internal/document"
)

func TestSheetRequiredBeforeSaving(t *testing.T) {
	s := New("vault", nil, nil)
	_, err := s.WriteFile(WriteRequest{Path: "example.mm.json"})
	if _, ok := err.(document.Invalid); !ok || err.Error() != "mind map must contain at least one sheet" {
		t.Fatalf("unexpected validation result: %v", err)
	}
}
