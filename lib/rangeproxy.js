// YouTube's video servers refuse a request for a big piece of a file (403):
// they only hand out about a megabyte per request. ffmpeg asks for the whole
// file in one go, so it gets refused. This relay sits between them: ffmpeg
// reads from http://127.0.0.1:<port>/_relay/<token> as one ordinary file
// (seeking with Range works as usual) and the relay fetches YouTube in small
// pieces, one after the other, and streams them on.
//
// Only reachable from this machine, and only with an unguessable token.
import crypto from 'node:crypto';

export const CHUNK = 1024 * 1024;
const TTL = 6 * 3600 * 1000;
const entries = new Map(); // token -> {url, headers, size, at}
let port = 0;

export function setPort(p) { port = p; }

// headers: 'Name: value\r\n…' as ffmpeg takes them.
export function register(url, headers = '') {
  const now = Date.now();
  for (const [k, v] of entries) if (now - v.at > TTL) entries.delete(k);
  const token = crypto.randomBytes(18).toString('base64url');
  const h = {};
  for (const line of String(headers).split('\r\n')) {
    const i = line.indexOf(':');
    if (i > 0) h[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  const clen = Number(new URL(url).searchParams.get('clen')) || 0;
  entries.set(token, { url, headers: h, size: clen, at: now });
  return `http://127.0.0.1:${port}/_relay/${token}`;
}

// A short text made here (a playlist cut to start partway in), read by ffmpeg the same way.
export function registerText(text, type = 'application/vnd.apple.mpegurl') {
  const now = Date.now();
  for (const [k, v] of entries) if (now - v.at > TTL) entries.delete(k);
  const token = crypto.randomBytes(18).toString('base64url');
  entries.set(token, { text: String(text), type, at: now });
  return `http://127.0.0.1:${port}/_relay/${token}`;
}

const isLoopback = (a) => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';

async function fetchPiece(e, from, to, signal) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(e.url, { headers: { ...e.headers, Range: `bytes=${from}-${to}` }, signal });
      if (r.status === 206 || r.status === 200) return r;
      last = new Error(`upstream ${r.status}`);
      await r.body?.cancel().catch(() => {});
      if (r.status === 403 || r.status === 404 || r.status === 410) break;
    } catch (err) { if (signal.aborted) throw err; last = err; }
    await new Promise(res => setTimeout(res, 300 * (attempt + 1)));
  }
  throw last;
}

export async function handle(req, res) {
  if (!isLoopback(req.socket.remoteAddress)) return res.status(404).end();
  const e = entries.get(req.params.token);
  if (!e) return res.status(404).end();
  e.at = Date.now();
  if (e.text !== undefined) return res.type(e.type).send(e.text);
  const abort = new AbortController();
  req.on('close', () => abort.abort());
  try {
    // Learn the size from the first piece if the URL didn't say.
    const m = /bytes=(\d*)-(\d*)/.exec(req.get('range') || '');
    let from = m && m[1] ? Number(m[1]) : 0;
    let first = null;
    if (!e.size) {
      first = await fetchPiece(e, from, from + CHUNK - 1, abort.signal);
      const total = /\/(\d+)$/.exec(first.headers.get('content-range') || '');
      e.size = total ? Number(total[1]) : Number(first.headers.get('content-length')) || 0;
    }
    const end = Math.min(m && m[2] ? Number(m[2]) : e.size - 1, e.size - 1);
    if (from > end) { res.status(416).set('Content-Range', `bytes */${e.size}`).end(); return; }
    // The first piece before answering: a link YouTube no longer takes (403, 404, 410) is said to ffmpeg as that, so the
    // stream route can tell a refused link (looked up again) from anything else.
    if (!first) first = await fetchPiece(e, from, Math.min(from + CHUNK - 1, end), abort.signal);
    res.status(206).set({
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${from}-${end}/${e.size}`,
      'Content-Length': String(end - from + 1),
    });
    while (from <= end && !abort.signal.aborted) {
      const to = Math.min(from + CHUNK - 1, end);
      const r = first || await fetchPiece(e, from, to, abort.signal);
      first = null;
      for await (const buf of r.body) {
        if (abort.signal.aborted) break;
        const piece = buf.length > to - from + 1 ? buf.subarray(0, to - from + 1) : buf;
        if (!res.write(piece)) await new Promise(ok => res.once('drain', ok));
        from += piece.length;
        if (from > to) break;
      }
      if (from <= to) throw new Error('upstream ended early');
    }
    res.end();
  } catch (err) {
    if (abort.signal.aborted) return;
    console.error('relay:', err.message);
    const up = Number((/^upstream (\d{3})$/.exec(err.message) || [])[1]);
    if (!res.headersSent) res.status([403, 404, 410].includes(up) ? up : 502).end(); else res.destroy();
  }
}
