package main

import (
	"strings"
	"testing"
	"time"
)

func TestWatchUntilGone(t *testing.T) {
	// Not there, there for a while with a one-tick gap (a launcher handing over), then gone for good.
	states := []bool{false, false, true, true, false, true, true, false, false, false, false, false, false, false}
	i, ticks := 0, 0
	watchUntilGone(func() bool { v := i < len(states) && states[i]; i++; return v }, func(time.Duration) { ticks++ })
	if ticks != 11 { // the last "there" is the 7th look; five more looks of "gone" make 10 s
		t.Fatalf("ended after %d waits, want 11", ticks)
	}
}

func TestWatchCommands(t *testing.T) {
	c := watchGameCmd(`C:\Games\Portal 2\`)
	if !strings.HasSuffix(c, `watch-game "C:\Games\Portal 2"`) || watchGameCmd(`C:\`) != "" {
		t.Fatalf("watch command: %q", c)
	}
	if !needsWatch(sunApp{"name": "x"}, c) || needsWatch(sunApp{"cmd": c}, c) || needsWatch(sunApp{"cmd": `"C:\other.exe" run`}, c) || needsWatch(sunApp{}, "") {
		t.Fatal("needsWatch: an empty command gets one, ours is left, someone else's is never touched")
	}
	if !needsWatch(sunApp{"cmd": strings.Replace(c, "Portal 2", "Old Folder", 1)}, c) {
		t.Fatal("needsWatch: ours for another folder is put right")
	}
	if !isWatchCmd(c) || !isWatchCmd(watchBigCmd()) || isWatchCmd(`"C:\other.exe" watch-game x`) || isWatchCmd(nil) {
		t.Fatal("isWatchCmd")
	}
	if !bigPictureNeedsWatch(sunApp{"name": "Steam Big Picture", "cmd": "steam://open/bigpicture"}) || !bigPictureNeedsWatch(sunApp{"name": "Steam Big Picture"}) ||
		bigPictureNeedsWatch(sunApp{"cmd": watchBigCmd()}) || bigPictureNeedsWatch(sunApp{"cmd": `"C:\mine.exe"`}) {
		t.Fatal("bigPictureNeedsWatch: Sunshine's own launch and none are ours to change; ours is done; someone's own is left")
	}
	if !isBigPictureTitle("Steam Big Picture Mode") || isBigPictureTitle("Steam") || isBigPictureTitle("Big Picture of a cat") {
		t.Fatal("isBigPictureTitle")
	}
}
