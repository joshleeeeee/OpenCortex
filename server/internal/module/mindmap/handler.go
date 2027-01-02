package mindmap

import (
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/document/httpapi"
	"github.com/opencortex-dev/opencortex/server/internal/module/mindmap/application"
)

type TreeNode = application.TreeNode
type Handler struct{ *application.Service }

type ImportXMindResult = application.ImportXMindResult
type ImportProgress = application.ImportProgress
type ImportProgressFunc = application.ImportProgressFunc

func NewHandler(s *application.Service) *Handler { return &Handler{s} }
func (h *Handler) Register(rg *gin.RouterGroup) {
	rg.GET("/tree", h.getTree)
	rg.GET("/file", h.readFile)
	rg.POST("/file", h.createFile)
	rg.PUT("/file", h.writeFile)
	rg.PATCH("/move", h.moveEntry)
	rg.DELETE("/file", h.deleteFile)
	rg.POST("/import-xmind", h.importXMind)
	rg.GET("/export-xmind", h.exportXMind)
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

func (h *Handler) importXMind(c *gin.Context) {
	fileHeader, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing form file field 'file'"})
		return
	}

	src, err := fileHeader.Open()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to open uploaded xmind file"})
		return
	}
	defer src.Close()

	zipBytes, err := io.ReadAll(io.LimitReader(src, 128<<20)) // 128 MB cap
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to read uploaded xmind file"})
		return
	}

	res, err := h.ImportXMindBytes(fileHeader.Filename, zipBytes, c.PostForm("parent"))

	httpapi.Respond(c, http.StatusCreated, res, err)
}

func (h *Handler) exportXMind(c *gin.Context) {
	out, err := h.ExportXMind(c.Query("path"))
	if err != nil {
		httpapi.Respond(c, 0, nil, err)
		return
	}
	downloadName, zipBytes := out.Name, out.Data
	encodedName := url.PathEscape(downloadName)
	c.Header("Content-Type", "application/vnd.xmind.workbook")
	c.Header("Content-Disposition", "attachment; filename=\""+sanitizeASCII(downloadName)+"\"; filename*=UTF-8''"+encodedName)
	c.Data(http.StatusOK, "application/vnd.xmind.workbook", zipBytes)
}

func sanitizeASCII(name string) string {
	var b strings.Builder
	for _, r := range name {
		if r >= 0x20 && r <= 0x7e && r != '"' && r != '\\' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	res := b.String()
	if res == "" || res == ".xmind" {
		return "mindmap.xmind"
	}
	return res
}
