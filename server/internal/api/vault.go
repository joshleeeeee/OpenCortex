package api

import (
	"database/sql"
	"fmt"
	"log"
	"path/filepath"
	"strings"
	"sync/atomic"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/module/assets"
	"github.com/opencortex-dev/opencortex/server/internal/module/assets/local"
	"github.com/opencortex-dev/opencortex/server/internal/module/mindmap"
	maps "github.com/opencortex-dev/opencortex/server/internal/module/mindmap/application"
	"github.com/opencortex-dev/opencortex/server/internal/module/notes"
	notecore "github.com/opencortex-dev/opencortex/server/internal/module/notes/application"
	"github.com/opencortex-dev/opencortex/server/internal/module/todo"
	"github.com/opencortex-dev/opencortex/server/internal/storage"
)

type mapAssets struct{ *local.Store }

func (a mapAssets) StoreBytes(name string, data []byte) (*maps.AssetRef, error) {
	asset, err := a.Store.StoreBytes(name, data)
	if err != nil {
		return nil, err
	}
	return &maps.AssetRef{Hash: asset.Hash, OrigName: asset.OrigName, Width: asset.Width, Height: asset.Height}, nil
}

type vault struct {
	dir    string
	db     *sql.DB
	router *gin.Engine
	media  *local.Store
	maps   *maps.Service
	refs   atomic.Int64
}

func registerModules(group *gin.RouterGroup, dir string, db *sql.DB) (*local.Store, *maps.Service) {
	n := notecore.New(dir, storage.Files{}, notes.NewIndex(db))
	if err := n.SyncIndex(); err != nil {
		log.Printf("warning: failed to sync notes index: %v", err)
	}
	notes.NewHandler(n).Register(group.Group("/notes"))
	media := local.NewStore(dir, db)
	service := maps.New(dir, storage.Files{}, mapAssets{media})
	mindmap.NewHandler(service).Register(group.Group("/mindmaps"))
	todo.NewSQLiteHandler(db).Register(group.Group("/todos"))
	assets.NewHandler(media).Register(group.Group("/assets"))
	return media, service
}

// The runtime owns one reference. Each active operation retains its original
// vault across switches, including calls that report progress to the desktop.
func (rt *AppRuntime) acquireVault() *vault {
	rt.mu.RLock()
	defer rt.mu.RUnlock()
	v := rt.active
	if v == nil || !rt.appCfg.Initialized {
		return nil
	}
	v.refs.Add(1)
	return v
}

func (v *vault) release() error {
	if v != nil && v.refs.Add(-1) == 0 {
		if err := v.db.Close(); err != nil {
			log.Printf("closing vault: %v", err)
			return err
		}
	}
	return nil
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

	media, service := registerModules(apiGroup, cleanDir, db)
	v := &vault{dir: cleanDir, db: db, router: sub, media: media, maps: service}
	v.refs.Store(1)
	old := rt.active
	rt.active = v
	rt.appCfg.VaultDir = cleanDir
	rt.appCfg.Initialized = true
	old.release()
	return nil
}

func (rt *AppRuntime) Close() error {
	rt.mu.Lock()
	old := rt.active
	rt.active = nil
	rt.mu.Unlock()
	return old.release()
}
