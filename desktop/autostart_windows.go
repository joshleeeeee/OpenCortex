//go:build windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"syscall"
)

const windowsRunRegKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
const windowsRunValueName = "OpenCortex"

func hideCmdWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}

func isAutoStartEnabled() bool {
	cmd := exec.Command("reg.exe", "query", windowsRunRegKey, "/v", windowsRunValueName)
	hideCmdWindow(cmd)
	return cmd.Run() == nil
}

func setAutoStartEnabled(enabled bool) error {
	if enabled {
		exePath, err := os.Executable()
		if err != nil || exePath == "" {
			return fmt.Errorf("cannot locate executable: %w", err)
		}
		cmd := exec.Command(
			"reg.exe", "add", windowsRunRegKey,
			"/v", windowsRunValueName,
			"/t", "REG_SZ",
			"/d", fmt.Sprintf(`"%s"`, exePath),
			"/f",
		)
		hideCmdWindow(cmd)
		if out, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("enable auto-start failed: %s (%w)", string(out), err)
		}
		return nil
	}

	cmd := exec.Command("reg.exe", "delete", windowsRunRegKey, "/v", windowsRunValueName, "/f")
	hideCmdWindow(cmd)
	// Ignore error if key didn't exist
	_ = cmd.Run()
	return nil
}
