package notes_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/module/notes"
	notecore "github.com/opencortex-dev/opencortex/server/internal/module/notes/application"
	"github.com/opencortex-dev/opencortex/server/internal/storage"
)

func setupTestNotesRouter(t *testing.T) (*gin.Engine, string) {
	t.Helper()
	gin.SetMode(gin.TestMode)

	vaultDir := t.TempDir()
	if err := storage.InitVaultDirs(vaultDir); err != nil {
		t.Fatalf("InitVaultDirs: %v", err)
	}
	if err := notes.EnsureWelcomeNote(vaultDir); err != nil {
		t.Fatalf("EnsureWelcomeNote: %v", err)
	}

	db, err := storage.OpenSQLite(filepath.Join(vaultDir, "data", "vault.db"))
	if err != nil {
		t.Fatalf("OpenSQLite: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	r := gin.New()
	h := notes.NewHandler(notecore.New(vaultDir, storage.Files{}, notes.NewIndex(db)))
	if err := h.SyncIndex(); err != nil {
		t.Fatalf("SyncIndex: %v", err)
	}
	h.Register(r.Group("/api/notes"))
	return r, vaultDir
}

func doJSON(r *gin.Engine, method, target string, body any) *httptest.ResponseRecorder {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, target, &buf)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func TestNotesCRUDMoveAndSearch(t *testing.T) {
	r, _ := setupTestNotesRouter(t)

	// 1. Tree includes Welcome.md
	w := doJSON(r, http.MethodGet, "/api/notes/tree?sort=name", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("GET /tree status=%d body=%s", w.Code, w.Body.String())
	}
	var treeResp struct {
		Items []notes.TreeNode `json:"items"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &treeResp); err != nil {
		t.Fatalf("unmarshal tree: %v", err)
	}
	if len(treeResp.Items) != 1 || treeResp.Items[0].Path != "Welcome.md" {
		t.Fatalf("unexpected tree items: %+v", treeResp.Items)
	}

	// 2. Path traversal blocked
	badPaths := []string{"../secret.md", "/etc/passwd", "a/../../b.md", "C:/Windows/win.ini"}
	for _, bp := range badPaths {
		w = doJSON(r, http.MethodGet, "/api/notes/file?path="+url.QueryEscape(bp), nil)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for traversal %q, got %d (%s)", bp, w.Code, w.Body.String())
		}
	}

	// 3. Create folder and note
	w = doJSON(r, http.MethodPost, "/api/notes/file", map[string]any{
		"path": "projects",
		"type": "folder",
	})
	if w.Code != http.StatusCreated {
		t.Fatalf("POST folder status=%d body=%s", w.Code, w.Body.String())
	}

	w = doJSON(r, http.MethodPost, "/api/notes/file", map[string]any{
		"path":    "projects/design",
		"type":    "file",
		"content": "# 系统架构\n\nline two\n这里记录了 OpenCortex 的无损图片方案。\n",
	})
	if w.Code != http.StatusCreated {
		t.Fatalf("POST file status=%d body=%s", w.Code, w.Body.String())
	}

	// 4. Search English (FTS5)
	w = doJSON(r, http.MethodGet, "/api/notes/search?q=OpenCortex", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("GET search EN status=%d body=%s", w.Code, w.Body.String())
	}
	var searchResp struct {
		Results []notes.SearchResult `json:"results"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &searchResp); err != nil {
		t.Fatalf("unmarshal search EN: %v", err)
	}
	if len(searchResp.Results) < 2 {
		t.Fatalf("expected >=2 hits for OpenCortex, got %+v", searchResp.Results)
	}

	// 5. Search Chinese (CJK LIKE fallback) with exact line number
	w = doJSON(r, http.MethodGet, "/api/notes/search?q="+url.QueryEscape("无损图片"), nil)
	if w.Code != http.StatusOK {
		t.Fatalf("GET search ZH status=%d body=%s", w.Code, w.Body.String())
	}
	searchResp.Results = nil
	if err := json.Unmarshal(w.Body.Bytes(), &searchResp); err != nil {
		t.Fatalf("unmarshal search ZH: %v", err)
	}
	found := false
	for _, hit := range searchResp.Results {
		if hit.Path == "projects/design.md" {
			found = true
			if hit.Line != 4 {
				t.Fatalf("expected line 4 for projects/design.md, got %d (snippet=%q)", hit.Line, hit.Snippet)
			}
		}
	}
	if !found {
		t.Fatalf("expected projects/design.md in Chinese search results, got %+v", searchResp.Results)
	}

	// 6. Update note
	w = doJSON(r, http.MethodPut, "/api/notes/file", map[string]any{
		"path":    "projects/design.md",
		"content": "# 系统架构\n\nupdated content alpha\n",
	})
	if w.Code != http.StatusOK {
		t.Fatalf("PUT file status=%d body=%s", w.Code, w.Body.String())
	}

	// 7. Read back updated note
	w = doJSON(r, http.MethodGet, "/api/notes/file?path="+url.QueryEscape("projects/design.md"), nil)
	if w.Code != http.StatusOK {
		t.Fatalf("GET file status=%d body=%s", w.Code, w.Body.String())
	}
	var readResp struct {
		Content string `json:"content"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &readResp)
	if readResp.Content != "# 系统架构\n\nupdated content alpha\n" {
		t.Fatalf("unexpected note content: %q", readResp.Content)
	}

	// 8. Move folder (must reindex children)
	w = doJSON(r, http.MethodPatch, "/api/notes/move", map[string]any{
		"from": "projects",
		"to":   "archive",
	})
	if w.Code != http.StatusOK {
		t.Fatalf("PATCH move folder status=%d body=%s", w.Code, w.Body.String())
	}

	w = doJSON(r, http.MethodGet, "/api/notes/search?q=alpha", nil)
	searchResp.Results = nil
	_ = json.Unmarshal(w.Body.Bytes(), &searchResp)
	if len(searchResp.Results) != 1 || searchResp.Results[0].Path != "archive/design.md" {
		t.Fatalf("expected reindexed archive/design.md, got %+v", searchResp.Results)
	}

	// 9. Prevent moving folder into itself
	w = doJSON(r, http.MethodPatch, "/api/notes/move", map[string]any{
		"from": "archive",
		"to":   "archive/sub",
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when moving folder into itself, got %d", w.Code)
	}

	// 10. Delete folder and verify index cleanup
	w = doJSON(r, http.MethodDelete, "/api/notes/file?path=archive", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("DELETE folder status=%d body=%s", w.Code, w.Body.String())
	}

	w = doJSON(r, http.MethodGet, "/api/notes/search?q=alpha", nil)
	searchResp.Results = nil
	_ = json.Unmarshal(w.Body.Bytes(), &searchResp)
	if len(searchResp.Results) != 0 {
		t.Fatalf("expected 0 hits after delete, got %+v", searchResp.Results)
	}
}

func TestNotesReindex(t *testing.T) {
	r, vaultDir := setupTestNotesRouter(t)

	// Write a note directly to disk outside the API.
	extPath := filepath.Join(vaultDir, "notes", "external.md")
	if err := os.WriteFile(extPath, []byte("# External\n\nunique_reindex_token\n"), 0o644); err != nil {
		t.Fatalf("WriteFile external.md: %v", err)
	}

	// Not indexed yet.
	w := doJSON(r, http.MethodGet, "/api/notes/search?q=unique_reindex_token", nil)
	var searchResp struct {
		Results []notes.SearchResult `json:"results"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &searchResp)
	if len(searchResp.Results) != 0 {
		t.Fatalf("expected 0 hits before reindex, got %+v", searchResp.Results)
	}

	// Rebuild index.
	w = doJSON(r, http.MethodPost, "/api/notes/reindex", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("POST /reindex status=%d body=%s", w.Code, w.Body.String())
	}
	var reindexResp struct {
		OK      bool `json:"ok"`
		Indexed int  `json:"indexed"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &reindexResp); err != nil {
		t.Fatalf("unmarshal reindex: %v", err)
	}
	if !reindexResp.OK || reindexResp.Indexed != 2 {
		t.Fatalf("unexpected reindex response: %+v", reindexResp)
	}

	// Now search finds external.md.
	w = doJSON(r, http.MethodGet, "/api/notes/search?q=unique_reindex_token", nil)
	searchResp.Results = nil
	_ = json.Unmarshal(w.Body.Bytes(), &searchResp)
	if len(searchResp.Results) != 1 || searchResp.Results[0].Path != "external.md" {
		t.Fatalf("expected external.md after reindex, got %+v", searchResp.Results)
	}
}
