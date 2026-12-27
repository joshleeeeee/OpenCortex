package api

import (
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/config"
	"github.com/opencortex-dev/opencortex/server/internal/module/assets"
	"github.com/opencortex-dev/opencortex/server/internal/module/mindmap"
	"github.com/opencortex-dev/opencortex/server/internal/module/notes"
	"github.com/opencortex-dev/opencortex/server/internal/module/todo"
	"github.com/opencortex-dev/opencortex/server/internal/storage"
)

// HostURLItem describes a reachable LAN or Tailscale URL for connecting from other devices.
type HostURLItem struct {
	Label string `json:"label"`
	URL   string `json:"url"`
	Kind  string `json:"kind"` // "lan" or "tailscale"
}

// SystemStatusPayload describes runtime bootstrap and security state.
type SystemStatusPayload struct {
	Initialized     bool          `json:"initialized"`
	HasPassword     bool          `json:"hasPassword"`
	HasStaticToken  bool          `json:"hasStaticToken"`
	Version         string        `json:"version"`
	VaultDir        string        `json:"vaultDir"`
	DefaultVaultDir string        `json:"defaultVaultDir"`
	Port            string        `json:"port"`
	CloseToTray     bool          `json:"closeToTray"`
	AllowLAN        bool          `json:"allowLan"`
	DesktopMode     bool          `json:"desktopMode"`
	HostURLs        []HostURLItem `json:"hostUrls,omitempty"`
}

func isTailscaleIP(ip net.IP) bool {
	ip4 := ip.To4()
	if ip4 == nil {
		return false
	}
	// 100.64.0.0/10 (RFC 6598 CGNAT used by Tailscale)
	return ip4[0] == 100 && ip4[1] >= 64 && ip4[1] <= 127
}

func isLikelyVirtualIface(name string) bool {
	lower := strings.ToLower(name)
	for _, kw := range []string{"vethernet", "wsl", "docker", "hyper-v", "vmware", "virtualbox", "vbox", "loopback", "bluetooth"} {
		if strings.Contains(lower, kw) {
			return true
		}
	}
	return false
}

func detectHostURLs(port string) []HostURLItem {
	if port == "" {
		port = "8090"
	}
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	seen := make(map[string]bool)
	var lanItems []HostURLItem
	var tsItems []HostURLItem

	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		virtual := isLikelyVirtualIface(iface.Name)
		for _, addr := range addrs {
			var ip net.IP
			switch v := addr.(type) {
			case *net.IPNet:
				ip = v.IP
			case *net.IPAddr:
				ip = v.IP
			}
			ip4 := ip.To4()
			if ip4 == nil || ip4.IsLoopback() || ip4.IsLinkLocalUnicast() {
				continue
			}
			ipStr := ip4.String()
			if seen[ipStr] {
				continue
			}
			if isTailscaleIP(ip4) {
				seen[ipStr] = true
				tsItems = append(tsItems, HostURLItem{
					Label: "Tailscale",
					URL:   fmt.Sprintf("http://%s:%s", ipStr, port),
					Kind:  "tailscale",
				})
			} else if ip4.IsPrivate() && !virtual {
				seen[ipStr] = true
				lanItems = append(lanItems, HostURLItem{
					Label: "LAN",
					URL:   fmt.Sprintf("http://%s:%s", ipStr, port),
					Kind:  "lan",
				})
			}
		}
	}
	return append(lanItems, tsItems...)
}

// AppRuntime owns the active Vault database, hot-swappable module router, and persisted AppConfig.
type AppRuntime struct {
	mu            sync.RWMutex
	cfg           config.Config
	appCfg        config.AppConfig
	db             *sql.DB
	moduleEngine   *gin.Engine
	assetsHandler  *assets.Handler
	mindmapHandler *mindmap.Handler
	updater        *updateChecker
}

// NewAppRuntime initializes runtime state from persisted config.json (or explicit CLI flags).
func NewAppRuntime(cfg config.Config) (*AppRuntime, error) {
	appCfg, _, err := config.LoadAppConfig(cfg.ConfigPath)
	if err != nil {
		log.Printf("warning: failed to load %s, using defaults: %v", cfg.ConfigPath, err)
		appCfg = config.DefaultAppConfig()
	}

	if cfg.Port != "" {
		appCfg.Port = cfg.Port
	}

	rt := &AppRuntime{
		cfg:     cfg,
		appCfg:  appCfg,
		updater: newUpdateChecker(),
	}

	// Ensure CLI / Docker --vault flag remains 100% backward compatible.
	if cfg.ExplicitVault {
		absVault, err := filepath.Abs(cfg.VaultDir)
		if err != nil {
			absVault = cfg.VaultDir
		}
		rt.appCfg.Initialized = true
		rt.appCfg.VaultDir = absVault
	}

	if rt.appCfg.Initialized && rt.appCfg.VaultDir != "" {
		if rt.appCfg.PasswordHash != "" && rt.appCfg.SessionSecret == "" {
			rt.appCfg.SessionSecret = config.GenerateSecretHex()
			if !cfg.ExplicitVault {
				_ = config.SaveAppConfig(cfg.ConfigPath, rt.appCfg)
			}
		}
		if err := rt.openVaultLocked(rt.appCfg.VaultDir); err != nil {
			return nil, err
		}
	}

	return rt, nil
}

func (rt *AppRuntime) openVaultLocked(vaultDir string) error {
	cleanDir, err := filepath.Abs(strings.TrimSpace(vaultDir))
	if err != nil {
		return fmt.Errorf("invalid vault path: %w", err)
	}

	if err := storage.InitVaultDirs(cleanDir); err != nil {
		return err
	}
	if err := notes.EnsureWelcomeNote(cleanDir); err != nil {
		log.Printf("warning: failed to ensure welcome note: %v", err)
	}
	if err := mindmap.EnsureWelcomeMindMap(cleanDir); err != nil {
		log.Printf("warning: failed to ensure welcome mindmap: %v", err)
	}

	dbPath := filepath.Join(cleanDir, "data", "vault.db")
	db, err := storage.OpenSQLite(dbPath)
	if err != nil {
		return err
	}

	// Build an isolated Gin sub-engine for all vault-bound modules so swapping vaults is atomic.
	sub := gin.New()
	apiGroup := sub.Group("/api")

	notesHandler := notes.NewHandler(cleanDir, db)
	if err := notesHandler.SyncIndex(); err != nil {
		log.Printf("warning: failed to sync notes index: %v", err)
	}
	notesHandler.Register(apiGroup.Group("/notes"))

	assetsHandler := assets.NewHandler(cleanDir, db)
	mmHandler := mindmap.NewHandler(cleanDir, assetsHandler)
	mmHandler.Register(apiGroup.Group("/mindmaps"))
	todo.NewHandler(db).Register(apiGroup.Group("/todos"))
	assetsHandler.Register(apiGroup.Group("/assets"))

	oldDB := rt.db
	rt.db = db
	rt.moduleEngine = sub
	rt.assetsHandler = assetsHandler
	rt.mindmapHandler = mmHandler
	rt.appCfg.VaultDir = cleanDir
	rt.appCfg.Initialized = true

	if oldDB != nil {
		if err := oldDB.Close(); err != nil {
			log.Printf("warning: error closing previous db: %v", err)
		}
	}
	return nil
}

// Close releases the active SQLite database connection.
func (rt *AppRuntime) Close() error {
	rt.mu.Lock()
	defer rt.mu.Unlock()
	if rt.db != nil {
		err := rt.db.Close()
		rt.db = nil
		return err
	}
	return nil
}

// IsAuthEnabled reports whether password or static token auth is currently active.
func (rt *AppRuntime) IsAuthEnabled() bool {
	rt.mu.RLock()
	defer rt.mu.RUnlock()
	return rt.cfg.Token != "" || rt.appCfg.PasswordHash != ""
}

// ValidateToken validates either the static --token or an active signed session token.
func (rt *AppRuntime) ValidateToken(provided string) bool {
	rt.mu.RLock()
	defer rt.mu.RUnlock()
	if rt.cfg.Token != "" && subtle.ConstantTimeCompare([]byte(provided), []byte(rt.cfg.Token)) == 1 {
		return true
	}
	if rt.appCfg.PasswordHash != "" && rt.appCfg.SessionSecret != "" {
		return ValidateSessionToken(rt.appCfg.SessionSecret, provided)
	}
	return false
}

// Status returns the current public system bootstrap status.
func (rt *AppRuntime) Status() SystemStatusPayload {
	rt.mu.RLock()
	defer rt.mu.RUnlock()
	return SystemStatusPayload{
		Initialized:     rt.appCfg.Initialized,
		HasPassword:     rt.appCfg.PasswordHash != "",
		HasStaticToken:  rt.cfg.Token != "",
		Version:         config.Version,
		VaultDir:        rt.appCfg.VaultDir,
		DefaultVaultDir: config.DefaultVaultDir(),
		Port:            rt.appCfg.Port,
		CloseToTray:     rt.appCfg.CloseToTray,
		AllowLAN:        rt.appCfg.AllowLAN,
		DesktopMode:     rt.cfg.DesktopMode,
		HostURLs:        detectHostURLs(rt.appCfg.Port),
	}
}

// StoreMediaBytes saves raw media bytes losslessly into the currently active Vault asset store.
func (rt *AppRuntime) StoreMediaBytes(origName string, data []byte) (*assets.AssetResponse, error) {
	rt.mu.RLock()
	h := rt.assetsHandler
	init := rt.appCfg.Initialized
	rt.mu.RUnlock()
	if !init || h == nil {
		return nil, errors.New("vault not initialized")
	}
	return h.StoreBytes(origName, data)
}

// ImportXMindBytes parses raw .xmind bytes and stores the resulting mind map into the active Vault.
func (rt *AppRuntime) ImportXMindBytes(filename string, data []byte, parentFolder string) (*mindmap.ImportXMindResult, error) {
	return rt.ImportXMindBytesWithProgress(filename, data, parentFolder, nil)
}

// ImportXMindBytesWithProgress parses raw .xmind bytes while reporting progress updates.
func (rt *AppRuntime) ImportXMindBytesWithProgress(filename string, data []byte, parentFolder string, onProgress mindmap.ImportProgressFunc) (*mindmap.ImportXMindResult, error) {
	rt.mu.RLock()
	h := rt.mindmapHandler
	init := rt.appCfg.Initialized
	rt.mu.RUnlock()
	if !init || h == nil {
		return nil, errors.New("vault not initialized")
	}
	res, _, err := h.ImportXMindBytesWithProgress(filename, data, parentFolder, onProgress)
	return res, err
}

// GetAppConfig returns a copy of the current persisted AppConfig.
func (rt *AppRuntime) GetAppConfig() config.AppConfig {
	rt.mu.RLock()
	defer rt.mu.RUnlock()
	return rt.appCfg
}

// SetCloseToTray updates and persists the closeToTray preference.
func (rt *AppRuntime) SetCloseToTray(enabled bool) error {
	rt.mu.Lock()
	defer rt.mu.Unlock()
	rt.appCfg.CloseToTray = enabled
	if !rt.cfg.ExplicitVault {
		return config.SaveAppConfig(rt.cfg.ConfigPath, rt.appCfg)
	}
	return nil
}

// SwitchVault atomically opens a new vault directory and persists it to config.json.
func (rt *AppRuntime) SwitchVault(vaultDir string) (string, error) {
	clean := strings.TrimSpace(vaultDir)
	if clean == "" {
		return "", errors.New("vault directory cannot be empty")
	}

	rt.mu.Lock()
	defer rt.mu.Unlock()

	if err := rt.openVaultLocked(clean); err != nil {
		return "", err
	}
	if !rt.cfg.ExplicitVault {
		if err := config.SaveAppConfig(rt.cfg.ConfigPath, rt.appCfg); err != nil {
			return "", err
		}
	}
	return rt.appCfg.VaultDir, nil
}

func (rt *AppRuntime) dispatchModule(c *gin.Context) {
	rt.mu.RLock()
	sub := rt.moduleEngine
	initialized := rt.appCfg.Initialized
	rt.mu.RUnlock()

	if !initialized || sub == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "vault not initialized"})
		return
	}
	sub.ServeHTTP(c.Writer, c.Request)
}

func (rt *AppRuntime) handleSystemStatus(c *gin.Context) {
	c.JSON(http.StatusOK, rt.Status())
}

func (rt *AppRuntime) handleSetup(c *gin.Context) {
	var body struct {
		VaultDir    string `json:"vaultDir"`
		Password    string `json:"password"`
		CloseToTray *bool  `json:"closeToTray"`
		AllowLAN    *bool  `json:"allowLan"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return
	}

	rt.mu.Lock()
	defer rt.mu.Unlock()

	if rt.appCfg.Initialized {
		c.JSON(http.StatusConflict, gin.H{"error": "already initialized"})
		return
	}

	vaultDir := strings.TrimSpace(body.VaultDir)
	if vaultDir == "" {
		vaultDir = config.DefaultVaultDir()
	}

	if body.CloseToTray != nil {
		rt.appCfg.CloseToTray = *body.CloseToTray
	}
	if body.AllowLAN != nil {
		rt.appCfg.AllowLAN = *body.AllowLAN
	}

	token := ""
	password := strings.TrimSpace(body.Password)
	if password != "" {
		hash, err := HashPassword(password)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		rt.appCfg.PasswordHash = hash
		rt.appCfg.SessionSecret = config.GenerateSecretHex()
		token, _ = IssueSessionToken(rt.appCfg.SessionSecret, rememberSessionTTL)
	}

	if err := rt.openVaultLocked(vaultDir); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	if err := config.SaveAppConfig(rt.cfg.ConfigPath, rt.appCfg); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	status := SystemStatusPayload{
		Initialized:     rt.appCfg.Initialized,
		HasPassword:     rt.appCfg.PasswordHash != "",
		HasStaticToken:  rt.cfg.Token != "",
		Version:         config.Version,
		VaultDir:        rt.appCfg.VaultDir,
		DefaultVaultDir: config.DefaultVaultDir(),
		Port:            rt.appCfg.Port,
		CloseToTray:     rt.appCfg.CloseToTray,
		AllowLAN:        rt.appCfg.AllowLAN,
		DesktopMode:     rt.cfg.DesktopMode,
		HostURLs:        detectHostURLs(rt.appCfg.Port),
	}

	c.JSON(http.StatusOK, gin.H{
		"ok":     true,
		"token":  token,
		"status": status,
	})
}

func (rt *AppRuntime) handleSwitchVault(c *gin.Context) {
	var body struct {
		VaultDir string `json:"vaultDir"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return
	}
	newDir, err := rt.SwitchVault(body.VaultDir)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "vaultDir": newDir})
}

func (rt *AppRuntime) handlePreferences(c *gin.Context) {
	var body struct {
		CloseToTray *bool `json:"closeToTray"`
		AllowLAN    *bool `json:"allowLan"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return
	}

	rt.mu.Lock()
	defer rt.mu.Unlock()
	if body.CloseToTray != nil {
		rt.appCfg.CloseToTray = *body.CloseToTray
	}
	if body.AllowLAN != nil {
		rt.appCfg.AllowLAN = *body.AllowLAN
	}
	if !rt.cfg.ExplicitVault {
		if err := config.SaveAppConfig(rt.cfg.ConfigPath, rt.appCfg); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{
		"ok":          true,
		"closeToTray": rt.appCfg.CloseToTray,
		"allowLan":    rt.appCfg.AllowLAN,
	})
}

func (rt *AppRuntime) handleLogin(c *gin.Context) {
	var body struct {
		Password string `json:"password"`
		Remember bool   `json:"remember"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return
	}

	rt.mu.RLock()
	hash := rt.appCfg.PasswordHash
	secret := rt.appCfg.SessionSecret
	staticToken := rt.cfg.Token
	rt.mu.RUnlock()

	if hash == "" && staticToken == "" {
		c.JSON(http.StatusOK, gin.H{"ok": true, "token": "", "expiresAt": 0})
		return
	}

	// Allow authenticating with global password (tolerating mobile keyboard leading/trailing spaces) OR static bearer token.
	trimmedPwd := strings.TrimSpace(body.Password)
	validPassword := hash != "" && (VerifyPassword(hash, body.Password) || (trimmedPwd != body.Password && VerifyPassword(hash, trimmedPwd)))
	validStatic := staticToken != "" && subtle.ConstantTimeCompare([]byte(body.Password), []byte(staticToken)) == 1
	if !validPassword && !validStatic {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "incorrect password"})
		return
	}

	if validStatic && hash == "" {
		c.JSON(http.StatusOK, gin.H{"ok": true, "token": staticToken, "expiresAt": 0})
		return
	}

	ttl := shortSessionTTL
	if body.Remember {
		ttl = rememberSessionTTL
	}
	token, exp := IssueSessionToken(secret, ttl)
	c.JSON(http.StatusOK, gin.H{"ok": true, "token": token, "expiresAt": exp})
}

func (rt *AppRuntime) handleLogout(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (rt *AppRuntime) handleChangePassword(c *gin.Context) {
	var body struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return
	}

	rt.mu.Lock()
	defer rt.mu.Unlock()

	if rt.appCfg.PasswordHash != "" {
		if !VerifyPassword(rt.appCfg.PasswordHash, body.CurrentPassword) {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "current password is incorrect"})
			return
		}
	}

	newPwd := strings.TrimSpace(body.NewPassword)
	token := ""
	if newPwd == "" {
		rt.appCfg.PasswordHash = ""
		rt.appCfg.SessionSecret = ""
	} else {
		hash, err := HashPassword(newPwd)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		rt.appCfg.PasswordHash = hash
		// Rotating session secret immediately invalidates all previously issued tokens.
		rt.appCfg.SessionSecret = config.GenerateSecretHex()
		token, _ = IssueSessionToken(rt.appCfg.SessionSecret, rememberSessionTTL)
	}

	if !rt.cfg.ExplicitVault {
		if err := config.SaveAppConfig(rt.cfg.ConfigPath, rt.appCfg); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"ok":          true,
		"hasPassword": rt.appCfg.PasswordHash != "",
		"token":       token,
	})
}
