package config

import (
	"flag"
	"os"
)

// Version is the current OpenCortex release version.
// Override at build time with: -ldflags "-X github.com/opencortex-dev/opencortex/server/internal/config.Version=0.2.13"
var Version = "0.2.13"

// Config holds runtime settings for the OpenCortex server.
type Config struct {
	Port          string
	VaultDir      string
	Token         string
	ConfigPath    string
	ExplicitVault bool
	DesktopMode   bool
}

// Load parses configuration from environment variables and CLI flags.
// CLI flags take precedence over environment variables.
func Load() Config {
	envVault := os.Getenv("OPENCORTEX_VAULT_DIR")
	cfg := Config{
		Port:          envOrDefault("OPENCORTEX_PORT", "8090"),
		VaultDir:      envVault,
		Token:         os.Getenv("OPENCORTEX_TOKEN"),
		ConfigPath:    envOrDefault("OPENCORTEX_CONFIG", DefaultConfigPath()),
		ExplicitVault: envVault != "",
	}

	vaultFlag := flag.String("vault", cfg.VaultDir, "Path to the local vault directory (overrides config.json)")
	flag.StringVar(&cfg.Port, "port", cfg.Port, "HTTP port to listen on")
	flag.StringVar(&cfg.Token, "token", cfg.Token, "Optional Bearer token for LAN/Tailscale authentication")
	flag.StringVar(&cfg.ConfigPath, "config", cfg.ConfigPath, "Path to persistent config.json")
	flag.Parse()

	vaultFlagSet := false
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "vault" {
			vaultFlagSet = true
		}
	})
	if vaultFlagSet && *vaultFlag != "" {
		cfg.VaultDir = *vaultFlag
		cfg.ExplicitVault = true
	}

	return cfg
}

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
