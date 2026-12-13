// GeForce NOW's advertisements, played in a Chrome on the server and shown in the vehicle as a live
// picture (as Netflix's own page is: lib/netflix.js). The vehicle's browser stops every <video> once
// the vehicle leaves Park, and Google's advertisement player will play in nothing else, so in Drive
// an advertisement stood still and the wait for a rig with it. Here Google's
// player runs as it is, on the page it always ran on (/gfn-ads, public/gfn-ads.js), in the person's
// own Chrome (lib/browser.js: their storage, so Google knows the browser again); its picture comes
// to the vehicle's canvas, its sound with it, and touches go back to it, so an advertisement that
// asks to be skipped or answered can be. What the player says happened (LOADED … COMPLETE) is passed
// on as it says it: the vehicle's page tells the session exactly as before (public/gfn.js).
import { spawn } from 'node:child_process';
import * as browser from '../browser.js';
import { settings } from '../config.js';
import { inputOf } from '../netflix.js';
import * as who from '../who.js';
import { isLocalHost } from '../netguard.js';

const NAME = 'gfnads', SIZE = { w: 1280, h: 720 };
const TAG = /^https:\/\/pubads\.g\.doubleclick\.net\//;

/** What the vehicle's page may ask of the player: play this tag, stop, the sound on or off. */
export function askOf(m) {
  if (!m || typeof m !== 'object') return null;
  if (m.cmd === 'play' && typeof m.tag === 'string' && m.tag.length < 6000 && TAG.test(m.tag)) return { tcAds: 1, cmd: 'play', tag: m.tag };
  if (m.cmd === 'stop') return { tcAds: 1, cmd: 'stop' };
  if (m.cmd === 'sound') return { tcAds: 1, cmd: 'sound', on: !!m.on };
  return null;
}

/**
 * May the advertisement tab load this? As the page itself (`top`), only the player's own page: an advertisement that
 * is clicked leads nowhere, and nothing can send the tab to another site. As a frame inside it (the advertisement itself,
 * from Google's hosts and whoever they name), anything on the internet, and nothing on a home network or this machine.
 */
export function mayShow(url, page, top) {
  let u, p;
  try { u = new URL(String(url)); p = new URL(String(page)); } catch { return false; }
  if (u.protocol === 'about:') return true;
  if (top) return u.origin === p.origin && u.pathname === p.pathname;
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return u.protocol === 'data:' || u.protocol === 'blob:';
  return (u.origin === p.origin) || !isLocalHost(u.hostname);
}
async function keepToPage(cdp, page) {
  let main = '';
  try { main = ((await cdp.send('Page.getFrameTree')).frameTree.frame || {}).id || ''; } catch {}
  cdp.on['Fetch.requestPaused'] = (q) => {
    const ok = mayShow((q.request || {}).url, page, !main || q.frameId === main);
    (ok ? cdp.send('Fetch.continueRequest', { requestId: q.requestId }) : cdp.send('Fetch.fulfillRequest', { requestId: q.requestId, responseCode: 204 })).catch(() => {});
  };
  // (Should the tab ever end up somewhere else all the same, it is brought back.)
  cdp.on['Page.frameNavigated'] = (q) => { const f = q.frame || {}; if (!f.parentId) { main = f.id || main; if (!mayShow(f.url, page, true)) cdp.send('Page.navigate', { url: page }).catch(() => {}); } };
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document' }] }).catch(() => {});
  await cdp.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
}

/** The advertisement player's picture, sound and word on `ws`; `page` is its address as this server is reached. */
export async function view(ws, page) {
  const early = [];
  let handle = null;
  ws.on('message', (d, binary) => { if (handle) handle(d, binary); else if (early.length < 50) early.push([d, binary]); });
  const b = await browser.start(who.ctx().uid, NAME);
  let cdp;
  try { cdp = await browser.tab(b, NAME, 'about:blank'); await browser.use(b, NAME); }
  catch (err) { browser.release(b, NAME); throw err; } // (no tab: the browser isn't held for one, or it would never stop)
  const say = (o) => { try { if (ws.readyState === 1) ws.send(JSON.stringify(o)); } catch {} };
  let snd = null, over = false;
  const gone = () => {
    if (over) return;
    over = true;
    if (snd) { try { snd.kill('SIGKILL'); } catch {} snd = null; }
    cdp.on['Page.screencastFrame'] = null; cdp.on['Runtime.bindingCalled'] = null; cdp.on['Fetch.requestPaused'] = null; cdp.on['Page.frameNavigated'] = null;
    cdp.send('Page.stopScreencast').catch(() => {});
    try { browser.release(b, NAME); } catch {} // (the tab is closed, and Chrome with it if nothing else of theirs is open)
  };
  ws.on('close', gone);
  ws.on('error', gone);
  if (ws.readyState !== 1) return gone();
  await cdp.send('Page.enable').catch(() => {});
  await cdp.send('Runtime.enable').catch(() => {});
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: SIZE.w, height: SIZE.h, deviceScaleFactor: 1, mobile: false }).catch(() => {});
  // What the player says (public/gfn-ads.js calls this when it is there) goes to the vehicle's page as it is.
  await cdp.send('Runtime.addBinding', { name: 'tcAdsOut' }).catch(() => {});
  cdp.on['Runtime.bindingCalled'] = (p) => {
    if (p.name !== 'tcAdsOut' || String(p.payload || '').length > 4000) return;
    let m; try { m = JSON.parse(p.payload); } catch { return; }
    if (m && typeof m.event === 'string') say({ t: 'ad', m });
  };
  let shown = 0;
  cdp.on['Page.screencastFrame'] = (p) => {
    shown++;
    try { if (ws.readyState === 1 && ws.bufferedAmount < 2e6) ws.send(Buffer.from(p.data, 'base64')); } catch {}
    cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
  };
  await keepToPage(cdp, page);
  await cdp.send('Page.navigate', { url: page });
  say({ t: 'size', w: SIZE.w, h: SIZE.h });
  const cast = () => cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: SIZE.w, maxHeight: SIZE.h, everyNthFrame: 1 }).catch(() => {});
  await cdp.send('Page.bringToFront').catch(() => {});
  await cast();
  // Asked for while the page is still arriving, Chrome can send no picture at all: asked again until the first one comes (as lib/netflix.js does).
  (async () => {
    for (let i = 0; i < 10 && !over && !shown; i++) {
      await new Promise(r => setTimeout(r, 1200));
      if (over || shown) return;
      await cdp.send('Page.stopScreencast').catch(() => {});
      await cdp.send('Page.bringToFront').catch(() => {});
      await cast();
    }
  })();
  const soundTo = () => {
    snd = spawn(settings.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-fflags', 'nobuffer', '-f', 'pulse', '-fragment_size', '1920', '-i', `${b.sink}.monitor`,
      '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000', '-flush_packets', '1', '-f', 'adts', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'], env: browser.soundEnv() });
    snd.on('error', () => {});
    snd.stdout.on('data', (chunk) => { try { if (ws.readyState === 1 && ws.bufferedAmount < 2e6) ws.send(chunk); } catch {} });
  };
  handle = (d, binary) => {
    if (binary || over) return;
    let m; try { m = JSON.parse(d.toString()); } catch { return; }
    if (m && m.t === 'sound') { if (!snd) soundTo(); return; }
    if (m && m.t === 'ad') { const ask = askOf(m); if (ask) cdp.send('Runtime.evaluate', { expression: `window.postMessage(${JSON.stringify(ask)}, '*')` }).catch(() => {}); return; }
    if (m && ['down', 'move', 'up', 'wheel'].includes(m.t)) for (const [method, params] of inputOf(m, SIZE)) cdp.send(method, params).catch(() => {});
  };
  for (const [d, binary] of early.splice(0)) handle(d, binary);
}
