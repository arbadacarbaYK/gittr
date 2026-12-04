package main

import (
	"database/sql"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/arbadacarbaYK/gitnostr"
	"github.com/arbadacarbaYK/gitnostr/bridge"
	"github.com/nbd-wtf/go-nostr"
)

func updateAuthorizedKeys(db *sql.DB) error {

	bridgeExePath, err := os.Readlink("/proc/self/exe")
	if err != nil {
		return err
	}
	cmd := filepath.Join(filepath.Dir(bridgeExePath), "git-nostr-ssh")

	sshDir, err := gitnostr.ResolvePath("~/.ssh")
	if err != nil {
		return err
	}

	newAuthorizedKeysPath := filepath.Join(sshDir, "authorized_keys.new")

	w, err := os.OpenFile(newAuthorizedKeysPath, os.O_WRONLY|os.O_TRUNC|os.O_CREATE, 0644)
	if err != nil {
		return err
	}
	defer w.Close()

	rows, err := db.Query("SELECT PubKey,SshKey FROM AuthorizedKeys")
	if err != nil {
		return err
	}
	defer rows.Close()

	for rows.Next() {
		var pubKey string
		var sshKey string

		err := rows.Scan(&pubKey, &sshKey)
		if err != nil {
			return err
		}

		fmt.Fprintf(w, "command=\"%v %v\",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty %v\n", cmd, pubKey, sshKey)
	}
	err = rows.Close()
	if err != nil {
		return err
	}

	err = w.Close()
	if err != nil {
		return err
	}

	authorizedKeysPath := filepath.Join(sshDir, "authorized_keys")

	err = os.Rename(newAuthorizedKeysPath, authorizedKeysPath)
	if err != nil {
		return err
	}

	return nil
}

// User-key types we will write into authorized_keys.
// ssh-dss (DSA) is rejected. sk-* are hardware keys (security key / FIDO).
// ssh-rsa stays so existing keys keep working; OpenSSH on the host signs them
// with rsa-sha2-256/512, not the old SHA-1 ssh-rsa algorithm.
var acceptedSshKeyTypes = map[string]struct{}{
	"ssh-ed25519":                        {},
	"ssh-rsa":                            {},
	"ecdsa-sha2-nistp256":                {},
	"ecdsa-sha2-nistp384":                {},
	"ecdsa-sha2-nistp521":                {},
	"sk-ssh-ed25519@openssh.com":         {},
	"sk-ecdsa-sha2-nistp256@openssh.com": {},
}

func normalizeSshPublicKey(keyData string) (string, error) {
	keyData = strings.TrimSpace(keyData)
	parts := strings.Fields(keyData)
	if len(parts) < 2 {
		return "", fmt.Errorf("invalid key data: %v", keyData)
	}
	keyType := parts[0]
	keyBody := parts[1]
	if _, ok := acceptedSshKeyTypes[keyType]; !ok {
		return "", fmt.Errorf("invalid key type: %v", keyType)
	}
	if keyBody == "" {
		return "", fmt.Errorf("invalid key data: missing key material")
	}
	if len(parts) > 2 {
		return keyType + " " + keyBody + " " + strings.Join(parts[2:], " "), nil
	}
	return keyType + " " + keyBody, nil
}

func handleSshKeyEvent(event nostr.Event, db *sql.DB, cfg bridge.Config) error {

	keyData := strings.TrimSpace(event.Content)
	normalized, err := normalizeSshPublicKey(keyData)
	if err != nil {
		return err
	}
	keyData = normalized

	updatedAt := event.CreatedAt.Unix()
	res, err := db.Exec("INSERT INTO AuthorizedKeys (PubKey,SshKey,UpdatedAt) VALUES (?,?,?) ON CONFLICT DO UPDATE SET SshKey=?,UpdatedAt=? WHERE UpdatedAt<?;", event.PubKey, keyData, updatedAt, keyData, updatedAt, updatedAt)
	if err != nil {
		return fmt.Errorf("insert ssh-key failed: %w", err)
	}

	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected failed: %w", err)
	}

	if affected == 1 {
		log.Println("ssh-key updated", event.Content)
	}

	return updateAuthorizedKeys(db)
}
