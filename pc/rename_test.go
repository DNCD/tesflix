package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// Sunshine apps set up by TesCast for PC: still ours, and their commands move to this .exe.
func TestFromTesCast(t *testing.T) {
	dir := `C:\Games\Some Game`
	oldExe := `C:\Program Files\TesCast\TesCastPC.exe`
	g := Game{Key: "steam:1", dir: dir}

	old := sunApp{
		oldMarker:  "steam:1",
		"cmd":      fmt.Sprintf(`"%s" %s "%s"`, oldExe, watchGameArg, dir),
		"prep-cmd": []map[string]any{{"do": "", "undo": fmt.Sprintf(`"%s" %s "%s"`, oldExe, closeGameArg, dir)}},
	}
	if keyOf(old) != "steam:1" {
		t.Fatal("an app marked x-tescast isn't seen as ours")
	}
	if !needsWatch(old, watchGameCmd(dir)) {
		t.Fatal("the watcher still runs TesCastPC.exe but isn't moved")
	}
	if !needsClosePrep(old, g) {
		t.Fatal("the close command still runs TesCastPC.exe but isn't moved")
	}
	if !isWatchCmd(old["cmd"]) {
		t.Fatal("uninstalling wouldn't recognise the old watcher")
	}

	now := sunApp{marker: "steam:1", "cmd": watchGameCmd(dir), "prep-cmd": closeGamePrep(dir)}
	if keyOf(now) != "steam:1" || needsWatch(now, watchGameCmd(dir)) || needsClosePrep(now, g) {
		t.Fatal("an up-to-date app would be changed again")
	}
	if keyOf(sunApp{"name": "Desktop"}) != "" || needsWatch(sunApp{"cmd": `"C:\other.exe" x`}, watchGameCmd(dir)) {
		t.Fatal("someone else's app is treated as ours")
	}
}

// A data folder for the tests: pc.json as given ("" = none), and a log.
func dataFolder(t *testing.T, dir, pcJSON string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(dir, "log.txt"), []byte("a line\n"), 0o600)
	if pcJSON != "" {
		if err := os.WriteFile(filepath.Join(dir, "pc.json"), []byte(pcJSON), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

func pcIn(t *testing.T, dir string) State {
	t.Helper()
	var s State
	b, err := os.ReadFile(filepath.Join(dir, "pc.json"))
	if err != nil || json.Unmarshal(b, &s) != nil {
		t.Fatalf("no readable pc.json in %s (%v)", dir, err)
	}
	return s
}

const setUp = `{"server":"https://tesflix.example.com","pcId":"pc1","secret":"s1","sunUser":"tescast","sunPass":"p"}`

// ProgramData\TesCast moves to ProgramData\TesFlix, and the PC's state is never lost on the way.
func TestSettleDataDir(t *testing.T) {
	lockDown = func(string) error { return nil }
	exists := func(p string) bool { _, err := os.Stat(p); return err == nil }

	t.Run("moved", func(t *testing.T) {
		root := t.TempDir()
		oldD, newD := filepath.Join(root, "TesCast"), filepath.Join(root, "TesFlix")
		dataFolder(t, oldD, setUp)
		dir, _ := settleDataDir(oldD, newD)
		if dir != newD || exists(oldD) || pcIn(t, newD).PCID != "pc1" {
			t.Fatalf("dir %s, old there %v", dir, exists(oldD))
		}
		if d, note := settleDataDir(oldD, newD); d != newD || note != "" {
			t.Fatalf("a second start changed something: %s %q", d, note)
		}
	})

	t.Run("move fails: the old folder is used, no new one is made, and it moves next time", func(t *testing.T) {
		root := t.TempDir()
		oldD, newD := filepath.Join(root, "TesCast"), filepath.Join(root, "TesFlix")
		dataFolder(t, oldD, setUp)
		f, err := os.OpenFile(filepath.Join(oldD, "log.txt"), os.O_APPEND|os.O_WRONLY, 0) // (the old app still running: Windows won't move the folder)
		if err != nil {
			t.Fatal(err)
		}
		dir, note := settleDataDir(oldD, newD)
		if dir != oldD || !strings.Contains(note, "couldn't move") {
			t.Fatalf("got %s %q", dir, note)
		}
		was := dataDir
		dataDir = dir
		logf("%s", note) // (what the window does next: no new folder from it)
		s := loadState()
		s.Hidden = []string{"steam:1"}
		if err := saveState(s); err != nil {
			t.Fatal(err)
		}
		dataDir = was
		if exists(newD) || pcIn(t, oldD).PCID != "pc1" {
			t.Fatalf("new folder made: %v", exists(newD))
		}
		f.Close()
		if dir, _ := settleDataDir(oldD, newD); dir != newD || exists(oldD) || pcIn(t, newD).Secret != "s1" || len(pcIn(t, newD).Hidden) != 1 {
			t.Fatalf("next start: %s, old there %v", dir, exists(oldD))
		}
	})

	t.Run("an empty new folder beside the old: the old one takes its place", func(t *testing.T) {
		root := t.TempDir()
		oldD, newD := filepath.Join(root, "TesCast"), filepath.Join(root, "TesFlix")
		dataFolder(t, oldD, setUp)
		dataFolder(t, newD, "")
		if dir, _ := settleDataDir(oldD, newD); dir != newD || exists(oldD) || pcIn(t, newD).PCID != "pc1" {
			t.Fatalf("got %s", dir)
		}
	})

	t.Run("a new folder cut short or unfinished: set aside, the old one takes its place", func(t *testing.T) {
		for _, part := range []string{`{"server":"https://tesflix.exa`, `{"server":"x","sunUser":"tesflix","sunPass":"q"}`} {
			root := t.TempDir()
			oldD, newD := filepath.Join(root, "TesCast"), filepath.Join(root, "TesFlix")
			dataFolder(t, oldD, setUp)
			dataFolder(t, newD, part)
			if dir, _ := settleDataDir(oldD, newD); dir != newD || exists(oldD) || pcIn(t, newD).PCID != "pc1" {
				t.Fatalf("got %s", dir)
			}
			aside, _ := filepath.Glob(newD + ".set-aside-*")
			if len(aside) != 1 {
				t.Fatalf("the unfinished folder isn't kept: %v", aside)
			}
			if b, _ := os.ReadFile(filepath.Join(aside[0], "pc.json")); string(b) != part {
				t.Fatalf("set aside: %q", b)
			}
		}
	})

	t.Run("both hold the same PC: the old one goes", func(t *testing.T) {
		root := t.TempDir()
		oldD, newD := filepath.Join(root, "TesCast"), filepath.Join(root, "TesFlix")
		dataFolder(t, oldD, setUp)
		dataFolder(t, newD, strings.Replace(setUp, `"sunPass":"p"`, `"sunPass":"p","hidden":["steam:2"]`, 1))
		if dir, _ := settleDataDir(oldD, newD); dir != newD || exists(oldD) || len(pcIn(t, newD).Hidden) != 1 {
			t.Fatalf("got %s, old there %v", dir, exists(oldD))
		}
	})

	t.Run("both hold a PC, not the same one: nothing is removed", func(t *testing.T) {
		root := t.TempDir()
		oldD, newD := filepath.Join(root, "TesCast"), filepath.Join(root, "TesFlix")
		dataFolder(t, oldD, setUp)
		dataFolder(t, newD, strings.Replace(setUp, `"secret":"s1"`, `"secret":"s2"`, 1))
		if dir, _ := settleDataDir(oldD, newD); dir != newD || pcIn(t, oldD).Secret != "s1" || pcIn(t, newD).Secret != "s2" {
			t.Fatalf("got %s", dir)
		}
	})

	t.Run("the old folder holds only a log: it goes, the new one stays", func(t *testing.T) {
		root := t.TempDir()
		oldD, newD := filepath.Join(root, "TesCast"), filepath.Join(root, "TesFlix")
		dataFolder(t, oldD, "")
		dataFolder(t, newD, setUp)
		if dir, _ := settleDataDir(oldD, newD); dir != newD || exists(oldD) || pcIn(t, newD).PCID != "pc1" {
			t.Fatalf("got %s", dir)
		}
	})

	t.Run("the commands Sunshine runs use the folder the state is in, moving nothing", func(t *testing.T) {
		root := t.TempDir()
		oldD, newD := filepath.Join(root, "TesCast"), filepath.Join(root, "TesFlix")
		if pickDataDir(oldD, newD) != newD {
			t.Fatal("a new PC")
		}
		dataFolder(t, oldD, setUp)
		if pickDataDir(oldD, newD) != oldD || exists(newD) {
			t.Fatal("not moved yet")
		}
		dataFolder(t, newD, setUp)
		if pickDataDir(oldD, newD) != newD {
			t.Fatal("moved")
		}
	})
}

// TesCast for PC's .exe goes only once ours is in Program Files, whole, and Sunshine runs ours alone.
func TestRetireChecks(t *testing.T) {
	dir := t.TempDir()
	self, inst := filepath.Join(dir, "TesFlixPC.exe"), filepath.Join(dir, "Program Files", "TesFlixPC.exe")
	_ = os.WriteFile(self, make([]byte, 5000), 0o644)
	if exeInPlace(inst, self) {
		t.Fatal("not copied: in place")
	}
	_ = os.MkdirAll(filepath.Dir(inst), 0o755)
	_ = os.WriteFile(inst, make([]byte, 4096), 0o644) // (a copy cut short)
	if exeInPlace(inst, self) {
		t.Fatal("a copy cut short counts as in place")
	}
	_ = os.WriteFile(inst, make([]byte, 5000), 0o644)
	if !exeInPlace(inst, self) {
		t.Fatal("a whole copy isn't seen")
	}
	oldCmd := `"C:\Program Files\TesCast\TesCastPC.exe" watch-game "C:\Games\X"`
	if !usesOldExe([]sunApp{{"name": "X", "cmd": oldCmd}}) ||
		!usesOldExe([]sunApp{{"name": "X", "prep-cmd": []map[string]any{{"undo": `"C:\Program Files\TesCast\tescastpc.exe" close-game "C:\Games\X"`}}}}) {
		t.Fatal("an app that still runs TesCastPC.exe isn't seen")
	}
	if usesOldExe([]sunApp{{"name": "X", "cmd": watchGameCmd(`C:\Games\X`), "prep-cmd": closeGamePrep(`C:\Games\X`)}, {"name": "Desktop"}}) {
		t.Fatal("apps that run TesFlixPC.exe are seen as the old one's")
	}
}

// A 410 is believed only once the server has said so for goneAfter with no good answer between.
func TestStillGone(t *testing.T) {
	var s State
	t0 := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	if stillGone(&s, t0) || s.Gone != t0.UnixMilli() {
		t.Fatal("one answer was believed")
	}
	if stillGone(&s, t0.Add(goneAfter-time.Second)) {
		t.Fatal("believed before goneAfter")
	}
	if !stillGone(&s, t0.Add(goneAfter)) {
		t.Fatal("not believed after goneAfter")
	}
	s.Gone = t0.Add(time.Hour).UnixMilli() // (a clock set back)
	if stillGone(&s, t0) || s.Gone != t0.UnixMilli() {
		t.Fatal("a time in the future counted")
	}
}

// Both header families go to the server, and a removed PC is forgotten only after answers over a while.
func TestForgottenOnlyAfterAWhile(t *testing.T) {
	dataDir = t.TempDir()
	defer func() { dataDir = newDataDir }()
	lockDown = func(string) error { return nil }
	goneAfter, goneCheck = 300*time.Millisecond, 20*time.Millisecond
	defer func() { goneAfter, goneCheck = 2*time.Minute, 20*time.Second }()

	var mu sync.Mutex
	answer, asked := 410, 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		asked++
		if r.Header.Get("X-TesFlix-PC") != "pc1" || r.Header.Get("X-TesCast-PC") != "pc1" || r.Header.Get("X-TesFlix-Secret") != "s1" || r.Header.Get("X-TesCast-Secret") != "s1" {
			w.WriteHeader(400)
			return
		}
		w.WriteHeader(answer)
		_, _ = w.Write([]byte(`{"paired":true,"linked":true}`))
	}))
	defer srv.Close()
	st := State{Server: srv.URL, PCID: "pc1", Secret: "s1", Paired: true, Linked: true}

	if _, err := status(st); !errors.Is(err, errForgotten) {
		t.Fatalf("both header families aren't sent, or a 410 isn't errForgotten: %v", err)
	}

	// The server knows the PC again after a short while (gone back to an older version, then forward): kept.
	a := &app{st: st}
	go func() { time.Sleep(100 * time.Millisecond); mu.Lock(); answer = 200; mu.Unlock() }()
	if a.stillForgotten() || a.st.PCID != "pc1" || a.st.Gone != 0 || loadState().Gone != 0 {
		t.Fatalf("forgotten though the server knew it again (gone %d)", a.st.Gone)
	}

	// Removed for good: forgotten once it has said so for goneAfter.
	mu.Lock()
	answer, asked = 410, 0
	mu.Unlock()
	start := time.Now()
	if !a.stillForgotten() || time.Since(start) < goneAfter {
		t.Fatalf("not forgotten, or too soon (%v)", time.Since(start))
	}
	mu.Lock()
	n := asked
	mu.Unlock()
	if n < 2 {
		t.Fatalf("believed after %d answers", n)
	}

	// Kept across runs: the first 410 was in an earlier run, so one more after goneAfter is enough.
	if loadState().Gone == 0 {
		t.Fatal("the first 410 isn't kept in pc.json")
	}
}
