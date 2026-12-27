//go:build windows

package main

import "syscall"

// isChineseSystemLocale returns true when the Windows user UI language is Chinese (PRIMARYLANGID == 0x04).
func isChineseSystemLocale() bool {
	proc := syscall.NewLazyDLL("kernel32.dll").NewProc("GetUserDefaultUILanguage")
	if err := proc.Find(); err != nil {
		return false
	}
	langID, _, _ := proc.Call()
	return (langID & 0xFF) == 0x04
}
