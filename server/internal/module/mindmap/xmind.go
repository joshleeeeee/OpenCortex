package mindmap

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"path"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/opencortex-dev/opencortex/server/internal/module/assets"
)

// AssetStoreFunc stores raw extracted image bytes and returns asset metadata.
type AssetStoreFunc func(origName string, data []byte) (*assets.AssetResponse, error)

// AssetReadFunc retrieves original lossless bytes & metadata for a given asset hash.
type AssetReadFunc func(hash string) (data []byte, origName string, ext string, mimeType string, err error)

// ImportProgress describes the live stage and completion percentage during .xmind import.
type ImportProgress struct {
	Phase    string `json:"phase"`   // "reading" | "parsing" | "assets" | "saving" | "done"
	Percent  int    `json:"percent"` // 0..100
	Current  int    `json:"current"`
	Total    int    `json:"total"`
	FileName string `json:"fileName,omitempty"`
}

// ImportProgressFunc receives progress updates during .xmind parsing and asset extraction.
type ImportProgressFunc func(ImportProgress)

// ParseXMind reads a .xmind ZIP archive supporting both modern XMind 2020+/Zen/2023+ (content.json)
// and legacy XMind 8 (content.xml). Embedded images inside resources/ or attachments/ are imported
// losslessly via storeAsset and replaced with OpenCortex assetHash references.
func ParseXMind(zipBytes []byte, storeAsset AssetStoreFunc) (MindMapDoc, int, error) {
	return ParseXMindWithProgress(zipBytes, storeAsset, nil)
}

// ParseXMindWithProgress parses a .xmind archive while optionally reporting progress updates.
func ParseXMindWithProgress(zipBytes []byte, storeAsset AssetStoreFunc, onProgress ImportProgressFunc) (MindMapDoc, int, error) {
	zr, err := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil {
		return MindMapDoc{}, 0, fmt.Errorf("invalid xmind zip archive: %w", err)
	}

	filesByPath := make(map[string]*zip.File, len(zr.File))
	filesByBase := make(map[string]*zip.File)
	var contentJSONFile *zip.File
	var contentXMLFile *zip.File
	totalAssets := 0

	for _, f := range zr.File {
		norm := strings.TrimPrefix(path.Clean("/"+strings.ReplaceAll(f.Name, "\\", "/")), "/")
		filesByPath[norm] = f
		filesByBase[strings.ToLower(path.Base(norm))] = f

		lower := strings.ToLower(norm)
		if lower == "content.json" {
			contentJSONFile = f
		} else if lower == "content.xml" {
			contentXMLFile = f
		} else if !f.FileInfo().IsDir() && (strings.HasPrefix(lower, "resources/") || strings.HasPrefix(lower, "attachments/")) {
			totalAssets++
		}
	}

	if onProgress != nil {
		onProgress(ImportProgress{
			Phase:   "parsing",
			Percent: 15,
			Total:   totalAssets,
		})
	}

	importedHashes := make(map[string]*assets.AssetResponse)
	processedAssets := 0
	resolveXMindImage := func(src string) *TopicImage {
		clean := strings.TrimSpace(src)
		if clean == "" {
			return nil
		}
		if strings.HasPrefix(clean, "xap:") {
			clean = strings.TrimPrefix(clean, "xap:")
		}
		clean = strings.TrimPrefix(path.Clean("/"+strings.ReplaceAll(clean, "\\", "/")), "/")

		zf := filesByPath[clean]
		if zf == nil {
			zf = filesByBase[strings.ToLower(path.Base(clean))]
		}
		if zf == nil || storeAsset == nil {
			return nil
		}

		data, err := readZipFile(zf)
		if err != nil {
			log.Printf("mindmap: failed to read embedded image %q from xmind: %v", zf.Name, err)
			return nil
		}
		if len(data) == 0 {
			return nil
		}

		res, err := storeAsset(path.Base(zf.Name), data)
		if err != nil {
			log.Printf("mindmap: failed to store embedded image %q from xmind: %v", zf.Name, err)
			return nil
		}
		if res == nil {
			return nil
		}
		importedHashes[res.Hash] = res
		processedAssets++
		if onProgress != nil {
			denom := totalAssets
			if processedAssets > denom {
				denom = processedAssets
			}
			pct := 20
			if denom > 0 {
				pct = 20 + int(float64(processedAssets)/float64(denom)*68)
			}
			onProgress(ImportProgress{
				Phase:   "assets",
				Percent: pct,
				Current: processedAssets,
				Total:   denom,
			})
		}
		ti := &TopicImage{
			AssetHash: res.Hash,
			OrigName:  res.OrigName,
		}
		if res.Width != nil {
			ti.Width = *res.Width
		}
		if res.Height != nil {
			ti.Height = *res.Height
		}
		return ti
	}

	var doc MindMapDoc
	if contentJSONFile != nil {
		raw, err := readZipFile(contentJSONFile)
		if err != nil {
			return MindMapDoc{}, 0, fmt.Errorf("read content.json: %w", err)
		}
		doc, err = parseContentJSON(raw, resolveXMindImage)
		if err != nil {
			return MindMapDoc{}, 0, fmt.Errorf("parse content.json: %w", err)
		}
	} else if contentXMLFile != nil {
		raw, err := readZipFile(contentXMLFile)
		if err != nil {
			return MindMapDoc{}, 0, fmt.Errorf("read content.xml: %w", err)
		}
		doc, err = parseContentXML(raw, resolveXMindImage)
		if err != nil {
			return MindMapDoc{}, 0, fmt.Errorf("parse content.xml: %w", err)
		}
	} else {
		return MindMapDoc{}, 0, errors.New("xmind archive contains neither content.json nor content.xml")
	}

	if len(doc.Sheets) == 0 {
		return MindMapDoc{}, 0, errors.New("xmind archive contains no sheets")
	}
	doc.Version = 1
	if doc.ActiveSheetID == "" {
		doc.ActiveSheetID = doc.Sheets[0].ID
	}
	return doc, len(importedHashes), nil
}

func readZipFile(f *zip.File) ([]byte, error) {
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	return io.ReadAll(rc)
}

func mapStructureClassToLayout(sc string) string {
	lower := strings.ToLower(sc)
	switch {
	case strings.Contains(lower, "org-chart") || strings.Contains(lower, "org.chart"):
		return LayoutOrgDown
	case strings.Contains(lower, "map.unbalanced") ||
		strings.Contains(lower, "map.clockwise") ||
		strings.Contains(lower, "map.anticlockwise") ||
		strings.Contains(lower, "ui.map"):
		return LayoutMindMap
	case strings.Contains(lower, "logic.right") || strings.Contains(lower, "logic"):
		return LayoutLogicRight
	default:
		return LayoutLogicRight
	}
}

func mapLayoutToStructureClass(layout string) string {
	switch normalizeLayout(layout) {
	case LayoutMindMap:
		return "org.xmind.ui.map.unbalanced"
	case LayoutOrgDown:
		return "org.xmind.ui.org-chart.down"
	default:
		return "org.xmind.ui.logic.right"
	}
}

// --- Modern XMind JSON parsing (XMind 2020+ / Zen / 2023+) ---

func parseContentJSON(raw []byte, resolveImage func(src string) *TopicImage) (MindMapDoc, error) {
	var rawSheets []map[string]any
	if err := json.Unmarshal(raw, &rawSheets); err != nil {
		return MindMapDoc{}, err
	}

	doc := MindMapDoc{
		Version: 1,
		Sheets:  make([]MindMapSheet, 0, len(rawSheets)),
	}

	for i, rs := range rawSheets {
		sheetID := asString(rs["id"])
		if sheetID == "" {
			sheetID = newID()
		}
		title := asString(rs["title"])
		if title == "" {
			title = fmt.Sprintf("Sheet %d", i+1)
		}

		rootMap, _ := rs["rootTopic"].(map[string]any)
		layout := LayoutLogicRight
		if rootMap != nil {
			if sc := asString(rootMap["structureClass"]); sc != "" {
				layout = mapStructureClassToLayout(sc)
			}
		}

		rootTopic := parseTopicJSON(rootMap, resolveImage)
		if rootTopic.Title == "" {
			rootTopic.Title = title
		}

		// Preserve unknown/extra sheet fields (e.g., theme, topicOverlapping, relationships, extensions)
		extra := make(map[string]any)
		for k, v := range rs {
			if k == "id" || k == "title" || k == "rootTopic" {
				continue
			}
			extra[k] = v
		}
		if len(extra) == 0 {
			extra = nil
		}

		doc.Sheets = append(doc.Sheets, MindMapSheet{
			ID:        sheetID,
			Title:     title,
			Layout:    layout,
			RootTopic: rootTopic,
			XMindRaw:  extra,
		})
	}

	if len(doc.Sheets) > 0 {
		doc.ActiveSheetID = doc.Sheets[0].ID
	}
	return doc, nil
}

func parseTopicJSON(m map[string]any, resolveImage func(src string) *TopicImage) TopicNode {
	if m == nil {
		return TopicNode{ID: newID(), Title: ""}
	}

	node := TopicNode{
		ID:    asString(m["id"]),
		Title: asString(m["title"]),
		Href:  asString(m["href"]),
	}
	if node.ID == "" {
		node.ID = newID()
	}

	if branch := asString(m["branch"]); strings.EqualFold(branch, "folded") {
		node.Collapsed = true
	}

	// notes.plain.content (or fallback notes.realHTML.content)
	if notesMap, ok := m["notes"].(map[string]any); ok {
		if plain, ok := notesMap["plain"].(map[string]any); ok {
			node.Notes = asString(plain["content"])
		}
	}

	// labels
	if rawLabels, ok := m["labels"].([]any); ok {
		for _, item := range rawLabels {
			if s := strings.TrimSpace(asString(item)); s != "" {
				node.Labels = append(node.Labels, s)
			}
		}
	}

	// markers[].markerId
	if rawMarkers, ok := m["markers"].([]any); ok {
		for _, item := range rawMarkers {
			if mm, ok := item.(map[string]any); ok {
				if mid := strings.TrimSpace(asString(mm["markerId"])); mid != "" {
					node.Markers = append(node.Markers, mid)
				}
			}
		}
	}

	// image.src
	if imgMap, ok := m["image"].(map[string]any); ok {
		if src := asString(imgMap["src"]); src != "" {
			if ti := resolveImage(src); ti != nil {
				if w := asInt(imgMap["width"]); w > 0 {
					ti.DisplayWidth = w
					if ti.Width == 0 {
						ti.Width = w
					}
				}
				if h := asInt(imgMap["height"]); h > 0 {
					ti.DisplayHeight = h
					if ti.Height == 0 {
						ti.Height = h
					}
				}
				node.Image = ti
			}
		}
	}

	customWidth := asInt(m["customWidth"])
	if customWidth < 40 || customWidth > 1200 {
		customWidth = 0
	}

	// style.properties
	var fill, color, branchColor, branchShape string
	var fontSize int
	if styleMap, ok := m["style"].(map[string]any); ok {
		if props, ok := styleMap["properties"].(map[string]any); ok {
			fill = asString(props["svg:fill"])
			color = asString(props["fo:color"])
			branchColor = asString(props["line-color"])
			fontSize = parseFontSizePx(asString(props["fo:font-size"]))
			branchShape = mapXMindLineClassToBranchShape(
				asString(props["line-class"]),
				asString(props["line-tapered"]),
			)
			fw := strings.ToLower(strings.TrimSpace(asString(props["fo:font-weight"])))
			isBold := strings.Contains(fw, "bold") || fw == "600" || fw == "700" || fw == "800" || fw == "900"
			fs := strings.ToLower(strings.TrimSpace(asString(props["fo:font-style"])))
			isItalic := fs == "italic" || fs == "oblique"
			if (isBold || isItalic) && node.Title != "" {
				node.RichTitle = []TopicTextRun{
					{
						Text:   node.Title,
						Bold:   isBold,
						Italic: isItalic,
					},
				}
			}
		}
	}
	if fill != "" || color != "" || branchColor != "" || fontSize > 0 || customWidth > 0 || branchShape != "" {
		node.Style = &TopicStyle{
			Fill:        fill,
			Color:       color,
			BranchColor: branchColor,
			FontSize:    fontSize,
			Width:       customWidth,
			BranchShape: branchShape,
		}
	}

	// extensions (extract org.xmind.ui.mathJax LaTeX equation, keep any other extensions in xmindRaw)
	var otherExtensions []any
	if rawExts, ok := m["extensions"].([]any); ok {
		for _, item := range rawExts {
			em, ok := item.(map[string]any)
			if !ok {
				otherExtensions = append(otherExtensions, item)
				continue
			}
			if asString(em["provider"]) == "org.xmind.ui.mathJax" {
				if contentMap, ok := em["content"].(map[string]any); ok {
					if eq := strings.TrimSpace(asString(contentMap["content"])); eq != "" && node.Equation == "" {
						node.Equation = eq
						continue
					}
				}
			}
			otherExtensions = append(otherExtensions, item)
		}
	}

	// children.attached (+ preserve detached/summary inside xmindRaw)
	var extra map[string]any
	addExtra := func(k string, v any) {
		if extra == nil {
			extra = make(map[string]any)
		}
		extra[k] = v
	}

	if len(otherExtensions) > 0 {
		addExtra("extensions", otherExtensions)
	}
	if node.Image == nil {
		if rawImg, hasImg := m["image"]; hasImg && rawImg != nil {
			addExtra("image", rawImg)
		}
	}

	if childrenMap, ok := m["children"].(map[string]any); ok {
		if attached, ok := childrenMap["attached"].([]any); ok {
			for _, childAny := range attached {
				if cm, ok := childAny.(map[string]any); ok {
					node.Children = append(node.Children, parseTopicJSON(cm, resolveImage))
				}
			}
		}
		otherChildren := make(map[string]any)
		for ck, cv := range childrenMap {
			if ck == "attached" {
				continue
			}
			otherChildren[ck] = cv
		}
		if len(otherChildren) > 0 {
			addExtra("children", otherChildren)
		}
	}

	for k, v := range m {
		switch k {
		case "id", "title", "href", "branch", "notes", "labels", "markers", "image", "style", "children", "structureClass", "customWidth", "extensions":
			continue
		default:
			addExtra(k, v)
		}
	}
	node.XMindRaw = extra

	return node
}

// --- Legacy XMind 8 XML parsing (content.xml) ---

type xmapContent struct {
	Sheets []xmlSheet `xml:"sheet"`
}

type xmlSheet struct {
	ID    string   `xml:"id,attr"`
	Title string   `xml:"title"`
	Topic xmlTopic `xml:"topic"`
}

type xmlTopic struct {
	ID             string         `xml:"id,attr"`
	Href           string         `xml:"href,attr"`
	Branch         string         `xml:"branch,attr"`
	StructureClass string         `xml:"structure-class,attr"`
	Title          string         `xml:"title"`
	Notes          *xmlNotes      `xml:"notes"`
	Labels         []string       `xml:"labels>label"`
	MarkerRefs     []xmlMarkerRef `xml:"marker-refs>marker-ref"`
	Image          *xmlImage      `xml:"img"`
	Children       []xmlTopics    `xml:"children>topics"`
}

type xmlNotes struct {
	Plain string `xml:"plain"`
}

type xmlMarkerRef struct {
	MarkerID string `xml:"marker-id,attr"`
}

type xmlImage struct {
	Src    string `xml:"src,attr"`
	Width  int    `xml:"width,attr"`
	Height int    `xml:"height,attr"`
}

type xmlTopics struct {
	Type   string     `xml:"type,attr"`
	Topics []xmlTopic `xml:"topic"`
}

func parseContentXML(raw []byte, resolveImage func(src string) *TopicImage) (MindMapDoc, error) {
	var parsed xmapContent
	if err := xml.Unmarshal(raw, &parsed); err != nil {
		return MindMapDoc{}, err
	}

	doc := MindMapDoc{
		Version: 1,
		Sheets:  make([]MindMapSheet, 0, len(parsed.Sheets)),
	}

	for i, s := range parsed.Sheets {
		sheetID := strings.TrimSpace(s.ID)
		if sheetID == "" {
			sheetID = newID()
		}
		title := strings.TrimSpace(s.Title)
		if title == "" {
			title = fmt.Sprintf("Sheet %d", i+1)
		}
		layout := mapStructureClassToLayout(s.Topic.StructureClass)
		root := convertXMLTopic(s.Topic, resolveImage)
		if root.Title == "" {
			root.Title = title
		}

		doc.Sheets = append(doc.Sheets, MindMapSheet{
			ID:        sheetID,
			Title:     title,
			Layout:    layout,
			RootTopic: root,
		})
	}

	if len(doc.Sheets) > 0 {
		doc.ActiveSheetID = doc.Sheets[0].ID
	}
	return doc, nil
}

func convertXMLTopic(xt xmlTopic, resolveImage func(src string) *TopicImage) TopicNode {
	node := TopicNode{
		ID:        strings.TrimSpace(xt.ID),
		Title:     strings.TrimSpace(xt.Title),
		Href:      strings.TrimSpace(xt.Href),
		Collapsed: strings.EqualFold(strings.TrimSpace(xt.Branch), "folded"),
	}
	if node.ID == "" {
		node.ID = newID()
	}

	if xt.Notes != nil {
		node.Notes = strings.TrimSpace(xt.Notes.Plain)
	}

	for _, lbl := range xt.Labels {
		if trimmed := strings.TrimSpace(lbl); trimmed != "" {
			node.Labels = append(node.Labels, trimmed)
		}
	}

	for _, mr := range xt.MarkerRefs {
		if mid := strings.TrimSpace(mr.MarkerID); mid != "" {
			node.Markers = append(node.Markers, mid)
		}
	}

	if xt.Image != nil && strings.TrimSpace(xt.Image.Src) != "" {
		if ti := resolveImage(xt.Image.Src); ti != nil {
			if xt.Image.Width > 0 {
				ti.DisplayWidth = xt.Image.Width
				if ti.Width == 0 {
					ti.Width = xt.Image.Width
				}
			}
			if xt.Image.Height > 0 {
				ti.DisplayHeight = xt.Image.Height
				if ti.Height == 0 {
					ti.Height = xt.Image.Height
				}
			}
			node.Image = ti
		}
	}

	for _, group := range xt.Children {
		if group.Type != "" && !strings.EqualFold(group.Type, "attached") {
			continue
		}
		for _, child := range group.Topics {
			node.Children = append(node.Children, convertXMLTopic(child, resolveImage))
		}
	}

	return node
}

// --- Export OpenCortex MindMapDoc -> XMind Zen/2023+ ZIP ---

func BuildXMind(doc MindMapDoc, readAsset AssetReadFunc) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)

	embeddedFiles := make(map[string][]byte) // archive path -> bytes
	fileEntries := make(map[string]any)      // manifest.json file-entries

	resolveExportImage := func(img *TopicImage) map[string]any {
		if img == nil || img.AssetHash == "" || readAsset == nil {
			return nil
		}
		data, _, ext, _, err := readAsset(img.AssetHash)
		if err != nil || len(data) == 0 {
			return nil
		}
		if ext == "" {
			ext = filepath.Ext(img.OrigName)
		}
		if ext == "" {
			ext = ".png"
		}
		rel := "resources/" + img.AssetHash + strings.ToLower(ext)
		if _, exists := embeddedFiles[rel]; !exists {
			embeddedFiles[rel] = data
			fileEntries[rel] = map[string]any{}
		}
		out := map[string]any{
			"src": "xap:" + rel,
		}
		if img.DisplayWidth > 0 {
			out["width"] = img.DisplayWidth
		} else if img.Width > 0 {
			out["width"] = img.Width
		}
		if img.DisplayHeight > 0 {
			out["height"] = img.DisplayHeight
		} else if img.Height > 0 {
			out["height"] = img.Height
		}
		return out
	}

	sheetsOut := make([]map[string]any, 0, len(doc.Sheets))
	for _, s := range doc.Sheets {
		sheetMap := make(map[string]any)
		for k, v := range s.XMindRaw {
			sheetMap[k] = v
		}
		sheetMap["id"] = s.ID
		if sheetMap["id"] == "" {
			sheetMap["id"] = newID()
		}
		if _, hasClass := sheetMap["class"]; !hasClass {
			sheetMap["class"] = "sheet"
		}
		sheetMap["title"] = s.Title
		if s.Theme != nil {
			if themeOut := buildXMindThemeFromSheetTheme(s.Theme, sheetMap["theme"]); themeOut != nil {
				sheetMap["theme"] = themeOut
			}
		}
		sheetMap["rootTopic"] = buildTopicJSON(s.RootTopic, true, s.Layout, s.BranchShape, resolveExportImage)
		sheetsOut = append(sheetsOut, sheetMap)
	}

	contentJSON, err := json.MarshalIndent(sheetsOut, "", "  ")
	if err != nil {
		return nil, err
	}
	fileEntries["content.json"] = map[string]any{}
	fileEntries["metadata.json"] = map[string]any{}

	metadataJSON, _ := json.MarshalIndent(map[string]any{
		"creator": map[string]any{
			"name":    "OpenCortex",
			"version": "0.1.0",
		},
	}, "", "  ")

	manifestJSON, _ := json.MarshalIndent(map[string]any{
		"file-entries": fileEntries,
	}, "", "  ")

	writeEntry := func(name string, content []byte) error {
		w, err := zw.Create(name)
		if err != nil {
			return err
		}
		_, err = w.Write(content)
		return err
	}

	if err := writeEntry("content.json", contentJSON); err != nil {
		return nil, err
	}
	if err := writeEntry("metadata.json", metadataJSON); err != nil {
		return nil, err
	}
	if err := writeEntry("manifest.json", manifestJSON); err != nil {
		return nil, err
	}
	for rel, data := range embeddedFiles {
		if err := writeEntry(rel, data); err != nil {
			return nil, err
		}
	}

	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func buildTopicJSON(
	node TopicNode,
	isRoot bool,
	layout string,
	sheetBranchShape string,
	resolveImage func(img *TopicImage) map[string]any,
) map[string]any {
	m := make(map[string]any)
	for k, v := range node.XMindRaw {
		if k == "children" {
			continue
		}
		m[k] = v
	}

	if node.ID != "" {
		m["id"] = node.ID
	} else {
		m["id"] = newID()
	}
	if _, hasClass := m["class"]; !hasClass {
		m["class"] = "topic"
	}
	m["title"] = node.Title

	if isRoot {
		m["structureClass"] = mapLayoutToStructureClass(layout)
	}
	if node.Collapsed {
		m["branch"] = "folded"
	}
	if node.Notes != "" {
		m["notes"] = map[string]any{
			"plain": map[string]any{
				"content": node.Notes,
			},
		}
	}
	if len(node.Labels) > 0 {
		m["labels"] = node.Labels
	}
	if node.Href != "" {
		m["href"] = node.Href
	}
	if len(node.Markers) > 0 {
		markers := make([]map[string]string, 0, len(node.Markers))
		for _, mid := range node.Markers {
			if strings.TrimSpace(mid) != "" {
				markers = append(markers, map[string]string{"markerId": mid})
			}
		}
		if len(markers) > 0 {
			m["markers"] = markers
		}
	}
	if imgObj := resolveImage(node.Image); imgObj != nil {
		m["image"] = imgObj
	}
	props := make(map[string]string)
	if node.Style != nil {
		if node.Style.Fill != "" {
			props["svg:fill"] = node.Style.Fill
		}
		if node.Style.Color != "" {
			props["fo:color"] = node.Style.Color
		}
		if node.Style.BranchColor != "" {
			props["line-color"] = node.Style.BranchColor
		}
		if node.Style.Width > 0 {
			m["customWidth"] = node.Style.Width
		}
		if node.Style.FontSize > 0 {
			props["fo:font-size"] = fmt.Sprintf("%dpt", node.Style.FontSize)
		}
	}
	exportBranchShape := ""
	if node.Style != nil && node.Style.BranchShape != "" {
		exportBranchShape = node.Style.BranchShape
	} else if isRoot && sheetBranchShape != "" {
		exportBranchShape = sheetBranchShape
	}
	if exportBranchShape != "" {
		if lc, lt := mapBranchShapeToXMindProps(exportBranchShape); lc != "" {
			props["line-class"] = lc
			if lt != "" {
				props["line-tapered"] = lt
			}
		}
	}
	if len(node.RichTitle) > 0 {
		allBold := true
		allItalic := true
		hasNonWS := false
		uniformColor := ""
		colorMismatch := false
		for _, run := range node.RichTitle {
			if strings.TrimSpace(run.Text) == "" {
				continue
			}
			hasNonWS = true
			if !run.Bold {
				allBold = false
			}
			if !run.Italic {
				allItalic = false
			}
			if run.Color == "" {
				colorMismatch = true
			} else if uniformColor == "" {
				uniformColor = run.Color
			} else if !strings.EqualFold(uniformColor, run.Color) {
				colorMismatch = true
			}
		}
		if hasNonWS {
			if allBold {
				props["fo:font-weight"] = "bold"
			}
			if allItalic {
				props["fo:font-style"] = "italic"
			}
			if !colorMismatch && uniformColor != "" && props["fo:color"] == "" {
				props["fo:color"] = uniformColor
			}
		}
	}
	if len(props) > 0 {
		m["style"] = map[string]any{
			"id":         newID(),
			"type":       "topic",
			"properties": props,
		}
	}

	if eq := strings.TrimSpace(node.Equation); eq != "" {
		var mergedExts []any
		if existingExts, ok := m["extensions"].([]any); ok {
			for _, item := range existingExts {
				if em, ok := item.(map[string]any); ok && asString(em["provider"]) == "org.xmind.ui.mathJax" {
					continue
				}
				mergedExts = append(mergedExts, item)
			}
		}
		mergedExts = append(mergedExts, map[string]any{
			"provider": "org.xmind.ui.mathJax",
			"content": map[string]any{
				"content": eq,
			},
		})
		m["extensions"] = mergedExts
	}

	childrenMap := make(map[string]any)
	if node.XMindRaw != nil {
		if otherChildren, ok := node.XMindRaw["children"].(map[string]any); ok {
			for ck, cv := range otherChildren {
				childrenMap[ck] = cv
			}
		}
	}
	if len(node.Children) > 0 {
		attached := make([]map[string]any, 0, len(node.Children))
		for _, child := range node.Children {
			attached = append(attached, buildTopicJSON(child, false, layout, sheetBranchShape, resolveImage))
		}
		childrenMap["attached"] = attached
	}
	if len(childrenMap) > 0 {
		m["children"] = childrenMap
	}

	return m
}

func asString(v any) string {
	switch val := v.(type) {
	case string:
		return val
	case fmt.Stringer:
		return val.String()
	default:
		return ""
	}
}

func asInt(v any) int {
	switch val := v.(type) {
	case float64:
		return int(val)
	case int:
		return val
	case int64:
		return int(val)
	default:
		return 0
	}
}

func parseFontSizePx(raw string) int {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = strings.TrimSuffix(s, "pt")
	s = strings.TrimSuffix(s, "px")
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	val, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsNaN(val) || math.IsInf(val, 0) {
		return 0
	}
	if val < 8 || val > 72 {
		return 0
	}
	return int(math.Round(val))
}

func mapXMindLineClassToBranchShape(lineClass, lineTapered string) string {
	lc := strings.ToLower(strings.TrimSpace(lineClass))
	switch {
	case strings.Contains(lc, "roundedelbow"):
		return "rounded-elbow"
	case strings.Contains(lc, "elbow"):
		return "elbow"
	case strings.Contains(lc, "straight"):
		return "straight"
	case strings.Contains(lc, "arc"):
		return "arc"
	case strings.Contains(lc, "bight"):
		return "bight"
	case strings.Contains(lc, "folded"):
		return "folded"
	case strings.Contains(lc, "curve"):
		if strings.EqualFold(strings.TrimSpace(lineTapered), "tapered") {
			return "tapered"
		}
		return "curve"
	default:
		return ""
	}
}

func mapBranchShapeToXMindProps(shape string) (lineClass string, lineTapered string) {
	switch strings.ToLower(strings.TrimSpace(shape)) {
	case "rounded-elbow":
		return "org.xmind.branchConnection.roundedElbow", ""
	case "elbow":
		return "org.xmind.branchConnection.elbow", ""
	case "straight":
		return "org.xmind.branchConnection.straight", ""
	case "arc":
		return "org.xmind.branchConnection.arc", ""
	case "bight":
		return "org.xmind.branchConnection.bight", ""
	case "folded":
		return "org.xmind.branchConnection.folded", ""
	case "curve":
		return "org.xmind.branchConnection.curve", ""
	case "tapered":
		return "org.xmind.branchConnection.curve", "tapered"
	default:
		return "", ""
	}
}

type xmindPresetDefaults struct {
	canvasBg    string
	rootFill    string
	lineColor   string
	fillPattern string
	colorList   []string
}

func presetDefaultsForXMind(preset string) (xmindPresetDefaults, bool) {
	switch strings.ToLower(strings.TrimSpace(preset)) {
	case "business-blue":
		return xmindPresetDefaults{
			canvasBg:    "#FFFFFF",
			rootFill:    "#3949AB",
			lineColor:   "#1E293B",
			fillPattern: "solid",
			colorList:   []string{"#3949AB", "#0284C7", "#0D9488", "#4F46E5", "#2563EB", "#475569"},
		}, true
	case "rainbow-cream":
		return xmindPresetDefaults{
			canvasBg:    "#FAF8F5",
			rootFill:    "#EA580C",
			lineColor:   "#44403C",
			fillPattern: "solid",
			colorList:   []string{"#EA580C", "#0284C7", "#059669", "#7C3AED", "#E11D48", "#D97706"},
		}, true
	case "minimal-ink":
		return xmindPresetDefaults{
			canvasBg:    "#F8FAFC",
			rootFill:    "#18181B",
			lineColor:   "#3F3F46",
			fillPattern: "none",
			colorList:   []string{"#18181B", "#3F3F46"},
		}, true
	case "forest-paper":
		return xmindPresetDefaults{
			canvasBg:    "#F4F1EA",
			rootFill:    "#15803D",
			lineColor:   "#365314",
			fillPattern: "solid",
			colorList:   []string{"#15803D", "#0F766E", "#A16207", "#4D7C0F", "#0369A1", "#7C2D12"},
		}, true
	case "midnight-neon":
		return xmindPresetDefaults{
			canvasBg:    "#0F172A",
			rootFill:    "#3B82F6",
			lineColor:   "#94A3B8",
			fillPattern: "solid",
			colorList:   []string{"#38BDF8", "#A78BFA", "#34D399", "#FBBF24", "#FB7185", "#22D3EE"},
		}, true
	case "oled-mono":
		return xmindPresetDefaults{
			canvasBg:    "#000000",
			rootFill:    "#2563EB",
			lineColor:   "#D4D4D8",
			fillPattern: "solid",
			colorList:   []string{"#60A5FA", "#A1A1AA", "#34D399", "#FBBF24", "#F472B6", "#93C5FD"},
		}, true
	default:
		return xmindPresetDefaults{}, false
	}
}

// buildXMindThemeFromSheetTheme writes custom OpenCortex sheet theme settings back into
// XMind's content.json sheet.theme structure while preserving unrelated existing sections.
func buildXMindThemeFromSheetTheme(st *SheetTheme, existing any) map[string]any {
	if st == nil {
		return nil
	}
	preset := strings.TrimSpace(st.Preset)
	hasCustom := st.CanvasBg != "" || st.RootFill != "" || st.LineColor != "" ||
		(st.NodeStyle != "" && st.NodeStyle != "auto") || len(st.Palette) > 0
	isNamedPreset := preset != "" && preset != "follow-app" && preset != "xmind-native"
	if !isNamedPreset && !hasCustom {
		return nil
	}

	out := make(map[string]any)
	if ex, ok := existing.(map[string]any); ok {
		for k, v := range ex {
			out[k] = v
		}
	}

	ensureProps := func(section string) map[string]any {
		sec := make(map[string]any)
		if cur, ok := out[section].(map[string]any); ok {
			for k, v := range cur {
				sec[k] = v
			}
		}
		if _, ok := sec["id"]; !ok {
			sec["id"] = newID()
		}
		props := make(map[string]any)
		if curProps, ok := sec["properties"].(map[string]any); ok {
			for k, v := range curProps {
				props[k] = v
			}
		}
		sec["properties"] = props
		out[section] = sec
		return props
	}

	defaults, hasDefaults := presetDefaultsForXMind(preset)
	canvasBg := st.CanvasBg
	if canvasBg == "" && hasDefaults {
		canvasBg = defaults.canvasBg
	}
	rootFill := st.RootFill
	if rootFill == "" && hasDefaults {
		rootFill = defaults.rootFill
	}
	lineColor := st.LineColor
	if lineColor == "" && hasDefaults {
		lineColor = defaults.lineColor
	}
	fillPattern := ""
	switch st.NodeStyle {
	case "boxed":
		fillPattern = "solid"
	case "borderless":
		fillPattern = "none"
	default:
		if hasDefaults {
			fillPattern = defaults.fillPattern
		}
	}
	palette := st.Palette
	if len(palette) == 0 && hasDefaults {
		palette = defaults.colorList
	}

	if canvasBg != "" || len(palette) > 0 {
		mp := ensureProps("map")
		if canvasBg != "" {
			mp["svg:fill"] = canvasBg
		}
		if len(palette) > 0 {
			mp["color-list"] = strings.Join(palette, " ")
		}
	}
	if rootFill != "" || lineColor != "" {
		cp := ensureProps("centralTopic")
		if rootFill != "" {
			cp["svg:fill"] = rootFill
			cp["fill-pattern"] = "solid"
		}
		if lineColor != "" {
			cp["line-color"] = lineColor
		}
	}
	if fillPattern != "" || lineColor != "" {
		mainP := ensureProps("mainTopic")
		subP := ensureProps("subTopic")
		if fillPattern != "" {
			mainP["fill-pattern"] = fillPattern
			subP["fill-pattern"] = fillPattern
		}
		if lineColor != "" {
			mainP["line-color"] = lineColor
			subP["line-color"] = lineColor
		}
	}
	return out
}
