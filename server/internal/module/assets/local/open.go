package local

import (
	"errors"
	"os"
	"path/filepath"

	"github.com/opencortex-dev/opencortex/server/internal/document"
)

type Media struct {
	*os.File
	Name        string
	ContentType string
}

func (h *Store) Open(hash, assetType string) (*Media, error) {
	if !sha256HexRe.MatchString(hash) {
		return nil, document.Invalid("invalid asset hash")
	}
	rec, ok := h.lookupAsset(hash)
	if !ok {
		return nil, document.Missing("asset not found")
	}
	servePath := h.originalPath(hash, rec.ext)
	contentType := rec.mimeType
	serveName := rec.origName
	if assetType == "thumb" {
		if thumbPath, thumbMime, found := h.findThumb(hash); found {
			servePath = thumbPath
			contentType = thumbMime
			serveName = hash + filepath.Ext(thumbPath)
		}
	}
	f, err := os.Open(servePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, document.Missing("asset file missing on disk")
		}
		return nil, errors.New("failed to open asset file")
	}

	return &Media{File: f, Name: serveName, ContentType: contentType}, nil
}
