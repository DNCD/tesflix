package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Another streaming app's uninstaller can leave Sunshine's config behind: Sunshine
// listening to this PC only, and a prep command and apps that call its removed helper.
func TestFixSunshineConfig(t *testing.T) {
	dir := t.TempDir()
	old := sunshineDir
	sunshineDir = dir
	defer func() { sunshineDir = old }()
	_ = os.MkdirAll(filepath.Join(dir, "config"), 0o755)
	conf := "bind_address = 127.0.0.1\r\ngamepad = auto\r\nglobal_prep_cmd = [{\"do\":\"\\\"C:\\Program Files\\OldStreamer\\helper.exe\\\" stream-sound\"}]\r\nnvenc_preset = 4\r\n"
	apps := `{"apps":[{"name":"Desktop"},{"name":"Portal 2","detached":["\"C:\\Program Files\\OldStreamer\\helper.exe\" steam-game 620"]},{"name":"Mine","cmd":"notepad.exe"}],"env":{}}`
	_ = os.WriteFile(filepath.Join(dir, "config", "sunshine.conf"), []byte(conf), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "config", "apps.json"), []byte(apps), 0o644)

	if !fixSunshineConfig() {
		t.Fatal("expected changes")
	}
	c, _ := os.ReadFile(filepath.Join(dir, "config", "sunshine.conf"))
	if strings.Contains(string(c), "bind_address") || strings.Contains(string(c), "OldStreamer") || !strings.Contains(string(c), "nvenc_preset = 4") {
		t.Fatalf("conf: %q", c)
	}
	a, _ := os.ReadFile(filepath.Join(dir, "config", "apps.json"))
	if strings.Contains(string(a), "Portal 2") || !strings.Contains(string(a), "Mine") || !strings.Contains(string(a), "Desktop") {
		t.Fatalf("apps: %s", a)
	}
	if fixSunshineConfig() {
		t.Fatal("second run should change nothing")
	}

	// Valid JSON: only the command that runs a missing program goes.
	conf = `global_prep_cmd = [{"do":"\"C:\\Program Files\\OldStreamer\\helper.exe\" stream-sound"},{"do":"mine.exe --prep"}]` + "\r\n"
	_ = os.WriteFile(filepath.Join(dir, "config", "sunshine.conf"), []byte(conf), 0o644)
	if !fixSunshineConfig() {
		t.Fatal("expected the missing helper's command to go")
	}
	c, _ = os.ReadFile(filepath.Join(dir, "config", "sunshine.conf"))
	if strings.Contains(string(c), "OldStreamer") || !strings.Contains(string(c), "mine.exe --prep") {
		t.Fatalf("conf: %q", c)
	}
}
