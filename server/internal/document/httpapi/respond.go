package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/document"
)

func Respond(c *gin.Context, status int, data any, err error) {
	if err != nil {
		switch err.(type) {
		case document.Invalid:
			status = http.StatusBadRequest
		case document.Missing:
			status = http.StatusNotFound
		case document.Conflict:
			status = http.StatusConflict
		default:
			status = http.StatusInternalServerError
		}
		data = gin.H{"error": err.Error()}
	}
	c.JSON(status, data)
}
