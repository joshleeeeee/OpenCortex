//go:build !darwin

package main

import (
	_ "embed"
	"fmt"
	goruntime "runtime"

	"github.com/energye/systray"
	"github.com/opencortex-dev/opencortex/server/pkg/opencortex"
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
	systray.SetTooltip(fmt.Sprintf("OpenCortex v%s", opencortex.Version()))

	zh := isChineseSystemLocale()
	t := func(zhText, enText string) string {
		if zh {
			return zhText
		}
		return enText
	}

	mOpen := systray.AddMenuItem(t("打开 OpenCortex", "Open OpenCortex"), t("显示主窗口", "Show the OpenCortex window"))
	mVault := systray.AddMenuItem(t("打开资料库文件夹", "Open Vault Folder"), t("在文件管理器中打开本地数据目录", "Open local Vault folder"))
	mBrowser := systray.AddMenuItem(t("在浏览器中打开", "Open in Browser"), t("在默认浏览器中访问 OpenCortex", "Open OpenCortex in default browser"))
	systray.AddSeparator()
	mLock := systray.AddMenuItem(t("立即锁定", "Lock Now"), t("立即锁定 OpenCortex", "Lock OpenCortex immediately"))
	if !a.srv.HasPassword() {
		mLock.Hide()
	}
	systray.AddSeparator()
	mQuit := systray.AddMenuItem(t("退出 OpenCortex", "Quit OpenCortex"), t("完全退出 OpenCortex", "Exit OpenCortex completely"))

	mOpen.Click(func() {
		a.showWindow()
	})
	mVault.Click(func() {
		_ = a.RevealInFileExplorer("", "")
	})
	mBrowser.Click(func() {
		port := a.srv.Port()
		if port == "" {
			port = "8090"
		}
		a.OpenExternalURL(fmt.Sprintf("http://localhost:%s", port))
	})
	mLock.Click(func() {
		if a.ctx != nil && a.srv.HasPassword() {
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
	systray.SetOnDClick(func(menu systray.IMenu) {
		a.showWindow()
	})
	systray.SetOnRClick(func(menu systray.IMenu) {
		if a.srv.HasPassword() {
			mLock.Show()
		} else {
			mLock.Hide()
		}
		_ = menu.ShowMenu()
	})
}
