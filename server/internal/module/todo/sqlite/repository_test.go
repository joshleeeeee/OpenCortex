package sqlite

import (
	"path/filepath"
	"testing"

	"github.com/opencortex-dev/opencortex/server/internal/module/todo/application"
	"github.com/opencortex-dev/opencortex/server/internal/storage"
)

func TestDeleteListAtomic(t *testing.T) {
	db, err := storage.OpenSQLite(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	s := application.New(New(db))
	list, err := s.CreateList(application.CreateListInput{Name: "test"})
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.CreateTodo(application.CreateTodoInput{Title: "a", ListID: &list.ID})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("CREATE TRIGGER fail_move BEFORE UPDATE OF list_id ON todos BEGIN SELECT RAISE(ABORT,'failed'); END"); err != nil {
		t.Fatal(err)
	}
	if err = s.DeleteList(list.ID); err == nil {
		t.Fatal("expected rollback")
	}
	if _, err = New(db).FindList(list.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("DROP TRIGGER fail_move"); err != nil {
		t.Fatal(err)
	}
	if err = s.DeleteList(list.ID); err != nil {
		t.Fatal(err)
	}
	items, err := s.Todos()
	if err != nil || len(items) != 1 || items[0].ListID != nil {
		t.Fatalf("%+v %v", items, err)
	}
}

func TestStaleSyncCannotReplaceSubtasks(t *testing.T) {
	db, err := storage.OpenSQLite(filepath.Join(t.TempDir(), "sync.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	s := application.New(New(db))
	item := TodoItem{ID: "task", Title: "current", UpdatedAt: 10, Subtasks: []TodoSubtask{{Title: "keep"}}}
	push := func(want int) {
		t.Helper()
		out, err := s.Push(SyncPushRequest{Todos: []TodoItem{item}})
		if err != nil || out.AcceptedTodos != want {
			t.Fatalf("push: %+v %v", out, err)
		}
	}
	push(1)
	item.UpdatedAt = 9
	item.Subtasks = []TodoSubtask{}
	push(0)
	items, err := s.Todos()
	if err != nil || len(items) != 1 || len(items[0].Subtasks) != 1 {
		t.Fatalf("lost subtasks: %+v %v", items, err)
	}
	item.UpdatedAt = 11
	push(1)
	items, err = s.Todos()
	if err != nil || len(items) != 1 || len(items[0].Subtasks) != 0 {
		t.Fatalf("failed to clear subtasks: %+v %v", items, err)
	}
}
