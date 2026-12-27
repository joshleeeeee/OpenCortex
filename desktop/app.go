package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	goruntime "runtime"
	"strings"
	"sync/atomic"
	"time"

	"github.com/opencortex-dev/opencortex/server/pkg/opencortex"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// App binds native desktop capabilities to the OpenCortex frontend.
type App struct {
	ctx       context.Context
	srv       *opencortex.Instance
	forceQuit atomic.Bool
	trayEnd   func()
}

func NewApp(srv *opencortex.Instance) *App {
	return &App{srv: srv}
}

func (a *App) OnStartup(ctx context.Context) {
	a.ctx = ctx
	go a.startTray()
}

func (a *App) OnBeforeClose(ctx context.Context) (prevent bool) {
	if a.forceQuit.Load() {
		return false
	}
	if a.srv.CloseToTray() {
		runtime.WindowHide(ctx)
		return true
	}
	return false
}

func (a *App) OnShutdown(_ context.Context) {
	a.stopTray()
	if err := a.srv.Close(); err != nil {
		log.Printf("error closing OpenCortex server: %v", err)
	}
}

func (a *App) showWindow() {
	if a.ctx == nil {
		return
	}
	runtime.WindowUnminimise(a.ctx)
	runtime.WindowShow(a.ctx)
}

func (a *App) quitApp() {
	a.forceQuit.Store(true)
	if a.ctx != nil {
		runtime.Quit(a.ctx)
	}
}

// PickVaultDirectory opens a native OS directory picker dialog.
func (a *App) PickVaultDirectory(defaultDir string) (string, error) {
	if a.ctx == nil {
		return "", errors.New("app context not ready")
	}
	opts := runtime.OpenDialogOptions{
		Title: "Select OpenCortex Vault Folder",
	}
	if strings.TrimSpace(defaultDir) != "" {
		if info, err := os.Stat(defaultDir); err == nil && info.IsDir() {
			opts.DefaultDirectory = defaultDir
		} else {
			parent := filepath.Dir(defaultDir)
			if pInfo, pErr := os.Stat(parent); pErr == nil && pInfo.IsDir() {
				opts.DefaultDirectory = parent
			}
		}
	}
	return runtime.OpenDirectoryDialog(a.ctx, opts)
}

// PickAndUploadMedia opens a native OS multi-file picker and stores selected media losslessly
// into the active Vault asset store (avoiding WebView2 <input type="file"> cancel crashes).
func (a *App) PickAndUploadMedia(kind string) ([]*opencortex.UploadedAsset, error) {
	if a.ctx == nil {
		return nil, errors.New("app context not ready")
	}
	var filters []runtime.FileFilter
	switch kind {
	case "image":
		filters = []runtime.FileFilter{
			{DisplayName: "Images", Pattern: "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.svg;*.bmp;*.avif"},
		}
	case "video":
		filters = []runtime.FileFilter{
			{DisplayName: "Videos", Pattern: "*.mp4;*.m4v;*.webm;*.mov;*.mkv;*.ogv;*.ogg"},
		}
	default:
		filters = []runtime.FileFilter{
			{DisplayName: "Images & Videos", Pattern: "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.svg;*.bmp;*.avif;*.mp4;*.m4v;*.webm;*.mov;*.mkv;*.ogv;*.ogg"},
			{DisplayName: "Images", Pattern: "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.svg;*.bmp;*.avif"},
			{DisplayName: "Videos", Pattern: "*.mp4;*.m4v;*.webm;*.mov;*.mkv;*.ogv;*.ogg"},
		}
	}

	paths, err := runtime.OpenMultipleFilesDialog(a.ctx, runtime.OpenDialogOptions{
		Title:   "Select Media Files",
		Filters: filters,
	})
	if err != nil {
		return nil, err
	}
	if len(paths) == 0 {
		return []*opencortex.UploadedAsset{}, nil
	}

	uploaded := make([]*opencortex.UploadedAsset, 0, len(paths))
	for _, p := range paths {
		asset, err := a.srv.StoreMediaFile(p)
		if err != nil {
			return uploaded, err
		}
		uploaded = append(uploaded, asset)
	}
	return uploaded, nil
}

// PickAndImportXMind opens a native OS file picker for .xmind files and imports the selected file
// into the active Vault (avoiding WebView2 <input type="file"> cancel/open crashes).
func (a *App) PickAndImportXMind(parentFolder string) (*opencortex.ImportedXMindResult, error) {
	if a.ctx == nil {
		return nil, errors.New("app context not ready")
	}
	path, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Import XMind File",
		Filters: []runtime.FileFilter{
			{DisplayName: "XMind Files (*.xmind)", Pattern: "*.xmind"},
		},
	})
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(path) == "" {
		return nil, nil
	}
	fileName := filepath.Base(path)
	runtime.EventsEmit(a.ctx, "opencortex:xmind-import-progress", opencortex.ImportXMindProgress{
		Phase:    "reading",
		Percent:  5,
		FileName: fileName,
	})
	return a.srv.ImportXMindFileWithProgress(path, parentFolder, func(p opencortex.ImportXMindProgress) {
		p.FileName = fileName
		runtime.EventsEmit(a.ctx, "opencortex:xmind-import-progress", p)
	})
}

// SetCloseToTray persists the close-to-tray behavior from the UI.
func (a *App) SetCloseToTray(enabled bool) error {
	return a.srv.SetCloseToTray(enabled)
}

// WindowMinimise minimizes the native desktop window.
func (a *App) WindowMinimise() {
	if a.ctx != nil {
		runtime.WindowMinimise(a.ctx)
	}
}

// WindowToggleMaximise toggles between maximized and restored window state.
func (a *App) WindowToggleMaximise() bool {
	if a.ctx == nil {
		return false
	}
	runtime.WindowToggleMaximise(a.ctx)
	return runtime.WindowIsMaximised(a.ctx)
}

// WindowIsMaximised returns whether the desktop window is currently maximized.
func (a *App) WindowIsMaximised() bool {
	if a.ctx == nil {
		return false
	}
	return runtime.WindowIsMaximised(a.ctx)
}

// WindowClose closes the desktop window (honoring CloseToTray via OnBeforeClose).
func (a *App) WindowClose() {
	if a.ctx != nil {
		runtime.Quit(a.ctx)
	}
}

// OpenExternalURL opens a URL in the user's default system browser.
func (a *App) OpenExternalURL(rawURL string) {
	if a.ctx == nil {
		return
	}
	parsed, err := url.Parse(rawURL)
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return
	}
	runtime.BrowserOpenURL(a.ctx, parsed.String())
}

// ReadClipboardText reads plain text from the OS clipboard natively via Wails runtime,
// bypassing WebView2's navigator.clipboard.readText() permission restrictions.
func (a *App) ReadClipboardText() (string, error) {
	if a.ctx == nil {
		return "", errors.New("app context not ready")
	}
	return runtime.ClipboardGetText(a.ctx)
}

// RevealInFileExplorer opens the OS file manager (Windows Explorer / macOS Finder / Linux xdg-open)
// at the given Vault-relative path. Files are highlighted in their parent folder; folders are opened directly.
func (a *App) RevealInFileExplorer(scope string, relPath string) error {
	vaultDir := strings.TrimSpace(a.srv.VaultDir())
	if vaultDir == "" {
		return errors.New("vault directory not configured")
	}

	var absTarget string
	switch strings.TrimSpace(scope) {
	case "":
		absBase, err := filepath.Abs(vaultDir)
		if err != nil {
			return err
		}
		targetPath := absBase
		if trimmed := strings.TrimSpace(relPath); trimmed != "" && trimmed != "." {
			targetPath = filepath.Join(absBase, filepath.FromSlash(trimmed))
		}
		absTarget, err = filepath.Abs(targetPath)
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(absBase, absTarget)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return errors.New("invalid path: outside vault")
		}
	case "notes", "mindmaps":
		absBase, err := filepath.Abs(filepath.Join(vaultDir, strings.TrimSpace(scope)))
		if err != nil {
			return err
		}
		targetPath := absBase
		if trimmed := strings.TrimSpace(relPath); trimmed != "" && trimmed != "." {
			targetPath = filepath.Join(absBase, filepath.FromSlash(trimmed))
		}
		absTarget, err = filepath.Abs(targetPath)
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(absBase, absTarget)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return errors.New("invalid path: outside vault")
		}
	case "asset":
		hash := strings.TrimSpace(relPath)
		if len(hash) < 8 || len(hash) > 128 {
			return errors.New("invalid asset hash")
		}
		for _, ch := range hash {
			if !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F')) {
				return errors.New("invalid asset hash")
			}
		}
		shardDir := filepath.Join(vaultDir, "assets", "originals", strings.ToLower(hash[:2]))
		matches, err := filepath.Glob(filepath.Join(shardDir, strings.ToLower(hash)+".*"))
		if err != nil || len(matches) == 0 {
			return os.ErrNotExist
		}
		absTarget, err = filepath.Abs(matches[0])
		if err != nil {
			return err
		}
	default:
		return errors.New("invalid vault scope")
	}

	info, err := os.Stat(absTarget)
	if err != nil {
		return err
	}

	var cmd *exec.Cmd
	switch goruntime.GOOS {
	case "windows":
		if info.IsDir() {
			cmd = exec.Command("explorer", absTarget)
		} else {
			cmd = exec.Command("explorer", "/select,", absTarget)
		}
	case "darwin":
		if info.IsDir() {
			cmd = exec.Command("open", absTarget)
		} else {
			cmd = exec.Command("open", "-R", absTarget)
		}
	default:
		if info.IsDir() {
			cmd = exec.Command("xdg-open", absTarget)
		} else {
			cmd = exec.Command("xdg-open", filepath.Dir(absTarget))
		}
	}
	return cmd.Start()
}

// DownloadAndInstallUpdate downloads an official GitHub release installer and launches it.
func (a *App) DownloadAndInstallUpdate(rawURL string, filename string) error {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Scheme != "https" {
		return errors.New("invalid update URL: must be HTTPS")
	}
	host := strings.ToLower(parsed.Hostname())
	if host != "github.com" && !strings.HasSuffix(host, ".githubusercontent.com") {
		return errors.New("untrusted update host")
	}

	safeName := filepath.Base(strings.TrimSpace(filename))
	if safeName == "" || safeName == "." || safeName == string(filepath.Separator) {
		return errors.New("invalid installer filename")
	}

	tmpDir := filepath.Join(os.TempDir(), "opencortex-update")
	if err := os.MkdirAll(tmpDir, 0o755); err != nil {
		return err
	}
	targetPath := filepath.Join(tmpDir, safeName)

	client := &http.Client{Timeout: 5 * time.Minute}
	res, err := client.Get(parsed.String())
	if err != nil {
		return fmt.Errorf("download failed: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("download returned HTTP %d", res.StatusCode)
	}

	out, err := os.Create(targetPath)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, res.Body); err != nil {
		_ = out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}

	// Launch installer detached, then exit current process so files can be overwritten.
	var cmd *exec.Cmd
	switch goruntime.GOOS {
	case "windows":
		cmd = exec.Command("cmd", "/c", "start", "", targetPath)
	case "darwin":
		cmd = exec.Command("open", targetPath)
	default:
		_ = os.Chmod(targetPath, 0o755)
		cmd = exec.Command("xdg-open", targetPath)
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("failed to launch installer: %w", err)
	}

	go func() {
		time.Sleep(600 * time.Millisecond)
		a.quitApp()
	}()
	return nil
}
