package notes

import (
	"database/sql"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/opencortex-dev/opencortex/server/internal/module/notes/application"
)

type SearchResult = application.SearchResult

func NewIndex(db *sql.DB) application.Index { return &sqliteIndex{db} }

type sqliteIndex struct{ db *sql.DB }

func (h *sqliteIndex) Count() (int, error) {
	var n int
	err := h.db.QueryRow("SELECT COUNT(*) FROM notes_index").Scan(&n)
	return n, err
}

func (h *sqliteIndex) Delete(path string) error {
	_, err := h.db.Exec("DELETE FROM notes_index WHERE path=?", path)
	return err
}

func (h *sqliteIndex) Times() (map[string]int64, error) {
	existing := make(map[string]int64)
	rows, err := h.db.Query(`SELECT path, mtime FROM notes_index`)
	if err != nil {
		return nil, fmt.Errorf("query existing notes_index: %w", err)
	}

	defer rows.Close()
	for rows.Next() {
		var p string
		var m int64
		if err := rows.Scan(&p, &m); err != nil {
			return nil, err
		}
		existing[p] = m
	}
	return existing, rows.Err()
}

func noteTitleFromPath(relSlash string) string {
	base := relSlash
	if idx := strings.LastIndexByte(relSlash, '/'); idx >= 0 {
		base = relSlash[idx+1:]
	}
	return strings.TrimSuffix(base, ".md")
}

func (h *sqliteIndex) Upsert(relSlash, content string, mtime int64) error {
	title := noteTitleFromPath(relSlash)
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`DELETE FROM notes_index WHERE path = ?`, relSlash); err != nil {
		return err
	}
	if _, err := tx.Exec(
		`INSERT INTO notes_index (path, title, content, mtime) VALUES (?, ?, ?, ?)`,
		relSlash, title, content, mtime,
	); err != nil {
		return err
	}
	return tx.Commit()
}

func (h *sqliteIndex) DeletePrefix(relSlash string) error {
	_, err := h.db.Exec(
		`DELETE FROM notes_index WHERE path = ? OR path LIKE ? ESCAPE '\'`,
		relSlash, escapeLike(relSlash)+"/%",
	)
	return err
}

func (h *sqliteIndex) Search(query string, limit int) ([]SearchResult, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return []SearchResult{}, nil
	}
	if limit <= 0 || limit > 100 {
		limit = 30
	}

	results := make([]SearchResult, 0, limit)
	seen := make(map[string]struct{})

	appendRow := func(path, title, content string, mtime int64) {
		if _, ok := seen[path]; ok || len(results) >= limit {
			return
		}
		seen[path] = struct{}{}
		line, snippet := extractLineAndSnippet(title, content, q)
		results = append(results, SearchResult{
			Path:    path,
			Title:   title,
			Mtime:   mtime,
			Line:    line,
			Snippet: snippet,
		})
	}

	// 1. FTS5 match query with BM25 ranking.
	if ftsQuery := buildFTSQuery(q); ftsQuery != "" {
		rows, err := h.db.Query(`
			SELECT path, title, content, mtime
			FROM notes_index
			WHERE notes_index MATCH ?
			ORDER BY bm25(notes_index)
			LIMIT ?
		`, ftsQuery, limit)
		if err == nil {
			for rows.Next() {
				var p, title, content string
				var mtime int64
				if scanErr := rows.Scan(&p, &title, &content, &mtime); scanErr == nil {
					appendRow(p, title, content, mtime)
				}
			}
			_ = rows.Close()
		}
	}

	// 2. CJK-safe substring LIKE fallback when query contains non-ASCII or FTS5 returned fewer hits.
	if hasNonASCII(q) || len(results) < limit {
		pattern := "%" + escapeLike(q) + "%"
		rows, err := h.db.Query(`
			SELECT path, title, content, mtime
			FROM notes_index
			WHERE title LIKE ? ESCAPE '\' OR content LIKE ? ESCAPE '\'
			ORDER BY mtime DESC
			LIMIT ?
		`, pattern, pattern, limit)
		if err == nil {
			for rows.Next() {
				var p, title, content string
				var mtime int64
				if scanErr := rows.Scan(&p, &title, &content, &mtime); scanErr == nil {
					appendRow(p, title, content, mtime)
				}
			}
			_ = rows.Close()
		}
	}

	return results, nil
}

func buildFTSQuery(q string) string {
	fields := strings.Fields(q)
	if len(fields) == 0 {
		return ""
	}
	parts := make([]string, 0, len(fields))
	for _, f := range fields {
		cleaned := strings.ReplaceAll(f, `"`, `""`)
		if cleaned == "" {
			continue
		}
		parts = append(parts, `"`+cleaned+`"*`)
	}
	return strings.Join(parts, " ")
}

func hasNonASCII(s string) bool {
	for _, r := range s {
		if r > unicode.MaxASCII {
			return true
		}
	}
	return false
}

func escapeLike(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

func extractLineAndSnippet(title, content, query string) (int, string) {
	lowerQuery := strings.ToLower(query)
	terms := strings.Fields(lowerQuery)
	if len(terms) == 0 {
		terms = []string{lowerQuery}
	}

	lines := strings.Split(content, "\n")
	matchLine := 1
	matchText := ""
	matchIdx := -1

	// Prefer matching the full query first, then any individual term.
	findInLine := func(line string, needles []string) int {
		ll := strings.ToLower(line)
		for _, n := range needles {
			if n == "" {
				continue
			}
			if idx := strings.Index(ll, n); idx >= 0 {
				return idx
			}
		}
		return -1
	}

	needles := append([]string{lowerQuery}, terms...)
	for i, line := range lines {
		if idx := findInLine(line, needles); idx >= 0 {
			matchLine = i + 1
			matchText = strings.TrimSpace(line)
			// Recompute index on trimmed line for centering.
			if ti := findInLine(matchText, needles); ti >= 0 {
				matchIdx = ti
			} else {
				matchIdx = idx
			}
			break
		}
	}

	if matchText == "" {
		// Matched on title or fallback to first non-empty line.
		for i, line := range lines {
			t := strings.TrimSpace(line)
			if t != "" {
				matchLine = i + 1
				matchText = t
				break
			}
		}
		if matchText == "" {
			matchText = title
		}
	}

	const maxRunes = 120
	if utf8.RuneCountInString(matchText) <= maxRunes {
		return matchLine, matchText
	}

	runes := []rune(matchText)
	centerRune := 0
	if matchIdx > 0 && matchIdx < len(matchText) {
		centerRune = utf8.RuneCountInString(matchText[:matchIdx])
	}
	start := centerRune - maxRunes/3
	if start < 0 {
		start = 0
	}
	end := start + maxRunes
	if end > len(runes) {
		end = len(runes)
		start = end - maxRunes
		if start < 0 {
			start = 0
		}
	}

	snippet := string(runes[start:end])
	if start > 0 {
		snippet = "…" + snippet
	}
	if end < len(runes) {
		snippet = snippet + "…"
	}
	return matchLine, snippet
}
