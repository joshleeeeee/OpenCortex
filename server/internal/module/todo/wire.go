package todo

import (
	"database/sql"

	"github.com/opencortex-dev/opencortex/server/internal/module/todo/application"
	"github.com/opencortex-dev/opencortex/server/internal/module/todo/sqlite"
)

func NewSQLiteHandler(db *sql.DB) *Handler { return NewHandler(application.New(sqlite.New(db))) }
