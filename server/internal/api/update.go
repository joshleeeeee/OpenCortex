package api

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"regexp"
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
	githubReleasesAtomURL  = "https://github.com/joshleeeeee/OpenCortex/releases.atom"
	githubDownloadBaseURL  = "https://github.com/joshleeeeee/OpenCortex/releases/download"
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
	mu              sync.Mutex
	cached          *UpdateCheckResponse
	fetched         time.Time
	client          *http.Client
	apiURL          string
	atomURL         string
	downloadBaseURL string
}

func newUpdateChecker() *updateChecker {
	return &updateChecker{
		client:          &http.Client{Timeout: 8 * time.Second},
		apiURL:          githubLatestReleaseURL,
		atomURL:         githubReleasesAtomURL,
		downloadBaseURL: githubDownloadBaseURL,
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

	rel, err := u.fetchFromAPI(c.Request.Context())
	if err != nil {
		fallback, fallbackErr := u.fetchFromAtom(c.Request.Context())
		if fallbackErr != nil {
			c.JSON(http.StatusBadGateway, gin.H{
				"error": fmt.Sprintf("%v; release feed fallback failed: %v", err, fallbackErr),
			})
			return
		}
		rel = fallback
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

func (u *updateChecker) fetchFromAPI(ctx context.Context) (*githubRelease, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.apiURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "OpenCortex/"+config.Version)

	res, err := u.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to reach GitHub: %v", err)
	}
	defer res.Body.Close()

	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GitHub API returned HTTP %d", res.StatusCode)
	}

	var rel githubRelease
	if err := json.NewDecoder(res.Body).Decode(&rel); err != nil {
		return nil, errors.New("invalid GitHub release response")
	}
	if strings.TrimSpace(rel.TagName) == "" {
		return nil, errors.New("invalid GitHub release response")
	}
	return &rel, nil
}

type atomFeed struct {
	Entries []atomEntry `xml:"entry"`
}

type atomEntry struct {
	Title   string     `xml:"title"`
	Links   []atomLink `xml:"link"`
	Content string     `xml:"content"`
}

type atomLink struct {
	Href string `xml:"href,attr"`
	Rel  string `xml:"rel,attr"`
}

func (u *updateChecker) fetchFromAtom(ctx context.Context) (*githubRelease, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.atomURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/atom+xml, application/xml;q=0.9, text/xml;q=0.8")
	req.Header.Set("User-Agent", "OpenCortex/"+config.Version)

	res, err := u.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to reach GitHub release feed: %v", err)
	}
	defer res.Body.Close()

	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GitHub release feed returned HTTP %d", res.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	candidates, err := parseAtomReleases(body, runtime.GOOS, runtime.GOARCH, u.downloadBaseURL)
	if err != nil {
		return nil, err
	}
	// Prefer the newest release whose platform asset actually exists (not 404 while CI is still building).
	for i := 0; i < len(candidates) && i < 5; i++ {
		rel := candidates[i]
		if len(rel.Assets) == 0 {
			return rel, nil
		}
		if exists, known := u.probeAssetExists(ctx, rel.Assets[0].BrowserDownloadURL); !known || exists {
			return rel, nil
		}
	}
	return candidates[0], nil
}

// probeAssetExists sends a HEAD request to check whether a release asset has been uploaded.
// Returns (exists, known); when network errors occur, known is false so callers don't wrongly drop the entry.
func (u *updateChecker) probeAssetExists(ctx context.Context, assetURL string) (bool, bool) {
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, assetURL, nil)
	if err != nil {
		return false, false
	}
	req.Header.Set("User-Agent", "OpenCortex/"+config.Version)
	res, err := u.client.Do(req)
	if err != nil {
		return false, false
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return false, true
	}
	return res.StatusCode >= 200 && res.StatusCode < 400, true
}

func parseAtomReleases(feed []byte, goos, goarch, downloadBaseURL string) ([]*githubRelease, error) {
	var parsed atomFeed
	if err := xml.Unmarshal(feed, &parsed); err != nil {
		return nil, fmt.Errorf("invalid GitHub release feed: %v", err)
	}
	if len(parsed.Entries) == 0 {
		return nil, errors.New("GitHub release feed contained no releases")
	}

	out := make([]*githubRelease, 0, len(parsed.Entries))
	for _, entry := range parsed.Entries {
		releaseURL := ""
		for _, link := range entry.Links {
			if link.Rel == "alternate" || link.Rel == "" {
				releaseURL = strings.TrimSpace(link.Href)
				break
			}
		}
		if releaseURL == "" && len(entry.Links) > 0 {
			releaseURL = strings.TrimSpace(entry.Links[0].Href)
		}

		tag := releaseTagFromURL(releaseURL)
		if tag == "" {
			tag = releaseTagFromTitle(entry.Title)
		}
		if tag == "" {
			continue
		}
		if releaseURL == "" {
			releaseURL = fmt.Sprintf("https://github.com/joshleeeeee/OpenCortex/releases/tag/%s", tag)
		}

		rel := &githubRelease{
			TagName: tag,
			HTMLURL: releaseURL,
			Body:    htmlToPlainText(entry.Content),
		}
		if asset := expectedReleaseAsset(tag, goos, goarch, downloadBaseURL); asset != nil {
			rel.Assets = []githubAsset{*asset}
		}
		out = append(out, rel)
	}
	if len(out) == 0 {
		return nil, errors.New("could not determine latest release tag from feed")
	}
	return out, nil
}

func releaseTagFromURL(raw string) string {
	idx := strings.Index(raw, "/releases/tag/")
	if idx < 0 {
		return ""
	}
	tag := raw[idx+len("/releases/tag/"):]
	if end := strings.IndexAny(tag, "/?#"); end >= 0 {
		tag = tag[:end]
	}
	return strings.TrimSpace(tag)
}

func releaseTagFromTitle(title string) string {
	fields := strings.Fields(strings.TrimSpace(title))
	if len(fields) == 0 {
		return ""
	}
	last := fields[len(fields)-1]
	if strings.HasPrefix(last, "v") || (len(last) > 0 && last[0] >= '0' && last[0] <= '9') {
		return last
	}
	return ""
}

var (
	htmlHeadingOpenRE  = regexp.MustCompile(`(?i)<h[1-6][^>]*>`)
	htmlHeadingCloseRE = regexp.MustCompile(`(?i)</h[1-6]>`)
	htmlListItemOpenRE = regexp.MustCompile(`(?i)<li[^>]*>`)
	htmlStrongOpenRE   = regexp.MustCompile(`(?i)<(?:strong|b)(?:\s[^>]*)?>`)
	htmlStrongCloseRE  = regexp.MustCompile(`(?i)</(?:strong|b)>`)
	htmlCodeOpenRE     = regexp.MustCompile(`(?i)<code(?:\s[^>]*)?>`)
	htmlCodeCloseRE    = regexp.MustCompile(`(?i)</code>`)
	htmlBlockTagRE     = regexp.MustCompile(`(?i)</?(?:p|div|li|tr|ul|ol|table|thead|tbody|blockquote|pre)[^>]*>`)
	htmlCellTagRE      = regexp.MustCompile(`(?i)</t[dh]>`)
	htmlBreakTagRE     = regexp.MustCompile(`(?i)<br\s*/?>`)
	htmlAnyTagRE       = regexp.MustCompile(`<[^>]+>`)
)

func htmlToPlainText(raw string) string {
	s := htmlBreakTagRE.ReplaceAllString(raw, "\n")
	s = htmlHeadingOpenRE.ReplaceAllString(s, "\n### ")
	s = htmlHeadingCloseRE.ReplaceAllString(s, "\n")
	s = htmlListItemOpenRE.ReplaceAllString(s, "\n- ")
	s = htmlStrongOpenRE.ReplaceAllString(s, "**")
	s = htmlStrongCloseRE.ReplaceAllString(s, "**")
	s = htmlCodeOpenRE.ReplaceAllString(s, "`")
	s = htmlCodeCloseRE.ReplaceAllString(s, "`")
	s = htmlBlockTagRE.ReplaceAllString(s, "\n")
	s = htmlCellTagRE.ReplaceAllString(s, "\t")
	s = htmlAnyTagRE.ReplaceAllString(s, "")
	s = html.UnescapeString(s)

	lines := strings.Split(s, "\n")
	out := make([]string, 0, len(lines))
	for _, line := range lines {
		line = strings.Join(strings.Fields(line), " ")
		if line != "" && line != "-" && line != "###" {
			out = append(out, line)
		}
	}
	return strings.Join(out, "\n")
}

func expectedReleaseAsset(tag, goos, goarch, downloadBaseURL string) *githubAsset {
	var name string
	switch goos {
	case "windows":
		if goarch == "amd64" {
			name = fmt.Sprintf("OpenCortex-%s-windows-setup-%s.exe", tag, goarch)
		}
	case "darwin":
		name = fmt.Sprintf("OpenCortex-%s-darwin-universal.dmg", tag)
	case "linux":
		name = fmt.Sprintf("opencortex-%s-linux-%s", tag, goarch)
	}
	if name == "" {
		return nil
	}
	base := strings.TrimRight(downloadBaseURL, "/")
	return &githubAsset{
		Name:               name,
		BrowserDownloadURL: fmt.Sprintf("%s/%s/%s", base, tag, name),
	}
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
