package todo

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// Handler serves calendar and TODO CRUD + incremental sync backed by SQLite.
type Handler struct {
	db *sql.DB
}

func NewHandler(db *sql.DB) *Handler {
	return &Handler{db: db}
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

func nowMillis() int64 {
	return time.Now().UnixMilli()
}

func newID(prefix string) string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return prefix + "-" + hex.EncodeToString(b[:])
}

func nullInt64Ptr(ns sql.NullInt64) *int64 {
	if !ns.Valid {
		return nil
	}
	v := ns.Int64
	return &v
}

func nullStringPtr(ns sql.NullString) *string {
	if !ns.Valid {
		return nil
	}
	v := ns.String
	return &v
}

func toNullInt64(p *int64) sql.NullInt64 {
	if p == nil {
		return sql.NullInt64{}
	}
	return sql.NullInt64{Int64: *p, Valid: true}
}

func toNullString(p *string) sql.NullString {
	if p == nil || strings.TrimSpace(*p) == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: strings.TrimSpace(*p), Valid: true}
}

func (h *Handler) ensureDefaultLists() error {
	var count int
	if err := h.db.QueryRow(`SELECT COUNT(1) FROM todo_lists`).Scan(&count); err != nil {
		return err
	}
	if count > 0 {
		return nil
	}
	now := nowMillis()
	defaults := []struct {
		id    string
		name  string
		color string
		order int
	}{
		{id: "inbox", name: "Inbox", color: "#3b82f6", order: 0},
		{id: "personal", name: "Personal", color: "#10b981", order: 1},
		{id: "work", name: "Work", color: "#f59e0b", order: 2},
	}
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	stmt, err := tx.Prepare(`INSERT OR IGNORE INTO todo_lists (id, name, color, sort_order, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, d := range defaults {
		if _, err := stmt.Exec(d.id, d.name, d.color, d.order, now); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (h *Handler) fetchSubtasksByTodo(todoIDs []string) (map[string][]TodoSubtask, error) {
	result := make(map[string][]TodoSubtask, len(todoIDs))
	if len(todoIDs) == 0 {
		return result, nil
	}
	placeholders := make([]string, len(todoIDs))
	args := make([]any, len(todoIDs))
	for i, id := range todoIDs {
		placeholders[i] = "?"
		args[i] = id
	}
	q := `SELECT id, todo_id, title, completed, sort_order FROM todo_subtasks WHERE todo_id IN (` +
		strings.Join(placeholders, ",") + `) ORDER BY sort_order ASC, id ASC`
	rows, err := h.db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var s TodoSubtask
		var completed int
		if err := rows.Scan(&s.ID, &s.TodoID, &s.Title, &completed, &s.SortOrder); err != nil {
			return nil, err
		}
		s.Completed = completed != 0
		result[s.TodoID] = append(result[s.TodoID], s)
	}
	return result, rows.Err()
}

func (h *Handler) queryLists(includeDeleted bool, since int64) ([]TodoList, error) {
	var (
		rows *sql.Rows
		err  error
	)
	if includeDeleted {
		rows, err = h.db.Query(`
			SELECT id, name, color, sort_order, updated_at, deleted_at
			FROM todo_lists
			WHERE updated_at > ?
			ORDER BY sort_order ASC, updated_at ASC
		`, since)
	} else {
		rows, err = h.db.Query(`
			SELECT id, name, color, sort_order, updated_at, deleted_at
			FROM todo_lists
			WHERE deleted_at IS NULL
			ORDER BY sort_order ASC, updated_at ASC
		`)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	lists := make([]TodoList, 0)
	for rows.Next() {
		var l TodoList
		var deleted sql.NullInt64
		if err := rows.Scan(&l.ID, &l.Name, &l.Color, &l.SortOrder, &l.UpdatedAt, &deleted); err != nil {
			return nil, err
		}
		l.DeletedAt = nullInt64Ptr(deleted)
		lists = append(lists, l)
	}
	return lists, rows.Err()
}

func (h *Handler) queryTodos(includeDeleted bool, since int64) ([]TodoItem, error) {
	var (
		rows *sql.Rows
		err  error
	)
	if includeDeleted {
		rows, err = h.db.Query(`
			SELECT id, list_id, title, notes, priority, status, due_at, start_at, end_at, rrule, remind_at, updated_at, deleted_at
			FROM todos
			WHERE updated_at > ?
			ORDER BY status ASC, priority DESC, due_at IS NULL ASC, due_at ASC, updated_at DESC
		`, since)
	} else {
		rows, err = h.db.Query(`
			SELECT id, list_id, title, notes, priority, status, due_at, start_at, end_at, rrule, remind_at, updated_at, deleted_at
			FROM todos
			WHERE deleted_at IS NULL
			ORDER BY status ASC, priority DESC, due_at IS NULL ASC, due_at ASC, updated_at DESC
		`)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	todos := make([]TodoItem, 0)
	ids := make([]string, 0)
	for rows.Next() {
		var t TodoItem
		var (
			listID   sql.NullString
			dueAt    sql.NullInt64
			startAt  sql.NullInt64
			endAt    sql.NullInt64
			rrule    sql.NullString
			remindAt sql.NullInt64
			deleted  sql.NullInt64
		)
		if err := rows.Scan(
			&t.ID, &listID, &t.Title, &t.Notes, &t.Priority, &t.Status,
			&dueAt, &startAt, &endAt, &rrule, &remindAt, &t.UpdatedAt, &deleted,
		); err != nil {
			return nil, err
		}
		t.ListID = nullStringPtr(listID)
		t.DueAt = nullInt64Ptr(dueAt)
		t.StartAt = nullInt64Ptr(startAt)
		t.EndAt = nullInt64Ptr(endAt)
		t.RRule = nullStringPtr(rrule)
		t.RemindAt = nullInt64Ptr(remindAt)
		t.DeletedAt = nullInt64Ptr(deleted)
		t.Subtasks = []TodoSubtask{}
		todos = append(todos, t)
		ids = append(ids, t.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	subMap, err := h.fetchSubtasksByTodo(ids)
	if err != nil {
		return nil, err
	}
	for i := range todos {
		if subs, ok := subMap[todos[i].ID]; ok {
			todos[i].Subtasks = subs
		}
	}
	return todos, nil
}

func replaceSubtasksTx(tx *sql.Tx, todoID string, subtasks []TodoSubtask) ([]TodoSubtask, error) {
	if _, err := tx.Exec(`DELETE FROM todo_subtasks WHERE todo_id = ?`, todoID); err != nil {
		return nil, err
	}
	out := make([]TodoSubtask, 0, len(subtasks))
	if len(subtasks) == 0 {
		return out, nil
	}
	stmt, err := tx.Prepare(`INSERT INTO todo_subtasks (id, todo_id, title, completed, sort_order) VALUES (?, ?, ?, ?, ?)`)
	if err != nil {
		return nil, err
	}
	defer stmt.Close()
	for i, s := range subtasks {
		title := strings.TrimSpace(s.Title)
		if title == "" {
			continue
		}
		sid := strings.TrimSpace(s.ID)
		if sid == "" {
			sid = newID("sub")
		}
		completedInt := 0
		if s.Completed {
			completedInt = 1
		}
		order := s.SortOrder
		if order == 0 {
			order = i
		}
		if _, err := stmt.Exec(sid, todoID, title, completedInt, order); err != nil {
			return nil, err
		}
		out = append(out, TodoSubtask{
			ID:        sid,
			TodoID:    todoID,
			Title:     title,
			Completed: s.Completed,
			SortOrder: order,
		})
	}
	return out, nil
}

func (h *Handler) pullSync(c *gin.Context) {
	if err := h.ensureDefaultLists(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	since := int64(0)
	if raw := strings.TrimSpace(c.Query("since")); raw != "" {
		v, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || v < 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid since parameter"})
			return
		}
		since = v
	}
	lists, err := h.queryLists(true, since)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	todos, err := h.queryTodos(true, since)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, SyncPullResponse{
		ServerTime: nowMillis(),
		Lists:      lists,
		Todos:      todos,
	})
}

func (h *Handler) pushSync(c *gin.Context) {
	var req SyncPushRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	tx, err := h.db.Begin()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer func() { _ = tx.Rollback() }()

	acceptedLists := 0
	acceptedTodos := 0
	now := nowMillis()

	for _, l := range req.Lists {
		if strings.TrimSpace(l.ID) == "" || strings.TrimSpace(l.Name) == "" {
			continue
		}
		updated := l.UpdatedAt
		if updated <= 0 {
			updated = now
		}
		var existingUpdated int64
		err := tx.QueryRow(`SELECT updated_at FROM todo_lists WHERE id = ?`, l.ID).Scan(&existingUpdated)
		if err == nil && existingUpdated > updated {
			continue
		}
		color := strings.TrimSpace(l.Color)
		if color == "" {
			color = "#3b82f6"
		}
		if _, err := tx.Exec(`
			INSERT INTO todo_lists (id, name, color, sort_order, updated_at, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				name=excluded.name,
				color=excluded.color,
				sort_order=excluded.sort_order,
				updated_at=excluded.updated_at,
				deleted_at=excluded.deleted_at
		`, l.ID, strings.TrimSpace(l.Name), color, l.SortOrder, updated, toNullInt64(l.DeletedAt)); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		acceptedLists++
	}

	for _, t := range req.Todos {
		if strings.TrimSpace(t.ID) == "" {
			continue
		}
		updated := t.UpdatedAt
		if updated <= 0 {
			updated = now
		}
		var existingUpdated int64
		err := tx.QueryRow(`SELECT updated_at FROM todos WHERE id = ?`, t.ID).Scan(&existingUpdated)
		if err == nil && existingUpdated > updated {
			continue
		}
		if _, err := tx.Exec(`
			INSERT INTO todos (id, list_id, title, notes, priority, status, due_at, start_at, end_at, rrule, remind_at, updated_at, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				list_id=excluded.list_id,
				title=excluded.title,
				notes=excluded.notes,
				priority=excluded.priority,
				status=excluded.status,
				due_at=excluded.due_at,
				start_at=excluded.start_at,
				end_at=excluded.end_at,
				rrule=excluded.rrule,
				remind_at=excluded.remind_at,
				updated_at=excluded.updated_at,
				deleted_at=excluded.deleted_at
		`, t.ID, toNullString(t.ListID), strings.TrimSpace(t.Title), t.Notes, t.Priority, t.Status,
			toNullInt64(t.DueAt), toNullInt64(t.StartAt), toNullInt64(t.EndAt),
			toNullString(t.RRule), toNullInt64(t.RemindAt), updated, toNullInt64(t.DeletedAt),
		); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		if t.Subtasks != nil {
			if _, err := replaceSubtasksTx(tx, t.ID, t.Subtasks); err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
				return
			}
		}
		acceptedTodos++
	}

	if err := tx.Commit(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, SyncPushResponse{
		ServerTime:    nowMillis(),
		AcceptedLists: acceptedLists,
		AcceptedTodos: acceptedTodos,
	})
}

func (h *Handler) listLists(c *gin.Context) {
	if err := h.ensureDefaultLists(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	lists, err := h.queryLists(false, 0)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"lists": lists})
}

func (h *Handler) createList(c *gin.Context) {
	var body struct {
		Name  string `json:"name"`
		Color string `json:"color"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "list name is required"})
		return
	}
	color := strings.TrimSpace(body.Color)
	if color == "" {
		color = "#3b82f6"
	}
	var maxOrder int
	_ = h.db.QueryRow(`SELECT COALESCE(MAX(sort_order), -1) FROM todo_lists WHERE deleted_at IS NULL`).Scan(&maxOrder)
	item := TodoList{
		ID:        newID("list"),
		Name:      name,
		Color:     color,
		SortOrder: maxOrder + 1,
		UpdatedAt: nowMillis(),
	}
	if _, err := h.db.Exec(
		`INSERT INTO todo_lists (id, name, color, sort_order, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)`,
		item.ID, item.Name, item.Color, item.SortOrder, item.UpdatedAt,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusCreated, item)
}

func (h *Handler) updateList(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	var body struct {
		Name      *string `json:"name"`
		Color     *string `json:"color"`
		SortOrder *int    `json:"sortOrder"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	var cur TodoList
	err := h.db.QueryRow(
		`SELECT id, name, color, sort_order, updated_at FROM todo_lists WHERE id = ? AND deleted_at IS NULL`, id,
	).Scan(&cur.ID, &cur.Name, &cur.Color, &cur.SortOrder, &cur.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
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
	if _, err := h.db.Exec(
		`UPDATE todo_lists SET name=?, color=?, sort_order=?, updated_at=? WHERE id=?`,
		cur.Name, cur.Color, cur.SortOrder, cur.UpdatedAt, cur.ID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, cur)
}

func (h *Handler) deleteList(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	now := nowMillis()
	res, err := h.db.Exec(
		`UPDATE todo_lists SET deleted_at=?, updated_at=? WHERE id=? AND deleted_at IS NULL`,
		now, now, id,
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
		return
	}
	// Move orphaned todos to inbox (NULL list_id) so they are never lost.
	_, _ = h.db.Exec(`UPDATE todos SET list_id=NULL, updated_at=? WHERE list_id=? AND deleted_at IS NULL`, now, id)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (h *Handler) listTodos(c *gin.Context) {
	if err := h.ensureDefaultLists(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	todos, err := h.queryTodos(false, 0)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"todos": todos})
}

func (h *Handler) createTodo(c *gin.Context) {
	var body struct {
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
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "title is required"})
		return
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

	tx, err := h.db.Begin()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`
		INSERT INTO todos (id, list_id, title, notes, priority, status, due_at, start_at, end_at, rrule, remind_at, updated_at, deleted_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
	`, item.ID, toNullString(item.ListID), item.Title, item.Notes, item.Priority, item.Status,
		toNullInt64(item.DueAt), toNullInt64(item.StartAt), toNullInt64(item.EndAt),
		toNullString(item.RRule), toNullInt64(item.RemindAt), item.UpdatedAt,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if len(body.Subtasks) > 0 {
		subs, err := replaceSubtasksTx(tx, item.ID, body.Subtasks)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		item.Subtasks = subs
	}
	if err := tx.Commit(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusCreated, item)
}

func (h *Handler) updateTodo(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	var body struct {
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
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var (
		cur      TodoItem
		listID   sql.NullString
		dueAt    sql.NullInt64
		startAt  sql.NullInt64
		endAt    sql.NullInt64
		rrule    sql.NullString
		remindAt sql.NullInt64
	)
	err := h.db.QueryRow(`
		SELECT id, list_id, title, notes, priority, status, due_at, start_at, end_at, rrule, remind_at, updated_at
		FROM todos WHERE id = ? AND deleted_at IS NULL
	`, id).Scan(
		&cur.ID, &listID, &cur.Title, &cur.Notes, &cur.Priority, &cur.Status,
		&dueAt, &startAt, &endAt, &rrule, &remindAt, &cur.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		c.JSON(http.StatusNotFound, gin.H{"error": "todo not found"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	cur.ListID = nullStringPtr(listID)
	cur.DueAt = nullInt64Ptr(dueAt)
	cur.StartAt = nullInt64Ptr(startAt)
	cur.EndAt = nullInt64Ptr(endAt)
	cur.RRule = nullStringPtr(rrule)
	cur.RemindAt = nullInt64Ptr(remindAt)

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

	tx, err := h.db.Begin()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`
		UPDATE todos
		SET list_id=?, title=?, notes=?, priority=?, status=?, due_at=?, start_at=?, end_at=?, rrule=?, remind_at=?, updated_at=?
		WHERE id=?
	`, toNullString(cur.ListID), cur.Title, cur.Notes, cur.Priority, cur.Status,
		toNullInt64(cur.DueAt), toNullInt64(cur.StartAt), toNullInt64(cur.EndAt),
		toNullString(cur.RRule), toNullInt64(cur.RemindAt), cur.UpdatedAt, cur.ID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if body.Subtasks != nil {
		subs, err := replaceSubtasksTx(tx, cur.ID, body.Subtasks)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		cur.Subtasks = subs
	}
	if err := tx.Commit(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if body.Subtasks == nil {
		subMap, err := h.fetchSubtasksByTodo([]string{cur.ID})
		if err == nil {
			if subs, ok := subMap[cur.ID]; ok {
				cur.Subtasks = subs
			} else {
				cur.Subtasks = []TodoSubtask{}
			}
		}
	}
	c.JSON(http.StatusOK, cur)
}

func (h *Handler) deleteTodo(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	now := nowMillis()
	res, err := h.db.Exec(
		`UPDATE todos SET deleted_at=?, updated_at=? WHERE id=? AND deleted_at IS NULL`,
		now, now, id,
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "todo not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
