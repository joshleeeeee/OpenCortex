package notes

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/document/httpapi"
	"github.com/opencortex-dev/opencortex/server/internal/module/notes/application"
)

type TreeNode = application.TreeNode
type Handler struct{ *application.Service }

func NewHandler(service *application.Service) *Handler {
	return &Handler{service}
}

func (h *Handler) Register(rg *gin.RouterGroup) {
	rg.GET("/tree", h.getTree)
	rg.GET("/file", h.readFile)
	rg.PUT("/file", h.writeFile)
	rg.POST("/file", h.createFile)
	rg.PATCH("/move", h.moveEntry)
	rg.DELETE("/file", h.deleteFile)
	rg.GET("/search", h.search)
	rg.POST("/reindex", h.reindex)
}

func (h *Handler) getTree(c *gin.Context) {
	out, err := h.GetTree(c.DefaultQuery("sort", "name"))
	httpapi.Respond(c, http.StatusOK, out, err)
}

func (h *Handler) readFile(c *gin.Context) {
	out, err := h.ReadFile(c.Query("path"))
	httpapi.Respond(c, http.StatusOK, out, err)
}

func (h *Handler) createFile(c *gin.Context) {
	var req application.CreateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}

	out, err := h.CreateFile(req)
	httpapi.Respond(c, http.StatusCreated, out, err)
}

func (h *Handler) writeFile(c *gin.Context) {
	var req application.WriteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if strings.TrimSpace(req.Path) == "" {
		req.Path = c.Query("path")
	}

	out, err := h.WriteFile(req)
	httpapi.Respond(c, http.StatusOK, out, err)
}

func (h *Handler) moveEntry(c *gin.Context) {
	var req application.MoveRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}

	out, err := h.MoveEntry(req)
	httpapi.Respond(c, http.StatusOK, out, err)
}

func (h *Handler) deleteFile(c *gin.Context) {
	out, err := h.DeleteFile(c.Query("path"))
	httpapi.Respond(c, http.StatusOK, out, err)
}

func (h *Handler) search(c *gin.Context) {
	q := c.Query("q")
	limit := 30
	if raw := c.Query("limit"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	out, err := h.Search(q, limit)
	httpapi.Respond(c, http.StatusOK, out, err)
}

func (h *Handler) reindex(c *gin.Context) {
	out, err := h.Reindex()
	httpapi.Respond(c, http.StatusOK, out, err)
}
