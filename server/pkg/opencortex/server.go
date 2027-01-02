package opencortex

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/api"
	"github.com/opencortex-dev/opencortex/server/internal/config"
	"github.com/opencortex-dev/opencortex/server/internal/module/assets"
	"github.com/opencortex-dev/opencortex/server/internal/module/mindmap"
	"github.com/opencortex-dev/opencortex/server/internal/webui"
)

// UploadedAsset describes a lossless asset stored in the active Vault.
type UploadedAsset = assets.AssetResponse

// ImportedXMindResult describes a newly imported mind map stored in the active Vault.
type ImportedXMindResult = mindmap.ImportXMindResult

// ImportXMindProgress describes the live stage and completion percentage during .xmind import.
type ImportXMindProgress = mindmap.ImportProgress

// Options configures an embedded OpenCortex server instance.
type Options struct {
	Port        string
	ConfigPath  string
	DesktopMode bool
}

// Instance manages a running OpenCortex runtime and HTTP listener.
type Instance struct {
	rt     *api.AppRuntime
	router *gin.Engine
	srv    *http.Server
	port   string
}

// Version returns the current build version string.
func Version() string {
	return config.Version
}

// DefaultConfigPath returns the OS-standard path for config.json.
func DefaultConfigPath() string {
	return config.DefaultConfigPath()
}

// Start initializes the OpenCortex runtime and begins listening on HTTP in the background
// so LAN / Tailscale / mobile clients can connect alongside the desktop window.
func Start(opts Options) (*Instance, error) {
	cfgPath := opts.ConfigPath
	if cfgPath == "" {
		cfgPath = config.DefaultConfigPath()
	}
	port := opts.Port
	if port == "" {
		port = "8090"
	}

	rt, err := api.NewAppRuntime(config.Config{
		Port:        port,
		ConfigPath:  cfgPath,
		DesktopMode: opts.DesktopMode,
	})
	if err != nil {
		return nil, err
	}

	router := api.NewRouterWithRuntime(rt)
	status := rt.Status()
	listenPort := status.Port
	if listenPort == "" {
		listenPort = port
	}

	srv := &http.Server{
		Addr:              ":" + listenPort,
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
	}

	inst := &Instance{
		rt:     rt,
		router: router,
		srv:    srv,
		port:   listenPort,
	}

	go func() {
		var ln net.Listener
		var listenErr error
		// Retry briefly in case a previous instance is still releasing the port during fast restart/upgrade.
		for attempt := 0; attempt < 12; attempt++ {
			ln, listenErr = net.Listen("tcp", ":"+listenPort)
			if listenErr == nil {
				break
			}
			time.Sleep(300 * time.Millisecond)
		}
		if listenErr != nil {
			log.Printf("warning: background HTTP server failed to bind :%s: %v", listenPort, listenErr)
			return
		}
		log.Printf("OpenCortex v%s listening on http://localhost:%s (initialized=%v)", config.Version, listenPort, status.Initialized)
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("warning: background HTTP server stopped: %v", err)
		}
	}()

	return inst, nil
}

// Handler returns the HTTP handler for Wails AssetServer API requests.
func (i *Instance) Handler() http.Handler {
	return i.router
}

// WebFS returns the embedded built frontend filesystem.
func (i *Instance) WebFS() (fs.FS, error) {
	return webui.DistFS()
}

// Port returns the HTTP listen port.
func (i *Instance) Port() string {
	return i.port
}

// VaultDir returns the absolute path to the currently active Vault directory.
func (i *Instance) VaultDir() string {
	return i.rt.Status().VaultDir
}

// ExportVaultZipToFile writes a full consistent ZIP backup of the active Vault to destPath.
func (i *Instance) ExportVaultZipToFile(destPath string) error {
	f, err := os.Create(destPath)
	if err != nil {
		return err
	}
	if err := i.rt.ExportVaultZipToWriter(f); err != nil {
		_ = f.Close()
		_ = os.Remove(destPath)
		return err
	}
	return f.Close()
}

// CloseToTray reports whether closing the desktop window should minimize to tray.
func (i *Instance) CloseToTray() bool {
	return i.rt.GetAppConfig().CloseToTray
}

// SetCloseToTray updates and persists the closeToTray setting.
func (i *Instance) SetCloseToTray(enabled bool) error {
	return i.rt.SetCloseToTray(enabled)
}

// HasPassword reports whether a global access password is configured.
func (i *Instance) HasPassword() bool {
	return i.rt.Status().HasPassword
}

// StoreMediaFile reads a local file and stores it losslessly in the active Vault asset store.
func (i *Instance) StoreMediaFile(filePath string) (*UploadedAsset, error) {
	data, err := os.ReadFile(filePath)
	if err != nil {
		return nil, err
	}
	return i.rt.StoreMediaBytes(filepath.Base(filePath), data)
}

// ImportXMindFile reads a local .xmind archive (capped at 128 MB) and imports it into the active Vault.
func (i *Instance) ImportXMindFile(filePath string, parentFolder string) (*ImportedXMindResult, error) {
	return i.ImportXMindFileWithProgress(filePath, parentFolder, nil)
}

// ImportXMindFileWithProgress reads a local .xmind archive (capped at 128 MB) and imports it while reporting progress.
func (i *Instance) ImportXMindFileWithProgress(filePath string, parentFolder string, onProgress func(ImportXMindProgress)) (*ImportedXMindResult, error) {
	fileName := filepath.Base(filePath)
	if onProgress != nil {
		onProgress(ImportXMindProgress{
			Phase:    "reading",
			Percent:  8,
			FileName: fileName,
		})
	}
	f, err := os.Open(filePath)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 128<<20))
	if err != nil {
		return nil, err
	}
	return i.rt.ImportXMindBytesWithProgress(fileName, data, parentFolder, onProgress)
}

// Close gracefully stops the HTTP server and closes the active SQLite database.
func (i *Instance) Close() error {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = i.srv.Shutdown(ctx)
	return i.rt.Close()
}
