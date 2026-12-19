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

// NewRouter creates and configures the Gin HTTP engine with API routes and embedded SPA fallback.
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
