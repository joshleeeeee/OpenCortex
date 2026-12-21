package config

import (
	"path/filepath"
	"testing"
)

func TestLoadAndSaveAppConfig(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "OpenCortex", "config.json")

	// Missing file returns defaults with exists=false.
	cfg, exists, err := LoadAppConfig(path)
	if err != nil {
		t.Fatalf("LoadAppConfig missing error: %v", err)
	}
	if exists {
		t.Fatalf("expected exists=false for missing config")
	}
	if cfg.Initialized {
		t.Fatalf("expected Initialized=false by default")
	}
	if !cfg.CloseToTray {
		t.Fatalf("expected CloseToTray=true by default")
	}

	// Save and reload round-trip.
	cfg.Initialized = true
	cfg.VaultDir = filepath.Join(dir, "MyVault")
	cfg.Port = "9090"
	cfg.PasswordHash = "hash-abc"
	cfg.SessionSecret = GenerateSecretHex()
	cfg.CloseToTray = false
	cfg.AllowLAN = false

	if err := SaveAppConfig(path, cfg); err != nil {
		t.Fatalf("SaveAppConfig failed: %v", err)
	}

	loaded, exists, err := LoadAppConfig(path)
	if err != nil {
		t.Fatalf("LoadAppConfig reload failed: %v", err)
	}
	if !exists {
		t.Fatalf("expected exists=true after save")
	}
	if loaded != cfg {
		t.Fatalf("round-trip mismatch:\n got: %+v\nwant: %+v", loaded, cfg)
	}
}
