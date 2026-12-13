package main

import (
	"os"
	"testing"
)

// TESFLIX_SCAN=1 go test -run Scan -v : lists what this PC's scan finds (read-only).
func TestScan(t *testing.T) {
	if os.Getenv("TESFLIX_SCAN") == "" {
		t.Skip("set TESFLIX_SCAN=1")
	}
	g := scanGames()
	steam, epic := 0, 0
	for _, x := range g {
		if x.Source == "steam" {
			steam++
		} else {
			epic++
		}
	}
	t.Logf("steam root %q: %d Steam, %d Epic", steamRoot(), steam, epic)
	for i, x := range g {
		if i < 12 {
			t.Logf("  %s  %s  %s", x.Key, x.Name, x.launch)
		}
	}
}
