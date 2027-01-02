package application

import "testing"

type fakeRepo struct {
	Repository
	saved TodoItem
}

func (f *fakeRepo) InsertTodo(item *TodoItem) error { f.saved = *item; return nil }
func TestCreateTodoRules(t *testing.T) {
	repo := &fakeRepo{}
	s := New(repo)
	if _, err := s.CreateTodo(CreateTodoInput{Title: "  "}); err != ErrTitle {
		t.Fatal(err)
	}
	_, err := s.CreateTodo(CreateTodoInput{Title: " task ", Priority: 7, Status: 2, Subtasks: []TodoSubtask{{Title: " "}, {Title: " child "}}})
	v := repo.saved
	if err != nil || v.Title != "task" || v.Priority != 0 || v.Status != 1 || len(v.Subtasks) != 1 || v.Subtasks[0].Title != "child" || v.Subtasks[0].TodoID != v.ID {
		t.Fatalf("%+v %v", v, err)
	}
}
