package local

import (
	"errors"
	"log"
	"os"
	"path/filepath"
	"time"
)

// StorageStatsResponse summarizes vault note and media usage.
type StorageStatsResponse struct {
	NoteCount   int   `json:"noteCount"`
	NoteBytes   int64 `json:"noteBytes"`
	AssetCount  int   `json:"assetCount"`
	AssetBytes  int64 `json:"assetBytes"`
	OrphanCount int   `json:"orphanCount"`
	OrphanBytes int64 `json:"orphanBytes"`
}

func (h *Store) Stats() (*StorageStatsResponse, error) {
	noteCount, noteBytes := scanNotesUsage(h.vaultDir)
	refs := findReferencedHashes(h.vaultDir)
	rows, err := h.db.Query(`SELECT hash, orig_name, ext, mime_type, size FROM assets_meta`)
	if err != nil {
		return nil, errors.New("failed to query assets")
	}
	defer rows.Close()
	resp := StorageStatsResponse{
		NoteCount: noteCount,
		NoteBytes: noteBytes,
	}
	for rows.Next() {
		var hash, origName, ext, mimeType string
		var dbSize int64
		if err := rows.Scan(&hash, &origName, &ext, &mimeType, &dbSize); err != nil {
			continue
		}
		if !sha256HexRe.MatchString(hash) {
			continue
		}
		if ext == "" {
			ext = sanitizeExtension(filepath.Ext(origName), mimeType)
		}
		totalSize := h.assetDiskSize(hash, ext, dbSize)
		resp.AssetCount++
		resp.AssetBytes += totalSize
		if !refs[hash] {
			resp.OrphanCount++
			resp.OrphanBytes += totalSize
		}
	}
	return &resp, rows.Err()
}

type Collection struct {
	DeletedCount int   `json:"deletedCount"`
	FreedBytes   int64 `json:"freedBytes"`
}

func (h *Store) Collect(graceSeconds int) (*Collection, error) {
	refs := findReferencedHashes(h.vaultDir)
	cutoffMs := time.Now().UnixMilli() - int64(graceSeconds)*1000
	type candidate struct {
		hash     string
		origName string
		ext      string
		mimeType string
	}
	rows, err := h.db.Query(`SELECT hash, orig_name, ext, mime_type, created_at FROM assets_meta`)
	if err != nil {
		return nil, errors.New("failed to query assets")
	}
	var orphans []candidate
	for rows.Next() {
		var hash, origName, ext, mimeType string
		var createdAt int64
		if err := rows.Scan(&hash, &origName, &ext, &mimeType, &createdAt); err != nil {
			continue
		}
		if !sha256HexRe.MatchString(hash) {
			continue
		}
		if refs[hash] {
			continue
		}
		if graceSeconds > 0 && createdAt > cutoffMs {
			continue
		}
		if ext == "" {
			ext = sanitizeExtension(filepath.Ext(origName), mimeType)
		}
		orphans = append(orphans, candidate{
			hash:     hash,
			origName: origName,
			ext:      ext,
			mimeType: mimeType,
		})
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	deletedCount := 0
	var freedBytes int64
	for _, item := range orphans {
		var removedBytes int64
		origPath := h.originalPath(item.hash, item.ext)
		if info, err := os.Stat(origPath); err == nil && !info.IsDir() {
			if err := os.Remove(origPath); err == nil {
				removedBytes += info.Size()
			} else {
				log.Printf("assets gc: failed to remove %s: %v", origPath, err)
				continue
			}
		}
		if thumbPath, _, found := h.findThumb(item.hash); found {
			if info, err := os.Stat(thumbPath); err == nil && !info.IsDir() {
				if err := os.Remove(thumbPath); err == nil {
					removedBytes += info.Size()
				} else {
					log.Printf("assets gc: failed to remove thumb %s: %v", thumbPath, err)
				}
			}
		}
		if _, err := h.db.Exec(`DELETE FROM assets_meta WHERE hash = ?`, item.hash); err != nil {
			log.Printf("assets gc: failed to delete metadata for %s: %v", item.hash, err)
			continue
		}
		deletedCount++
		freedBytes += removedBytes
	}
	return &Collection{deletedCount, freedBytes}, nil
}
