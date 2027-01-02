package api

import (
	"archive/zip"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/opencortex-dev/opencortex/server/internal/config"
)

// VaultMigrateResult summarizes a completed Vault migration.
type VaultMigrateResult struct {
	VaultDir      string `json:"vaultDir"`
	PreviousDir   string `json:"previousDir"`
	FilesCopied   int    `json:"filesCopied"`
	BytesCopied   int64  `json:"bytesCopied"`
	SourceRemoved bool   `json:"sourceRemoved"`
}

func samePath(a, b string) bool {
	if runtime.GOOS == "windows" {
		return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
	}
	return filepath.Clean(a) == filepath.Clean(b)
}

func isSubPath(parent, child string) bool {
	rel, err := filepath.Rel(parent, child)
	if err != nil {
		return false
	}
	if rel == "." || rel == ".." {
		return false
	}
	return !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func copyFileStream(src, dst string, mode fs.FileMode) (int64, error) {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return 0, err
	}
	in, err := os.Open(src)
	if err != nil {
		return 0, err
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode.Perm())
	if err != nil {
		return 0, err
	}
	n, err := io.Copy(out, in)
	if err != nil {
		_ = out.Close()
		return n, err
	}
	if err := out.Close(); err != nil {
		return n, err
	}
	return n, nil
}

func copyVaultTree(srcRoot, dstRoot string) (int, int64, error) {
	managedDirs := []string{"notes", "mindmaps", "assets", "data"}
	var filesCopied int
	var bytesCopied int64

	for _, sub := range managedDirs {
		srcSub := filepath.Join(srcRoot, sub)
		info, err := os.Stat(srcSub)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return filesCopied, bytesCopied, err
		}
		if !info.IsDir() {
			continue
		}

		dstSub := filepath.Join(dstRoot, sub)
		if err := os.MkdirAll(dstSub, 0o755); err != nil {
			return filesCopied, bytesCopied, err
		}

		err = filepath.WalkDir(srcSub, func(path string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return walkErr
			}
			rel, err := filepath.Rel(srcRoot, path)
			if err != nil {
				return err
			}
			dstPath := filepath.Join(dstRoot, rel)
			if d.IsDir() {
				return os.MkdirAll(dstPath, 0o755)
			}
			// Skip transient SQLite WAL/SHM files since WAL was already checkpointed and closed.
			lowerName := strings.ToLower(d.Name())
			if sub == "data" && (strings.HasSuffix(lowerName, "-wal") || strings.HasSuffix(lowerName, "-shm")) {
				return nil
			}
			fi, err := d.Info()
			if err != nil {
				return err
			}
			n, err := copyFileStream(path, dstPath, fi.Mode())
			if err != nil {
				return err
			}
			filesCopied++
			bytesCopied += n
			return nil
		})
		if err != nil {
			return filesCopied, bytesCopied, err
		}
	}

	return filesCopied, bytesCopied, nil
}

// MigrateVault safely checkpoints SQLite, copies the entire Vault to targetDir, switches to it,
// persists config.json, and optionally removes the old Vault data after verification.
// If any step fails before the switch completes, it rolls back to the original Vault directory.
func (rt *AppRuntime) MigrateVault(targetDir string, removeSource bool) (*VaultMigrateResult, error) {
	clean := strings.TrimSpace(targetDir)
	if clean == "" {
		return nil, errors.New("target directory cannot be empty")
	}

	rt.mu.Lock()
	defer rt.mu.Unlock()

	if !rt.appCfg.Initialized || strings.TrimSpace(rt.appCfg.VaultDir) == "" {
		return nil, errors.New("current vault is not initialized")
	}

	absOld, err := filepath.Abs(rt.appCfg.VaultDir)
	if err != nil {
		return nil, fmt.Errorf("invalid current vault path: %w", err)
	}
	absTarget, err := filepath.Abs(clean)
	if err != nil {
		return nil, fmt.Errorf("invalid target directory: %w", err)
	}

	if samePath(absOld, absTarget) {
		return nil, errors.New("target directory is the same as current vault")
	}
	if isSubPath(absOld, absTarget) || isSubPath(absTarget, absOld) {
		return nil, errors.New("target directory cannot be nested inside or contain the current vault")
	}

	targetExisted := false
	if info, statErr := os.Stat(absTarget); statErr == nil {
		if !info.IsDir() {
			return nil, errors.New("target path exists and is not a directory")
		}
		entries, readErr := os.ReadDir(absTarget)
		if readErr != nil {
			return nil, fmt.Errorf("cannot read target directory: %w", readErr)
		}
		if len(entries) > 0 {
			return nil, errors.New("target directory must be empty for migration (use Switch Vault to open an existing vault)")
		}
		targetExisted = true
	} else if !errors.Is(statErr, os.ErrNotExist) {
		return nil, statErr
	}

	// 1. Flush WAL and close SQLite so Windows releases all file handles cleanly.
	// Holding rt.mu excludes new acquisitions, but an ongoing operation may still hold a reference.
	if rt.active == nil || rt.active.refs.Load() != 1 {
		return nil, errors.New("vault is busy or closed; retry migration after active operations finish")
	}
	if _, err := rt.active.db.Exec("PRAGMA wal_checkpoint(TRUNCATE)"); err != nil {
		return nil, fmt.Errorf("checkpoint vault: %w", err)
	}
	old := rt.active
	rt.active = nil
	old.release()

	rollback := func(origErr error) (*VaultMigrateResult, error) {
		if rt.active != nil {
			rt.active.release()
			rt.active = nil
		}
		if !targetExisted {
			_ = os.RemoveAll(absTarget)
		} else {
			for _, sub := range []string{"notes", "mindmaps", "assets", "data"} {
				_ = os.RemoveAll(filepath.Join(absTarget, sub))
			}
		}
		if reopenErr := rt.openVaultLocked(absOld); reopenErr != nil {
			log.Printf("critical: failed to reopen original vault %s after rollback: %v", absOld, reopenErr)
		}
		return nil, origErr
	}

	// 2. Create target and copy all Vault data across volumes safely.
	if err := os.MkdirAll(absTarget, 0o755); err != nil {
		return rollback(fmt.Errorf("failed to create target directory: %w", err))
	}

	filesCopied, bytesCopied, err := copyVaultTree(absOld, absTarget)
	if err != nil {
		return rollback(fmt.Errorf("failed to copy vault files: %w", err))
	}

	// 3. Open the migrated Vault and verify database & index integrity.
	if err := rt.openVaultLocked(absTarget); err != nil {
		return rollback(fmt.Errorf("failed to open migrated vault: %w", err))
	}

	// 4. Persist new Vault path to config.json.
	if !rt.cfg.ExplicitVault {
		if err := config.SaveAppConfig(rt.cfg.ConfigPath, rt.appCfg); err != nil {
			return rollback(fmt.Errorf("failed to save config: %w", err))
		}
	}

	// 5. Optionally remove old Vault subdirectories to free disk space.
	sourceRemoved := false
	if removeSource {
		allRemoved := true
		for _, sub := range []string{"notes", "mindmaps", "assets", "data"} {
			if err := os.RemoveAll(filepath.Join(absOld, sub)); err != nil {
				log.Printf("warning: could not remove old vault dir %s: %v", sub, err)
				allRemoved = false
			}
		}
		if entries, err := os.ReadDir(absOld); err == nil && len(entries) == 0 {
			_ = os.Remove(absOld)
		}
		sourceRemoved = allRemoved
	}

	return &VaultMigrateResult{
		VaultDir:      rt.appCfg.VaultDir,
		PreviousDir:   absOld,
		FilesCopied:   filesCopied,
		BytesCopied:   bytesCopied,
		SourceRemoved: sourceRemoved,
	}, nil
}

func (rt *AppRuntime) handleMigrateVault(c *gin.Context) {
	var body struct {
		TargetDir    string `json:"targetDir"`
		RemoveSource bool   `json:"removeSource"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return
	}
	res, err := rt.MigrateVault(body.TargetDir, body.RemoveSource)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"ok":            true,
		"vaultDir":      res.VaultDir,
		"previousDir":   res.PreviousDir,
		"filesCopied":   res.FilesCopied,
		"bytesCopied":   res.BytesCopied,
		"sourceRemoved": res.SourceRemoved,
	})
}

// ExportVaultZipToWriter writes a self-contained ZIP backup of the active Vault into dst.
func (rt *AppRuntime) ExportVaultZipToWriter(dst io.Writer) error {
	v := rt.acquireVault()
	if v == nil {
		return errors.New("vault not initialized")
	}
	defer v.release()
	vaultDir, db := v.dir, v.db

	// Create a clean, consistent SQLite snapshot without locking out concurrent readers.
	tmpFile, err := os.CreateTemp("", "opencortex-vault-export-*.db")
	if err != nil {
		return errors.New("failed to prepare database snapshot")
	}
	tmpDBPath := tmpFile.Name()
	_ = tmpFile.Close()
	_ = os.Remove(tmpDBPath)
	defer os.Remove(tmpDBPath)

	escapedPath := strings.ReplaceAll(tmpDBPath, "'", "''")
	if _, err := db.Exec(fmt.Sprintf("VACUUM INTO '%s'", escapedPath)); err != nil {
		return fmt.Errorf("failed to snapshot database: %w", err)
	}

	zw := zip.NewWriter(dst)

	addFileToZip := func(fsPath, zipPath string) error {
		fi, err := os.Stat(fsPath)
		if err != nil {
			return err
		}
		hdr, err := zip.FileInfoHeader(fi)
		if err != nil {
			return err
		}
		hdr.Name = filepath.ToSlash(zipPath)
		hdr.Method = zip.Deflate

		w, err := zw.CreateHeader(hdr)
		if err != nil {
			return err
		}
		f, err := os.Open(fsPath)
		if err != nil {
			return err
		}
		defer f.Close()
		_, err = io.Copy(w, f)
		return err
	}

	// Export notes/, mindmaps/, and assets/originals/ (skip regenerable assets/thumbs/).
	exportDirs := []string{
		"notes",
		"mindmaps",
		filepath.Join("assets", "originals"),
	}
	for _, relDir := range exportDirs {
		absDir := filepath.Join(vaultDir, relDir)
		if info, err := os.Stat(absDir); err != nil || !info.IsDir() {
			continue
		}
		if err := filepath.WalkDir(absDir, func(path string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil || d.IsDir() {
				return nil
			}
			rel, err := filepath.Rel(vaultDir, path)
			if err != nil {
				return nil
			}
			return addFileToZip(path, rel)
		}); err != nil {
			_ = zw.Close()
			return err
		}
	}

	// Add clean SQLite snapshot as data/vault.db.
	if err := addFileToZip(tmpDBPath, "data/vault.db"); err != nil {
		_ = zw.Close()
		return err
	}
	return zw.Close()
}

// handleExportVault streams a self-contained ZIP backup of the active Vault.
func (rt *AppRuntime) handleExportVault(c *gin.Context) {
	filename := fmt.Sprintf("OpenCortex-Vault-%s.zip", time.Now().Format("20060102"))
	c.Header("Content-Type", "application/zip")
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Status(http.StatusOK)

	if err := rt.ExportVaultZipToWriter(c.Writer); err != nil {
		log.Printf("warning: vault export failed: %v", err)
	}
}
