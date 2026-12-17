// The vehicle's own Now Playing card shows a picture for what plays in its browser, fetched by the
// vehicle itself, without the browser's sign-in (Spotify's site, whose pictures are public, gets
// one; TesFlix's sign-in-only pictures came up blank, 2026-12-03). So the vehicle page hands the
// server what it's playing's picture, and the card gets a copy at an address nobody could guess,
// for a few hours. Memory only, the last 40.
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { settings } from './config.js';

const KEEP_MS = 6 * 3600e3, MAX = 120; // (three sizes of each of the last 40)
const store = new Map(); // token → { type, body, at }

export function put(body, type) {
  const now = Date.now();
  for (const [t, v] of store) if (now - v.at > KEEP_MS) store.delete(t);
  while (store.size >= MAX) store.delete(store.keys().next().value);
  const token = crypto.randomBytes(18).toString('base64url');
  store.set(token, { type, body, at: now });
  return token;
}

// A game's cover, from its service's own picture servers alone (Xbox, GeForce NOW, Steam, PlayStation), or null for any other
// address. Not followed elsewhere, and no more than 3 MB of it.
const COVERS = /^https:\/\/(store-images\.s-microsoft\.com|images-eds(-ssl)?\.xboxlive\.com|img\.nvidiagrid\.net|([a-z0-9-]+\.)*steamstatic\.com|image\.api\.playstation\.com)\/[^\s"'<>\\]*$/i;
export const coverAt = (u) => (typeof u === 'string' && u.length <= 1000 && COVERS.test(u) ? u : '');
export const cover = (u) => (coverAt(u) ? fetch(coverAt(u), { redirect: 'error', signal: AbortSignal.timeout(10000) }).catch(() => ({ ok: false })) : null);

// Who asked for a card picture lately, and how (the last 30, memory only): the vehicle's card is drawn
// outside our page, and whether it fetches the picture itself or takes the browser's is seen here
// (Settings → Diagnostics doesn't show it; GET /api/diag carries it for the owner).
const asks = [];
export function asked(req) {
  asks.push({ at: Date.now(), ua: String(req.get('user-agent') || '').slice(0, 140), dest: String(req.get('sec-fetch-dest') || ''), mode: String(req.get('sec-fetch-mode') || ''), site: String(req.get('sec-fetch-site') || ''), origin: String(req.get('origin') || '').slice(0, 60) });
  if (asks.length > 30) asks.shift();
}
export const recent = () => asks.slice();
// …and which build of the page made each card picture (the last 20): a vehicle's screen left playing through an update is still the old page.
const makes = [];
export function madeBy(build, ua, sizes) { makes.push({ at: Date.now(), build: String(build || '').slice(0, 16), ua: String(ua || '').slice(0, 80), sizes: String(sizes || '').slice(0, 60) }); if (makes.length > 20) makes.shift(); }
export const recentMade = () => makes.slice();

export function get(token) {
  const v = store.get(String(token));
  if (!v || Date.now() - v.at > KEEP_MS) return null;
  return v;
}

// The card's picture, as a JPEG, its longer side `max` across at most (a smaller one is left its size): {body, w, h},
// or null if ffmpeg can't. The card's own place for it is a square. A tall one (a poster) is cut to a square here, from a
// little above its middle (TOP of what is cut goes from the top): its faces stay, its title at the foot goes. A wide one
// keeps its shape, and the card cuts its sides. Nothing is ever added.
const TOP = 0.22;
export function fit(body, max = 512) {
  return new Promise((resolve) => {
    let out = [], done = false;
    const end = (v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } };
    const ff = spawn(settings.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', 'pipe:0',
      '-vf', `crop=iw:'min(ih,iw)':0:'(ih-oh)*${TOP}',scale='if(gte(iw,ih),min(iw,${max}),-2)':'if(gte(iw,ih),-2,min(ih,${max}))'`, '-frames:v', '1', '-q:v', '3', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1']);
    const t = setTimeout(() => { ff.kill('SIGKILL'); end(null); }, 8000);
    ff.stdout.on('data', (c) => out.push(c));
    ff.on('error', () => end(null));
    ff.on('close', (code) => { const b = Buffer.concat(out), size = code === 0 && b.length > 100 ? jpegSize(b) : null; end(size ? { body: b, ...size } : null); });
    ff.stdin.on('error', () => {});
    ff.stdin.end(body);
  });
}
/** A JPEG's width and height, read from its frame header ({w, h}; null if it has none). */
export function jpegSize(b) {
  if (!b || b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xFF) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xFF) { i++; continue; }
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
