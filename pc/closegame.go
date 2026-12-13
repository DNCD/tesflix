package main

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Quitting a game from the car. Steam and Epic games start through their
// launchers, so Sunshine can't stop them itself: each game TesFlix adds to
// Sunshine gets an "undo" command, `TesFlixPC.exe close-game <install folder>`,
// which Sunshine runs when the game is quit (from the car's menu, or when the
// car starts a different game). It asks the game's windows to close, waits a
// few seconds, then ends whatever is still running from that folder.
// Leaving the stream without quitting doesn't run it: the game stays open.

const closeGameArg = "close-game"

// The Sunshine prep-cmd for a game installed in dir (none if we don't know where).
func closeGamePrep(dir string) []map[string]any {
	if !safeGameDir(dir) {
		return nil
	}
	return []map[string]any{{"do": "", "undo": fmt.Sprintf(`"%s" %s "%s"`, installedExe(), closeGameArg, filepath.Clean(dir)), "elevated": false}}
}

// Only a real game folder: absolute, not a drive root or a system folder.
func safeGameDir(dir string) bool {
	if dir == "" || !filepath.IsAbs(dir) {
		return false
	}
	d := strings.ToLower(filepath.Clean(dir))
	if len(d) <= 3 || strings.Count(d, `\`) < 2 { // "C:\" or "C:\Games"
		return false
	}
	for _, bad := range []string{`c:\windows`, `c:\program files`, `c:\program files (x86)`, `c:\programdata`, `c:\users`} {
		if d == bad || strings.HasPrefix(d, `c:\windows\`) {
			return false
		}
	}
	return filepath.Dir(d) != `c:\users` // a whole profile folder
}

// Whether one of our Sunshine apps still lacks the close command for its game.
func needsClosePrep(a sunApp, g Game) bool {
	want := closeGamePrep(g.dir)
	if want == nil {
		return false
	}
	raw, _ := json.Marshal(a["prep-cmd"])
	return !strings.Contains(string(raw), closeGameArg) || strings.Contains(string(raw), oldExeName) // (or it runs the .exe from before the rename)
}

// Whether exe is inside dir.
func underDir(exe, dir string) bool {
	d := strings.ToLower(filepath.Clean(dir)) + `\`
	return strings.HasPrefix(strings.ToLower(filepath.Clean(exe)), d)
}

var postMessage = windows.NewLazySystemDLL("user32.dll").NewProc("PostMessageW")

func runCloseGame(dir string) {
	if !safeGameDir(dir) {
		logf("close-game: refusing %q", dir)
		return
	}
	procs := gameProcesses(dir)
	if len(procs) == 0 {
		return
	}
	logf("close-game: closing %d process(es) in %s", len(procs), dir)
	// Ask nicely first: WM_CLOSE to their top-level windows (games save and exit).
	pids := map[uint32]bool{}
	for pid := range procs {
		pids[pid] = true
	}
	cb := windows.NewCallback(func(h windows.HWND, _ uintptr) uintptr {
		var pid uint32
		if _, err := windows.GetWindowThreadProcessId(h, &pid); err == nil && pids[pid] {
			postMessage.Call(uintptr(h), 0x0010, 0, 0) // WM_CLOSE
		}
		return 1
	})
	_ = windows.EnumWindows(cb, unsafe.Pointer(nil))
	end := time.Now().Add(8 * time.Second)
	for pid, h := range procs {
		wait := time.Until(end)
		if wait < 0 {
			wait = 0
		}
		if ev, _ := windows.WaitForSingleObject(h, uint32(wait/time.Millisecond)); ev != windows.WAIT_OBJECT_0 {
			_ = windows.TerminateProcess(h, 1)
			logf("close-game: ended %d", pid)
		}
		windows.CloseHandle(h)
	}
}

// Running processes whose program is inside dir, opened so we can wait on and end them.
func gameProcesses(dir string) map[uint32]windows.Handle {
	out := map[uint32]windows.Handle{}
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return out
	}
	defer windows.CloseHandle(snap)
	var e windows.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	self := windows.GetCurrentProcessId()
	for err = windows.Process32First(snap, &e); err == nil; err = windows.Process32Next(snap, &e) {
		if e.ProcessID == 0 || e.ProcessID == self {
			continue
		}
		h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.PROCESS_TERMINATE|windows.SYNCHRONIZE, false, e.ProcessID)
		if err != nil {
			continue
		}
		buf := make([]uint16, windows.MAX_LONG_PATH)
		n := uint32(len(buf))
		if windows.QueryFullProcessImageName(h, 0, &buf[0], &n) == nil && underDir(windows.UTF16ToString(buf[:n]), dir) {
			out[e.ProcessID] = h
			continue
		}
		windows.CloseHandle(h)
	}
	return out
}
