//go:build !darwin

package main

import (
	_ "embed"
	goruntime "runtime"

	"github.com/energye/systray"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed build/appicon.ico
var trayIconICO []byte

//go:embed build/appicon.png
var trayIconPNG []byte

func (a *App) startTray() {
	start, end := systray.RunWithExternalLoop(a.onTrayReady, nil)
	a.trayEnd = end
	start()
}

func (a *App) stopTray() {
	if a.trayEnd != nil {
		a.trayEnd()
		a.trayEnd = nil
	}
}

func (a *App) onTrayReady() {
	if goruntime.GOOS == "windows" {
		systray.SetIcon(trayIconICO)
	} else {
		systray.SetIcon(trayIconPNG)
	}
	systray.SetTitle("OpenCortex")
	systray.SetTooltip("OpenCortex")

	mOpen := systray.AddMenuItem("Open OpenCortex", "Show the OpenCortex window")
	mLock := systray.AddMenuItem("Lock", "Lock OpenCortex immediately")
	systray.AddSeparator()
	mQuit := systray.AddMenuItem("Quit", "Exit OpenCortex completely")

	mOpen.Click(func() {
		a.showWindow()
	})
	mLock.Click(func() {
		if a.ctx != nil {
			runtime.EventsEmit(a.ctx, "opencortex:lock")
			a.showWindow()
		}
	})
	mQuit.Click(func() {
		a.quitApp()
	})

	systray.SetOnClick(func(menu systray.IMenu) {
		a.showWindow()
	})
}
