package mindmap_test

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/api"
	"github.com/opencortex-dev/opencortex/server/internal/config"
	"github.com/opencortex-dev/opencortex/server/internal/module/mindmap"
	"github.com/opencortex-dev/opencortex/server/internal/storage"
)

func setupMindMapRouter(t *testing.T) (*gin.Engine, string) {
	t.Helper()
	gin.SetMode(gin.TestMode)

	vaultDir := t.TempDir()
	if err := storage.InitVaultDirs(vaultDir); err != nil {
		t.Fatalf("InitVaultDirs: %v", err)
	}
	if err := mindmap.EnsureWelcomeMindMap(vaultDir); err != nil {
		t.Fatalf("EnsureWelcomeMindMap: %v", err)
	}

	db, err := storage.OpenSQLite(filepath.Join(vaultDir, "data", "vault.db"))
	if err != nil {
		t.Fatalf("OpenSQLite: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	return api.NewRouter(config.Config{
		Port:     "0",
		VaultDir: vaultDir,
	}, db), vaultDir
}

func makeTestPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{R: 50, G: uint8(y % 256), B: 220, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png.Encode: %v", err)
	}
	return buf.Bytes()
}

func makeZip(t *testing.T, files map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, data := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("zip create %s: %v", name, err)
		}
		if _, err := w.Write(data); err != nil {
			t.Fatalf("zip write %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
	return buf.Bytes()
}

func doJSON(r *gin.Engine, method, target string, body any) *httptest.ResponseRecorder {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, target, &buf)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func uploadXMind(t *testing.T, r *gin.Engine, filename string, data []byte) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatalf("part.Write: %v", err)
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("writer.Close: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/mindmaps/import-xmind", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func TestMindMapCRUDMoveAndSecurity(t *testing.T) {
	r, _ := setupMindMapRouter(t)

	// Tree contains Welcome.mm.json
	w := doJSON(r, http.MethodGet, "/api/mindmaps/tree", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("GET /tree status=%d body=%s", w.Code, w.Body.String())
	}
	var treeResp struct {
		Items []mindmap.TreeNode `json:"items"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &treeResp)
	if len(treeResp.Items) != 1 || treeResp.Items[0].Path != "Welcome.mm.json" {
		t.Fatalf("unexpected tree: %+v", treeResp.Items)
	}

	// Path traversal blocked
	for _, bad := range []string{"../x.mm.json", "/etc/passwd", "C:/a.mm.json"} {
		w = doJSON(r, http.MethodGet, "/api/mindmaps/file?path="+url.QueryEscape(bad), nil)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for %q, got %d", bad, w.Code)
		}
	}

	// Create folder + mind map
	w = doJSON(r, http.MethodPost, "/api/mindmaps/file", map[string]any{"path": "work", "type": "folder"})
	if w.Code != http.StatusCreated {
		t.Fatalf("POST folder status=%d body=%s", w.Code, w.Body.String())
	}
	w = doJSON(r, http.MethodPost, "/api/mindmaps/file", map[string]any{"path": "work/plan", "type": "file"})
	if w.Code != http.StatusCreated {
		t.Fatalf("POST file status=%d body=%s", w.Code, w.Body.String())
	}

	// Read & update
	w = doJSON(r, http.MethodGet, "/api/mindmaps/file?path="+url.QueryEscape("work/plan.mm.json"), nil)
	if w.Code != http.StatusOK {
		t.Fatalf("GET file status=%d body=%s", w.Code, w.Body.String())
	}
	var readResp struct {
		Doc mindmap.MindMapDoc `json:"doc"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &readResp)
	readResp.Doc.Sheets[0].RootTopic.Title = "Updated Plan"
	rainbowOff := false
	readResp.Doc.Sheets[0].RainbowBranches = &rainbowOff
	if len(readResp.Doc.Sheets[0].RootTopic.Children) > 0 {
		readResp.Doc.Sheets[0].RootTopic.Children[0].Side = "left"
		readResp.Doc.Sheets[0].RootTopic.Children[0].Title = "Hello World"
		readResp.Doc.Sheets[0].RootTopic.Children[0].RichTitle = []mindmap.TopicTextRun{
			{Text: "Hello "},
			{Text: "World", Bold: true, Color: "#ef4444"},
		}
	}
	w = doJSON(r, http.MethodPut, "/api/mindmaps/file", map[string]any{
		"path": "work/plan.mm.json",
		"doc":  readResp.Doc,
	})
	if w.Code != http.StatusOK {
		t.Fatalf("PUT file status=%d body=%s", w.Code, w.Body.String())
	}

	// Verify rainbowBranches and side round-trip cleanly
	w = doJSON(r, http.MethodGet, "/api/mindmaps/file?path="+url.QueryEscape("work/plan.mm.json"), nil)
	if w.Code != http.StatusOK {
		t.Fatalf("GET updated file status=%d body=%s", w.Code, w.Body.String())
	}
	var verifyResp struct {
		Doc mindmap.MindMapDoc `json:"doc"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &verifyResp)
	if verifyResp.Doc.Sheets[0].RainbowBranches == nil || *verifyResp.Doc.Sheets[0].RainbowBranches != false {
		t.Fatalf("expected rainbowBranches=false to persist, got %+v", verifyResp.Doc.Sheets[0].RainbowBranches)
	}
	if len(verifyResp.Doc.Sheets[0].RootTopic.Children) > 0 {
		ch := verifyResp.Doc.Sheets[0].RootTopic.Children[0]
		if ch.Side != "left" {
			t.Fatalf("expected child side=left to persist, got %q", ch.Side)
		}
		if len(ch.RichTitle) != 2 || !ch.RichTitle[1].Bold || ch.RichTitle[1].Color != "#ef4444" {
			t.Fatalf("expected richTitle runs to persist, got %+v", ch.RichTitle)
		}
	}

	// Move folder
	w = doJSON(r, http.MethodPatch, "/api/mindmaps/move", map[string]any{"from": "work", "to": "archive"})
	if w.Code != http.StatusOK {
		t.Fatalf("PATCH move status=%d body=%s", w.Code, w.Body.String())
	}

	// Delete
	w = doJSON(r, http.MethodDelete, "/api/mindmaps/file?path=archive", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("DELETE status=%d body=%s", w.Code, w.Body.String())
	}
}

func TestXMindModernRoundTripWithLosslessImage(t *testing.T) {
	r, _ := setupMindMapRouter(t)
	pngBytes := makeTestPNG(t, 200, 100)

	modernJSON, _ := json.Marshal([]map[string]any{
		{
			"id":    "sheet-1",
			"class": "sheet",
			"title": "Product Design",
			"rootTopic": map[string]any{
				"id":             "root-1",
				"class":          "topic",
				"title":          "Launch Plan",
				"structureClass": "org.xmind.ui.map.unbalanced",
				"notes":          map[string]any{"plain": map[string]any{"content": "Top level note"}},
				"labels":         []string{"v1", "core"},
				"markers":        []map[string]any{{"markerId": "priority-1"}},
				"image":          map[string]any{"src": "xap:resources/hero.png", "width": 320, "height": 160},
				"children": map[string]any{
					"attached": []map[string]any{
						{
							"id":          "child-1",
							"title":       "Backend",
							"branch":      "folded",
							"href":        "https://example.com",
							"customWidth": 280,
							"style": map[string]any{
								"properties": map[string]any{
									"svg:fill":     "#123456",
									"fo:color":     "#ffffff",
									"line-color":   "#38bdf8",
									"fo:font-size": "22pt",
									"line-class":   "org.xmind.branchConnection.straight",
								},
							},
						},
					},
				},
			},
		},
		{
			"id":    "sheet-2",
			"title": "Org Chart",
			"rootTopic": map[string]any{
				"id":             "root-2",
				"title":          "Team",
				"structureClass": "org.xmind.ui.org-chart.down",
			},
		},
	})

	archive := makeZip(t, map[string][]byte{
		"content.json":       modernJSON,
		"resources/hero.png": pngBytes,
	})

	// Import modern .xmind
	w := uploadXMind(t, r, "Launch.xmind", archive)
	if w.Code != http.StatusCreated {
		t.Fatalf("import modern xmind status=%d body=%s", w.Code, w.Body.String())
	}
	var impResp struct {
		Path           string             `json:"path"`
		ImportedAssets int                `json:"importedAssets"`
		Doc            mindmap.MindMapDoc `json:"doc"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &impResp); err != nil {
		t.Fatalf("unmarshal import: %v", err)
	}
	if impResp.ImportedAssets != 1 || len(impResp.Doc.Sheets) != 2 {
		t.Fatalf("unexpected import result: assets=%d sheets=%d", impResp.ImportedAssets, len(impResp.Doc.Sheets))
	}
	root := impResp.Doc.Sheets[0].RootTopic
	if impResp.Doc.Sheets[0].Layout != mindmap.LayoutMindMap {
		t.Fatalf("expected mindmap layout, got %s", impResp.Doc.Sheets[0].Layout)
	}
	if impResp.Doc.Sheets[1].Layout != mindmap.LayoutOrgDown {
		t.Fatalf("expected org-down layout, got %s", impResp.Doc.Sheets[1].Layout)
	}
	if root.Image == nil || root.Image.AssetHash == "" {
		t.Fatalf("expected imported assetHash on root image, got %+v", root.Image)
	}
	if root.Image.DisplayWidth != 320 || root.Image.DisplayHeight != 160 {
		t.Fatalf("expected displayWidth/Height=320x160, got %+v", root.Image)
	}
	if root.Notes != "Top level note" || len(root.Labels) != 2 || len(root.Markers) != 1 {
		t.Fatalf("missing topic metadata: %+v", root)
	}
	child := root.Children[0]
	if !child.Collapsed || child.Href != "https://example.com" || child.Style == nil || child.Style.Fill != "#123456" {
		t.Fatalf("unexpected child metadata: %+v", child)
	}
	if child.Style.FontSize != 22 || child.Style.Width != 280 || child.Style.BranchShape != "straight" {
		t.Fatalf("expected child size/shape 22/280/straight, got %+v", child.Style)
	}

	// Verify PUT/GET persists sheet.BranchShape and style fields cleanly
	impResp.Doc.Sheets[0].BranchShape = "tapered"
	putBody, _ := json.Marshal(map[string]any{
		"path": impResp.Path,
		"doc":  impResp.Doc,
	})
	wPut := httptest.NewRecorder()
	reqPut := httptest.NewRequest(http.MethodPut, "/api/mindmaps/file", bytes.NewReader(putBody))
	reqPut.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(wPut, reqPut)
	if wPut.Code != http.StatusOK {
		t.Fatalf("PUT mindmap failed: status=%d body=%s", wPut.Code, wPut.Body.String())
	}
	wGet := httptest.NewRecorder()
	r.ServeHTTP(wGet, httptest.NewRequest(http.MethodGet, "/api/mindmaps/file?path="+url.QueryEscape(impResp.Path), nil))
	if wGet.Code != http.StatusOK {
		t.Fatalf("GET mindmap failed: status=%d body=%s", wGet.Code, wGet.Body.String())
	}
	var getResp struct {
		Doc mindmap.MindMapDoc `json:"doc"`
	}
	if err := json.Unmarshal(wGet.Body.Bytes(), &getResp); err != nil {
		t.Fatalf("unmarshal GET: %v", err)
	}
	if getResp.Doc.Sheets[0].BranchShape != "tapered" {
		t.Fatalf("expected persisted sheet branchShape=tapered, got %q", getResp.Doc.Sheets[0].BranchShape)
	}
	gotChildStyle := getResp.Doc.Sheets[0].RootTopic.Children[0].Style
	if gotChildStyle == nil || gotChildStyle.FontSize != 22 || gotChildStyle.Width != 280 || gotChildStyle.BranchShape != "straight" {
		t.Fatalf("expected persisted child style 22/280/straight, got %+v", gotChildStyle)
	}

	// Verify asset original served losslessly
	wAsset := httptest.NewRecorder()
	r.ServeHTTP(wAsset, httptest.NewRequest(http.MethodGet, "/api/assets/"+root.Image.AssetHash+"?type=original", nil))
	if wAsset.Code != http.StatusOK || !bytes.Equal(wAsset.Body.Bytes(), pngBytes) {
		t.Fatalf("lossless asset mismatch: status=%d len=%d want=%d", wAsset.Code, wAsset.Body.Len(), len(pngBytes))
	}

	// Export back to .xmind
	wExp := httptest.NewRecorder()
	r.ServeHTTP(wExp, httptest.NewRequest(http.MethodGet, "/api/mindmaps/export-xmind?path="+url.QueryEscape(impResp.Path), nil))
	if wExp.Code != http.StatusOK {
		t.Fatalf("export xmind status=%d body=%s", wExp.Code, wExp.Body.String())
	}

	// Re-import exported archive and confirm lossless round-trip
	wRe := uploadXMind(t, r, "RoundTrip.xmind", wExp.Body.Bytes())
	if wRe.Code != http.StatusCreated {
		t.Fatalf("re-import status=%d body=%s", wRe.Code, wRe.Body.String())
	}
	var reResp struct {
		Doc mindmap.MindMapDoc `json:"doc"`
	}
	_ = json.Unmarshal(wRe.Body.Bytes(), &reResp)
	if len(reResp.Doc.Sheets) != 2 || reResp.Doc.Sheets[0].RootTopic.Image == nil {
		t.Fatalf("round-trip lost sheets or image: %+v", reResp.Doc)
	}
	if reResp.Doc.Sheets[0].RootTopic.Image.AssetHash != root.Image.AssetHash {
		t.Fatalf("round-trip asset hash mismatch: got %s want %s", reResp.Doc.Sheets[0].RootTopic.Image.AssetHash, root.Image.AssetHash)
	}
	if reResp.Doc.Sheets[0].RootTopic.Image.DisplayWidth != 320 || reResp.Doc.Sheets[0].RootTopic.Image.DisplayHeight != 160 {
		t.Fatalf("round-trip display size mismatch: got %+v", reResp.Doc.Sheets[0].RootTopic.Image)
	}
	reRootStyle := reResp.Doc.Sheets[0].RootTopic.Style
	if reRootStyle == nil || reRootStyle.BranchShape != "tapered" {
		t.Fatalf("round-trip root branchShape mismatch (from sheet.BranchShape): got %+v", reRootStyle)
	}
	reChildStyle := reResp.Doc.Sheets[0].RootTopic.Children[0].Style
	if reChildStyle == nil || reChildStyle.FontSize != 22 || reChildStyle.Width != 280 || reChildStyle.BranchShape != "straight" {
		t.Fatalf("round-trip child size/shape mismatch: got %+v", reChildStyle)
	}
}

func TestXMindLegacyXMLImport(t *testing.T) {
	r, _ := setupMindMapRouter(t)
	pngBytes := makeTestPNG(t, 120, 80)

	legacyXML := []byte(`<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink">
  <sheet id="s1">
    <title>Legacy Sheet</title>
    <topic id="t1" structure-class="org.xmind.ui.logic.right">
      <title>XMind 8 Root</title>
      <notes><plain>Legacy note body</plain></notes>
      <labels><label>legacy</label></labels>
      <marker-refs><marker-ref marker-id="task-done"/></marker-refs>
      <xhtml:img src="xap:attachments/pic.png" width="120" height="80"/>
      <children>
        <topics type="attached">
          <topic id="t2" branch="folded" xlink:href="https://opencortex.local">
            <title>Child A</title>
          </topic>
        </topics>
      </children>
    </topic>
  </sheet>
</xmap-content>`)

	archive := makeZip(t, map[string][]byte{
		"content.xml":         legacyXML,
		"attachments/pic.png": pngBytes,
	})

	w := uploadXMind(t, r, "Legacy.xmind", archive)
	if w.Code != http.StatusCreated {
		t.Fatalf("import legacy xmind status=%d body=%s", w.Code, w.Body.String())
	}
	var resp struct {
		ImportedAssets int                `json:"importedAssets"`
		Doc            mindmap.MindMapDoc `json:"doc"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &resp)
	if resp.ImportedAssets != 1 {
		t.Fatalf("expected 1 imported asset, got %d", resp.ImportedAssets)
	}
	root := resp.Doc.Sheets[0].RootTopic
	if root.Title != "XMind 8 Root" || root.Notes != "Legacy note body" || len(root.Labels) != 1 || len(root.Markers) != 1 {
		t.Fatalf("unexpected legacy root: %+v", root)
	}
	if root.Image == nil || root.Image.AssetHash == "" {
		t.Fatalf("expected legacy image hash, got %+v", root.Image)
	}
	if len(root.Children) != 1 || root.Children[0].Title != "Child A" || !root.Children[0].Collapsed {
		t.Fatalf("unexpected legacy children: %+v", root.Children)
	}
}

func TestXMindBranchShapeRoundTrip(t *testing.T) {
	r, _ := setupMindMapRouter(t)

	modernJSON, _ := json.Marshal([]map[string]any{
		{
			"id":    "sheet-bs",
			"class": "sheet",
			"title": "Branch Shapes",
			"rootTopic": map[string]any{
				"id":             "root-bs",
				"title":          "Root",
				"structureClass": "org.xmind.ui.logic.right",
				"children": map[string]any{
					"attached": []map[string]any{
						{
							"id":    "c-arc",
							"title": "Arc",
							"style": map[string]any{
								"properties": map[string]any{"line-class": "org.xmind.branchConnection.arc"},
							},
						},
						{
							"id":    "c-bight",
							"title": "Bight",
							"style": map[string]any{
								"properties": map[string]any{"line-class": "org.xmind.branchConnection.bight"},
							},
						},
						{
							"id":    "c-folded",
							"title": "Folded",
							"style": map[string]any{
								"properties": map[string]any{"line-class": "org.xmind.branchConnection.folded"},
							},
						},
						{
							"id":    "c-rfolded",
							"title": "RoundedFolded",
							"style": map[string]any{
								"properties": map[string]any{"line-class": "org.xmind.branchConnection.roundedFolded"},
							},
						},
					},
				},
			},
		},
	})

	archive := makeZip(t, map[string][]byte{"content.json": modernJSON})
	w := uploadXMind(t, r, "Shapes.xmind", archive)
	if w.Code != http.StatusCreated {
		t.Fatalf("import shapes xmind status=%d body=%s", w.Code, w.Body.String())
	}
	var impResp struct {
		Path string             `json:"path"`
		Doc  mindmap.MindMapDoc `json:"doc"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &impResp); err != nil {
		t.Fatalf("unmarshal import: %v", err)
	}
	want := []string{"arc", "bight", "folded", "folded"}
	for i, wShape := range want {
		st := impResp.Doc.Sheets[0].RootTopic.Children[i].Style
		if st == nil || st.BranchShape != wShape {
			t.Fatalf("import child %d: got %+v want branchShape=%q", i, st, wShape)
		}
	}

	wExp := httptest.NewRecorder()
	r.ServeHTTP(wExp, httptest.NewRequest(http.MethodGet, "/api/mindmaps/export-xmind?path="+url.QueryEscape(impResp.Path), nil))
	if wExp.Code != http.StatusOK {
		t.Fatalf("export shapes xmind status=%d body=%s", wExp.Code, wExp.Body.String())
	}
	wRe := uploadXMind(t, r, "ShapesRT.xmind", wExp.Body.Bytes())
	if wRe.Code != http.StatusCreated {
		t.Fatalf("re-import shapes status=%d body=%s", wRe.Code, wRe.Body.String())
	}
	var reResp struct {
		Doc mindmap.MindMapDoc `json:"doc"`
	}
	if err := json.Unmarshal(wRe.Body.Bytes(), &reResp); err != nil {
		t.Fatalf("unmarshal re-import: %v", err)
	}
	for i, wShape := range want {
		st := reResp.Doc.Sheets[0].RootTopic.Children[i].Style
		if st == nil || st.BranchShape != wShape {
			t.Fatalf("round-trip child %d: got %+v want branchShape=%q", i, st, wShape)
		}
	}
}

func TestMindMapSheetThemePersistenceAndXMindExport(t *testing.T) {
	r, _ := setupMindMapRouter(t)
	showGrid := false
	doc := mindmap.NewDefaultDoc("Theme Test")
	doc.Sheets[0].Theme = &mindmap.SheetTheme{
		Preset:    "midnight-neon",
		CanvasBg:  "#101828",
		RootFill:  "#7C3AED",
		LineColor: "#94A3B8",
		ShowGrid:  &showGrid,
		NodeStyle: "boxed",
	}

	createBody, _ := json.Marshal(map[string]any{
		"path": "theme-test",
		"type": "file",
		"doc":  doc,
	})
	wCreate := httptest.NewRecorder()
	reqCreate := httptest.NewRequest(http.MethodPost, "/api/mindmaps/file", bytes.NewReader(createBody))
	reqCreate.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(wCreate, reqCreate)
	if wCreate.Code != http.StatusCreated {
		t.Fatalf("create theme mindmap status=%d body=%s", wCreate.Code, wCreate.Body.String())
	}
	var created struct {
		Path string `json:"path"`
	}
	if err := json.Unmarshal(wCreate.Body.Bytes(), &created); err != nil {
		t.Fatalf("unmarshal create: %v", err)
	}

	// Verify GET persists SheetTheme fields
	wGet := httptest.NewRecorder()
	r.ServeHTTP(wGet, httptest.NewRequest(http.MethodGet, "/api/mindmaps/file?path="+url.QueryEscape(created.Path), nil))
	if wGet.Code != http.StatusOK {
		t.Fatalf("GET theme mindmap status=%d body=%s", wGet.Code, wGet.Body.String())
	}
	var getResp struct {
		Doc mindmap.MindMapDoc `json:"doc"`
	}
	if err := json.Unmarshal(wGet.Body.Bytes(), &getResp); err != nil {
		t.Fatalf("unmarshal get: %v", err)
	}
	got := getResp.Doc.Sheets[0].Theme
	if got == nil || got.Preset != "midnight-neon" || got.CanvasBg != "#101828" || got.RootFill != "#7C3AED" || got.LineColor != "#94A3B8" || got.NodeStyle != "boxed" || got.ShowGrid == nil || *got.ShowGrid {
		t.Fatalf("unexpected persisted sheet theme: %+v", got)
	}

	// Export to .xmind and verify re-import preserves sheet.xmindRaw.theme colors
	wExp := httptest.NewRecorder()
	r.ServeHTTP(wExp, httptest.NewRequest(http.MethodGet, "/api/mindmaps/export-xmind?path="+url.QueryEscape(created.Path), nil))
	if wExp.Code != http.StatusOK {
		t.Fatalf("export theme xmind status=%d body=%s", wExp.Code, wExp.Body.String())
	}
	wRe := uploadXMind(t, r, "ThemeRT.xmind", wExp.Body.Bytes())
	if wRe.Code != http.StatusCreated {
		t.Fatalf("re-import theme xmind status=%d body=%s", wRe.Code, wRe.Body.String())
	}
	var reResp struct {
		Doc mindmap.MindMapDoc `json:"doc"`
	}
	if err := json.Unmarshal(wRe.Body.Bytes(), &reResp); err != nil {
		t.Fatalf("unmarshal re-import: %v", err)
	}
	themeMap, ok := reResp.Doc.Sheets[0].XMindRaw["theme"].(map[string]any)
	if !ok {
		t.Fatalf("expected xmindRaw.theme in re-imported sheet, got %+v", reResp.Doc.Sheets[0].XMindRaw)
	}
	mapProps := themeMap["map"].(map[string]any)["properties"].(map[string]any)
	centralProps := themeMap["centralTopic"].(map[string]any)["properties"].(map[string]any)
	if mapProps["svg:fill"] != "#101828" || centralProps["svg:fill"] != "#7C3AED" || centralProps["line-color"] != "#94A3B8" {
		t.Fatalf("unexpected exported xmind theme props: map=%+v central=%+v", mapProps, centralProps)
	}
}

func TestXMindEquationRoundTrip(t *testing.T) {
	r, _ := setupMindMapRouter(t)

	modernJSON, _ := json.Marshal([]map[string]any{
		{
			"id":    "sheet-eq",
			"class": "sheet",
			"title": "Math",
			"rootTopic": map[string]any{
				"id":             "root-eq",
				"title":          "Probability",
				"structureClass": "org.xmind.ui.logic.right",
				"children": map[string]any{
					"attached": []map[string]any{
						{
							"id":    "c-eq-1",
							"title": "",
							"extensions": []map[string]any{
								{
									"provider": "org.xmind.ui.mathJax",
									"content": map[string]any{
										"content": `P\{(X,Y)\in D\}=\iint_\limits{D}f(x,y)dxdy`,
									},
								},
							},
						},
					},
				},
			},
		},
	})

	archive := makeZip(t, map[string][]byte{"content.json": modernJSON})
	w := uploadXMind(t, r, "MathEq.xmind", archive)
	if w.Code != http.StatusCreated {
		t.Fatalf("import equation xmind status=%d body=%s", w.Code, w.Body.String())
	}
	var impResp struct {
		Path string             `json:"path"`
		Doc  mindmap.MindMapDoc `json:"doc"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &impResp); err != nil {
		t.Fatalf("unmarshal import: %v", err)
	}
	wantEq := `P\{(X,Y)\in D\}=\iint_\limits{D}f(x,y)dxdy`
	gotEq := impResp.Doc.Sheets[0].RootTopic.Children[0].Equation
	if gotEq != wantEq {
		t.Fatalf("import equation mismatch: got %q want %q", gotEq, wantEq)
	}

	wExp := httptest.NewRecorder()
	r.ServeHTTP(wExp, httptest.NewRequest(http.MethodGet, "/api/mindmaps/export-xmind?path="+url.QueryEscape(impResp.Path), nil))
	if wExp.Code != http.StatusOK {
		t.Fatalf("export equation xmind status=%d body=%s", wExp.Code, wExp.Body.String())
	}
	wRe := uploadXMind(t, r, "MathEqRT.xmind", wExp.Body.Bytes())
	if wRe.Code != http.StatusCreated {
		t.Fatalf("re-import equation status=%d body=%s", wRe.Code, wRe.Body.String())
	}
	var reResp struct {
		Doc mindmap.MindMapDoc `json:"doc"`
	}
	if err := json.Unmarshal(wRe.Body.Bytes(), &reResp); err != nil {
		t.Fatalf("unmarshal re-import: %v", err)
	}
	reEq := reResp.Doc.Sheets[0].RootTopic.Children[0].Equation
	if reEq != wantEq {
		t.Fatalf("round-trip equation mismatch: got %q want %q", reEq, wantEq)
	}
}
