package application

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"strings"
	"time"
)

var (
	ErrListMissing = errors.New("list not found")
	ErrTodoMissing = errors.New("todo not found")
	ErrName        = errors.New("list name is required")
	ErrTitle       = errors.New("title is required")
)

type Repository interface {
	SeedListsIfEmpty([]TodoList) error
	Lists(bool, int64) ([]TodoList, error)
	Todos(bool, int64) ([]TodoItem, error)
	Merge(SyncPushRequest) (SyncPushResponse, error)
	InsertList(*TodoList) error
	FindList(string) (TodoList, error)
	UpdateList(TodoList) error
	DeleteListAndMoveToInbox(string, int64) error
	InsertTodo(*TodoItem) error
	FindTodo(string) (TodoItem, error)
	UpdateTodo(*TodoItem) error
	DeleteTodo(string, int64) error
}

type Service struct{ repo Repository }

func New(repo Repository) *Service { return &Service{repo: repo} }
func nowMillis() int64 {
	return time.Now().UnixMilli()
}

func newID(prefix string) string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return prefix + "-" + hex.EncodeToString(b[:])
}

func (s *Service) ensureDefaultLists() error {
	now := nowMillis()
	return s.repo.SeedListsIfEmpty([]TodoList{
		{ID: "inbox", Name: "Inbox", Color: "#3b82f6", UpdatedAt: now},
		{ID: "personal", Name: "Personal", Color: "#10b981", SortOrder: 1, UpdatedAt: now},
		{ID: "work", Name: "Work", Color: "#f59e0b", SortOrder: 2, UpdatedAt: now},
	})
}

func (s *Service) Pull(since int64) (SyncPullResponse, error) {
	var out SyncPullResponse
	if err := s.ensureDefaultLists(); err != nil {
		return out, err
	}
	out.ServerTime = nowMillis()
	var err error
	out.Lists, err = s.repo.Lists(true, since)
	if err != nil {
		return out, err
	}
	out.Todos, err = s.repo.Todos(true, since)
	return out, err
}

func (s *Service) Lists() ([]TodoList, error) {
	if err := s.ensureDefaultLists(); err != nil {
		return nil, err
	}
	return s.repo.Lists(false, 0)
}

func (s *Service) Todos() ([]TodoItem, error) {
	if err := s.ensureDefaultLists(); err != nil {
		return nil, err
	}
	return s.repo.Todos(false, 0)
}

func (s *Service) Push(req SyncPushRequest) (SyncPushResponse, error) {
	var changes SyncPushRequest
	now := nowMillis()
	for _, l := range req.Lists {
		if strings.TrimSpace(l.ID) == "" || strings.TrimSpace(l.Name) == "" {
			continue
		}
		updated := l.UpdatedAt
		if updated <= 0 {
			updated = now
		}
		color := strings.TrimSpace(l.Color)
		if color == "" {
			color = "#3b82f6"
		}

		l.UpdatedAt = updated
		l.Color = color
		l.Name = strings.TrimSpace(l.Name)
		changes.Lists = append(changes.Lists, l)
	}
	for _, t := range req.Todos {
		if strings.TrimSpace(t.ID) == "" {
			continue
		}
		updated := t.UpdatedAt
		if updated <= 0 {
			updated = now
		}

		t.UpdatedAt = updated
		t.Title = strings.TrimSpace(t.Title)
		t.Subtasks = normalizeSubtasks(t.ID, t.Subtasks)
		changes.Todos = append(changes.Todos, t)
	}
	out, err := s.repo.Merge(changes)
	out.ServerTime = nowMillis()
	return out, err
}

func normalizeSubtasks(todoID string, subtasks []TodoSubtask) []TodoSubtask {
	if subtasks == nil {
		return nil
	}
	out := make([]TodoSubtask, 0, len(subtasks))
	for i, s := range subtasks {
		title := strings.TrimSpace(s.Title)
		if title == "" {
			continue
		}
		sid := strings.TrimSpace(s.ID)
		if sid == "" {
			sid = newID("sub")
		}
		order := s.SortOrder
		if order == 0 {
			order = i
		}
		out = append(out, TodoSubtask{
			ID:        sid,
			TodoID:    todoID,
			Title:     title,
			Completed: s.Completed,
			SortOrder: order,
		})
	}
	return out
}

type CreateListInput struct {
	Name  string `json:"name"`
	Color string `json:"color"`
}

type UpdateListInput struct {
	Name      *string `json:"name"`
	Color     *string `json:"color"`
	SortOrder *int    `json:"sortOrder"`
}

type CreateTodoInput struct {
	ListID   *string       `json:"listId"`
	Title    string        `json:"title"`
	Notes    string        `json:"notes"`
	Priority int           `json:"priority"`
	Status   int           `json:"status"`
	DueAt    *int64        `json:"dueAt"`
	StartAt  *int64        `json:"startAt"`
	EndAt    *int64        `json:"endAt"`
	RRule    *string       `json:"rrule"`
	RemindAt *int64        `json:"remindAt"`
	Subtasks []TodoSubtask `json:"subtasks"`
}

type UpdateTodoInput struct {
	ListID       *string       `json:"listId"`
	ClearList    bool          `json:"clearList"`
	Title        *string       `json:"title"`
	Notes        *string       `json:"notes"`
	Priority     *int          `json:"priority"`
	Status       *int          `json:"status"`
	DueAt        *int64        `json:"dueAt"`
	ClearDueAt   bool          `json:"clearDueAt"`
	StartAt      *int64        `json:"startAt"`
	ClearStartAt bool          `json:"clearStartAt"`
	EndAt        *int64        `json:"endAt"`
	ClearEndAt   bool          `json:"clearEndAt"`
	RRule        *string       `json:"rrule"`
	ClearRRule   bool          `json:"clearRRule"`
	RemindAt     *int64        `json:"remindAt"`
	ClearRemind  bool          `json:"clearRemind"`
	Subtasks     []TodoSubtask `json:"subtasks"`
}

func (s *Service) CreateList(body CreateListInput) (TodoList, error) {
	name := strings.TrimSpace(body.Name)
	if name == "" {
		return TodoList{}, ErrName
	}
	color := strings.TrimSpace(body.Color)
	if color == "" {
		color = "#3b82f6"
	}
	item := TodoList{
		ID:        newID("list"),
		Name:      name,
		Color:     color,
		UpdatedAt: nowMillis(),
	}

	err := s.repo.InsertList(&item)
	return item, err
}

func (s *Service) UpdateList(id string, body UpdateListInput) (TodoList, error) {
	cur, err := s.repo.FindList(id)
	if err != nil {
		return cur, err
	}
	if body.Name != nil && strings.TrimSpace(*body.Name) != "" {
		cur.Name = strings.TrimSpace(*body.Name)
	}
	if body.Color != nil && strings.TrimSpace(*body.Color) != "" {
		cur.Color = strings.TrimSpace(*body.Color)
	}
	if body.SortOrder != nil {
		cur.SortOrder = *body.SortOrder
	}
	cur.UpdatedAt = nowMillis()

	return cur, s.repo.UpdateList(cur)
}

func (s *Service) DeleteList(id string) error {
	return s.repo.DeleteListAndMoveToInbox(id, nowMillis())
}

func (s *Service) CreateTodo(body CreateTodoInput) (TodoItem, error) {
	title := strings.TrimSpace(body.Title)
	if title == "" {
		return TodoItem{}, ErrTitle
	}
	prio := body.Priority
	if prio < 0 || prio > 3 {
		prio = 0
	}
	status := 0
	if body.Status != 0 {
		status = 1
	}
	item := TodoItem{
		ID:        newID("todo"),
		ListID:    body.ListID,
		Title:     title,
		Notes:     body.Notes,
		Priority:  prio,
		Status:    status,
		DueAt:     body.DueAt,
		StartAt:   body.StartAt,
		EndAt:     body.EndAt,
		RRule:     body.RRule,
		RemindAt:  body.RemindAt,
		UpdatedAt: nowMillis(),
		Subtasks:  []TodoSubtask{},
	}

	if body.Subtasks != nil {
		item.Subtasks = normalizeSubtasks(item.ID, body.Subtasks)
	}
	err := s.repo.InsertTodo(&item)
	return item, err
}

func (s *Service) UpdateTodo(id string, body UpdateTodoInput) (TodoItem, error) {
	cur, err := s.repo.FindTodo(id)
	if err != nil {
		return cur, err
	}
	if body.ClearList {
		cur.ListID = nil
	} else if body.ListID != nil {
		cur.ListID = body.ListID
	}
	if body.Title != nil && strings.TrimSpace(*body.Title) != "" {
		cur.Title = strings.TrimSpace(*body.Title)
	}
	if body.Notes != nil {
		cur.Notes = *body.Notes
	}
	if body.Priority != nil && *body.Priority >= 0 && *body.Priority <= 3 {
		cur.Priority = *body.Priority
	}
	if body.Status != nil {
		if *body.Status != 0 {
			cur.Status = 1
		} else {
			cur.Status = 0
		}
	}
	if body.ClearDueAt {
		cur.DueAt = nil
	} else if body.DueAt != nil {
		cur.DueAt = body.DueAt
	}
	if body.ClearStartAt {
		cur.StartAt = nil
	} else if body.StartAt != nil {
		cur.StartAt = body.StartAt
	}
	if body.ClearEndAt {
		cur.EndAt = nil
	} else if body.EndAt != nil {
		cur.EndAt = body.EndAt
	}
	if body.ClearRRule {
		cur.RRule = nil
	} else if body.RRule != nil {
		cur.RRule = body.RRule
	}
	if body.ClearRemind {
		cur.RemindAt = nil
	} else if body.RemindAt != nil {
		cur.RemindAt = body.RemindAt
	}
	cur.UpdatedAt = nowMillis()

	cur.Subtasks = normalizeSubtasks(id, body.Subtasks)
	err = s.repo.UpdateTodo(&cur)
	return cur, err
}

func (s *Service) DeleteTodo(id string) error { return s.repo.DeleteTodo(id, nowMillis()) }
