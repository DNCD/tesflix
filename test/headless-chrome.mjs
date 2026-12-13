// A real Chrome with no window, driven over its DevTools protocol (`ws`, no other dependency), for the tests that draw
// TesFlix's pages at a device's size and measure them (devices-test.mjs, devices-home-test.mjs). Each tab has its own
// cookies, size, touch and browser name. The caller says where its stand-in server is and where pictures go.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

export const wait = (ms) => new Promise(r => setTimeout(r, ms));

// ---- Chrome: from DEVICES_CHROME, else where it is usually put ----------------------------------------------------------
function onPath(name) {
  if (!name) return '';
  if (name.includes('/') || name.includes('\\')) return fs.existsSync(name) ? name : '';
  for (const d of String(process.env.PATH || '').split(path.delimiter)) {
    for (const ext of process.platform === 'win32' ? ['.exe', ''] : ['']) { const p = path.join(d, name + ext); try { if (fs.statSync(p).isFile()) return p; } catch {} }
  }
  return '';
}
export function findChrome() {
  if (process.env.DEVICES_CHROME) return onPath(process.env.DEVICES_CHROME);
  const fixed = process.platform === 'win32'
    ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA, 'C:\\Program Files', 'C:\\Program Files (x86)'].filter(Boolean).map(d => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'] : [];
  for (const p of fixed) if (fs.existsSync(p)) return p;
  for (const n of [process.env.SPOTIFY_CHROME, 'google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser']) { const p = onPath(n); if (p) return p; }
  return '';
}

export const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
export const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
// (The vehicle's browser names itself as Chrome on Linux: public/util.js teslaBrowser.)
export const VEHICLE_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36 Tesla/2026.44';
export const PHONE = { id: 'phone', width: 390, height: 844, scale: 3, mobile: true, touch: true, ua: IPHONE, platform: 'iPhone' };
export const DESK = { id: 'desktop', width: 1440, height: 900, scale: 1, mobile: false, ua: DESKTOP, platform: 'Win32' };
export const VEHICLE = { id: 'vehicle', width: 1280, height: 800, scale: 1, mobile: false, touch: true, ua: VEHICLE_UA, platform: 'Linux x86_64' };

/** Start Chrome with a profile of its own (and `extra` flags, and `prefs` in its profile). Answers {send, listeners, quit, cleanup}; cleanup() stops it and removes the profile. */
export async function startChrome(chromePath, extra = [], prefs = null) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-devices-'));
  if (prefs) { fs.mkdirSync(path.join(profile, 'Default'), { recursive: true }); fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify(prefs)); }
  let chrome = null, ws = null, msgId = 0;
  const pending = new Map(), listeners = new Set();
  const quit = () => {
    try { if (ws) ws.close(); } catch {}
    try { if (chrome && chrome.exitCode == null) chrome.kill(); } catch {}
  };
  process.on('exit', quit);
  const cleanup = async () => {
    quit();
    if (chrome && chrome.exitCode == null) await Promise.race([new Promise(r => chrome.once('exit', r)), wait(3000)]);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
  };
  const send = (method, params = {}, sessionId) => {
    const id = ++msgId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, method });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  };
  const args = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-sync', '--disable-component-update', '--mute-audio', '--hide-scrollbars', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--password-store=basic', '--use-mock-keychain',
    ...(process.platform === 'linux' && process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []), ...extra, 'about:blank'];
  try {
    chrome = spawn(chromePath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let said = '';
    const url = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Chrome didn’t start in 20 s: ${said.slice(-300)}`)), 20e3);
      chrome.on('error', (e) => { clearTimeout(t); reject(e); });
      chrome.on('exit', (c) => { clearTimeout(t); reject(new Error(`Chrome stopped (${c}): ${said.slice(-300)}`)); });
      chrome.stderr.on('data', (d) => { said += d; const m = said.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); resolve(m[1]); } });
    });
    chrome.stderr.resume();
    ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
    await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      if (m.id) { const p = pending.get(m.id); if (!p) return; pending.delete(m.id); if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`)); else p.resolve(m.result); return; }
      for (const h of listeners) h(m);
    });
  } catch (err) { await cleanup(); throw err; }
  return { send, listeners, quit, cleanup };
}

/** A tab of its own (its own cookies too) at one size, against the stand-in at `base`. `shots`: a folder for pictures. */
export async function openTab(browser, size, { base, shots = '', reduced = true } = {}) {
  const { send, listeners } = browser;
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const s = (m, p) => send(m, p, sessionId);
  const errors = [];
  listeners.add((m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Runtime.exceptionThrown') { const e = m.params.exceptionDetails; errors.push(`${(e.exception && e.exception.description) || e.text} (${e.url || ''}:${e.lineNumber})`.split('\n')[0]); }
  });
  await s('Page.enable'); await s('Runtime.enable');
  await s('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: size.scale, mobile: size.mobile, screenWidth: size.width, screenHeight: size.height });
  if (size.mobile || size.touch) await s('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await s('Emulation.setUserAgentOverride', { userAgent: size.ua, platform: size.platform });
  if (reduced) await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); // (drawn at once: nothing measured mid-fade)
  await s('Emulation.setFocusEmulationEnabled', { enabled: true });
  const ev = async (expr) => {
    const r = await s('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`in the page: ${(r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text}`);
    return r.result.value;
  };
  const call = (fn, ...a) => ev(`(${fn})(...${JSON.stringify(a)})`);
  const until = async (expr, ms = 8000) => { const end = Date.now() + ms; for (;;) { let v = false; try { v = await ev(expr); } catch {} if (v) return true; if (Date.now() > end) return false; await wait(40); } };
  let n = 0;
  async function go(url, cookies = {}) {
    await s('Network.enable').catch(() => {});
    for (const [name, value] of Object.entries(cookies)) await s('Network.setCookie', { name, value: encodeURIComponent(value || ''), url: base });
    // (A query makes each one a page load of its own; the app's page takes any query out of its address, hash and all,
    // so it is loaded after a blank page instead.)
    if (url.startsWith('index.html')) await s('Page.navigate', { url: 'about:blank' });
    const loaded = new Promise((r) => { const h = (m) => { if (m.sessionId === sessionId && m.method === 'Page.loadEventFired') { listeners.delete(h); r(); } }; listeners.add(h); setTimeout(() => { listeners.delete(h); r(); }, 10e3); });
    await s('Page.navigate', { url: url.startsWith('index.html') ? `${base}/${url}` : `${base}/${url.replace(/^([^#]*)/, (p) => `${p}${p.includes('?') ? '&' : '?'}n=${++n}`)}` });
    await loaded;
  }
  // Where `sel` is on the screen (brought into view first unless `stay`): its middle.
  const at = (sel, stay = false) => call((sel, stay) => { const el = document.querySelector(sel); if (!el) return null; if (!stay) el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel, stay);
  // A finger (a touch screen) or the mouse on the middle of what `sel` names; `hold` ms between down and up.
  async function press(sel, { hold = 0, stay = false, point = null } = {}) {
    const p = point || await at(sel, stay);
    if (!p) return false;
    if (size.mobile || size.touch) {
      await s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
      if (hold) await wait(hold);
      await s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
      await s('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      if (hold) await wait(hold);
      await s('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    }
    return true;
  }
  // A finger (or the mouse) pressed at `from` and moved to `to` in steps, then let go.
  async function drag(from, to, steps = 6) {
    const touch = size.mobile || size.touch;
    const pt = (k) => ({ x: from.x + (to.x - from.x) * k / steps, y: from.y + (to.y - from.y) * k / steps });
    if (touch) {
      await s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
      for (let k = 1; k <= steps; k++) { await s('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pt(k)] }); await wait(16); }
      await s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await s('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', clickCount: 1 });
      for (let k = 1; k <= steps; k++) { await s('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pt(k), button: 'left', buttons: 1 }); await wait(16); }
      await s('Input.dispatchMouseEvent', { type: 'mouseReleased', ...to, button: 'left', clickCount: 1 });
    }
  }
  const key = async (k, code = k, vk = 0, text = '') => { await s('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) }); await s('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); };
  const type = (text) => s('Input.insertText', { text });
  const enter = () => key('Enter', 'Enter', 13, '\r');
  // A picture of the page: the screen as it is (`screen`), or the whole page from its top.
  async function shot(name, { screen = false } = {}) {
    if (!shots) return;
    let clip = { x: 0, y: 0, width: size.width, height: size.height, scale: 1 };
    if (!screen) {
      const m = await s('Page.getLayoutMetrics');
      const c = m.cssContentSize || m.contentSize;
      await call(() => scrollTo(0, 0));
      clip = { ...clip, height: Math.max(size.height, Math.min(6000, Math.ceil(c.height))) };
    }
    const r = await s('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !screen, clip });
    fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(r.data, 'base64'));
  }
  return { size, s, ev, call, until, go, at, press, drag, key, type, enter, shot, errors };
}
