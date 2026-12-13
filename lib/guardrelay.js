// What ffmpeg plays for a friend goes through here (their Live TV, and what their Stremio add-ons point at). ffmpeg fetches for itself: it follows
// redirects, and a stream's list sends it on to other addresses for the pieces, none of which
// TesFlix would see. So a friend's stream is handed to ffmpeg as an address on this machine
// (http://127.0.0.1:<port>/_guard/<token>), and this relay does the fetching with the checks of
// lib/netguard.js. A list (HLS) is rewritten so that everything it names comes back here too.
//
// Only reachable from this machine, and only with a token nobody could guess.
import crypto from 'node:crypto';
import { guardedFetch, webUrl, LOCAL } from './netguard.js';

const TTL = 6 * 3600 * 1000, MAX = 6000, MAX_LIST = 2 * 1024 * 1024;
const salt = crypto.randomBytes(24);
const entries = new Map(); // token -> {url, headers, at}   (a Map keeps the order things were put in: the oldest is first)
let port = 0;
export function setPort(p) { port = p; }

const EXT = /\.([a-z0-9]{2,5})$/i;
// Request headers a source asks for ('Name: value' lines, as ffmpeg takes them), as an object. Ones that describe the connection itself are left out.
const SKIP = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'range', 'accept-encoding']);
function headersOf(lines) {
  const h = {};
  for (const line of String(lines || '').split('\n')) {
    const i = line.indexOf(':');
    const k = line.slice(0, i).trim();
    if (i > 0 && !SKIP.has(k.toLowerCase())) h[k] = line.slice(i + 1).trim();
  }
  return h;
}
/**
 * The address on this machine that stands for `url` (fetched with `headers`, if the source asks for any). The same
 * address always gets the same one, so a live list read every few seconds doesn't grow the table.
 */
export function wrap(url, headers = '') {
  const token = crypto.createHmac('sha256', salt).update(`${url}\n${headers || ''}`).digest('base64url').slice(0, 28);
  entries.delete(token);
  entries.set(token, { url: String(url), headers: String(headers || ''), at: Date.now() });
  if (entries.size > MAX) entries.delete(entries.keys().next().value);
  let ext = '';
  try { ext = (EXT.exec(new URL(url).pathname) || [''])[0].toLowerCase(); } catch {} // (ffmpeg looks at how an address ends before it will read a list's pieces)
  return `http://127.0.0.1:${port}/_guard/${token}${ext}`;
}

const NOWHERE = () => `http://127.0.0.1:${port}/_guard/none`;
/** A stream's list with every address in it sent back through here. `base` is where the list came from. Exported for the test. */
export function rewriteList(text, base, headers = '') {
  const through = (ref) => {
    let u = null;
    try { u = webUrl(new URL(ref, base).href, { login: true }); } catch {}
    return u ? wrap(u, headers) : NOWHERE(); // (a file on this machine, another protocol, a home-network address: nowhere)
  };
  const ours = `http://127.0.0.1:${port}/_guard/`;
  // Lines are cut where ffmpeg cuts them (a lone carriage return ends one too, and it stops at a zero byte), or an
  // address could hide in what looks here like the rest of a comment.
  return String(text).replace(/\0/g, '').split(/\r\n|\r|\n/).map(line => {
    const l = line.trim();
    if (!l) return '';
    if (!l.startsWith('#')) return through(l);
    // A tag's address, in quotes or not (ffmpeg takes both), goes through the relay...
    const out = l.replace(/URI=("([^"]*)"|[^,\s]*)/gi, (m, v, quoted) => `URI="${through(quoted !== undefined ? quoted : v)}"`);
    // ...and any other address left on the line is taken out: nothing on it should lead anywhere but here.
    return out.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s",]*/gi, (m) => m.startsWith(ours) ? m : '');
  }).join('\n');
}

// What a body that isn't media starts with: a page or a manifest in XML (DASH and the like, which name further
// addresses ffmpeg would fetch for itself), or ffmpeg's own list of files to join. None is a stream TesFlix plays.
const notMedia = (head) => /^(﻿)?\s*(<|ffconcat\b)/i.test(head.subarray(0, 64).toString('utf8'));

// Wait for the reader to take what was written (or to go away), leaving no listener behind.
const drained = (res) => new Promise(ok => { const done = () => { res.off('drain', done); res.off('close', done); ok(); }; res.once('drain', done); res.once('close', done); });
const isLoopback = (a) => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
// What was asked, for the log. Only a Plex server's path is shown (its sign-in is a header, never in the address); any
// other provider's address can hold a login, so it is its host alone. Ids are shortened so the same kind of ask reads alike.
function askOf(url) {
  try {
    const u = new URL(url);
    if (!u.hostname.endsWith('.plex.direct')) return u.host;
    return `${u.host}${u.pathname.replace(/[0-9a-f]{8}-?[0-9a-f-]{8,}|\d{3,}/gi, '#')}`;
  } catch { return '?'; }
}
// One line per kind of refusal; the same again within a minute is counted, and the count said when the minute is up.
const refusals = new Map(); // key -> {n, timer}
function refused(url, status, head) {
  const plain = new URL(url).hostname.endsWith('.plex.direct') ? head.toString('utf8').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) : '';
  const key = `${askOf(url)} answered ${status}`;
  const seen = refusals.get(key);
  if (seen) { seen.n++; return; }
  console.warn(`guard relay: ${key}${plain ? ` (“${plain}”)` : ''}`);
  const entry = { n: 0, timer: setTimeout(() => { refusals.delete(key); if (entry.n) console.warn(`guard relay: ${key}, ${entry.n} more time${entry.n === 1 ? '' : 's'} in the last minute`); }, 60e3) };
  entry.timer.unref();
  refusals.set(key, entry);
}
const PASS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

export async function handle(req, res) {
  if (!isLoopback(req.socket.remoteAddress)) return res.status(404).end();
  const token = String(req.params.token || '').replace(EXT, '');
  const e = entries.get(token);
  if (!e || Date.now() - e.at > TTL) return res.status(404).end();
  e.at = Date.now();
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  try {
    // (Asked for as they are, never compressed: the range and length passed on to ffmpeg must be those of the bytes it gets.)
    const headers = { 'User-Agent': 'TesFlix/0.2', ...headersOf(e.headers), 'Accept-Encoding': 'identity' };
    if (req.get('range')) headers.Range = req.get('range');
    const r = await guardedFetch(e.url, { headers, signal: abort.signal });
    if (!r.body) { if (!r.ok) refused(e.url, r.status, Buffer.alloc(0)); res.status(r.status).end(); return; }
    // A list says so in its first line, whatever its address or type claim: look before passing anything on.
    const it = r.body[Symbol.asyncIterator]();
    // (Enough of it to tell: a sender may hand over the first few bytes alone.)
    let head = Buffer.alloc(0), ended = false;
    while (head.length < 64 && !ended) { const x = await it.next(); if (x.done) ended = true; else head = Buffer.concat([head, Buffer.from(x.value)]); }
    if (!r.ok) refused(e.url, r.status, head);
    if (r.ok && notMedia(head)) { abort.abort(); return res.status(502).end(); }
    if (r.ok && /^(﻿)?\s*#EXTM3U/.test(head.subarray(0, 64).toString('utf8'))) {
      const parts = [head];
      let n = head.length;
      for (let x = ended ? { done: true } : await it.next(); !x.done; x = await it.next()) {
        parts.push(Buffer.from(x.value)); n += x.value.length;
        if (n > MAX_LIST) { abort.abort(); return res.status(502).end(); } // (no stream's list is this long)
      }
      return res.status(200).type('application/vnd.apple.mpegurl').send(rewriteList(Buffer.concat(parts).toString('utf8'), r.url, e.headers));
    }
    res.status(r.status);
    for (const k of PASS) if (r.headers.get(k)) res.set(k, r.headers.get(k));
    for (let chunk = head; ; ) {
      if (abort.signal.aborted) break;
      if (chunk.length && !res.write(chunk)) await drained(res);
      if (ended) break;
      const x = await it.next();
      if (x.done) break;
      chunk = x.value;
    }
    res.end();
  } catch (err) {
    if (abort.signal.aborted) return;
    console.warn(`guard relay: ${err.code === LOCAL ? 'refused a home-network address' : `${askOf(e.url)}: ${err.message}`}`);
    if (!res.headersSent) res.status(err.code === LOCAL ? 403 : 502).end(); else res.destroy();
  }
}
