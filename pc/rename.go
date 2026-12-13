package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// TesFlix for PC was TesCast for PC. Its state (this PC's id and secret, Sunshine's login) moves
// from ProgramData\TesCast to ProgramData\TesFlix, and is never lost on the way: a move that fails
// leaves it where it is, used from there this run and moved at the next start; the old folder goes
// only once the new one holds the same PC (or the old one holds nothing but its log).

// What a data folder holds.
type held int

const (
	heldNone    held = iota // no folder
	heldLog                 // a folder without pc.json (its log only)
	heldPart                // a pc.json without an id and secret (setup never finished, or a file cut short)
	heldPC                  // a set-up PC: its id and secret
	heldUnknown             // can't be read (not an administrator): touch nothing
)

func holds(dir string) (held, State) {
	if _, err := os.Stat(dir); err != nil {
		if os.IsNotExist(err) {
			return heldNone, State{}
		}
		return heldUnknown, State{}
	}
	b, err := os.ReadFile(filepath.Join(dir, "pc.json"))
	if os.IsNotExist(err) {
		return heldLog, State{}
	}
	if err != nil {
		return heldUnknown, State{}
	}
	var s State
	if json.Unmarshal(b, &s) != nil || s.PCID == "" || s.Secret == "" {
		return heldPart, s
	}
	return heldPC, s
}

// Where the state is, moving it from oldDir to newDir when it can (the window, as administrator).
// Returns the folder to use and what happened, for the log ("" when nothing did).
func settleDataDir(oldDir, newDir string) (dir string, note string) {
	o, olds := holds(oldDir)
	n, news := holds(newDir)
	switch {
	case o == heldNone:
		return newDir, ""
	case o == heldUnknown || n == heldUnknown:
		if n == heldNone {
			return oldDir, ""
		}
		return newDir, ""
	case n == heldNone: // the usual case: one move
		if err := os.Rename(oldDir, newDir); err != nil {
			return oldDir, fmt.Sprintf("rename: couldn't move %s to %s (%v); using it where it is until it can be", oldDir, newDir, err)
		}
		return newDir, "rename: moved " + oldDir + " to " + newDir
	case n == heldPC: // moved already: the old folder goes only if it's the same PC, or its log alone
		if o == heldLog || (o == heldPC && olds.PCID == news.PCID && olds.Secret == news.Secret) {
			if err := os.RemoveAll(oldDir); err != nil {
				return newDir, fmt.Sprintf("rename: %s is in %s; the old folder stays for now (%v)", oldDir, newDir, err)
			}
			return newDir, "rename: removed " + oldDir + " (" + newDir + " holds the same)"
		}
		return newDir, "rename: kept " + oldDir + " beside " + newDir + " (not the same PC)"
	case o == heldPC || (o == heldPart && n == heldLog): // the old folder holds more: it takes the new one's place
		if n == heldLog {
			_ = os.RemoveAll(newDir)
		} else if err := os.Rename(newDir, newDir+".set-aside-"+time.Now().Format("20060102-150405")); err != nil {
			return oldDir, fmt.Sprintf("rename: couldn't set %s aside (%v); using %s", newDir, err, oldDir)
		}
		if err := os.Rename(oldDir, newDir); err != nil {
			return oldDir, fmt.Sprintf("rename: couldn't move %s to %s (%v); using it where it is until it can be", oldDir, newDir, err)
		}
		return newDir, "rename: moved " + oldDir + " to " + newDir + " in place of an unfinished one"
	default: // neither is a set-up PC: the new one stays, the old goes if it's only a log
		if o == heldLog {
			_ = os.RemoveAll(oldDir)
		}
		return newDir, ""
	}
}

// Where the state is, without moving anything (the commands Sunshine runs, as you).
func pickDataDir(oldDir, newDir string) string {
	if _, err := os.Stat(newDir); err != nil {
		if _, err := os.Stat(oldDir); err == nil {
			return oldDir
		}
	}
	return newDir
}

// Whether any of Sunshine's apps still runs TesCast for PC's .exe.
func usesOldExe(apps []sunApp) bool {
	for _, a := range apps {
		raw, _ := json.Marshal(a)
		if strings.Contains(strings.ToLower(string(raw)), strings.ToLower(oldExeName)) {
			return true
		}
	}
	return false
}

// Whether the copy in Program Files is this .exe, whole: there, and the same size.
func exeInPlace(installed, self string) bool {
	a, err := os.Stat(installed)
	if err != nil || !a.Mode().IsRegular() {
		return false
	}
	b, err := os.Stat(self)
	return err == nil && a.Size() == b.Size()
}

// The server says it doesn't know this PC (410). One answer isn't enough to throw away the PC's id
// and secret: a server going back to an older version, or restored from a backup, says it too for a
// while. It's believed once it has said so for goneAfter, with no good answer between (State.Gone,
// kept across runs: a good answer clears it, see known).
var (
	goneAfter = 2 * time.Minute
	goneCheck = 20 * time.Second // (how often it is asked again meanwhile)
)

func stillGone(s *State, now time.Time) bool {
	if s.Gone == 0 || s.Gone > now.UnixMilli() {
		s.Gone = now.UnixMilli()
		return false
	}
	return now.Sub(time.UnixMilli(s.Gone)) >= goneAfter
}
