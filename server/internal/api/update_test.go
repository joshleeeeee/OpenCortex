package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

const sampleReleasesAtom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Release notes from OpenCortex</title>
  <entry>
    <id>tag:github.com,2008:Repository/1/v9.9.9</id>
    <link rel="alternate" type="text/html" href="https://github.com/joshleeeeee/OpenCortex/releases/tag/v9.9.9"/>
    <title>OpenCortex v9.9.9</title>
    <content type="html">&lt;h1&gt;OpenCortex v9.9.9&lt;/h1&gt;
&lt;h2&gt;更新内容&lt;/h2&gt;
&lt;ul&gt;
&lt;li&gt;修复更新检查在 GitHub API 限流时失败的问题&lt;/li&gt;
&lt;li&gt;新增 &amp;amp; 支持&lt;/li&gt;
&lt;/ul&gt;</content>
  </entry>
</feed>`

func TestUpdateCheckFallsBackToAtomFeed(t *testing.T) {
	gin.SetMode(gin.TestMode)
	mux := http.NewServeMux()
	mux.HandleFunc("/api", func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, `{"message":"API rate limit exceeded"}`, http.StatusForbidden)
	})
	mux.HandleFunc("/atom", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/atom+xml")
		_, _ = w.Write([]byte(sampleReleasesAtom))
	})
	mux.HandleFunc("/download/", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	checker := &updateChecker{
		client:          srv.Client(),
		apiURL:          srv.URL + "/api",
		atomURL:         srv.URL + "/atom",
		downloadBaseURL: srv.URL + "/download",
	}

	r := gin.New()
	r.GET("/api/system/update-check", checker.handleCheck)

	req := httptest.NewRequest(http.MethodGet, "/api/system/update-check?force=1", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 from fallback feed, got %d: %s", w.Code, w.Body.String())
	}
	var resp UpdateCheckResponse
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("invalid response: %v", err)
	}
	if resp.LatestVersion != "9.9.9" {
		t.Fatalf("latestVersion = %q, want 9.9.9", resp.LatestVersion)
	}
	if !resp.HasUpdate {
		t.Fatalf("expected hasUpdate=true")
	}
	if resp.ReleaseURL != "https://github.com/joshleeeeee/OpenCortex/releases/tag/v9.9.9" {
		t.Fatalf("releaseUrl = %q", resp.ReleaseURL)
	}
	expected := expectedReleaseAsset("v9.9.9", runtime.GOOS, runtime.GOARCH, srv.URL+"/download")
	if expected != nil {
		if resp.AssetName != expected.Name {
			t.Fatalf("assetName = %q, want %q", resp.AssetName, expected.Name)
		}
		if resp.AssetURL != expected.BrowserDownloadURL {
			t.Fatalf("assetUrl = %q, want %q", resp.AssetURL, expected.BrowserDownloadURL)
		}
	}
	if !strings.Contains(resp.ReleaseNotes, "修复更新检查") || strings.Contains(resp.ReleaseNotes, "<") {
		t.Fatalf("release notes were not converted to plain text: %q", resp.ReleaseNotes)
	}
}

func TestUpdateCheckReportsErrorWhenBothSourcesFail(t *testing.T) {
	gin.SetMode(gin.TestMode)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "forbidden", http.StatusForbidden)
	}))
	defer srv.Close()

	checker := &updateChecker{
		client:          srv.Client(),
		apiURL:          srv.URL + "/api",
		atomURL:         srv.URL + "/atom",
		downloadBaseURL: srv.URL + "/download",
	}
	r := gin.New()
	r.GET("/api/system/update-check", checker.handleCheck)

	req := httptest.NewRequest(http.MethodGet, "/api/system/update-check?force=1", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusBadGateway {
		t.Fatalf("expected 502, got %d", w.Code)
	}
	if !strings.Contains(w.Body.String(), "HTTP 403") {
		t.Fatalf("expected API 403 details in error, got %s", w.Body.String())
	}
}

func TestExpectedReleaseAsset(t *testing.T) {
	cases := []struct {
		goos, goarch string
		want         string
	}{
		{"windows", "amd64", "OpenCortex-v1.2.3-windows-setup-amd64.exe"},
		{"darwin", "arm64", "OpenCortex-v1.2.3-darwin-universal.dmg"},
		{"linux", "amd64", "opencortex-v1.2.3-linux-amd64"},
		{"linux", "arm64", "opencortex-v1.2.3-linux-arm64"},
	}
	for _, tc := range cases {
		asset := expectedReleaseAsset("v1.2.3", tc.goos, tc.goarch, "https://example.com/download")
		if asset == nil || asset.Name != tc.want {
			t.Fatalf("expectedReleaseAsset(%s/%s) = %+v, want %s", tc.goos, tc.goarch, asset, tc.want)
		}
		if !strings.EqualFold(asset.BrowserDownloadURL, fmt.Sprintf("https://example.com/download/v1.2.3/%s", tc.want)) {
			t.Fatalf("unexpected asset URL: %s", asset.BrowserDownloadURL)
		}
	}
	if got := expectedReleaseAsset("v1.2.3", "plan9", "mips", "https://example.com"); got != nil {
		t.Fatalf("expected nil asset for unsupported platform, got %+v", got)
	}
}

func TestUpdateCheckAtomSkipsUnpublishedAsset(t *testing.T) {
	gin.SetMode(gin.TestMode)
	atom := `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <link rel="alternate" href="https://github.com/joshleeeeee/OpenCortex/releases/tag/v9.9.9"/>
    <title>OpenCortex v9.9.9</title>
    <content type="html">Release v9.9.9</content>
  </entry>
  <entry>
    <link rel="alternate" href="https://github.com/joshleeeeee/OpenCortex/releases/tag/v9.9.8"/>
    <title>OpenCortex v9.9.8</title>
    <content type="html">Published v9.9.8</content>
  </entry>
</feed>`
	mux := http.NewServeMux()
	mux.HandleFunc("/api", func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "rate limited", http.StatusForbidden)
	})
	mux.HandleFunc("/atom", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(atom))
	})
	mux.HandleFunc("/download/v9.9.9/", func(w http.ResponseWriter, r *http.Request) {
		http.NotFound(w, r)
	})
	mux.HandleFunc("/download/v9.9.8/", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	checker := &updateChecker{
		client:          srv.Client(),
		apiURL:          srv.URL + "/api",
		atomURL:         srv.URL + "/atom",
		downloadBaseURL: srv.URL + "/download",
	}
	r := gin.New()
	r.GET("/api/system/update-check", checker.handleCheck)

	req := httptest.NewRequest(http.MethodGet, "/api/system/update-check?force=1", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}
	var resp UpdateCheckResponse
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if resp.LatestVersion != "9.9.8" {
		t.Fatalf("expected fallback to skip unpublished v9.9.9 and pick 9.9.8, got %q", resp.LatestVersion)
	}
}
