// A trial, not a feature (behind dev mode: lib/stage.js devMode, DEVMODE=1): a Chrome on the server, its tab drawn live on
// a canvas in the vehicle's browser and steered by touch, to judge whether it feels fluid on mobile data. Nothing in the
// app links to it: it is opened by its address, /dev/browse (public/dev-browse.js). With dev mode off every address of it
// answers 404 and nothing of it starts.
//
// One Chrome for the trial for each person (lib/browser.js, as `devbrowse`: counted with the others and by the memory
// kept of them), with an empty profile of its own made anew at each start, its downloads refused, its pages shown as to a
// touch tablet at the size the vehicle asked for. Its only way out is a proxy of its own (lib/devproxy.js): a friend's
// reaches the internet only, the owner's not this machine. Its picture and sound are encoded and carried by a process
// of its own (lib/devbrowse-media.mjs), by WebRTC or over the page's socket, as the page asks. When the page closes,
// the encoding stops at once and the Chrome is let go a minute later (a page back within the minute finds it as it was).
//
// Kept: the page's figures every 5 s, one JSON line each, in <config>/stats/devbrowse.jsonl (no address visited and
// nothing typed: what Chrome is shown and given is never written down anywhere).
import fs from 'node:fs';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { settings } from './config.js';
import { devMode } from './stage.js';
import { webUrl } from './netguard.js';
import * as auth from './auth.js';
import * as friends from './friends.js';
import * as browser from './browser.js';
import * as devproxy from './devproxy.js';

export const on = devMode;
const NAME = 'devbrowse';
const here = path.dirname(fileURLToPath(import.meta.url));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// The largest page the vehicle may ask for (its screen is about 1280×800 less the strip): the screen Chrome draws on.
const MAX_W = clamp(Number(process.env.DEVBROWSE_MAX_WIDTH) || 1280, 320, 1920);
const MAX_H = clamp(Number(process.env.DEVBROWSE_MAX_HEIGHT) || 1024, 240, 1200);
// The one UDP port the picture and sound arrive on (map it in Docker, forward it on the router), and the addresses the
// vehicle is told to send to (numbers or names, comma-separated); with none, the server asks a STUN server what its
// public address is.
export const UDP_PORT = clamp(Number(process.env.DEVBROWSE_UDP_PORT) || 8771, 1024, 65534);
const ADVERTISE = String(process.env.DEVBROWSE_PUBLIC_IP || '').split(',').map(s => s.trim()).filter(Boolean);
const START = webUrl(process.env.DEVBROWSE_START) || 'https://www.twitch.tv/';
const WS_KBPS = clamp(Number(process.env.DEVBROWSE_WS_KBPS) || 4000, 300, 20000);
const LET_GO = 60e3;
const STATS = () => path.join(settings.configDir, 'stats', 'devbrowse.jsonl');
const HELPER = fileURLToPath(new URL('./devbrowse-media.mjs', import.meta.url));

// ---- Addresses: 404 while dev mode is off --------------------------------------------------------------------------------
const MINE = /^\/(dev\/|dev-browse|api\/dev\/|v\/[^/]+\/dev-browse)/;
/** Before everything else: any address of the trial's answers 404 while dev mode is off. */
export function gate(req, res, next) {
  if (!MINE.test(req.path)) return next();
  if (!on()) return res.status(404).type('text/plain').send('Not found');
  next();
}
/** The person signed in on this request, if they may use the trial: {role, uid}, else null. (A friend: only while let in.) */
async function personOf(req) {
  const s = auth.sessionOf(req);
  if (!s) return null;
  if (s.role !== 'friend') return { role: 'owner', uid: 'owner' };
  return (await friends.state(String(s.uid)).catch(() => '')) === 'on' ? { role: 'friend', uid: String(s.uid) } : null;
}
// What the page may report, and how (anything else it sends is left out of the log).
const NUM = ['fps', 'kbps', 'rttMs', 'lost', 'lostPct', 'dropped', 'tapMed', 'tapP95', 'taps', 'missed', 'backlogKB', 'backlogMs', 'w', 'h', 'est', 'rung', 'rungFps', 'restarts', 'nacks', 'srvDrops', 'switches', 'audioPkts', 'jitterMs', 'inflightMs'];
const WORDS = { kind: ['webrtc', 'ws'], path: ['track', 'frames', 'socket', ''], sound: ['frames', 'video', 'socket', 'none', ''], ice: ['new', 'checking', 'connecting', 'connected', 'disconnected', 'failed', 'closed', ''] };
export function statsLine(body, role, at = new Date()) {
  const b = body && typeof body === 'object' ? body : {};
  const out = { at: at.toISOString(), who: role };
  for (const [k, list] of Object.entries(WORDS)) out[k] = list.includes(b[k]) ? b[k] : '';
  out.drive = b.drive === true ? true : b.drive === false ? false : null; // (the page's guess)
  for (const k of NUM) { const v = Number(b[k]); if (b[k] !== null && b[k] !== undefined && b[k] !== '' && Number.isFinite(v)) out[k] = Math.round(v * 10) / 10; }
  return JSON.stringify(out);
}
/** The trial's page and its figures. Mounted after gate(), before the app's own static files. */
export function router() {
  const r = express.Router();
  r.get('/dev/browse', async (req, res) => {
    if (!(await personOf(req))) return res.status(401).type('text/plain').send('Sign in to TesFlix first.');
    res.set('Cache-Control', 'no-store').type('html').sendFile(path.join(here, '..', 'public', 'dev-browse.html'));
  });
  r.post('/api/dev/browse/stats', async (req, res) => {
    const p = await personOf(req);
    if (!p) return res.status(401).json({ error: 'Sign in to TesFlix first.' });
    try {
      fs.mkdirSync(path.dirname(STATS()), { recursive: true });
      const size = (() => { try { return fs.statSync(STATS()).size; } catch { return 0; } })();
      if (size < 64 * 1024 * 1024) fs.appendFileSync(STATS(), statsLine(req.body, p.role) + '\n');
    } catch {}
    res.json({ ok: true });
  });
  return r;
}

// ---- The socket: signalling, input, and the picture when it goes this way -------------------------------------------------
const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, perMessageDeflate: false });
export const isSocket = (p) => p === '/api/dev/browse/ws';
/** server.js hands over the upgrade for isSocket() addresses. */
export async function upgrade(req, socket, head) {
  const no = (line) => { try { socket.write(`HTTP/1.1 ${line}\r\n\r\n`); socket.destroy(); } catch {} };
  if (!on()) return no('404 Not Found');
  req.get = (h) => req.headers[String(h).toLowerCase()];
  let from = ''; try { from = new URL(req.headers.origin).host; } catch {}
  if (!from || (from !== req.headers.host && from !== req.headers['x-forwarded-host'])) return no('403 Forbidden'); // (only from our own page)
  const p = await personOf(req);
  if (!p) return no('401 Unauthorized');
  wss.handleUpgrade(req, socket, head, (ws) => attach(ws, p));
}

// ---- Each person's trial ---------------------------------------------------------------------------------------------------
const sessions = new Map(); // uid -> {person, ws, b, cdp, proxy, media, size, ...}
let rtcHolder = ''; // (whose trial has the UDP port: one at a time)
browser.onUsing(NAME, (uid) => { const s = sessions.get(uid); return !!(s && s.ws); });
browser.onGone(NAME, (uid) => { const s = sessions.get(uid); if (s) { s.b = null; s.cdp = null; s.up = null; s.started = false; stopMedia(s); tell(s, { t: 'gone', reason: 'The browser on the server was closed.' }); } });
const tell = (s, m) => { try { if (s.ws && s.ws.readyState === 1) s.ws.send(JSON.stringify(m)); } catch {} };

function attach(ws, person) {
  let s = sessions.get(person.uid);
  if (!s) { s = { person, ws: null, b: null, cdp: null, proxy: null, media: null, size: null, started: false, up: null, letGo: null, mode: 'webrtc', focus: null }; sessions.set(person.uid, s); }
  clearTimeout(s.letGo);
  if (s.ws && s.ws !== ws) { tell(s, { t: 'gone', reason: 'The trial was opened on another screen.' }); try { s.ws.close(4001); } catch {} }
  s.ws = ws;
  ws.on('message', (d, bin) => {
    if (bin) return;
    let m; try { m = JSON.parse(String(d)); } catch { return; }
    handle(s, ws, m).catch((err) => tell(s, { t: 'error', reason: err.message }));
  });
  ws.on('close', () => {
    if (s.ws !== ws) return;
    s.ws = null;
    stopMedia(s);
    s.letGo = setTimeout(() => letGo(s), LET_GO);
    s.letGo.unref();
  });
}
function letGo(s) {
  if (s.ws) return;
  stopMedia(s);
  if (s.b) { const b = s.b; s.b = null; browser.release(b, NAME); }
  if (s.proxy) { s.proxy.close(); s.proxy = null; }
  try { fs.rmSync(browser.profileOf(s.person.uid, NAME), { recursive: true, force: true }); } catch {} // (nothing it was shown or given is kept)
  sessions.delete(s.person.uid);
}

/** The page's size, as Chrome is to lay it out: whole pixels, no larger than the screen it draws on, its shape kept. */
export function fit(w, h) {
  w = Math.round(Number(w) || 1280); h = Math.round(Number(h) || 720);
  w = clamp(w, 320, 4096); h = clamp(h, 240, 4096);
  const k = Math.min(1, MAX_W / w, MAX_H / h);
  return { w: Math.max(2, Math.floor(w * k / 2) * 2), h: Math.max(2, Math.floor(h * k / 2) * 2) };
}
/** What was typed in the address box, as an address: one as written, a name with a dot, or words to search for. */
export function toUrl(q) {
  q = String(q || '').trim().slice(0, 2000);
  if (!q) return null;
  if (/^https?:\/\//i.test(q)) { try { return new URL(q).href; } catch { return null; } }
  if (/^[^\s/?#]+\.[^\s/?#]{2,}(:\d+)?([/?#]\S*)?$/.test(q) && !/^\d+(\.\d+)?$/.test(q)) { try { return new URL(`https://${q}`).href; } catch {} }
  return `https://duckduckgo.com/?q=${encodeURIComponent(q)}`;
}
const allowedFor = (s, url) => !!webUrl(url, { lan: s.person.role !== 'friend' });

// What runs in the trial's own world inside each page (never the page's): says when an editable field gains or loses
// focus, so the vehicle's keyboard can be raised for it; and keeps a link that would open a new window (which this
// Chrome never opens) in the same tab.
const PAGE_JS = `(() => {
  const edit = (e) => !!e && (e.isContentEditable || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/i.test(e.type || '')));
  let was = '';
  const say = () => { const a = document.activeElement, on = edit(a) && !a.disabled && !a.readOnly;
    const v = JSON.stringify(on ? { on: 1, type: a.type || 'text', mode: a.inputMode || '', hint: a.enterKeyHint || '' } : { on: 0 });
    if (v !== was) { was = v; try { tfFocus(v); } catch {} } };
  document.addEventListener('focusin', say, true);
  document.addEventListener('focusout', () => setTimeout(say, 0), true);
  document.addEventListener('click', (e) => { const a = e.target && e.target.closest && e.target.closest('a[target]'); if (a && a.target !== '_self' && a.target !== '_top' && a.target !== '_parent') a.target = '_self'; }, true);
})();`;

/**
 * How the trial's Chrome is started for a friend (`friend`) or the owner, with its proxy on `port`: {args, prefs}.
 * Everything goes through the proxy, this machine's own addresses too; QUIC is off, so neither a page's HTTP/3 nor its
 * WebTransport goes round the proxy as UDP; and a friend's WebRTC may use no UDP at all (its preference: Chrome's
 * --force-webrtc-ip-handling-policy flag was tried and changed nothing, 2026-12-12), since it would go to any address.
 */
export function chromeFor(friend, port) {
  return {
    args: [`--proxy-server=http://127.0.0.1:${port}`, '--proxy-bypass-list=<-loopback>', '--disable-quic', '--enable-pinch'],
    prefs: friend ? { 'webrtc.ip_handling_policy': 'disable_non_proxied_udp', 'webrtc.multiple_routes_enabled': false, 'webrtc.nonproxied_udp_enabled': false } : {},
  };
}
async function up(s) {
  if (s.up) return s.up;
  s.up = (async () => {
    const friend = s.person.role === 'friend';
    if (!s.proxy) s.proxy = await devproxy.start({ lan: !friend });
    const { args, prefs } = chromeFor(friend, s.proxy.port);
    s.b = await browser.start(s.person.uid, NAME, { screen: { w: MAX_W, h: MAX_H }, scale: 1, fresh: true, args, prefs });
    const c = await browser.tab(s.b, NAME, 'about:blank');
    s.cdp = c;
    await browser.use(s.b, NAME);
    await c.send('Page.enable');
    await c.send('Runtime.enable');
    await c.send('DOM.enable').catch(() => {});
    await c.send('Overlay.enable').catch(() => {});
    await c.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
    try { // (and for the whole browser: a download started any other way is refused too)
      const v = await (await fetch(`http://127.0.0.1:${s.b.cdpPort}/json/version`, { signal: AbortSignal.timeout(3000) })).json();
      const bc = await browser.Cdp.to(v.webSocketDebuggerUrl);
      await bc.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
      bc.close();
    } catch {}
    await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await c.send('Runtime.addBinding', { name: 'tfFocus', executionContextName: 'tfdev' });
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_JS, worldName: 'tfdev', runImmediately: true });
    let main = '';
    try { main = ((await c.send('Page.getFrameTree')).frameTree.frame || {}).id || ''; } catch {}
    const sayUrl = async () => {
      let h = null; try { h = await c.send('Page.getNavigationHistory'); } catch { return; }
      const e = h.entries[h.currentIndex] || {};
      tell(s, { t: 'url', url: /^https?:/i.test(e.url || '') ? e.url : '', back: h.currentIndex > 0, fwd: h.currentIndex < h.entries.length - 1 });
    };
    c.on['Runtime.bindingCalled'] = (p) => { if (p.name !== 'tfFocus') return; let f = null; try { f = JSON.parse(p.payload); } catch { return; } s.focus = f; tell(s, { t: 'focus', ...f }); };
    c.on['Page.frameNavigated'] = (p) => {
      const f = p.frame || {};
      if (f.parentId) return;
      if (!main) main = f.id;
      // Only web pages (and Chrome's own page saying one couldn't be opened): never a file, or Chrome's own pages.
      if (!/^(https?:|about:blank|chrome-error:|data:)/i.test(f.url || '')) { c.send('Page.navigate', { url: 'about:blank' }).catch(() => {}); return; }
      s.focus = null; tell(s, { t: 'focus', on: 0 });
      sayUrl();
    };
    c.on['Page.navigatedWithinDocument'] = (p) => { if (!main || p.frameId === main) sayUrl(); };
  })();
  s.up.catch(() => { s.up = null; });
  return s.up;
}
async function size(s, sz) {
  s.size = sz;
  await s.cdp.send('Emulation.setDeviceMetricsOverride', { width: sz.w, height: sz.h, deviceScaleFactor: 1, mobile: !!s.mobile, screenWidth: sz.w, screenHeight: sz.h, positionX: 0, positionY: 0 });
}

function stopMedia(s) {
  const m = s.media;
  if (!m) return Promise.resolve();
  s.media = null;
  return new Promise((ok) => {
    const done = () => { if (rtcHolder === s.person.uid && !s.media) rtcHolder = ''; ok(); };
    if (m.exitCode !== null) return done();
    m.once('exit', done);
    try { m.send({ t: 'stop' }); } catch {}
    setTimeout(() => { try { m.kill('SIGKILL'); } catch {} }, 1500).unref();
  });
}
async function startMedia(s) {
  await stopMedia(s);
  if (s.mode === 'webrtc' && rtcHolder && rtcHolder !== s.person.uid) {
    tell(s, { t: 'busy', reason: 'Someone else’s trial is using the UDP port. Use the socket for now.' });
    s.mode = 'ws';
  }
  if (s.mode === 'webrtc') rtcHolder = s.person.uid;
  const m = fork(HELPER, [], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'], env: { ...browser.soundEnv() } });
  s.media = m;
  m.stderr.on('data', () => {});
  let backlogMax = 0, held = 0, waitKey = false, asked = false;
  m.on('message', (x) => {
    if (s.media !== m || !x) return;
    if (x.t === 'w') {
      const ws = s.ws;
      if (!ws || ws.readyState !== 1) return;
      // As the spike sent it: everything, so a backlog grows when the link can't keep up. Past 16 MB the picture is held
      // (the server's memory is not for that), and a fresh one asked for once the backlog is down to a megabyte.
      if (x.b[0] === 1) {
        if (ws.bufferedAmount > 16 * 1024 * 1024) { held++; waitKey = true; return; }
        if (waitKey) {
          if (x.b[1] !== 1) { held++; if (!asked && ws.bufferedAmount < 1024 * 1024) { asked = true; m.send({ t: 'key' }); } return; }
          waitKey = false; asked = false;
        }
      }
      ws.send(x.b);
      if (ws.bufferedAmount > backlogMax) backlogMax = ws.bufferedAmount;
    } else if (x.t === 'srv') { tell(s, { ...x, backlog: s.ws ? s.ws.bufferedAmount : 0, backlogMax, held }); backlogMax = 0; }
    else if (x.t === 'input') { let i; try { i = JSON.parse(x.m); } catch { return; } input(s, i); }
    else if (x.t === 'offer' || x.t === 'ice' || x.t === 'rtc-failed') tell(s, x);
    else if (x.t === 'log') console.warn(`devbrowse: ${x.s}`);
  });
  m.on('exit', () => { if (s.media === m) { s.media = null; if (rtcHolder === s.person.uid) rtcHolder = ''; tell(s, { t: 'error', reason: 'The picture stopped on the server.' }); } });
  m.send({ t: 'start', mode: s.mode, display: s.b.display, sink: s.b.sink, w: s.size.w, h: s.size.h, ffmpeg: settings.ffmpeg, udpPort: UDP_PORT, advertise: ADVERTISE, stun: true, wsKbps: WS_KBPS, playout: s.playout, frames: s.frames });
}

const KEYS = { Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46 };
const TOUCH = { start: 'touchStart', move: 'touchMove', end: 'touchEnd', cancel: 'touchCancel' };
/** Touch, typing and the marker: from the page's socket or, with WebRTC, its data channel. */
function input(s, m) {
  const c = s.cdp;
  if (!c || !s.size) return;
  if (m.t === 'touch' && TOUCH[m.type] && Array.isArray(m.pts)) {
    const pts = m.pts.slice(0, 5).map(p => ({ x: clamp(Number(p[1]) || 0, 0, s.size.w), y: clamp(Number(p[2]) || 0, 0, s.size.h), id: Number(p[0]) | 0, radiusX: 6, radiusY: 6, force: 1 }));
    // (The page sends every finger still down: for an end, those left, so Chrome works out which one lifted.)
    c.send('Input.dispatchTouchEvent', { type: TOUCH[m.type], touchPoints: pts }).catch(() => {});
    if (m.mark) mark(s);
  } else if (m.t === 'text' && typeof m.s === 'string') c.send('Input.insertText', { text: m.s.slice(0, 500) }).catch(() => {});
  else if (m.t === 'key' && KEYS[m.key]) {
    const vk = KEYS[m.key], text = m.key === 'Enter' ? '\r' : undefined;
    c.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: m.key, code: m.key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text ? { text, unmodifiedText: text } : {}) })
      .then(() => c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: m.key, code: m.key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })).catch(() => {});
  }
}
// The tap-to-picture marker: a 16 px square of magenta drawn by Chrome's own overlay over the page's top left corner, for
// a third of a second from the moment a touch that asks for it arrives. The page times its touch to the first frame it
// draws with the square in it, all on its own clock. The page itself is never changed.
function mark(s) {
  s.cdp.send('Overlay.highlightRect', { x: 0, y: 0, width: 16, height: 16, color: { r: 255, g: 0, b: 255, a: 1 } }).catch(() => {});
  clearTimeout(s.markOff);
  s.markOff = setTimeout(() => { if (s.cdp) s.cdp.send('Overlay.hideHighlight').catch(() => {}); }, 330);
}

async function handle(s, ws, m) {
  if (ws !== s.ws) return;
  if (m.t === 'hello') {
    s.mode = m.mode === 'ws' ? 'ws' : 'webrtc';
    s.mobile = !!m.mobile;
    s.playout = m.playout === 'normal' ? 'normal' : 'none';
    s.frames = !!m.frames;
    const sz = fit(m.w, m.h);
    tell(s, { t: 'starting' });
    await up(s);
    if (ws !== s.ws) return;
    if (!s.size || s.size.w !== sz.w || s.size.h !== sz.h || s.mobileSet !== s.mobile) { await size(s, sz); s.mobileSet = s.mobile; }
    if (!s.started) {
      s.started = true;
      const want = m.start ? toUrl(m.start) : START;
      await s.cdp.send('Page.navigate', { url: want && allowedFor(s, want) ? want : START }).catch(() => {});
    }
    tell(s, { t: 'ready', w: sz.w, h: sz.h, mode: s.mode, udpPort: UDP_PORT });
    if (s.focus) tell(s, { t: 'focus', ...s.focus });
    await startMedia(s);
    return;
  }
  if (!s.cdp) return;
  if (m.t === 'answer' || m.t === 'cand') { if (s.media) s.media.send(m); return; }
  if (m.t === 'key-frame') { if (s.media) s.media.send({ t: 'key' }); return; }
  if (m.t === 'ping') return tell(s, { t: 'pong', c: m.c });
  if (m.t === 'go') {
    const url = toUrl(m.q);
    if (!url || !allowedFor(s, url)) return tell(s, { t: 'refused', reason: 'That address is on a home network. This browser opens addresses on the internet.' });
    return s.cdp.send('Page.navigate', { url }).catch(() => {});
  }
  if (m.t === 'back' || m.t === 'forward') {
    const h = await s.cdp.send('Page.getNavigationHistory');
    const e = h.entries[h.currentIndex + (m.t === 'back' ? -1 : 1)];
    if (e) await s.cdp.send('Page.navigateToHistoryEntry', { entryId: e.id }).catch(() => {});
    return;
  }
  if (m.t === 'reload') return s.cdp.send('Page.reload', {}).catch(() => {});
  input(s, m);
}

/** Stop everything (the server is closing). */
export function shutdown() { for (const s of sessions.values()) { stopMedia(s); if (s.proxy) s.proxy.close(); } }
