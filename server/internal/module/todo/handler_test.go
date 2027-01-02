package todo

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"sync"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/storage"
)

func TestConcurrentTodoWrites(t *testing.T) {
	r := setupTestRouter(t)
	const count = 24
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range count {
		wg.Add(1)
		go func() {
			defer wg.Done()
			body := fmt.Sprintf(`{"title":"parallel-%d","subtasks":[{"title":"child"}]}`, i)
			req := httptest.NewRequest(http.MethodPost, "/api/todos", bytes.NewBufferString(body))
			req.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			<-start
			r.ServeHTTP(w, req)
			if w.Code != http.StatusCreated {
				t.Errorf("create %d: HTTP %d %s", i, w.Code, w.Body)
			}
		}()
	}
	close(start)
	wg.Wait()
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/todos", nil))
	var result struct {
		Todos []TodoItem `json:"todos"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || len(result.Todos) != count {
		t.Fatalf("got %d tasks, want %d: %v", len(result.Todos), count, err)
	}
	for _, item := range result.Todos {
		if len(item.Subtasks) != 1 || item.Subtasks[0].TodoID != item.ID {
			t.Fatalf("invalid subtask for %s", item.ID)
		}
	}
}

func setupTestRouter(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	dbPath := filepath.Join(t.TempDir(), "vault.db")
	db, err := storage.OpenSQLite(dbPath)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	r := gin.New()
	NewSQLiteHandler(db).Register(r.Group("/api/todos"))
	return r
}

func TestTodoCRUDAndSync(t *testing.T) {
	r := setupTestRouter(t)

	// 1. Default lists auto-seeded
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/todos/lists", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("listLists status=%d body=%s", w.Code, w.Body.String())
	}
	var listResp struct {
		Lists []TodoList `json:"lists"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &listResp); err != nil {
		t.Fatalf("decode lists: %v", err)
	}
	if len(listResp.Lists) != 3 {
		t.Fatalf("expected 3 default lists, got %d", len(listResp.Lists))
	}

	// 2. Create todo with subtasks
	listID := listResp.Lists[0].ID
	dueAt := int64(1797740000000)
	createBody, _ := json.Marshal(map[string]any{
		"listId":   listID,
		"title":    "Ship Phase 3",
		"priority": 3,
		"dueAt":    dueAt,
		"subtasks": []map[string]any{
			{"title": "Backend API", "completed": true},
			{"title": "Calendar UI", "completed": false},
		},
	})
	w = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/todos", bytes.NewReader(createBody))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)
	if w.Code != http.StatusCreated {
		t.Fatalf("createTodo status=%d body=%s", w.Code, w.Body.String())
	}
	var created TodoItem
	if err := json.Unmarshal(w.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode created todo: %v", err)
	}
	if len(created.Subtasks) != 2 || !created.Subtasks[0].Completed {
		t.Fatalf("unexpected subtasks: %+v", created.Subtasks)
	}

	// 3. Update status
	updBody, _ := json.Marshal(map[string]any{"status": 1, "priority": 2})
	w = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPut, "/api/todos/"+created.ID, bytes.NewReader(updBody))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("updateTodo status=%d body=%s", w.Code, w.Body.String())
	}
	var updated TodoItem
	_ = json.Unmarshal(w.Body.Bytes(), &updated)
	if updated.Status != 1 || updated.Priority != 2 || len(updated.Subtasks) != 2 {
		t.Fatalf("unexpected updated todo: %+v", updated)
	}

	// 4. Incremental sync push (stale write ignored, newer write accepted)
	pushBody, _ := json.Marshal(SyncPushRequest{
		Todos: []TodoItem{
			{ID: created.ID, Title: "Stale Title", UpdatedAt: updated.UpdatedAt - 1000},
			{ID: "todo-sync-new", Title: "From Mobile", Priority: 1, UpdatedAt: updated.UpdatedAt + 5000},
		},
	})
	w = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/todos/sync", bytes.NewReader(pushBody))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("pushSync status=%d body=%s", w.Code, w.Body.String())
	}
	var pushResp SyncPushResponse
	_ = json.Unmarshal(w.Body.Bytes(), &pushResp)
	if pushResp.AcceptedTodos != 1 {
		t.Fatalf("expected 1 accepted todo (stale skipped), got %d", pushResp.AcceptedTodos)
	}

	// 5. Incremental pull since updated.UpdatedAt returns only newer item
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/todos/sync?since="+strconv.FormatInt(updated.UpdatedAt, 10), nil))
	if w.Code != http.StatusOK {
		t.Fatalf("pullSync status=%d body=%s", w.Code, w.Body.String())
	}
	var pullResp SyncPullResponse
	_ = json.Unmarshal(w.Body.Bytes(), &pullResp)
	if len(pullResp.Todos) != 1 || pullResp.Todos[0].ID != "todo-sync-new" {
		t.Fatalf("unexpected pull todos: %+v", pullResp.Todos)
	}

	// 6. Soft delete
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodDelete, "/api/todos/"+created.ID, nil))
	if w.Code != http.StatusOK {
		t.Fatalf("deleteTodo status=%d body=%s", w.Code, w.Body.String())
	}
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/todos", nil))
	var listTodosResp struct {
		Todos []TodoItem `json:"todos"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &listTodosResp)
	if len(listTodosResp.Todos) != 1 || listTodosResp.Todos[0].ID != "todo-sync-new" {
		t.Fatalf("expected only mobile todo active after delete, got %+v", listTodosResp.Todos)
	}
}
