package api

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
)

const (
	sessionTokenVersion = "v1"
	rememberSessionTTL  = 30 * 24 * time.Hour
	shortSessionTTL     = 12 * time.Hour
)

// HashPassword hashes a plaintext password with bcrypt.
func HashPassword(password string) (string, error) {
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return "", fmt.Errorf("hash password: %w", err)
	}
	return string(hash), nil
}

// VerifyPassword compares a bcrypt hash with a plaintext password.
func VerifyPassword(hash, password string) bool {
	if hash == "" || password == "" {
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}

// IssueSessionToken creates an HMAC-SHA256 signed session token: v1.<exp_unix>.<hmac_hex>.
func IssueSessionToken(secret string, ttl time.Duration) (string, int64) {
	exp := time.Now().Add(ttl).Unix()
	payload := fmt.Sprintf("%s.%d", sessionTokenVersion, exp)
	sig := computeHMAC(secret, payload)
	return fmt.Sprintf("%s.%s", payload, sig), exp
}

// ValidateSessionToken verifies signature and expiration of a signed session token.
func ValidateSessionToken(secret, token string) bool {
	if secret == "" || token == "" {
		return false
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 || parts[0] != sessionTokenVersion {
		return false
	}
	exp, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || time.Now().Unix() >= exp {
		return false
	}
	payload := parts[0] + "." + parts[1]
	expectedSig := computeHMAC(secret, payload)
	return subtle.ConstantTimeCompare([]byte(parts[2]), []byte(expectedSig)) == 1
}

func computeHMAC(secret, payload string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(payload))
	return hex.EncodeToString(mac.Sum(nil))
}
