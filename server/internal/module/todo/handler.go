package todo

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/module/todo/application"
)

type Handler struct{ service *application.Service }

func NewHandler(service *application.Service) *Handler { return &Handler{service} }
func respond(c *gin.Context, status int, data any, err error) {
	if err != nil {
		switch {
		case errors.Is(err, application.ErrListMissing), errors.Is(err, application.ErrTodoMissing):
			status = http.StatusNotFound
		case errors.Is(err, application.ErrName), errors.Is(err, application.ErrTitle):
			status = http.StatusBadRequest
		default:
			status = http.StatusInternalServerError
		}
		data = gin.H{"error": err.Error()}
	}
	c.JSON(status, data)
}

func (h *Handler) Register(rg *gin.RouterGroup) {
	rg.GET("/sync", h.pullSync)
	rg.POST("/sync", h.pushSync)

	rg.GET("/lists", h.listLists)
	rg.POST("/lists", h.createList)
	rg.PUT("/lists/:id", h.updateList)
	rg.DELETE("/lists/:id", h.deleteList)

	rg.GET("", h.listTodos)
	rg.POST("", h.createTodo)
	rg.PUT("/:id", h.updateTodo)
	rg.DELETE("/:id", h.deleteTodo)
}

func (h *Handler) pullSync(c *gin.Context) {
	since := int64(0)
	if raw := strings.TrimSpace(c.Query("since")); raw != "" {
		v, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || v < 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid since parameter"})
			return
		}
		since = v
	}

	out, err := h.service.Pull(since)
	respond(c, http.StatusOK, out, err)
}

func (h *Handler) pushSync(c *gin.Context) {
	var req SyncPushRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	out, err := h.service.Push(req)
	respond(c, http.StatusOK, out, err)
}

func (h *Handler) listLists(c *gin.Context) {
	items, err := h.service.Lists()
	respond(c, http.StatusOK, gin.H{"lists": items}, err)
}

func (h *Handler) deleteList(c *gin.Context) {
	err := h.service.DeleteList(strings.TrimSpace(c.Param("id")))
	respond(c, http.StatusOK, gin.H{"ok": true}, err)
}

func (h *Handler) createList(c *gin.Context) {
	var body application.CreateListInput
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	out, err := h.service.CreateList(body)
	respond(c, http.StatusCreated, out, err)
}

func (h *Handler) updateList(c *gin.Context) {
	var body application.UpdateListInput
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	out, err := h.service.UpdateList(strings.TrimSpace(c.Param("id")), body)
	respond(c, http.StatusOK, out, err)
}

func (h *Handler) listTodos(c *gin.Context) {
	items, err := h.service.Todos()
	respond(c, http.StatusOK, gin.H{"todos": items}, err)
}

func (h *Handler) deleteTodo(c *gin.Context) {
	err := h.service.DeleteTodo(strings.TrimSpace(c.Param("id")))
	respond(c, http.StatusOK, gin.H{"ok": true}, err)
}

func (h *Handler) createTodo(c *gin.Context) {
	var body application.CreateTodoInput
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	out, err := h.service.CreateTodo(body)
	respond(c, http.StatusCreated, out, err)
}

func (h *Handler) updateTodo(c *gin.Context) {
	var body application.UpdateTodoInput
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	out, err := h.service.UpdateTodo(strings.TrimSpace(c.Param("id")), body)
	respond(c, http.StatusOK, out, err)
}
