package api

import (
	"crypto/subtle"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// CORSMiddleware allows cross-origin requests from local dev servers and Capacitor WebViews.
func CORSMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Access-Control-Allow-Origin", "*")
		c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		c.Header("Access-Control-Allow-Headers", "Authorization, Content-Type, Range")
		c.Header("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length")

		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

// BearerAuthMiddleware enforces Bearer token authentication on protected API routes
// when a static token is configured.
func BearerAuthMiddleware(token string) gin.HandlerFunc {
	return DynamicAuthMiddleware(
		func() bool { return token != "" },
		func(provided string) bool {
			return subtle.ConstantTimeCompare([]byte(provided), []byte(token)) == 1
		},
	)
}

// DynamicAuthMiddleware enforces authentication using runtime callbacks so password changes
// and session secret rotations take effect immediately without restarting the server.
func DynamicAuthMiddleware(isAuthEnabled func() bool, validate func(token string) bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		// Always allow public bootstrap/auth endpoints.
		path := c.Request.URL.Path
		method := c.Request.Method
		if path == "/api/health" ||
			path == "/api/system/status" ||
			(path == "/api/system/setup" && method == http.MethodPost) ||
			(path == "/api/auth/login" && method == http.MethodPost) {
			c.Next()
			return
		}

		if !isAuthEnabled() {
			c.Next()
			return
		}

		provided := ""
		authHeader := c.GetHeader("Authorization")
		if strings.HasPrefix(authHeader, "Bearer ") {
			provided = strings.TrimPrefix(authHeader, "Bearer ")
		} else if method == http.MethodGet &&
			(strings.HasPrefix(path, "/api/assets/") ||
				path == "/api/mindmaps/export-xmind" ||
				path == "/api/system/vault/export") {
			// Allow ?token= specifically for media tags and browser downloads.
			provided = c.Query("token")
		}

		if provided == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
			return
		}

		if !validate(provided) {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid or expired token"})
			return
		}
		c.Next()
	}
}
