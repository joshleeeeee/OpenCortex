package main

import (
	"context"
	"encoding/base64"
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
	go cleanupOldExecutable()
	go a.startTray()
}

func (a *App) saveCurrentWindowState(ctx context.Context) {
	if ctx == nil {
		return
	}
	maximised := runtime.WindowIsMaximised(ctx)
	w, h := runtime.WindowGetSize(ctx)
	if maximised {
		// Keep previous normal width/height when maximized so un-maximizing restores comfortably
		prev := loadWindowState()
		persistWindowState(savedWindowState{Width: prev.Width, Height: prev.Height, Maximised: true})
		return
	}
	if w >= 900 && h >= 620 {
		persistWindowState(savedWindowState{Width: w, Height: h, Maximised: false})
	}
}

func (a *App) OnBeforeClose(ctx context.Context) (prevent bool) {
	a.saveCurrentWindowState(ctx)
	if a.forceQuit.Load() {
		return false
	}
	if a.srv.CloseToTray() {
		runtime.WindowHide(ctx)
		return true
	}
	return false
}

func (a *App) OnShutdown(ctx context.Context) {
	a.saveCurrentWindowState(ctx)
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

// GetAutoStart reports whether launch-at-login is currently enabled on Windows.
func (a *App) GetAutoStart() bool {
	return isAutoStartEnabled()
}

// SetAutoStart enables or disables launch-at-login on Windows (per-user HKCU Run key).
func (a *App) SetAutoStart(enabled bool) error {
	return setAutoStartEnabled(enabled)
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

// ExportVaultZip opens a native OS Save dialog and streams a full Vault ZIP backup directly to disk,
// avoiding the WebView2 browser Downloads popup.
func (a *App) ExportVaultZip() (string, error) {
	if a.ctx == nil {
		return "", errors.New("app context not ready")
	}
	defaultName := fmt.Sprintf("OpenCortex-Vault-%s.zip", time.Now().Format("20060102"))
	destPath, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "Export Vault Backup",
		DefaultFilename: defaultName,
		Filters: []runtime.FileFilter{
			{DisplayName: "ZIP Archive (*.zip)", Pattern: "*.zip"},
		},
	})
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(destPath) == "" {
		return "", nil
	}
	if err := a.srv.ExportVaultZipToFile(destPath); err != nil {
		return "", err
	}
	return destPath, nil
}

// SaveExportedFile opens a native OS Save dialog and writes base64-encoded bytes to the chosen path.
func (a *App) SaveExportedFile(defaultName string, filterDisplay string, filterPattern string, base64Data string) (string, error) {
	if a.ctx == nil {
		return "", errors.New("app context not ready")
	}
	opts := runtime.SaveDialogOptions{
		Title:           "Save File",
		DefaultFilename: strings.TrimSpace(defaultName),
	}
	if strings.TrimSpace(filterPattern) != "" {
		display := strings.TrimSpace(filterDisplay)
		if display == "" {
			display = filterPattern
		}
		opts.Filters = []runtime.FileFilter{
			{DisplayName: display, Pattern: strings.TrimSpace(filterPattern)},
		}
	}
	destPath, err := runtime.SaveFileDialog(a.ctx, opts)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(destPath) == "" {
		return "", nil
	}
	data, err := base64.StdEncoding.DecodeString(base64Data)
	if err != nil {
		return "", fmt.Errorf("invalid file data: %w", err)
	}
	if err := os.WriteFile(destPath, data, 0o644); err != nil {
		return "", err
	}
	return destPath, nil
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

// cleanupOldExecutable removes leftover .old binary from a previous Windows self-replace update.
func cleanupOldExecutable() {
	if goruntime.GOOS != "windows" {
		return
	}
	exePath, err := os.Executable()
	if err != nil || exePath == "" {
		return
	}
	_ = os.Remove(exePath + ".old")
}

func isDirWritable(dir string) bool {
	f, err := os.CreateTemp(dir, ".oc-write-check-*")
	if err != nil {
		return false
	}
	name := f.Name()
	_ = f.Close()
	_ = os.Remove(name)
	return true
}

func downloadURLToFile(rawURL string, destPath string) error {
	client := &http.Client{Timeout: 5 * time.Minute}
	res, err := client.Get(rawURL)
	if err != nil {
		return fmt.Errorf("download failed: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("download returned HTTP %d", res.StatusCode)
	}

	out, err := os.Create(destPath)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, res.Body); err != nil {
		_ = out.Close()
		_ = os.Remove(destPath)
		return err
	}
	if err := out.Close(); err != nil {
		_ = os.Remove(destPath)
		return err
	}
	return nil
}

func isValidWindowsPE(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	var hdr [2]byte
	if _, err := io.ReadFull(f, hdr[:]); err != nil {
		return false
	}
	return hdr[0] == 'M' && hdr[1] == 'Z'
}

// tryWindowsSelfReplace downloads the portable single-file desktop binary and swaps it in-place
// with zero installer wizard and zero UAC prompts when the executable directory is user-writable.
func (a *App) tryWindowsSelfReplace(exePath string, rawURL string) error {
	portableURL := rawURL
	if strings.Contains(portableURL, "-windows-setup-") {
		portableURL = strings.Replace(portableURL, "-windows-setup-", "-windows-desktop-", 1)
	}

	newPath := exePath + ".new"
	oldPath := exePath + ".old"
	_ = os.Remove(newPath)

	if err := downloadURLToFile(portableURL, newPath); err != nil {
		return err
	}
	if !isValidWindowsPE(newPath) {
		_ = os.Remove(newPath)
		return errors.New("downloaded binary is not a valid Windows executable")
	}

	_ = os.Remove(oldPath)
	if err := os.Rename(exePath, oldPath); err != nil {
		_ = os.Remove(newPath)
		return err
	}
	if err := os.Rename(newPath, exePath); err != nil {
		// Roll back so the installation is never left broken.
		_ = os.Rename(oldPath, exePath)
		_ = os.Remove(newPath)
		return err
	}

	// Release the HTTP port (:8090) and SQLite lock BEFORE launching the new process
	// so the updated instance can immediately bind :8090 cleanly.
	_ = a.srv.Close()

	if err := exec.Command(exePath).Start(); err != nil {
		return fmt.Errorf("failed to relaunch updated app: %w", err)
	}
	go func() {
		time.Sleep(150 * time.Millisecond)
		a.quitApp()
	}()
	return nil
}

// launchSilentWindowsInstaller runs the NSIS installer with /S after this process exits
// and automatically relaunches OpenCortex once installation finishes.
func (a *App) launchSilentWindowsInstaller(installerPath string, currentExe string) error {
	tmpDir := filepath.Dir(installerPath)
	scriptPath := filepath.Join(tmpDir, "apply-update.ps1")
	pid := os.Getpid()
	esc := func(s string) string { return strings.ReplaceAll(s, "'", "''") }

	script := fmt.Sprintf(`$ErrorActionPreference = 'SilentlyContinue'
Wait-Process -Id %d -Timeout 15
Start-Sleep -Milliseconds 400
$p = Start-Process -FilePath '%s' -ArgumentList '/S' -Wait -PassThru
$candidates = @(
  '%s',
  (Join-Path $env:LOCALAPPDATA 'Programs\OpenCortex\OpenCortex.exe'),
  (Join-Path $env:ProgramFiles 'OpenCortex\OpenCortex.exe')
)
foreach ($exe in $candidates) {
  if ($exe -and (Test-Path $exe)) {
    Start-Process -FilePath $exe
    break
  }
}
Remove-Item -LiteralPath '%s' -Force
`, pid, esc(installerPath), esc(currentExe), esc(scriptPath))

	if err := os.WriteFile(scriptPath, []byte(script), 0o600); err != nil {
		return err
	}

	cmd := exec.Command(
		"powershell.exe",
		"-NoProfile",
		"-WindowStyle", "Hidden",
		"-ExecutionPolicy", "Bypass",
		"-File", scriptPath,
	)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("failed to launch silent updater: %w", err)
	}
	go func() {
		time.Sleep(400 * time.Millisecond)
		a.quitApp()
	}()
	return nil
}

// DownloadAndInstallUpdate downloads an official GitHub release and applies it seamlessly:
// on Windows, performs an in-place single-binary self-replace when writable, or falls back to
// a silent NSIS (/S) upgrade + auto-relaunch when installed in a protected folder.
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

	if goruntime.GOOS == "windows" {
		if exePath, exeErr := os.Executable(); exeErr == nil && exePath != "" {
			if isDirWritable(filepath.Dir(exePath)) {
				if err := a.tryWindowsSelfReplace(exePath, parsed.String()); err == nil {
					return nil
				} else {
					log.Printf("in-place self-replace skipped, falling back to silent installer: %v", err)
				}
			}
		}
	}

	tmpDir := filepath.Join(os.TempDir(), "opencortex-update")
	if err := os.MkdirAll(tmpDir, 0o755); err != nil {
		return err
	}
	targetPath := filepath.Join(tmpDir, safeName)

	if err := downloadURLToFile(parsed.String(), targetPath); err != nil {
		return err
	}

	// Launch installer detached, then exit current process so files can be overwritten.
	if goruntime.GOOS == "windows" {
		exePath, _ := os.Executable()
		if err := a.launchSilentWindowsInstaller(targetPath, exePath); err == nil {
			return nil
		}
		// Fallback to interactive installer if PowerShell launch failed.
		if err := exec.Command("cmd", "/c", "start", "", targetPath).Start(); err != nil {
			return fmt.Errorf("failed to launch installer: %w", err)
		}
		go func() {
			time.Sleep(600 * time.Millisecond)
			a.quitApp()
		}()
		return nil
	}

	var cmd *exec.Cmd
	switch goruntime.GOOS {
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
