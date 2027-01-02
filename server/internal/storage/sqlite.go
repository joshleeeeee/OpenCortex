package storage

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

// InitVaultDirs ensures the local plain-file vault structure exists.
func InitVaultDirs(vaultDir string) error {
	dirs := []string{
		filepath.Join(vaultDir, "notes"),
		filepath.Join(vaultDir, "mindmaps"),
		filepath.Join(vaultDir, "assets", "originals"),
		filepath.Join(vaultDir, "assets", "thumbs"),
		filepath.Join(vaultDir, "data"),
	}
	for _, d := range dirs {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return fmt.Errorf("create vault dir %s: %w", d, err)
		}
	}
	return nil
}

// OpenSQLite opens (or creates) vault.db with WAL mode and runs initial schema DDL.
func OpenSQLite(dbPath string) (*sql.DB, error) {
	// Both settings are connection-local. Apply them to every connection the
	// pool opens, including new writers created during concurrent requests.
	db, err := sql.Open("sqlite", dbPath+"?_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)")
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}

	if _, err := db.Exec("PRAGMA journal_mode=WAL;"); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("enable sqlite WAL: %w", err)
	}

	if err := migrate(db); err != nil {
		_ = db.Close()
		return nil, err
	}

	return db, nil
}

func migrate(db *sql.DB) error {
	schema := `
CREATE VIRTUAL TABLE IF NOT EXISTS notes_index USING fts5(
	path UNINDEXED,
	title,
	content,
	mtime UNINDEXED,
	tokenize='unicode61'
);

CREATE TABLE IF NOT EXISTS todo_lists (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	color TEXT NOT NULL DEFAULT '#3b82f6',
	sort_order INTEGER NOT NULL DEFAULT 0,
	updated_at INTEGER NOT NULL,
	deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS todos (
	id TEXT PRIMARY KEY,
	list_id TEXT REFERENCES todo_lists(id) ON DELETE SET NULL,
	title TEXT NOT NULL,
	notes TEXT NOT NULL DEFAULT '',
	priority INTEGER NOT NULL DEFAULT 0,
	status INTEGER NOT NULL DEFAULT 0,
	due_at INTEGER,
	start_at INTEGER,
	end_at INTEGER,
	rrule TEXT,
	remind_at INTEGER,
	updated_at INTEGER NOT NULL,
	deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_todos_updated_at ON todos(updated_at);
CREATE INDEX IF NOT EXISTS idx_todos_due_at ON todos(due_at);

CREATE TABLE IF NOT EXISTS todo_subtasks (
	id TEXT PRIMARY KEY,
	todo_id TEXT NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
	title TEXT NOT NULL,
	completed INTEGER NOT NULL DEFAULT 0,
	sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS assets_meta (
	hash TEXT PRIMARY KEY,
	orig_name TEXT NOT NULL,
	ext TEXT NOT NULL DEFAULT '',
	mime_type TEXT NOT NULL,
	size INTEGER NOT NULL,
	width INTEGER,
	height INTEGER,
	created_at INTEGER NOT NULL
);
`
	if _, err := db.Exec(schema); err != nil {
		return fmt.Errorf("run schema migration: %w", err)
	}

	if err := ensureColumn(db, "assets_meta", "ext", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	return nil
}

func ensureColumn(db *sql.DB, table, column, definition string) error {
	rows, err := db.Query(fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		return fmt.Errorf("inspect table %s: %w", table, err)
	}
	defer rows.Close()

	for rows.Next() {
		var (
			cid       int
			name      string
			colType   string
			notNull   int
			dfltValue sql.NullString
			pk        int
		)
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dfltValue, &pk); err != nil {
			return fmt.Errorf("scan table_info(%s): %w", table, err)
		}
		if name == column {
			return nil
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("iterate table_info(%s): %w", table, err)
	}

	if _, err := db.Exec(fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s", table, column, definition)); err != nil {
		return fmt.Errorf("add column %s.%s: %w", table, column, err)
	}
	return nil
}
