package api

import (
	"database/sql"
	"log"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/config"
	"github.com/opencortex-dev/opencortex/server/internal/module/assets"
	"github.com/opencortex-dev/opencortex/server/internal/module/mindmap"
	"github.com/opencortex-dev/opencortex/server/internal/module/notes"
	"github.com/opencortex-dev/opencortex/server/internal/module/todo"
	"github.com/opencortex-dev/opencortex/server/internal/webui"
)

// NewRouter creates and configures the Gin HTTP engine with fixed config/db (legacy helper).
func NewRouter(cfg config.Config, db *sql.DB) *gin.Engine {
	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery(), CORSMiddleware())

	apiGroup := r.Group("/api")
	apiGroup.Use(BearerAuthMiddleware(cfg.Token))

	apiGroup.GET("/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"status":  "ok",
			"service": "opencortex",
			"auth":    cfg.Token != "",
		})
	})

	apiGroup.POST("/auth/verify", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})

	notesHandler := notes.NewHandler(cfg.VaultDir, db)
	if err := notesHandler.SyncIndex(); err != nil {
		log.Printf("warning: failed to sync notes index: %v", err)
	}
	notesHandler.Register(apiGroup.Group("/notes"))
	assetsHandler := assets.NewHandler(cfg.VaultDir, db)
	mindmap.NewHandler(cfg.VaultDir, assetsHandler).Register(apiGroup.Group("/mindmaps"))
	todo.NewHandler(db).Register(apiGroup.Group("/todos"))
	assetsHandler.Register(apiGroup.Group("/assets"))

	webui.RegisterSPA(r)
	return r
}

// NewRouterWithRuntime creates the Gin HTTP engine backed by a hot-swappable AppRuntime.
func NewRouterWithRuntime(rt *AppRuntime) *gin.Engine {
	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery(), CORSMiddleware())

	apiGroup := r.Group("/api")
	apiGroup.Use(DynamicAuthMiddleware(rt.IsAuthEnabled, rt.ValidateToken))

	apiGroup.GET("/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"status":  "ok",
			"service": "opencortex",
			"auth":    rt.IsAuthEnabled(),
			"version": config.Version,
		})
	})

	// System bootstrap, preferences, vault switching/migration/export & update check
	apiGroup.GET("/system/status", rt.handleSystemStatus)
	apiGroup.POST("/system/setup", rt.handleSetup)
	apiGroup.POST("/system/vault", rt.handleSwitchVault)
	apiGroup.POST("/system/vault/migrate", rt.handleMigrateVault)
	apiGroup.GET("/system/vault/export", rt.handleExportVault)
	apiGroup.PUT("/system/preferences", rt.handlePreferences)
	apiGroup.GET("/system/update-check", rt.updater.handleCheck)

	// Auth endpoints
	apiGroup.POST("/auth/login", rt.handleLogin)
	apiGroup.POST("/auth/logout", rt.handleLogout)
	apiGroup.POST("/auth/password", rt.handleChangePassword)
	apiGroup.POST("/auth/verify", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})

	// Delegate vault-bound module routes to the active sub-engine
	apiGroup.Any("/notes/*path", rt.dispatchModule)
	apiGroup.Any("/mindmaps/*path", rt.dispatchModule)
	apiGroup.Any("/todos", rt.dispatchModule)
	apiGroup.Any("/todos/*path", rt.dispatchModule)
	apiGroup.Any("/assets/*path", rt.dispatchModule)

	webui.RegisterSPA(r)
	return r
}
