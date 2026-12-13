package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestServerFromFile(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "x.exe")
	for _, mark := range []string{"#TESFLIX#", "#TESCAST#"} { // (#TESCAST#: servers from before the rename)
		body := append(make([]byte, 10000), []byte(mark+`{"server":"https://tesflix.example.com/"}#END#`)...)
		if err := os.WriteFile(p, body, 0o644); err != nil {
			t.Fatal(err)
		}
		if got := serverFromFile(p); got != "https://tesflix.example.com" {
			t.Fatalf("%s: got %q", mark, got)
		}
	}
	_ = os.WriteFile(p, make([]byte, 5000), 0o644)
	if got := serverFromFile(p); got != "" {
		t.Fatalf("plain file gave %q", got)
	}
	if f := os.Getenv("TESFLIX_DL"); f != "" {
		t.Logf("downloaded exe says: %q", serverFromFile(f))
	}
}

func TestCleanServer(t *testing.T) {
	for in, want := range map[string]string{"tesflix.example.com": "https://tesflix.example.com", " http://192.168.1.20:8770/ ": "http://192.168.1.20:8770", "": ""} {
		if got := cleanServer(in); got != want {
			t.Errorf("%q -> %q, want %q", in, got, want)
		}
	}
}

func TestVdf(t *testing.T) {
	txt := "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\Program Files (x86)\\Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"D:\\SteamLibrary\"\n\t}\n}"
	got := vdfValues(txt, "path")
	if len(got) != 2 || got[1] != `D:\SteamLibrary` {
		t.Fatalf("got %v", got)
	}
}
