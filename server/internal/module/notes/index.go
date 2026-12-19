package notes

import (
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"unicode"
	"unicode/utf8"
)

const welcomeNoteContent = `# 欢迎使用 OpenCortex

这是你的本地优先（Local-First）Markdown 笔记工作区。所有笔记均以标准纯文本 ` + "`.md`" + ` 文件保存在本地 ` + "`vault/notes/`" + ` 目录中，永不锁死。

## 核心功能

- [x] 多级文件夹目录树（新建 / 重命名 / 移动 / 删除）
- [x] 类 Obsidian 实时预览编辑（光标移入显示源码，移出即时渲染）
- [x] SQLite FTS5 全文检索（支持中文与英文关键词高亮直达行）
- [ ] 粘贴剪贴板图片或拖入本地视频，无损保存并流畅拖动播放

## 快速体验

1. 按 ` + "`Ctrl+K`" + `（macOS ` + "`Cmd+K`" + `）聚焦搜索框，尝试搜索 **OpenCortex** 或 **无损保存**。
2. 点击本页上方的任务复选框，可直接切换完成状态。
3. 直接粘贴一张截图，或点击工具栏的媒体按钮上传图片/视频；点击预览图即可打开 **100% 原画无损灯箱**。

## 常用快捷键

| 快捷键 | 功能说明 | 适用场景 |
| :--- | :---: | ---: |
| ` + "`Ctrl+K`" + ` | 聚焦全文搜索 | 快速跳转 |
| ` + "`Ctrl+S`" + ` | 立即保存当前笔记 | 防抖 500ms |
| ` + "`Tab`" + ` | 缩进列表或代码 | 编辑体验 |

> 数据完全属于你：笔记、无损原图和视频都保存在你的 PC 本地硬盘中。

` + "```go\n" + `package main

import "fmt"

func main() {
	fmt.Println("Hello, OpenCortex!")
}
` + "```\n"

// EnsureWelcomeNote creates a Welcome.md starter note only if vault/notes/ is completely empty.
func EnsureWelcomeNote(vaultDir string) error {
	notesDir := filepath.Join(vaultDir, "notes")
	if err := os.MkdirAll(notesDir, 0o755); err != nil {
		return fmt.Errorf("ensure notes dir: %w", err)
	}

	entries, err := os.ReadDir(notesDir)
	if err != nil {
		return fmt.Errorf("read notes dir: %w", err)
	}
	if len(entries) > 0 {
		return nil
	}

	welcomePath := filepath.Join(notesDir, "Welcome.md")
	return os.WriteFile(welcomePath, []byte(welcomeNoteContent), 0o644)
}

// resolveSafePath normalizes a user-supplied relative note path and guards against path traversal.
// Empty path returns an error unless allowEmpty is true.
func (h *Handler) resolveSafePath(raw string, allowEmpty bool) (relSlash string, absPath string, err error) {
	cleaned := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	if strings.ContainsRune(cleaned, 0) {
		return "", "", errors.New("invalid path: contains null byte")
	}
	if strings.HasPrefix(cleaned, "/") {
		return "", "", errors.New("invalid path: absolute path not allowed")
	}
	cleaned = strings.TrimSuffix(cleaned, "/")

	if cleaned == "" || cleaned == "." {
		if allowEmpty {
			absRoot, rErr := filepath.Abs(h.notesRoot())
			if rErr != nil {
				return "", "", rErr
			}
			return "", absRoot, nil
		}
		return "", "", errors.New("path is required")
	}

	// Reject Windows drive letters like "C:/..."
	if len(cleaned) >= 2 && cleaned[1] == ':' {
		return "", "", errors.New("invalid path: absolute drive path not allowed")
	}

	segments := strings.Split(cleaned, "/")
	cleanSegs := make([]string, 0, len(segments))
	for _, seg := range segments {
		if seg == "" || seg == "." {
			continue
		}
		if seg == ".." {
			return "", "", errors.New("invalid path: parent traversal not allowed")
		}
		cleanSegs = append(cleanSegs, seg)
	}
	if len(cleanSegs) == 0 {
		return "", "", errors.New("path is required")
	}

	relSlash = strings.Join(cleanSegs, "/")
	absRoot, err := filepath.Abs(h.notesRoot())
	if err != nil {
		return "", "", err
	}
	absPath, err = filepath.Abs(filepath.Join(absRoot, filepath.FromSlash(relSlash)))
	if err != nil {
		return "", "", err
	}

	relCheck, err := filepath.Rel(absRoot, absPath)
	if err != nil {
		return "", "", err
	}
	if relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(filepath.Separator)) {
		return "", "", errors.New("invalid path: escapes notes root")
	}

	return relSlash, absPath, nil
}

func noteTitleFromPath(relSlash string) string {
	base := relSlash
	if idx := strings.LastIndexByte(relSlash, '/'); idx >= 0 {
		base = relSlash[idx+1:]
	}
	return strings.TrimSuffix(base, ".md")
}

// SyncIndex reconciles vault/notes/*.md on disk with the notes_index FTS5 table.
func (h *Handler) SyncIndex() error {
	absRoot, err := filepath.Abs(h.notesRoot())
	if err != nil {
		return err
	}
	if err := os.MkdirAll(absRoot, 0o755); err != nil {
		return err
	}

	existing := make(map[string]int64)
	rows, err := h.db.Query(`SELECT path, mtime FROM notes_index`)
	if err != nil {
		return fmt.Errorf("query existing notes_index: %w", err)
	}
	for rows.Next() {
		var p string
		var m int64
		if scanErr := rows.Scan(&p, &m); scanErr == nil {
			existing[p] = m
		}
	}
	_ = rows.Close()

	seen := make(map[string]struct{})
	err = filepath.WalkDir(absRoot, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if path == absRoot {
			return nil
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		if !strings.EqualFold(filepath.Ext(name), ".md") {
			return nil
		}

		rel, relErr := filepath.Rel(absRoot, path)
		if relErr != nil {
			return nil
		}
		relSlash := filepath.ToSlash(rel)
		seen[relSlash] = struct{}{}

		info, infoErr := d.Info()
		if infoErr != nil {
			return nil
		}
		mtime := info.ModTime().UnixMilli()

		if prevMtime, ok := existing[relSlash]; ok && prevMtime == mtime {
			return nil
		}

		data, readErr := os.ReadFile(path)
		if readErr != nil {
			return nil
		}
		return h.upsertIndex(relSlash, string(data), mtime)
	})
	if err != nil {
		return fmt.Errorf("walk notes dir: %w", err)
	}

	// Remove entries whose files no longer exist on disk.
	for p := range existing {
		if _, ok := seen[p]; !ok {
			_, _ = h.db.Exec(`DELETE FROM notes_index WHERE path = ?`, p)
		}
	}
	return nil
}

func (h *Handler) upsertIndex(relSlash, content string, mtime int64) error {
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

func (h *Handler) deleteIndexPrefix(relSlash string) error {
	_, err := h.db.Exec(
		`DELETE FROM notes_index WHERE path = ? OR path LIKE ? ESCAPE '\'`,
		relSlash, escapeLike(relSlash)+"/%",
	)
	return err
}

func (h *Handler) reindexFolder(relSlash, absDir string) error {
	if err := h.deleteIndexPrefix(relSlash); err != nil {
		return err
	}
	absRoot, err := filepath.Abs(h.notesRoot())
	if err != nil {
		return err
	}
	return filepath.WalkDir(absDir, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() || !strings.EqualFold(filepath.Ext(name), ".md") {
			return nil
		}
		rel, rErr := filepath.Rel(absRoot, path)
		if rErr != nil {
			return nil
		}
		info, iErr := d.Info()
		if iErr != nil {
			return nil
		}
		data, readErr := os.ReadFile(path)
		if readErr != nil {
			return nil
		}
		return h.upsertIndex(filepath.ToSlash(rel), string(data), info.ModTime().UnixMilli())
	})
}

type SearchResult struct {
	Path    string `json:"path"`
	Title   string `json:"title"`
	Mtime   int64  `json:"mtime"`
	Line    int    `json:"line"`
	Snippet string `json:"snippet"`
}

func (h *Handler) searchNotes(query string, limit int) ([]SearchResult, error) {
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

// Keep sql import usage explicit for clarity across build checks.
var _ = sql.ErrNoRows
