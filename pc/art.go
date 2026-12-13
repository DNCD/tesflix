package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Steam's real cover address. Newer games keep their art under a versioned
// path ("…/apps/<id>/<hash>/header.jpg"); the plain "…/apps/<id>/header.jpg"
// still answers for them, but with a blank grey placeholder. The store API
// gives the right one. Results are kept in pc.json ("" = Steam has none,
// e.g. playtests that aren't on the store).
var artHTTP = &http.Client{Timeout: 10 * time.Second}

func lookupSteamArt(id int) (string, bool) {
	req, _ := http.NewRequest("GET", fmt.Sprintf("https://store.steampowered.com/api/appdetails?appids=%d&filters=basic", id), nil)
	req.Header.Set("User-Agent", "TesFlixPC/"+version)
	resp, err := artHTTP.Do(req)
	if err != nil {
		return "", false // try again next time
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", false
	}
	var out map[string]struct {
		Success bool `json:"success"`
		Data    struct {
			Header string `json:"header_image"`
		} `json:"data"`
	}
	if json.NewDecoder(resp.Body).Decode(&out) != nil {
		return "", false
	}
	d := out[fmt.Sprint(id)]
	if !d.Success || !strings.HasPrefix(d.Data.Header, "https://") {
		return "", true // Steam has no store page for it
	}
	return d.Data.Header, true
}

// Fill in Art for Steam games, asking Steam only about ones we haven't seen.
// Returns true if the cache changed (save the state).
func resolveArt(games []Game, cache map[string]string) bool {
	var todo []int
	for _, g := range games {
		if g.Steam > 0 {
			if _, ok := cache[fmt.Sprint(g.Steam)]; !ok {
				todo = append(todo, g.Steam)
			}
		}
	}
	changed := false
	if len(todo) > 0 {
		var mu sync.Mutex
		var wg sync.WaitGroup
		jobs := make(chan int)
		for w := 0; w < 4; w++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for id := range jobs {
					if u, ok := lookupSteamArt(id); ok {
						mu.Lock()
						cache[fmt.Sprint(id)] = u
						changed = true
						mu.Unlock()
					}
				}
			}()
		}
		for _, id := range todo {
			jobs <- id
		}
		close(jobs)
		wg.Wait()
	}
	for i := range games {
		if games[i].Steam > 0 {
			games[i].Art = cache[fmt.Sprint(games[i].Steam)]
		}
	}
	return changed
}
