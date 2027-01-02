//go:build !windows && !darwin

package main

import (
	"os"
	"strings"
)

func isChineseSystemLocale() bool {
	for _, key := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if v := strings.ToLower(strings.TrimSpace(os.Getenv(key))); v != "" {
			return strings.HasPrefix(v, "zh")
		}
	}
	return false
}
