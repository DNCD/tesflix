package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"golang.org/x/sys/windows/registry"
)

// A game found on this PC. Key is stable across scans ("steam:620").
type Game struct {
	Key    string `json:"key"`
	Name   string `json:"name"`
	Source string `json:"source"` // steam | epic | desktop
	Steam  int    `json:"steam,omitempty"`
	Art    string `json:"art,omitempty"` // cover address (Steam's store art)
	Hidden bool   `json:"-"`             // you chose not to show it in the car
	launch string
	dir    string // install folder, for quitting it (closegame.go)
}

const (
	marker    = "x-tesflix" // set on the Sunshine apps we add, so we only ever touch ours
	oldMarker = "x-tescast" // the same, on apps added before the rename (moved to marker at the next sync)
)

// The game an app of ours is for ("" if it isn't ours).
func keyOf(a sunApp) string {
	if k, _ := a[marker].(string); k != "" {
		return k
	}
	k, _ := a[oldMarker].(string)
	return k
}

// Steam tools and runtimes that aren't games.
var steamSkip = map[int]bool{228980: true, 1070560: true, 1391110: true, 1628350: true, 1493710: true, 250820: true, 1826330: true}
var steamSkipName = regexp.MustCompile(`(?i)redistributable|steamworks|proton|steam linux runtime|dedicated server|soundtrack|sdk$`)

func steamRoot() string {
	for _, p := range []string{`SOFTWARE\WOW6432Node\Valve\Steam`, `SOFTWARE\Valve\Steam`} {
		k, err := registry.OpenKey(registry.LOCAL_MACHINE, p, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		v, _, err := k.GetStringValue("InstallPath")
		k.Close()
		if err == nil && v != "" {
			return v
		}
	}
	return ""
}

var vdfPair = regexp.MustCompile(`"([^"]+)"\s+"((?:[^"\\]|\\.)*)"`)

func vdfValues(text, key string) []string {
	var out []string
	for _, m := range vdfPair.FindAllStringSubmatch(text, -1) {
		if strings.EqualFold(m[1], key) {
			out = append(out, strings.ReplaceAll(m[2], `\\`, `\`))
		}
	}
	return out
}

func scanSteam() []Game {
	root := steamRoot()
	if root == "" {
		return nil
	}
	libs := []string{root}
	if b, err := os.ReadFile(filepath.Join(root, "steamapps", "libraryfolders.vdf")); err == nil {
		libs = append(libs, vdfValues(string(b), "path")...)
	}
	seen := map[int]bool{}
	var out []Game
	for _, lib := range libs {
		files, _ := filepath.Glob(filepath.Join(lib, "steamapps", "appmanifest_*.acf"))
		for _, f := range files {
			b, err := os.ReadFile(f)
			if err != nil {
				continue
			}
			t := string(b)
			ids, names, flags, dirs := vdfValues(t, "appid"), vdfValues(t, "name"), vdfValues(t, "StateFlags"), vdfValues(t, "installdir")
			if len(ids) == 0 || len(names) == 0 {
				continue
			}
			id, _ := strconv.Atoi(ids[0])
			if id == 0 || seen[id] || steamSkip[id] || steamSkipName.MatchString(names[0]) {
				continue
			}
			if len(flags) > 0 {
				if fl, _ := strconv.Atoi(flags[0]); fl&4 == 0 { // 4 = fully installed
					continue
				}
			}
			seen[id] = true
			g := Game{Key: fmt.Sprintf("steam:%d", id), Name: names[0], Source: "steam", Steam: id, launch: fmt.Sprintf("steam://rungameid/%d", id)}
			if len(dirs) > 0 && dirs[0] != "" {
				g.dir = filepath.Join(lib, "steamapps", "common", dirs[0])
			}
			out = append(out, g)
		}
	}
	return out
}

func scanEpic() []Game {
	dir := filepath.Join(os.Getenv("ProgramData"), "Epic", "EpicGamesLauncher", "Data", "Manifests")
	files, _ := filepath.Glob(filepath.Join(dir, "*.item"))
	var out []Game
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		var m struct {
			DisplayName, AppName, CatalogNamespace, CatalogItemId, InstallLocation string
			BIsApplication                                                         bool     `json:"bIsApplication"`
			AppCategories                                                          []string `json:"AppCategories"`
		}
		if json.Unmarshal(b, &m) != nil || m.AppName == "" || m.DisplayName == "" {
			continue
		}
		game := m.BIsApplication
		for _, c := range m.AppCategories {
			if c == "games" {
				game = true
			}
		}
		if !game {
			continue
		}
		u := fmt.Sprintf("com.epicgames.launcher://apps/%s%%3A%s%%3A%s?action=launch&silent=true", m.CatalogNamespace, m.CatalogItemId, m.AppName)
		out = append(out, Game{Key: "epic:" + m.AppName, Name: m.DisplayName, Source: "epic", launch: u, dir: m.InstallLocation})
	}
	return out
}

func scanGames() []Game {
	g := append(scanSteam(), scanEpic()...)
	sort.Slice(g, func(i, j int) bool { return strings.ToLower(g[i].Name) < strings.ToLower(g[j].Name) })
	return g
}

// Make Sunshine's app list match the games on this PC: add new ones, remove
// ones that were uninstalled or that you hid. Only touches apps we added
// (marked x-tesflix). Returns every game, hidden ones flagged, for the
// chooser; send only the shown ones to the car (shownGames).
func syncSunshineApps(c sunClient, hidden map[string]bool) ([]Game, error) {
	games := scanGames()
	want := map[string]Game{}
	for _, g := range games {
		if !hidden[g.Key] {
			want[g.Key] = g
		}
	}
	apps, err := c.apps()
	if err != nil {
		return nil, err
	}
	// Remove ours that are gone (highest index first so the others don't shift).
	for i := len(apps) - 1; i >= 0; i-- {
		k := keyOf(apps[i])
		if k == "" {
			continue
		}
		if _, ok := want[k]; !ok {
			if err := c.deleteApp(i); err != nil {
				return nil, err
			}
		}
	}
	if apps, err = c.apps(); err != nil {
		return nil, err
	}
	have := map[string]bool{}
	names := map[string]bool{}
	for i, a := range apps {
		if k := keyOf(a); k != "" {
			have[k] = true
			if _, old := a[oldMarker]; old { // added before the rename
				delete(a, oldMarker)
				a[marker] = k
				if err := c.saveApp(i, a); err != nil {
					return nil, err
				}
			}
			// Ours from before games could be quit from the car: add the close command.
			if g, ok := want[k]; ok && needsClosePrep(a, g) {
				a["prep-cmd"] = closeGamePrep(g.dir)
				if err := c.saveApp(i, a); err != nil {
					return nil, err
				}
			}
			// …and from before the stream ended when the game is closed on the PC: add the watcher.
			if g, ok := want[k]; ok && needsWatch(a, watchGameCmd(g.dir)) {
				a["cmd"] = watchGameCmd(g.dir)
				if err := c.saveApp(i, a); err != nil {
					return nil, err
				}
			}
		} else if strings.EqualFold(fmt.Sprint(a["name"]), "Steam Big Picture") && bigPictureNeedsWatch(a) {
			// Sunshine's own Big Picture: the same, so leaving Big Picture ends the stream.
			// As Sunshine sets it up, its command IS the launch (steam://open/bigpicture), which
			// is over at once: the launch moves to "detached" and the watcher becomes the command.
			if isBigPictureLaunch(a["cmd"]) {
				a["detached"] = []string{bigPictureLaunch}
			}
			a["cmd"] = watchBigCmd()
			if err := c.saveApp(i, a); err != nil {
				return nil, err
			}
		}
		names[strings.ToLower(fmt.Sprint(a["name"]))] = true
	}
	for _, g := range games {
		if hidden[g.Key] || have[g.Key] || names[strings.ToLower(g.Name)] { // hidden, or someone added it by hand already
			continue
		}
		app := sunApp{
			"name": g.Name, "detached": []string{g.launch}, marker: g.Key,
			"auto-detach": true, "wait-all": true, "exit-timeout": 5,
			"exclude-global-prep-cmd": false, "elevated": false,
		}
		if p := closeGamePrep(g.dir); p != nil {
			app["prep-cmd"] = p
		}
		if w := watchGameCmd(g.dir); w != "" {
			app["cmd"] = w
		}
		if err := c.addApp(app); err != nil {
			return nil, err
		}
	}
	// What the car shows: Sunshine's built-ins (Desktop, Steam Big Picture) first, then the games.
	apps, err = c.apps()
	if err != nil {
		return nil, err
	}
	retireTesCast(apps) // (only once nothing here runs TesCast for PC's .exe, and ours is in place)
	var list []Game
	listed := map[string]bool{}
	for _, a := range apps {
		name := fmt.Sprint(a["name"])
		if k := keyOf(a); k != "" {
			if g, ok := want[k]; ok {
				list = append(list, g)
				listed[k] = true
			}
			continue
		}
		src := "pc"
		switch strings.ToLower(name) {
		case "desktop":
			src = "desktop"
		case "steam big picture":
			src = "bigpicture"
		}
		key := "app:" + name
		list = append(list, Game{Key: key, Name: name, Source: src, Hidden: hidden[key]})
	}
	// Hidden games aren't in Sunshine any more, but the chooser still lists them.
	for _, g := range games {
		if hidden[g.Key] && !listed[g.Key] {
			g.Hidden = true
			list = append(list, g)
		}
	}
	return list, nil
}

func shownGames(all []Game) []Game {
	var out []Game
	for _, g := range all {
		if !g.Hidden {
			out = append(out, g)
		}
	}
	return out
}

func hiddenSet(keys []string) map[string]bool {
	m := map[string]bool{}
	for _, k := range keys {
		m[k] = true
	}
	return m
}
