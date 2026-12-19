package assets_test

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/api"
	"github.com/opencortex-dev/opencortex/server/internal/config"
	"github.com/opencortex-dev/opencortex/server/internal/module/assets"
	"github.com/opencortex-dev/opencortex/server/internal/storage"
)

func setupAssetsRouter(t *testing.T, token string) (*gin.Engine, string) {
	t.Helper()
	gin.SetMode(gin.TestMode)

	vaultDir := t.TempDir()
	if err := storage.InitVaultDirs(vaultDir); err != nil {
		t.Fatalf("InitVaultDirs: %v", err)
	}
	db, err := storage.OpenSQLite(filepath.Join(vaultDir, "data", "vault.db"))
	if err != nil {
		t.Fatalf("OpenSQLite: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	return api.NewRouter(config.Config{
		Port:     "0",
		VaultDir: vaultDir,
		Token:    token,
	}, db), vaultDir
}

func makeMultipartUpload(t *testing.T, field, filename string, data []byte) (*bytes.Buffer, string) {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile(field, filename)
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatalf("Write part: %v", err)
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("writer.Close: %v", err)
	}
	return &body, writer.FormDataContentType()
}

func makeTestPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{R: uint8(x % 256), G: uint8(y % 256), B: 180, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png.Encode: %v", err)
	}
	return buf.Bytes()
}

func TestLosslessImageUploadDedupAndThumb(t *testing.T) {
	r, _ := setupAssetsRouter(t, "")
	origBytes := makeTestPNG(t, 1200, 600)

	// Upload first time
	body, ctype := makeMultipartUpload(t, "file", "shot.png", origBytes)
	req := httptest.NewRequest(http.MethodPost, "/api/assets/upload", body)
	req.Header.Set("Content-Type", ctype)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("upload status=%d body=%s", w.Code, w.Body.String())
	}
	var resp assets.AssetResponse
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal upload response: %v", err)
	}
	if resp.Kind != "image" || resp.MimeType != "image/png" {
		t.Fatalf("unexpected kind/mime: %+v", resp)
	}
	if resp.Width == nil || *resp.Width != 1200 || resp.Height == nil || *resp.Height != 600 {
		t.Fatalf("unexpected dimensions: %+v", resp)
	}

	// Upload second time -> deduplicated to identical hash
	body2, ctype2 := makeMultipartUpload(t, "file", "shot-copy.png", origBytes)
	req2 := httptest.NewRequest(http.MethodPost, "/api/assets/upload", body2)
	req2.Header.Set("Content-Type", ctype2)
	w2 := httptest.NewRecorder()
	r.ServeHTTP(w2, req2)
	var resp2 assets.AssetResponse
	_ = json.Unmarshal(w2.Body.Bytes(), &resp2)
	if resp2.Hash != resp.Hash {
		t.Fatalf("expected deduplicated hash %s, got %s", resp.Hash, resp2.Hash)
	}

	// Fetch original -> byte-for-byte identical (lossless!)
	reqOrig := httptest.NewRequest(http.MethodGet, resp.URL, nil)
	wOrig := httptest.NewRecorder()
	r.ServeHTTP(wOrig, reqOrig)
	if wOrig.Code != http.StatusOK {
		t.Fatalf("GET original status=%d", wOrig.Code)
	}
	gotOrig, _ := io.ReadAll(wOrig.Body)
	if !bytes.Equal(gotOrig, origBytes) {
		t.Fatalf("original image bytes differ: got %d want %d", len(gotOrig), len(origBytes))
	}

	// Fetch thumbnail -> downscaled longest side == 800
	reqThumb := httptest.NewRequest(http.MethodGet, resp.ThumbURL, nil)
	wThumb := httptest.NewRecorder()
	r.ServeHTTP(wThumb, reqThumb)
	if wThumb.Code != http.StatusOK {
		t.Fatalf("GET thumb status=%d", wThumb.Code)
	}
	thumbImg, _, err := image.Decode(wThumb.Body)
	if err != nil {
		t.Fatalf("decode thumb: %v", err)
	}
	if thumbImg.Bounds().Dx() != 800 || thumbImg.Bounds().Dy() != 400 {
		t.Fatalf("expected 800x400 thumb, got %dx%d", thumbImg.Bounds().Dx(), thumbImg.Bounds().Dy())
	}

	// Invalid hash rejected with 400
	reqBad := httptest.NewRequest(http.MethodGet, "/api/assets/not-a-valid-hash", nil)
	wBad := httptest.NewRecorder()
	r.ServeHTTP(wBad, reqBad)
	if wBad.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid hash, got %d", wBad.Code)
	}
}

func TestVideoRangeAndQueryTokenAuth(t *testing.T) {
	const secret = "test-secret-token"
	r, _ := setupAssetsRouter(t, secret)

	fakeVideo := bytes.Repeat([]byte("0123456789"), 100) // 1000 bytes

	// Upload without token -> 401
	bodyUnauth, ctypeUnauth := makeMultipartUpload(t, "file", "clip.mp4", fakeVideo)
	reqUnauth := httptest.NewRequest(http.MethodPost, "/api/assets/upload", bodyUnauth)
	reqUnauth.Header.Set("Content-Type", ctypeUnauth)
	wUnauth := httptest.NewRecorder()
	r.ServeHTTP(wUnauth, reqUnauth)
	if wUnauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", wUnauth.Code)
	}

	// Upload with Bearer token -> 200
	body, ctype := makeMultipartUpload(t, "file", "clip.mp4", fakeVideo)
	req := httptest.NewRequest(http.MethodPost, "/api/assets/upload", body)
	req.Header.Set("Content-Type", ctype)
	req.Header.Set("Authorization", "Bearer "+secret)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("upload video status=%d body=%s", w.Code, w.Body.String())
	}
	var resp assets.AssetResponse
	_ = json.Unmarshal(w.Body.Bytes(), &resp)
	if resp.Kind != "video" {
		t.Fatalf("expected kind video, got %q", resp.Kind)
	}

	// GET video with ?token= and Range header -> 206 Partial Content
	reqRange := httptest.NewRequest(http.MethodGet, resp.URL+"&token="+secret, nil)
	reqRange.Header.Set("Range", "bytes=0-99")
	wRange := httptest.NewRecorder()
	r.ServeHTTP(wRange, reqRange)
	if wRange.Code != http.StatusPartialContent {
		t.Fatalf("expected 206 Partial Content, got %d (%s)", wRange.Code, wRange.Body.String())
	}
	if cr := wRange.Header().Get("Content-Range"); cr != "bytes 0-99/1000" {
		t.Fatalf("unexpected Content-Range: %q", cr)
	}
	if wRange.Body.Len() != 100 {
		t.Fatalf("expected 100 bytes, got %d", wRange.Body.Len())
	}

	// GET video with wrong ?token= -> 401
	reqBadTok := httptest.NewRequest(http.MethodGet, resp.URL+"&token=wrong", nil)
	wBadTok := httptest.NewRecorder()
	r.ServeHTTP(wBadTok, reqBadTok)
	if wBadTok.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 with bad query token, got %d", wBadTok.Code)
	}
}

func TestAssetsStatsAndGC(t *testing.T) {
	r, vaultDir := setupAssetsRouter(t, "")

	// Upload two distinct PNG images.
	img1 := makeTestPNG(t, 120, 80)
	img2 := makeTestPNG(t, 160, 90)

	upload := func(name string, data []byte) assets.AssetResponse {
		body, ctype := makeMultipartUpload(t, "file", name, data)
		req := httptest.NewRequest(http.MethodPost, "/api/assets/upload", body)
		req.Header.Set("Content-Type", ctype)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("upload %s status=%d body=%s", name, w.Code, w.Body.String())
		}
		var resp assets.AssetResponse
		if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
			t.Fatalf("unmarshal %s: %v", name, err)
		}
		return resp
	}

	kept := upload("kept.png", img1)
	orphan := upload("orphan.png", img2)

	// Reference only kept in a markdown note.
	notePath := filepath.Join(vaultDir, "notes", "ref.md")
	if err := os.WriteFile(notePath, []byte("# Ref\n\n![kept]("+kept.URL+")\n"), 0o644); err != nil {
		t.Fatalf("write note: %v", err)
	}

	// Verify stats report 2 assets and 1 orphan.
	reqStats := httptest.NewRequest(http.MethodGet, "/api/assets/stats", nil)
	wStats := httptest.NewRecorder()
	r.ServeHTTP(wStats, reqStats)
	if wStats.Code != http.StatusOK {
		t.Fatalf("GET /stats status=%d body=%s", wStats.Code, wStats.Body.String())
	}
	var st assets.StorageStatsResponse
	if err := json.Unmarshal(wStats.Body.Bytes(), &st); err != nil {
		t.Fatalf("unmarshal stats: %v", err)
	}
	if st.NoteCount != 1 || st.AssetCount != 2 || st.OrphanCount != 1 {
		t.Fatalf("unexpected stats: %+v", st)
	}
	if st.AssetBytes <= 0 || st.OrphanBytes <= 0 {
		t.Fatalf("expected positive byte counts, got %+v", st)
	}

	// Run GC with graceSeconds=0.
	reqGC := httptest.NewRequest(http.MethodPost, "/api/assets/gc?graceSeconds=0", nil)
	wGC := httptest.NewRecorder()
	r.ServeHTTP(wGC, reqGC)
	if wGC.Code != http.StatusOK {
		t.Fatalf("POST /gc status=%d body=%s", wGC.Code, wGC.Body.String())
	}
	var gcResp struct {
		DeletedCount int   `json:"deletedCount"`
		FreedBytes   int64 `json:"freedBytes"`
	}
	if err := json.Unmarshal(wGC.Body.Bytes(), &gcResp); err != nil {
		t.Fatalf("unmarshal gc: %v", err)
	}
	if gcResp.DeletedCount != 1 || gcResp.FreedBytes <= 0 {
		t.Fatalf("unexpected gc response: %+v", gcResp)
	}

	// Orphan returns 404; referenced asset still returns 200.
	wOrphan := httptest.NewRecorder()
	r.ServeHTTP(wOrphan, httptest.NewRequest(http.MethodGet, orphan.URL, nil))
	if wOrphan.Code != http.StatusNotFound {
		t.Fatalf("expected orphan 404 after GC, got %d", wOrphan.Code)
	}

	wKept := httptest.NewRecorder()
	r.ServeHTTP(wKept, httptest.NewRequest(http.MethodGet, kept.URL, nil))
	if wKept.Code != http.StatusOK {
		t.Fatalf("expected kept 200 after GC, got %d", wKept.Code)
	}
}
