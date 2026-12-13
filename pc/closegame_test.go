package main

import (
	"strings"
	"testing"
)

func TestCloseGameFolders(t *testing.T) {
	for dir, ok := range map[string]bool{
		`D:\SteamLibrary\steamapps\common\Portal 2`: true,
		`C:\Program Files\Epic Games\Fortnite`:      true,
		`C:\Program Files\Epic Games\Fortnite\`:     true,
		``:                                          false,
		`Portal 2`:                                  false,
		`C:\`:                                       false,
		`D:\Games`:                                  false,
		`C:\Program Files`:                          false,
		`C:\Windows\System32`:                       false,
		`C:\Users\someone`:                          false,
	} {
		if safeGameDir(dir) != ok {
			t.Errorf("safeGameDir(%q) = %v", dir, !ok)
		}
	}
	if !underDir(`d:\steamlibrary\steamapps\common\portal 2\bin\portal2.exe`, `D:\SteamLibrary\steamapps\common\Portal 2`) {
		t.Error("a game's own program should match")
	}
	if underDir(`D:\SteamLibrary\steamapps\common\Portal 2 RTX\portal.exe`, `D:\SteamLibrary\steamapps\common\Portal 2`) {
		t.Error("a folder that only starts the same must not match")
	}
	p := closeGamePrep(`C:\Program Files\Epic Games\Fortnite\`)
	if len(p) != 1 || p[0]["do"] != "" || p[0]["elevated"] != false || !strings.HasSuffix(p[0]["undo"].(string), `close-game "C:\Program Files\Epic Games\Fortnite"`) {
		t.Errorf("prep-cmd: %v", p)
	}
	if closeGamePrep(`C:\`) != nil {
		t.Error("no close command for a drive root")
	}
	if needsClosePrep(sunApp{"prep-cmd": p}, Game{dir: `C:\Program Files\Epic Games\Fortnite`}) {
		t.Error("an app that has it doesn't need it again")
	}
	if !needsClosePrep(sunApp{"name": "Fortnite"}, Game{dir: `C:\Program Files\Epic Games\Fortnite`}) {
		t.Error("an app from before needs it")
	}
}
