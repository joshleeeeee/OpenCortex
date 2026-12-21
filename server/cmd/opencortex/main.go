package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/opencortex-dev/opencortex/server/internal/api"
	"github.com/opencortex-dev/opencortex/server/internal/config"
)

func main() {
	cfg := config.Load()

	rt, err := api.NewAppRuntime(cfg)
	if err != nil {
		log.Fatalf("failed to initialize runtime: %v", err)
	}
	defer func() {
		if err := rt.Close(); err != nil {
			log.Printf("error closing runtime: %v", err)
		}
	}()

	router := api.NewRouterWithRuntime(rt)
	status := rt.Status()
	port := status.Port
	if port == "" {
		port = cfg.Port
	}

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("OpenCortex v%s listening on http://localhost:%s (initialized=%v, vault=%s)", config.Version, port, status.Initialized, status.VaultDir)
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
