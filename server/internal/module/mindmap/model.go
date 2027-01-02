package mindmap

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"

	"github.com/opencortex-dev/opencortex/server/internal/module/mindmap/application"
)

type MindMapDoc = application.MindMapDoc
type SheetTheme = application.SheetTheme
type MindMapSheet = application.MindMapSheet
type TopicTextRun = application.TopicTextRun
type TopicNode = application.TopicNode
type TopicImage = application.TopicImage
type TopicStyle = application.TopicStyle

const (
	LayoutLogicRight = application.LayoutLogicRight
	LayoutMindMap    = application.LayoutMindMap
	LayoutOrgDown    = application.LayoutOrgDown
	FileSuffix       = application.FileSuffix
)

func NewDefaultDoc(title string) MindMapDoc { return application.NewDefaultDoc(title) }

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

	sheet1ID := application.NewID()
	sheet2ID := application.NewID()
	doc := MindMapDoc{
		Version:       1,
		ActiveSheetID: sheet1ID,
		Sheets: []MindMapSheet{
			{
				ID:     sheet1ID,
				Title:  "OpenCortex Guide",
				Layout: LayoutMindMap,
				RootTopic: TopicNode{
					ID:    application.NewID(),
					Title: "OpenCortex 思维导图",
					Notes: "本地优先开放 JSON 格式（*.mm.json），原生兼容 .xmind 双向无损导入与导出。",
					Children: []TopicNode{
						{
							ID:      application.NewID(),
							Title:   "核心特性",
							Markers: []string{"priority-1"},
							Labels:  []string{"Phase 2"},
							Children: []TopicNode{
								{ID: application.NewID(), Title: "画布高清缩略图 + 点击 100% 原图灯箱", Markers: []string{"task-done"}},
								{ID: application.NewID(), Title: "兼容 XMind Zen/2023+ 与 XMind 8", Markers: []string{"task-done"}},
								{ID: application.NewID(), Title: "实时适配 9 套主题（含极夜纯黑）", Markers: []string{"star-red"}},
							},
						},
						{
							ID:      application.NewID(),
							Title:   "常用快捷键",
							Markers: []string{"priority-2"},
							Children: []TopicNode{
								{ID: application.NewID(), Title: "Tab：新增子节点"},
								{ID: application.NewID(), Title: "Enter：新增同级节点"},
								{ID: application.NewID(), Title: "Space / 双击：编辑文字"},
								{ID: application.NewID(), Title: "Ctrl+V：粘贴图片到当前节点"},
								{ID: application.NewID(), Title: "Ctrl+F：画布内节点搜索"},
							},
						},
						{
							ID:      application.NewID(),
							Title:   "导入与导出",
							Markers: []string{"priority-3"},
							Children: []TopicNode{
								{ID: application.NewID(), Title: ".xmind 双向导入导出"},
								{ID: application.NewID(), Title: "导出高清 SVG / 2× PNG"},
								{ID: application.NewID(), Title: "导出 Markdown 大纲"},
							},
						},
						{
							ID:      application.NewID(),
							Title:   "视觉与布局",
							Markers: []string{"symbol-info"},
							Children: []TopicNode{
								{ID: application.NewID(), Title: "逻辑结构图（向右）"},
								{ID: application.NewID(), Title: "经典思维导图（双侧）"},
								{ID: application.NewID(), Title: "组织架构图（向下）"},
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
					ID:    application.NewID(),
					Title: "OpenCortex Roadmap",
					Children: []TopicNode{
						{ID: application.NewID(), Title: "Phase 1: Markdown 笔记", Markers: []string{"task-done"}, Labels: []string{"Done"}},
						{ID: application.NewID(), Title: "Phase 2: 思维导图 & XMind", Markers: []string{"task-oct"}, Labels: []string{"Active"}},
						{ID: application.NewID(), Title: "Phase 3: 日程与 TODO", Markers: []string{"task-start"}, Labels: []string{"Planned"}},
						{ID: application.NewID(), Title: "Phase 4: 安卓 App & 小组件", Markers: []string{"task-start"}, Labels: []string{"Planned"}},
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
