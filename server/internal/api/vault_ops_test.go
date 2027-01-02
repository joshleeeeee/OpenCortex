package api

import (
	"archive/zip"
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/config"
)

func setupTestRuntime(t *testing.T) (*AppRuntime, string) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	tmp := t.TempDir()
	vaultDir := filepath.Join(tmp, "vault-src")
	cfgPath := filepath.Join(tmp, "config.json")

	rt, err := NewAppRuntime(config.Config{
		Port:       "8090",
		ConfigPath: cfgPath,
	})
	if err != nil {
		t.Fatalf("NewAppRuntime failed: %v", err)
	}
	t.Cleanup(func() { _ = rt.Close() })

	if _, err := rt.SwitchVault(vaultDir); err != nil {
		t.Fatalf("SwitchVault failed: %v", err)
	}
	if err := os.WriteFile(filepath.Join(vaultDir, "notes", "hello.md"), []byte("# Hello Vault\n"), 0o644); err != nil {
		t.Fatalf("write note: %v", err)
	}
	return rt, tmp
}

func TestMigrateVaultCopyAndMove(t *testing.T) {
	rt, tmp := setupTestRuntime(t)
	srcDir := rt.Status().VaultDir

	// 1. Reject nested target directory
	if _, err := rt.MigrateVault(filepath.Join(srcDir, "nested"), false); err == nil {
		t.Fatalf("expected error for nested target directory")
	}

	// 2. Reject non-empty target directory
	nonEmpty := filepath.Join(tmp, "non-empty")
	if err := os.MkdirAll(nonEmpty, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nonEmpty, "existing.txt"), []byte("keep"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := rt.MigrateVault(nonEmpty, false); err == nil {
		t.Fatalf("expected error for non-empty target directory")
	}

	// 3. Copy migration preserves original folder and switches active Vault
	copyDir := filepath.Join(tmp, "vault-copy")
	res, err := rt.MigrateVault(copyDir, false)
	if err != nil {
		t.Fatalf("MigrateVault(copy) failed: %v", err)
	}
	if res.FilesCopied == 0 || res.SourceRemoved {
		t.Fatalf("unexpected copy result: %+v", res)
	}
	if _, err := os.Stat(filepath.Join(copyDir, "notes", "hello.md")); err != nil {
		t.Fatalf("expected note in migrated copy dir: %v", err)
	}
	if _, err := os.Stat(filepath.Join(srcDir, "notes", "hello.md")); err != nil {
		t.Fatalf("expected original note preserved in copy mode: %v", err)
	}

	// 4. Move migration copies data and cleans up source directory
	moveDir := filepath.Join(tmp, "vault-move")
	res2, err := rt.MigrateVault(moveDir, true)
	if err != nil {
		t.Fatalf("MigrateVault(move) failed: %v", err)
	}
	if !res2.SourceRemoved {
		t.Fatalf("expected sourceRemoved=true, got %+v", res2)
	}
	if _, err := os.Stat(filepath.Join(moveDir, "notes", "hello.md")); err != nil {
		t.Fatalf("expected note in moved dir: %v", err)
	}
	if _, err := os.Stat(filepath.Join(copyDir, "notes", "hello.md")); !os.IsNotExist(err) {
		t.Fatalf("expected source note removed in move mode")
	}
}

func TestExportVaultZip(t *testing.T) {
	rt, _ := setupTestRuntime(t)
	router := NewRouterWithRuntime(rt)

	req := httptest.NewRequest(http.MethodGet, "/api/system/vault/export", nil)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}

	zr, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil {
		t.Fatalf("response is not a valid zip: %v", err)
	}

	found := map[string]bool{}
	for _, f := range zr.File {
		found[f.Name] = true
	}
	if !found["notes/hello.md"] {
		t.Fatalf("zip missing notes/hello.md; got %v", found)
	}
	if !found["data/vault.db"] {
		t.Fatalf("zip missing data/vault.db; got %v", found)
	}
}

func TestMigrationRequiresIdleVault(t *testing.T) {
	rt, tmp := setupTestRuntime(t)
	active := rt.acquireVault()
	if active == nil {
		t.Fatal("expected active vault")
	}
	target := filepath.Join(tmp, "destination")
	_, err := rt.MigrateVault(target, true)
	active.release()
	if err == nil {
		t.Fatal("migration should reject an in-flight operation")
	}
	if err := active.db.Ping(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatal("busy migration created destination")
	}
	if _, err := rt.MigrateVault(target, false); err != nil {
		t.Fatal(err)
	}
}
