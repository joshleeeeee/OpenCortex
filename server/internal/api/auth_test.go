package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/config"
)

func doJSON(r *gin.Engine, method, path, token string, body any) *httptest.ResponseRecorder {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func TestSetupAuthAndVaultHotSwap(t *testing.T) {
	gin.SetMode(gin.TestMode)
	tmp := t.TempDir()
	cfgPath := filepath.Join(tmp, "config.json")
	vault1 := filepath.Join(tmp, "vault1")
	vault2 := filepath.Join(tmp, "vault2")

	rt, err := NewAppRuntime(config.Config{
		Port:       "8090",
		ConfigPath: cfgPath,
	})
	if err != nil {
		t.Fatalf("NewAppRuntime failed: %v", err)
	}
	defer rt.Close()

	r := NewRouterWithRuntime(rt)

	// 1. Uninitialized status & module returns 503.
	w := doJSON(r, http.MethodGet, "/api/system/status", "", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("status expected 200, got %d: %s", w.Code, w.Body.String())
	}
	var status SystemStatusPayload
	_ = json.Unmarshal(w.Body.Bytes(), &status)
	if status.Initialized {
		t.Fatalf("expected uninitialized")
	}

	w = doJSON(r, http.MethodGet, "/api/todos/lists", "", nil)
	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 before setup, got %d", w.Code)
	}

	// 2. Setup with vault1 and password.
	w = doJSON(r, http.MethodPost, "/api/system/setup", "", map[string]any{
		"vaultDir": vault1,
		"password": "secret-password-1",
	})
	if w.Code != http.StatusOK {
		t.Fatalf("setup expected 200, got %d: %s", w.Code, w.Body.String())
	}
	var setupResp struct {
		OK    bool   `json:"ok"`
		Token string `json:"token"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &setupResp)
	if !setupResp.OK || setupResp.Token == "" {
		t.Fatalf("setup did not return token: %s", w.Body.String())
	}

	// 3. Protected endpoint requires valid token.
	if w := doJSON(r, http.MethodGet, "/api/todos/lists", "", nil); w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", w.Code)
	}
	if w := doJSON(r, http.MethodGet, "/api/todos/lists", setupResp.Token, nil); w.Code != http.StatusOK {
		t.Fatalf("expected 200 with setup token, got %d: %s", w.Code, w.Body.String())
	}

	// 4. Second setup rejected with 409 Conflict.
	if w := doJSON(r, http.MethodPost, "/api/system/setup", "", map[string]any{"vaultDir": vault2}); w.Code != http.StatusConflict {
		t.Fatalf("expected 409 on re-setup, got %d", w.Code)
	}

	// 5. Wrong password fails login, correct password succeeds.
	if w := doJSON(r, http.MethodPost, "/api/auth/login", "", map[string]any{"password": "wrong"}); w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong password, got %d", w.Code)
	}
	w = doJSON(r, http.MethodPost, "/api/auth/login", "", map[string]any{"password": "secret-password-1", "remember": true})
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on correct login, got %d", w.Code)
	}
	var loginResp struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &loginResp)

	// 6. Changing password rotates session secret and invalidates old tokens.
	w = doJSON(r, http.MethodPost, "/api/auth/password", loginResp.Token, map[string]any{
		"currentPassword": "secret-password-1",
		"newPassword":     "new-password-2",
	})
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on password change, got %d: %s", w.Code, w.Body.String())
	}
	var pwdResp struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &pwdResp)

	if w := doJSON(r, http.MethodGet, "/api/todos/lists", loginResp.Token, nil); w.Code != http.StatusUnauthorized {
		t.Fatalf("expected old token invalidated (401), got %d", w.Code)
	}
	if w := doJSON(r, http.MethodGet, "/api/todos/lists", pwdResp.Token, nil); w.Code != http.StatusOK {
		t.Fatalf("expected new token valid (200), got %d", w.Code)
	}

	// 7. Hot-swap vault to vault2.
	w = doJSON(r, http.MethodPost, "/api/system/vault", pwdResp.Token, map[string]any{"vaultDir": vault2})
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on vault switch, got %d: %s", w.Code, w.Body.String())
	}
	if rt.Status().VaultDir != vault2 {
		t.Fatalf("expected active vault %s, got %s", vault2, rt.Status().VaultDir)
	}
}

func TestCompareSemver(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"v0.2.0", "0.1.0", 1},
		{"0.1.0", "v0.1.0", 0},
		{"0.1.9", "0.2.0", -1},
		{"v1.0.0-beta.1", "0.9.9", 1},
	}
	for _, tc := range cases {
		if got := compareSemver(tc.a, tc.b); got != tc.want {
			t.Errorf("compareSemver(%q, %q) = %d, want %d", tc.a, tc.b, got, tc.want)
		}
	}
}
