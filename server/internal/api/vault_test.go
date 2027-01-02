package api

import (
	"path/filepath"
	"testing"

	"github.com/opencortex-dev/opencortex/server/internal/config"
)

func TestSwitchVaultKeepsInFlightWorkAlive(t *testing.T) {
	rt, err := NewAppRuntime(config.Config{ExplicitVault: true, VaultDir: t.TempDir(), ConfigPath: filepath.Join(t.TempDir(), "config.json")})
	if err != nil {
		t.Fatal(err)
	}
	defer rt.Close()
	old := rt.acquireVault()
	if old == nil {
		t.Fatal("missing original vault")
	}
	if _, err := rt.SwitchVault(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	if old == rt.active {
		t.Fatal("did not switch")
	}
	if _, err := old.media.StoreBytes("previous.txt", []byte("old vault")); err != nil {
		t.Fatal(err)
	}
	if err := old.release(); err != nil {
		t.Fatal(err)
	}
	if err := old.db.Ping(); err == nil {
		t.Fatal("retired database still open")
	}
	stats, err := rt.active.media.Stats()
	if err != nil || stats.AssetCount != 0 {
		t.Fatalf("asset crossed vault boundary: %+v %v", stats, err)
	}
}
