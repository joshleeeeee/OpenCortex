package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/config"
)

const (
	githubLatestReleaseURL = "https://api.github.com/repos/joshleeeeee/OpenCortex/releases/latest"
	updateCacheTTL         = 10 * time.Minute
)

type UpdateCheckResponse struct {
	CurrentVersion string `json:"currentVersion"`
	LatestVersion  string `json:"latestVersion"`
	HasUpdate      bool   `json:"hasUpdate"`
	ReleaseURL     string `json:"releaseUrl"`
	ReleaseNotes   string `json:"releaseNotes"`
	AssetName      string `json:"assetName"`
	AssetURL       string `json:"assetUrl"`
	AssetSize      int64  `json:"assetSize"`
	CheckedAt      int64  `json:"checkedAt"`
}

type githubRelease struct {
	TagName string        `json:"tag_name"`
	HTMLURL string        `json:"html_url"`
	Body    string        `json:"body"`
	Assets  []githubAsset `json:"assets"`
}

type githubAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
	Size               int64  `json:"size"`
}

type updateChecker struct {
	mu      sync.Mutex
	cached  *UpdateCheckResponse
	fetched time.Time
	client  *http.Client
}

func newUpdateChecker() *updateChecker {
	return &updateChecker{
		client: &http.Client{Timeout: 8 * time.Second},
	}
}

func (u *updateChecker) handleCheck(c *gin.Context) {
	force := c.Query("force") == "1" || c.Query("force") == "true"

	u.mu.Lock()
	if !force && u.cached != nil && time.Since(u.fetched) < updateCacheTTL {
		resp := *u.cached
		u.mu.Unlock()
		c.JSON(http.StatusOK, resp)
		return
	}
	u.mu.Unlock()

	req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodGet, githubLatestReleaseURL, nil)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "OpenCortex/"+config.Version)

	res, err := u.client.Do(req)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": fmt.Sprintf("failed to reach GitHub: %v", err)})
		return
	}
	defer res.Body.Close()

	if res.StatusCode != http.StatusOK {
		c.JSON(http.StatusBadGateway, gin.H{"error": fmt.Sprintf("GitHub API returned HTTP %d", res.StatusCode)})
		return
	}

	var rel githubRelease
	if err := json.NewDecoder(res.Body).Decode(&rel); err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "invalid GitHub release response"})
		return
	}

	asset := pickBestAsset(rel.Assets, runtime.GOOS, runtime.GOARCH)
	resp := UpdateCheckResponse{
		CurrentVersion: normalizeVersion(config.Version),
		LatestVersion:  normalizeVersion(rel.TagName),
		HasUpdate:      compareSemver(rel.TagName, config.Version) > 0,
		ReleaseURL:     rel.HTMLURL,
		ReleaseNotes:   rel.Body,
		CheckedAt:      time.Now().UnixMilli(),
	}
	if asset != nil {
		resp.AssetName = asset.Name
		resp.AssetURL = asset.BrowserDownloadURL
		resp.AssetSize = asset.Size
	}

	u.mu.Lock()
	u.cached = &resp
	u.fetched = time.Now()
	u.mu.Unlock()

	c.JSON(http.StatusOK, resp)
}

func normalizeVersion(v string) string {
	return strings.TrimPrefix(strings.TrimSpace(v), "v")
}

// compareSemver returns 1 if a > b, -1 if a < b, 0 if equal.
func compareSemver(a, b string) int {
	pa := parseSemverParts(a)
	pb := parseSemverParts(b)
	for i := 0; i < 3; i++ {
		if pa[i] > pb[i] {
			return 1
		}
		if pa[i] < pb[i] {
			return -1
		}
	}
	return 0
}

func parseSemverParts(v string) [3]int {
	s := normalizeVersion(v)
	if idx := strings.IndexAny(s, "-+"); idx >= 0 {
		s = s[:idx]
	}
	parts := strings.Split(s, ".")
	var out [3]int
	for i := 0; i < len(parts) && i < 3; i++ {
		n, err := strconv.Atoi(parts[i])
		if err == nil {
			out[i] = n
		}
	}
	return out
}

func pickBestAsset(assets []githubAsset, goos, goarch string) *githubAsset {
	// Prefer installer assets for desktop OSes first.
	preferred := []string{}
	switch goos {
	case "windows":
		preferred = append(preferred, "setup-"+goarch+".exe", "windows-"+goarch+".exe", "windows-"+goarch+".zip")
	case "darwin":
		preferred = append(preferred, "darwin-universal.dmg", "darwin-"+goarch+".dmg", "darwin-"+goarch)
	case "linux":
		preferred = append(preferred, "linux-"+goarch)
	}

	for _, suffix := range preferred {
		for i := range assets {
			lower := strings.ToLower(assets[i].Name)
			if strings.Contains(lower, suffix) {
				return &assets[i]
			}
		}
	}
	return nil
}
