package module_test

import (
	"go/parser"
	"go/token"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// Check production imports without starting the server or requiring a vault.
func TestApplicationDependencies(t *testing.T) {
	files, err := filepath.Glob("*/application/*.go")
	if err != nil || len(files) == 0 {
		t.Fatalf("application sources: %v", err)
	}
	for _, path := range files {
		if strings.HasSuffix(path, "_test.go") {
			continue
		}
		f, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.ImportsOnly)
		if err != nil {
			t.Fatal(err)
		}
		for _, spec := range f.Imports {
			dep, err := strconv.Unquote(spec.Path.Value)
			if err != nil {
				t.Fatal(err)
			}
			if dep == "github.com/opencortex-dev/opencortex/server/internal/document" {
				continue
			}
			if strings.Contains(strings.Split(dep, "/")[0], ".") || dep == "os" || dep == "net/http" || strings.HasPrefix(dep, "database/") {
				t.Errorf("%s imports %s directly; inject an adapter instead", path, dep)
			}
		}
	}
}
