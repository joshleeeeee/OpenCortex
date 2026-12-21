package config

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// AppConfig is persisted in the OS standard config directory (e.g. %APPDATA%\OpenCortex\config.json).
type AppConfig struct {
	Initialized   bool   `json:"initialized"`
	VaultDir      string `json:"vaultDir"`
	Port          string `json:"port"`
	PasswordHash  string `json:"passwordHash,omitempty"`
	SessionSecret string `json:"sessionSecret,omitempty"`
	CloseToTray   bool   `json:"closeToTray"`
	AllowLAN      bool   `json:"allowLan"`
}

// DefaultAppConfig returns sensible defaults for a first-time user.
func DefaultAppConfig() AppConfig {
	return AppConfig{
		Initialized: false,
		VaultDir:    "",
		Port:        "8090",
		CloseToTray: true,
		AllowLAN:    true,
	}
}

// DefaultConfigPath returns the OS-standard path for OpenCortex config.json.
func DefaultConfigPath() string {
	if dir, err := os.UserConfigDir(); err == nil && dir != "" {
		return filepath.Join(dir, "OpenCortex", "config.json")
	}
	return filepath.Join(".", "opencortex-config.json")
}

// DefaultVaultDir returns the recommended default Vault directory (Documents/OpenCortex).
func DefaultVaultDir() string {
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return filepath.Join(home, "Documents", "OpenCortex")
	}
	return filepath.Join(".", "vault")
}

// LoadAppConfig reads AppConfig from disk.
// When the file does not exist, it returns DefaultAppConfig(), exists=false, err=nil.
func LoadAppConfig(path string) (AppConfig, bool, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return DefaultAppConfig(), false, nil
		}
		return DefaultAppConfig(), false, fmt.Errorf("read config %s: %w", path, err)
	}

	cfg := DefaultAppConfig()
	if err := json.Unmarshal(data, &cfg); err != nil {
		return DefaultAppConfig(), false, fmt.Errorf("parse config %s: %w", path, err)
	}
	if cfg.Port == "" {
		cfg.Port = "8090"
	}
	return cfg, true, nil
}

// SaveAppConfig atomically writes AppConfig to disk with restrictive permissions (0600).
func SaveAppConfig(path string, cfg AppConfig) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("create config dir: %w", err)
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal config: %w", err)
	}

	tmp, err := os.CreateTemp(filepath.Dir(path), ".config-*.tmp")
	if err != nil {
		return fmt.Errorf("create temp config: %w", err)
	}
	tmpPath := tmp.Name()
	success := false
	defer func() {
		_ = tmp.Close()
		if !success {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		return fmt.Errorf("write temp config: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close temp config: %w", err)
	}
	_ = os.Chmod(tmpPath, 0o600)

	if err := os.Rename(tmpPath, path); err != nil {
		return fmt.Errorf("replace config file: %w", err)
	}
	success = true
	return nil
}

// GenerateSecretHex generates a cryptographically random 32-byte hex secret.
func GenerateSecretHex() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(fmt.Sprintf("failed to generate random secret: %v", err))
	}
	return hex.EncodeToString(b)
}
