package application

import (
	"crypto/rand"
	"encoding/hex"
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

func NewID() string {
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
	sheetID := NewID()
	return MindMapDoc{
		Version:       1,
		ActiveSheetID: sheetID,
		Sheets: []MindMapSheet{
			{
				ID:     sheetID,
				Title:  clean,
				Layout: LayoutLogicRight,
				RootTopic: TopicNode{
					ID:    NewID(),
					Title: clean,
					Children: []TopicNode{
						{ID: NewID(), Title: "Branch 1"},
						{ID: NewID(), Title: "Branch 2"},
						{ID: NewID(), Title: "Branch 3"},
					},
				},
			},
		},
	}
}
