package todo

import (
	"database/sql"
	"net/http"

	"github.com/gin-gonic/gin"
)

// Handler serves calendar and TODO incremental sync backed by SQLite.
type Handler struct {
	db *sql.DB
}

func NewHandler(db *sql.DB) *Handler {
	return &Handler{db: db}
}

func (h *Handler) Register(rg *gin.RouterGroup) {
	rg.GET("/sync", h.pullSync)
	rg.POST("/sync", h.pushSync)
}

func (h *Handler) pullSync(c *gin.Context) {
	notImplemented(c, "pull todo sync")
}

func (h *Handler) pushSync(c *gin.Context) {
	notImplemented(c, "push todo sync")
}

func notImplemented(c *gin.Context, feature string) {
	c.JSON(http.StatusNotImplemented, gin.H{
		"error":   "not implemented",
		"feature": feature,
		"module":  "todo",
	})
}
