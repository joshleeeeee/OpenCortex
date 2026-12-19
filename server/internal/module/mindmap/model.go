package mindmap

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

const (
	LayoutLogicRight = "logic-right"
	LayoutMindMap    = "mindmap"
	LayoutOrgDown    = "org-down"
	FileSuffix       = ".mm.json"
)

// MindMapDoc is the open native OpenCortex mind map document format stored in vault/mindmaps/*.mm.json.
type MindMapDoc struct {
	Version       int            `json:"version"`
	ActiveSheetID string         `json:"activeSheetId,omitempty"`
	Sheets        []MindMapSheet `json:"sheets"`
}

// SheetTheme stores optional per-sheet visual theme settings decoupled from the global app theme.
type SheetTheme struct {
	Preset    string   `json:"preset,omitempty"`
	CanvasBg  string   `json:"canvasBg,omitempty"`
	RootFill  string   `json:"rootFill,omitempty"`
	LineColor string   `json:"lineColor,omitempty"`
	ShowGrid  *bool    `json:"showGrid,omitempty"`
	NodeStyle string   `json:"nodeStyle,omitempty"` // "" | "auto" | "boxed" | "borderless"
	Palette   []string `json:"palette,omitempty"`
}

// MindMapSheet corresponds 1-to-1 to an XMind sheet (canvas).
type MindMapSheet struct {
	ID              string         `json:"id"`
	Title           string         `json:"title"`
	Layout          string         `json:"layout"`
	BranchShape     string         `json:"branchShape,omitempty"`
	RainbowBranches *bool          `json:"rainbowBranches,omitempty"`
	Theme           *SheetTheme    `json:"theme,omitempty"`
	RootTopic       TopicNode      `json:"rootTopic"`
	XMindRaw        map[string]any `json:"xmindRaw,omitempty"`
}

// TopicTextRun represents a styled inline text span within a topic title.
type TopicTextRun struct {
	Text   string `json:"text"`
	Bold   bool   `json:"bold,omitempty"`
	Italic bool   `json:"italic,omitempty"`
	Color  string `json:"color,omitempty"`
}

// TopicNode corresponds 1-to-1 to an XMind topic node.
type TopicNode struct {
	ID        string         `json:"id"`
	Title     string         `json:"title"`
	RichTitle []TopicTextRun `json:"richTitle,omitempty"`
	Equation  string         `json:"equation,omitempty"`
	Side      string         `json:"side,omitempty"`
	Notes     string         `json:"notes,omitempty"`
	Labels    []string       `json:"labels,omitempty"`
	Href      string         `json:"href,omitempty"`
	Markers   []string       `json:"markers,omitempty"`
	Image     *TopicImage    `json:"image,omitempty"`
	Style     *TopicStyle    `json:"style,omitempty"`
	Collapsed bool           `json:"collapsed,omitempty"`
	Children  []TopicNode    `json:"children,omitempty"`
	XMindRaw  map[string]any `json:"xmindRaw,omitempty"`
}

// TopicImage references a single lossless asset stored in vault/assets/originals/.
type TopicImage struct {
	AssetHash     string `json:"assetHash"`
	Width         int    `json:"width,omitempty"`
	Height        int    `json:"height,omitempty"`
	DisplayWidth  int    `json:"displayWidth,omitempty"`
	DisplayHeight int    `json:"displayHeight,omitempty"`
	OrigName      string `json:"origName,omitempty"`
}

// TopicStyle holds optional visual overrides mapped cleanly from/to XMind style.properties.
type TopicStyle struct {
	Fill        string `json:"fill,omitempty"`
	Color       string `json:"color,omitempty"`
	BranchColor string `json:"branchColor,omitempty"`
	FontSize    int    `json:"fontSize,omitempty"`
	Width       int    `json:"width,omitempty"`
	BranchShape string `json:"branchShape,omitempty"`
	TextAlign   string `json:"textAlign,omitempty"`
}

func newID() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "id-fallback"
	}
	return hex.EncodeToString(b[:])
}

func normalizeLayout(layout string) string {
	switch layout {
	case LayoutMindMap, LayoutOrgDown, LayoutLogicRight:
		return layout
	default:
		return LayoutLogicRight
	}
}

// NewDefaultDoc creates a clean single-sheet mind map document.
func NewDefaultDoc(title string) MindMapDoc {
	clean := strings.TrimSpace(title)
	if clean == "" {
		clean = "Untitled"
	}
	sheetID := newID()
	return MindMapDoc{
		Version:       1,
		ActiveSheetID: sheetID,
		Sheets: []MindMapSheet{
			{
				ID:     sheetID,
				Title:  clean,
				Layout: LayoutLogicRight,
				RootTopic: TopicNode{
					ID:    newID(),
					Title: clean,
					Children: []TopicNode{
						{ID: newID(), Title: "Branch 1"},
						{ID: newID(), Title: "Branch 2"},
						{ID: newID(), Title: "Branch 3"},
					},
				},
			},
		},
	}
}

// EnsureWelcomeMindMap seeds vault/mindmaps/Welcome.mm.json when the folder has no mind maps yet.
func EnsureWelcomeMindMap(vaultDir string) error {
	root := filepath.Join(vaultDir, "mindmaps")
	if err := os.MkdirAll(root, 0o755); err != nil {
		return err
	}

	hasMap := false
	_ = filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if strings.HasSuffix(strings.ToLower(d.Name()), FileSuffix) {
			hasMap = true
			return filepath.SkipAll
		}
		return nil
	})
	if hasMap {
		return nil
	}

	sheet1ID := newID()
	sheet2ID := newID()
	doc := MindMapDoc{
		Version:       1,
		ActiveSheetID: sheet1ID,
		Sheets: []MindMapSheet{
			{
				ID:     sheet1ID,
				Title:  "OpenCortex Guide",
				Layout: LayoutMindMap,
				RootTopic: TopicNode{
					ID:    newID(),
					Title: "OpenCortex 思维导图",
					Notes: "本地优先开放 JSON 格式（*.mm.json），原生兼容 .xmind 双向无损导入与导出。",
					Children: []TopicNode{
						{
							ID:      newID(),
							Title:   "核心特性",
							Markers: []string{"priority-1"},
							Labels:  []string{"Phase 2"},
							Children: []TopicNode{
								{ID: newID(), Title: "画布高清缩略图 + 点击 100% 原图灯箱", Markers: []string{"task-done"}},
								{ID: newID(), Title: "兼容 XMind Zen/2023+ 与 XMind 8", Markers: []string{"task-done"}},
								{ID: newID(), Title: "实时适配 9 套主题（含极夜纯黑）", Markers: []string{"star-red"}},
							},
						},
						{
							ID:      newID(),
							Title:   "常用快捷键",
							Markers: []string{"priority-2"},
							Children: []TopicNode{
								{ID: newID(), Title: "Tab：新增子节点"},
								{ID: newID(), Title: "Enter：新增同级节点"},
								{ID: newID(), Title: "Space / 双击：编辑文字"},
								{ID: newID(), Title: "Ctrl+V：粘贴图片到当前节点"},
								{ID: newID(), Title: "Ctrl+F：画布内节点搜索"},
							},
						},
						{
							ID:      newID(),
							Title:   "导入与导出",
							Markers: []string{"priority-3"},
							Children: []TopicNode{
								{ID: newID(), Title: ".xmind 双向导入导出"},
								{ID: newID(), Title: "导出高清 SVG / 2× PNG"},
								{ID: newID(), Title: "导出 Markdown 大纲"},
							},
						},
						{
							ID:      newID(),
							Title:   "视觉与布局",
							Markers: []string{"symbol-info"},
							Children: []TopicNode{
								{ID: newID(), Title: "逻辑结构图（向右）"},
								{ID: newID(), Title: "经典思维导图（双侧）"},
								{ID: newID(), Title: "组织架构图（向下）"},
							},
						},
					},
				},
			},
			{
				ID:     sheet2ID,
				Title:  "Roadmap",
				Layout: LayoutOrgDown,
				RootTopic: TopicNode{
					ID:    newID(),
					Title: "OpenCortex Roadmap",
					Children: []TopicNode{
						{ID: newID(), Title: "Phase 1: Markdown 笔记", Markers: []string{"task-done"}, Labels: []string{"Done"}},
						{ID: newID(), Title: "Phase 2: 思维导图 & XMind", Markers: []string{"task-oct"}, Labels: []string{"Active"}},
						{ID: newID(), Title: "Phase 3: 日程与 TODO", Markers: []string{"task-start"}, Labels: []string{"Planned"}},
						{ID: newID(), Title: "Phase 4: 安卓 App & 小组件", Markers: []string{"task-start"}, Labels: []string{"Planned"}},
					},
				},
			},
		},
	}

	raw, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(root, "Welcome"+FileSuffix), raw, 0o644)
}
