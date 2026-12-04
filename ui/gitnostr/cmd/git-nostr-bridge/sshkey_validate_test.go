package main

import (
	"strings"
	"testing"
)

func TestNormalizeSshPublicKey(t *testing.T) {
	cases := []struct {
		in      string
		wantOK  bool
		wantHas string
	}{
		{"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyMaterialHere== my laptop", true, "my laptop"},
		{"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyMaterialHere==", true, "ssh-ed25519"},
		{"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyMaterialHere== title with spaces here", true, "title with spaces here"},
		{"sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIFake hardware", true, "hardware"},
		{"ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCFake existing", true, "ssh-rsa"},
		{"ssh-dss AAAAB3NzaC1kc3MAAAA old-dsa", false, ""},
		{"not-a-key abc", false, ""},
		{"ssh-ed25519", false, ""},
		{"", false, ""},
	}
	for _, c := range cases {
		got, err := normalizeSshPublicKey(c.in)
		if c.wantOK {
			if err != nil {
				t.Fatalf("expected ok for %q, got %s", c.in, err)
			}
			if !strings.Contains(got, c.wantHas) {
				t.Fatalf("normalized %q missing %q", got, c.wantHas)
			}
		} else if err == nil {
			t.Fatalf("expected error for %q", c.in)
		}
	}
}
