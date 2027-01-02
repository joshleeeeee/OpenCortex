package application

// TodoList represents a user-defined list/category backed by todo_lists.
type TodoList struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	SortOrder int    `json:"sortOrder"`
	UpdatedAt int64  `json:"updatedAt"`
	DeletedAt *int64 `json:"deletedAt,omitempty"`
}

// TodoSubtask represents a checklist item under a todo backed by todo_subtasks.
type TodoSubtask struct {
	ID        string `json:"id"`
	TodoID    string `json:"todoId"`
	Title     string `json:"title"`
	Completed bool   `json:"completed"`
	SortOrder int    `json:"sortOrder"`
}

// TodoItem represents a task or scheduled calendar event backed by todos.
type TodoItem struct {
	ID        string        `json:"id"`
	ListID    *string       `json:"listId,omitempty"`
	Title     string        `json:"title"`
	Notes     string        `json:"notes"`
	Priority  int           `json:"priority"` // 0=none, 1=low, 2=medium, 3=high
	Status    int           `json:"status"`   // 0=open, 1=completed
	DueAt     *int64        `json:"dueAt,omitempty"`
	StartAt   *int64        `json:"startAt,omitempty"`
	EndAt     *int64        `json:"endAt,omitempty"`
	RRule     *string       `json:"rrule,omitempty"`
	RemindAt  *int64        `json:"remindAt,omitempty"`
	UpdatedAt int64         `json:"updatedAt"`
	DeletedAt *int64        `json:"deletedAt,omitempty"`
	Subtasks  []TodoSubtask `json:"subtasks"`
}

// SyncPullResponse is returned by GET /api/todos/sync?since=<ms>.
type SyncPullResponse struct {
	ServerTime int64      `json:"serverTime"`
	Lists      []TodoList `json:"lists"`
	Todos      []TodoItem `json:"todos"`
}

// SyncPushRequest is accepted by POST /api/todos/sync.
type SyncPushRequest struct {
	Lists []TodoList `json:"lists"`
	Todos []TodoItem `json:"todos"`
}

// SyncPushResponse summarizes accepted changes after last-write-wins merge.
type SyncPushResponse struct {
	ServerTime    int64 `json:"serverTime"`
	AcceptedLists int   `json:"acceptedLists"`
	AcceptedTodos int   `json:"acceptedTodos"`
}
