package sqlite

import (
	"database/sql"
	"errors"
	"strings"

	"github.com/opencortex-dev/opencortex/server/internal/module/todo/application"
)

type TodoList = application.TodoList
type TodoSubtask = application.TodoSubtask
type TodoItem = application.TodoItem

type SyncPushRequest = application.SyncPushRequest
type SyncPushResponse = application.SyncPushResponse
type Repository struct{ db *sql.DB }

func New(db *sql.DB) *Repository { return &Repository{db} }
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

func (h *Repository) SeedListsIfEmpty(defaults []TodoList) error {
	var count int
	if err := h.db.QueryRow(`SELECT COUNT(1) FROM todo_lists`).Scan(&count); err != nil {
		return err
	}
	if count > 0 {
		return nil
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
		if _, err := stmt.Exec(d.ID, d.Name, d.Color, d.SortOrder, d.UpdatedAt); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (h *Repository) fetchSubtasksByTodo(todoIDs []string) (map[string][]TodoSubtask, error) {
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

func (h *Repository) Lists(includeDeleted bool, since int64) ([]TodoList, error) {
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

func (h *Repository) Todos(includeDeleted bool, since int64) ([]TodoItem, error) {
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

func replaceSubtasksTx(tx *sql.Tx, id string, subs []TodoSubtask) error {
	if _, err := tx.Exec("DELETE FROM todo_subtasks WHERE todo_id=?", id); err != nil {
		return err
	}
	if len(subs) == 0 {
		return nil
	}
	stmt, err := tx.Prepare(`INSERT INTO todo_subtasks (id, todo_id, title, completed, sort_order) VALUES (?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	for _, s := range subs {
		if _, err := stmt.Exec(s.ID, id, s.Title, s.Completed, s.SortOrder); err != nil {
			return err
		}
	}
	return nil
}

func (h *Repository) Merge(req SyncPushRequest) (SyncPushResponse, error) {
	var out SyncPushResponse
	tx, err := h.db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	for _, l := range req.Lists {
		res, err := tx.Exec(`
			INSERT INTO todo_lists (id, name, color, sort_order, updated_at, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				name=excluded.name,
				color=excluded.color,
				sort_order=excluded.sort_order,
				updated_at=excluded.updated_at,
				deleted_at=excluded.deleted_at WHERE todo_lists.updated_at <= excluded.updated_at
		`, l.ID, l.Name, l.Color, l.SortOrder, l.UpdatedAt, toNullInt64(l.DeletedAt))

		if err != nil {
			return out, err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return out, err
		}
		if n == 0 {
			continue
		}

		out.AcceptedLists++
	}
	for _, t := range req.Todos {
		res, err := tx.Exec(`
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
				deleted_at=excluded.deleted_at WHERE todos.updated_at <= excluded.updated_at
		`, t.ID, toNullString(t.ListID), t.Title, t.Notes, t.Priority, t.Status,
			toNullInt64(t.DueAt), toNullInt64(t.StartAt), toNullInt64(t.EndAt),
			toNullString(t.RRule), toNullInt64(t.RemindAt), t.UpdatedAt, toNullInt64(t.DeletedAt),
		)

		if err != nil {
			return out, err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return out, err
		}
		if n == 0 {
			continue
		}

		if t.Subtasks != nil {
			if err := replaceSubtasksTx(tx, t.ID, t.Subtasks); err != nil {
				return out, err
			}
		}
		out.AcceptedTodos++
	}
	return out, tx.Commit()
}

func (h *Repository) InsertList(item *TodoList) error {
	var maxOrder int
	if err := h.db.QueryRow(`SELECT COALESCE(MAX(sort_order), -1) FROM todo_lists WHERE deleted_at IS NULL`).Scan(&maxOrder); err != nil {
		return err
	}
	item.SortOrder = maxOrder + 1
	_, err := h.db.Exec(
		`INSERT INTO todo_lists (id, name, color, sort_order, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)`,
		item.ID, item.Name, item.Color, item.SortOrder, item.UpdatedAt,
	)

	return err
}

func (h *Repository) FindList(id string) (TodoList, error) {
	var cur TodoList
	err := h.db.QueryRow(
		`SELECT id, name, color, sort_order, updated_at FROM todo_lists WHERE id = ? AND deleted_at IS NULL`, id,
	).Scan(&cur.ID, &cur.Name, &cur.Color, &cur.SortOrder, &cur.UpdatedAt)

	if errors.Is(err, sql.ErrNoRows) {
		err = application.ErrListMissing
	}
	return cur, err
}

func (h *Repository) UpdateList(cur TodoList) error {
	_, err := h.db.Exec(
		`UPDATE todo_lists SET name=?, color=?, sort_order=?, updated_at=? WHERE id=?`,
		cur.Name, cur.Color, cur.SortOrder, cur.UpdatedAt, cur.ID,
	)

	return err
}

func (h *Repository) DeleteListAndMoveToInbox(id string, now int64) error {
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.Exec(
		`UPDATE todo_lists SET deleted_at=?, updated_at=? WHERE id=? AND deleted_at IS NULL`,
		now, now, id,
	)

	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return application.ErrListMissing
	}
	_, err = tx.Exec(`UPDATE todos SET list_id=NULL, updated_at=? WHERE list_id=? AND deleted_at IS NULL`, now, id)

	if err != nil {
		return err
	}
	return tx.Commit()
}

func (h *Repository) FindTodo(id string) (TodoItem, error) {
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
		return cur, application.ErrTodoMissing
	}
	if err != nil {
		return cur, err
	}
	cur.ListID = nullStringPtr(listID)
	cur.DueAt = nullInt64Ptr(dueAt)
	cur.StartAt = nullInt64Ptr(startAt)
	cur.EndAt = nullInt64Ptr(endAt)
	cur.RRule = nullStringPtr(rrule)
	cur.RemindAt = nullInt64Ptr(remindAt)

	return cur, nil
}

func (h *Repository) InsertTodo(item *TodoItem) error {
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`
		INSERT INTO todos (id, list_id, title, notes, priority, status, due_at, start_at, end_at, rrule, remind_at, updated_at, deleted_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
	`, item.ID, toNullString(item.ListID), item.Title, item.Notes, item.Priority, item.Status,
		toNullInt64(item.DueAt), toNullInt64(item.StartAt), toNullInt64(item.EndAt),
		toNullString(item.RRule), toNullInt64(item.RemindAt), item.UpdatedAt,
	); err != nil {
		return err
	}
	if len(item.Subtasks) > 0 {
		if err := replaceSubtasksTx(tx, item.ID, item.Subtasks); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (h *Repository) UpdateTodo(cur *TodoItem) error {
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`
		UPDATE todos
		SET list_id=?, title=?, notes=?, priority=?, status=?, due_at=?, start_at=?, end_at=?, rrule=?, remind_at=?, updated_at=?
		WHERE id=?
	`, toNullString(cur.ListID), cur.Title, cur.Notes, cur.Priority, cur.Status,
		toNullInt64(cur.DueAt), toNullInt64(cur.StartAt), toNullInt64(cur.EndAt),
		toNullString(cur.RRule), toNullInt64(cur.RemindAt), cur.UpdatedAt, cur.ID,
	); err != nil {
		return err
	}
	if cur.Subtasks != nil {
		if err := replaceSubtasksTx(tx, cur.ID, cur.Subtasks); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if cur.Subtasks == nil {
		subs, err := h.fetchSubtasksByTodo([]string{cur.ID})
		if err != nil {
			return err
		}
		cur.Subtasks = append([]TodoSubtask{}, subs[cur.ID]...)
	}
	return nil
}

func (h *Repository) DeleteTodo(id string, now int64) error {
	res, err := h.db.Exec(
		`UPDATE todos SET deleted_at=?, updated_at=? WHERE id=? AND deleted_at IS NULL`,
		now, now, id,
	)

	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return application.ErrTodoMissing
	}
	return nil
}
