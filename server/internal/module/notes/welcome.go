package notes

import (
	"fmt"
	"os"
	"path/filepath"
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
