package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/opencortex-dev/opencortex/server/internal/api"
	"github.com/opencortex-dev/opencortex/server/internal/config"
	"github.com/opencortex-dev/opencortex/server/internal/module/mindmap"
	"github.com/opencortex-dev/opencortex/server/internal/module/notes"
	"github.com/opencortex-dev/opencortex/server/internal/storage"
)

func main() {
	cfg := config.Load()

	if err := storage.InitVaultDirs(cfg.VaultDir); err != nil {
		log.Fatalf("failed to initialize vault directories: %v", err)
	}
	if err := notes.EnsureWelcomeNote(cfg.VaultDir); err != nil {
		log.Printf("warning: failed to ensure welcome note: %v", err)
	}
	if err := mindmap.EnsureWelcomeMindMap(cfg.VaultDir); err != nil {
		log.Printf("warning: failed to ensure welcome mindmap: %v", err)
	}

	dbPath := filepath.Join(cfg.VaultDir, "data", "vault.db")
	db, err := storage.OpenSQLite(dbPath)
	if err != nil {
		log.Fatalf("failed to open sqlite database: %v", err)
	}
	defer func() {
		if err := db.Close(); err != nil {
			log.Printf("error closing database: %v", err)
		}
	}()

	router := api.NewRouter(cfg, db)
	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("OpenCortex server listening on http://localhost:%s (vault=%s)", cfg.Port, cfg.VaultDir)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server error: %v", err)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	log.Println("shutting down OpenCortex server...")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		log.Printf("forced shutdown: %v", err)
	}
}
