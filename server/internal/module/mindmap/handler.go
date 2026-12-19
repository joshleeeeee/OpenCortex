package mindmap

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// Handler serves mind map JSON CRUD and .xmind import/export backed by vault/mindmaps.
type Handler struct {
	vaultDir string
}

func NewHandler(vaultDir string) *Handler {
	return &Handler{vaultDir: vaultDir}
}

func (h *Handler) Register(rg *gin.RouterGroup) {
	rg.GET("", h.list)
	rg.GET("/:id", h.get)
	rg.PUT("/:id", h.save)
	rg.DELETE("/:id", h.delete)
	rg.POST("/import-xmind", h.importXMind)
	rg.GET("/:id/export-xmind", h.exportXMind)
}

func (h *Handler) list(c *gin.Context) {
	notImplemented(c, "list mindmaps")
}

func (h *Handler) get(c *gin.Context) {
	notImplemented(c, "get mindmap")
}

func (h *Handler) save(c *gin.Context) {
	notImplemented(c, "save mindmap")
}

func (h *Handler) delete(c *gin.Context) {
	notImplemented(c, "delete mindmap")
}

func (h *Handler) importXMind(c *gin.Context) {
	notImplemented(c, "import xmind")
}

func (h *Handler) exportXMind(c *gin.Context) {
	notImplemented(c, "export xmind")
}

func notImplemented(c *gin.Context, feature string) {
	c.JSON(http.StatusNotImplemented, gin.H{
		"error":   "not implemented",
		"feature": feature,
		"module":  "mindmap",
	})
}
