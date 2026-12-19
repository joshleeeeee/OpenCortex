package config

import (
	"flag"
	"os"
)

// Config holds runtime settings for the OpenCortex server.
type Config struct {
	Port     string
	VaultDir string
	Token    string
}

// Load parses configuration from environment variables and CLI flags.
// CLI flags take precedence over environment variables.
func Load() Config {
	cfg := Config{
		Port:     envOrDefault("OPENCORTEX_PORT", "8090"),
		VaultDir: envOrDefault("OPENCORTEX_VAULT_DIR", "./vault"),
		Token:    os.Getenv("OPENCORTEX_TOKEN"),
	}

	flag.StringVar(&cfg.Port, "port", cfg.Port, "HTTP port to listen on")
	flag.StringVar(&cfg.VaultDir, "vault", cfg.VaultDir, "Path to the local vault directory")
	flag.StringVar(&cfg.Token, "token", cfg.Token, "Optional Bearer token for LAN/Tailscale authentication")
	flag.Parse()

	return cfg
}

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
