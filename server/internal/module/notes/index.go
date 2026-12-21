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

> **数据完全属于你** — 笔记、思维导图、无损原图、视频与日程全部存储在本地 ` + "`vault/`" + ` 目录中，支持离线使用与任意编辑器直读。

**OpenCortex** 是一款面向个人的本地优先（Local-First）效率工作台，在一个轻量桌面客户端中集成 **Markdown 笔记**、**思维导图** 与 **日程 TODO** 三大模块。

## 核心模块一览

- [x] **Markdown 笔记**：类 Obsidian 实时预览、目录大纲、SQLite FTS5 全文搜索、Mermaid 与 KaTeX
- [x] **思维导图**：自研画布引擎、` + "`.xmind`" + ` 双向导入导出、画布主题、节点代码块与公式编辑
- [x] **日程与 TODO**：清单与收集箱、子任务、重复规则（RRULE）、macOS 风格日/周/月视图
- [ ] **试试交互**：点击此复选框，或尝试粘贴截图 / 插入媒体体验**无损保存**与 100% 原画灯箱

## 富文本与数学公式（KaTeX）

实时预览支持 **粗体**、*斜体*、~~删除线~~ 与 ` + "`行内代码`" + `，光标移入即可编辑源码，移出即时渲染。

- 行内公式示例：质能方程 $E = mc^2$，欧拉恒等式 $e^{i\pi} + 1 = 0$。
- 块级公式示例（点击任意公式即可编辑 LaTeX 源码）：

$$
\int_{-\infty}^{+\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

## 架构流程图（Mermaid）

` + "```mermaid\n" + `flowchart LR
    UI["OpenCortex 客户端"] --> Notes["notes/*.md"]
    UI --> Maps["mindmaps/*.mm.json"]
    UI --> Assets["assets/ (SHA-256 去重)"]
    UI --> DB["data/vault.db (SQLite)"]
` + "```\n" + `

## 代码高亮

` + "```go\n" + `package main

import "fmt"

func main() {
	fmt.Println("Hello, OpenCortex!")
}
` + "```\n" + `

## 常用快捷键

| 快捷键 | 功能说明 | 备注 |
| :--- | :---: | ---: |
| ` + "`Ctrl + K`" + ` | 全局全文搜索 | 支持中英文高亮 |
| ` + "`/`" + ` | 斜杠快捷插入菜单 | 标题 / 表格 / 媒体 |
| ` + "`Ctrl + B / I / E`" + ` | 加粗 / 斜体 / 行内代码 | 编辑增强 |
| ` + "`Ctrl + Shift + M`" + ` | 切换实时预览 / 源码模式 | 双模式写作 |
| ` + "`Ctrl + S`" + ` | 立即保存当前笔记 | 默认自动防抖保存 |
| ` + "`Ctrl + +/-/0`" + ` | 调整界面整体缩放 | 类 VS Code 体验 |

---

*提示：按下 ` + "`Ctrl + K`" + ` 搜索 **OpenCortex** 或 **无损保存**，或打开右侧「语法速查」探索更多 Markdown 用法。*
`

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
