package main

import (
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/opencortex-dev/opencortex/server/pkg/opencortex"
)

type savedWindowState struct {
	Width     int  `json:"width"`
	Height    int  `json:"height"`
	Maximised bool `json:"maximised"`
}

func windowStatePath() string {
	return filepath.Join(filepath.Dir(opencortex.DefaultConfigPath()), "window-state.json")
}

func loadWindowState() savedWindowState {
	def := savedWindowState{Width: 1280, Height: 820, Maximised: false}
	data, err := os.ReadFile(windowStatePath())
	if err != nil {
		return def
	}
	var st savedWindowState
	if err := json.Unmarshal(data, &st); err != nil {
		return def
	}
	if st.Width < 900 || st.Width > 7680 {
		st.Width = def.Width
	}
	if st.Height < 620 || st.Height > 4320 {
		st.Height = def.Height
	}
	return st
}

func persistWindowState(st savedWindowState) {
	if st.Width < 900 {
		st.Width = 1280
	}
	if st.Height < 620 {
		st.Height = 820
	}
	p := windowStatePath()
	_ = os.MkdirAll(filepath.Dir(p), 0o755)
	data, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return
	}
	_ = os.WriteFile(p, data, 0o600)
}
