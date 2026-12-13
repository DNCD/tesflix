package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"time"
)

// Talking to the TesFlix server.

var srvHTTP = &http.Client{Timeout: 20 * time.Second}

type regReply struct {
	ID      string `json:"id"`
	Secret  string `json:"secret"`
	Code    string `json:"code"`
	Pin     string `json:"pin"`
	Expires int64  `json:"expires"` // ms since epoch: when the code stops working
}

type pcStatus struct {
	Paired  bool   `json:"paired"`
	Linked  bool   `json:"linked"`
	Code    string `json:"code"`
	Expires int64  `json:"expires"`
	Error   string `json:"error"`
}

func srvCall(s State, method, path string, body any, out any) error {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, s.Server+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "TesFlixPC/"+version)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if s.PCID != "" {
		req.Header.Set("X-TesFlix-PC", s.PCID)
		req.Header.Set("X-TesFlix-Secret", s.Secret)
		req.Header.Set("X-TesCast-PC", s.PCID) // (a server gone back to a version from before the rename reads these)
		req.Header.Set("X-TesCast-Secret", s.Secret)
	}
	resp, err := srvHTTP.Do(req)
	if err != nil {
		return fmt.Errorf("can't reach %s", strings.TrimPrefix(s.Server, "https://"))
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode == 410 {
		return errForgotten
	}
	if resp.StatusCode != 200 {
		var e struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(data, &e)
		if e.Error == "" {
			e.Error = fmt.Sprintf("TesFlix server said %d", resp.StatusCode)
		}
		return errors.New(e.Error)
	}
	if out != nil {
		return json.Unmarshal(data, out)
	}
	return nil
}

// The server no longer knows this PC (removed in the car, or the PC's id or secret is wrong):
// start over, once it has said so for a while (stillGone).
var errForgotten = errors.New("this PC was removed from TesFlix")

func register(s State) (regReply, error) {
	host, _ := os.Hostname()
	var r regReply
	s.PCID, s.Secret = "", ""
	err := srvCall(s, "POST", "/api/pc/register", map[string]any{"name": host, "ips": localIPs(), "version": version}, &r)
	return r, err
}

func status(s State) (pcStatus, error) {
	var st pcStatus
	err := srvCall(s, "GET", "/api/pc/state", nil, &st)
	return st, err
}

func newCode(s State) (pcStatus, error) {
	var st pcStatus
	err := srvCall(s, "POST", "/api/pc/code", map[string]any{}, &st)
	return st, err
}

func sendGames(s State, games []Game) error {
	return srvCall(s, "POST", "/api/pc/games", map[string]any{"games": games, "ips": localIPs()}, nil)
}

// This PC's home-network addresses, the one with the internet route first.
func localIPs() []string {
	var out []string
	if c, err := net.Dial("udp", "1.1.1.1:80"); err == nil { // no packet is sent; it just picks the route
		if a, ok := c.LocalAddr().(*net.UDPAddr); ok && a.IP.IsPrivate() && a.IP.To4() != nil {
			out = append(out, a.IP.String())
		}
		c.Close()
	}
	ifs, _ := net.Interfaces()
	for _, i := range ifs {
		if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 {
			continue
		}
		n := strings.ToLower(i.Name)
		if strings.Contains(n, "vethernet") || strings.Contains(n, "virtual") || strings.Contains(n, "vmware") || strings.Contains(n, "tailscale") || strings.Contains(n, "wsl") {
			continue
		}
		addrs, _ := i.Addrs()
		for _, a := range addrs {
			ipn, ok := a.(*net.IPNet)
			if !ok || ipn.IP.To4() == nil || !ipn.IP.IsPrivate() {
				continue
			}
			ip := ipn.IP.String()
			dup := false
			for _, o := range out {
				dup = dup || o == ip
			}
			if !dup {
				out = append(out, ip)
			}
		}
	}
	if len(out) > 6 {
		out = out[:6]
	}
	return out
}
