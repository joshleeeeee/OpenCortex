package main

import (
	"log"
	goruntime "runtime"

	"github.com/opencortex-dev/opencortex/server/pkg/opencortex"
	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
)

func main() {
	srv, err := opencortex.Start(opencortex.Options{
		DesktopMode: true,
	})
	if err != nil {
		log.Fatalf("failed to start OpenCortex backend: %v", err)
	}

	webFS, err := srv.WebFS()
	if err != nil {
		log.Fatalf("failed to load embedded frontend: %v", err)
	}

	app := NewApp(srv)
	winState := loadWindowState()
	startState := options.Normal
	if winState.Maximised {
		startState = options.Maximised
	}

	err = wails.Run(&options.App{
		Title:            "OpenCortex",
		Width:            winState.Width,
		Height:           winState.Height,
		MinWidth:         900,
		MinHeight:        620,
		WindowStartState: startState,
		Frameless:        goruntime.GOOS == "windows",
		BackgroundColour: &options.RGBA{R: 0, G: 0, B: 0, A: 1},
		AssetServer: &assetserver.Options{
			Assets:  webFS,
			Handler: srv.Handler(),
		},
		OnStartup:     app.OnStartup,
		OnBeforeClose: app.OnBeforeClose,
		OnShutdown:    app.OnShutdown,
		Bind: []interface{}{
			app,
		},
		Windows: &windows.Options{
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
			DisableWindowIcon:    false,
			IsZoomControlEnabled: false,
		},
		Mac: &mac.Options{
			TitleBar: mac.TitleBarHiddenInset(),
			About: &mac.AboutInfo{
				Title:   "OpenCortex",
				Message: "Local-first Markdown notes, Mind maps, and Calendar & TODO hub.\nVersion " + opencortex.Version(),
			},
		},
	})
	if err != nil {
		log.Fatalf("Wails error: %v", err)
	}
}
