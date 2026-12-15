// WebVTT captions drawn in a plain element over the picture (no <track>,
// since the canvas player has no <video>). Cue times are media times, which
// match the player's clock because the server keeps timestamps absolute.

function parseTime(s) {
  const p = s.trim().split(':').map(Number);
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
}

// The character references a cue may carry (the WebVTT set, and numbered ones), made into their characters after the tags
// are gone; one pass, so "&amp;lt;" stays the text "&lt;". What is drawn is escaped again (html below), so nothing here can
// become markup. A space that doesn't break is drawn as a plain space; the two direction marks draw nothing.
const ENTITY = /&(amp|lt|gt|quot|apos|nbsp|lrm|rlm|#\d{1,7}|#x[0-9a-f]{1,6});/gi;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: '' };
function entity(all, name) {
  const n = name.toLowerCase();
  if (n in NAMED) return NAMED[n];
  const code = n[1] === 'x' ? parseInt(n.slice(2), 16) : parseInt(n.slice(1), 10);
  if (!(code > 31 && code <= 0x10FFFF) || (code >= 0xD800 && code <= 0xDFFF)) return '';
  return code === 160 ? ' ' : String.fromCodePoint(code);
}

export function parseVtt(text) {
  const cues = [];
  const blocks = String(text).replace(/\r/g, '').split(/\n{2,}/);
  for (const b of blocks) {
    const lines = b.split('\n');
    const i = lines.findIndex(l => l.includes('-->'));
    if (i < 0) continue;
    const [a, z] = lines[i].split('-->');
    const start = parseTime(a), end = parseTime(z.trim().split(/\s+/)[0]);
    const body = lines.slice(i + 1).join('\n')
      .replace(/<(\/?)(i|b|u)>/g, '\u0001$1$2\u0002')   // keep simple styling
      .replace(/<[^>]+>/g, '')                          // drop voice/class/timestamp tags
      .replace(/\{\\[^}]*\}/g, '')                       // leftover ASS overrides
      .replace(ENTITY, entity);                          // WebVTT's own escapes: YouTube writes &nbsp; and &amp; into its cues (seen as "expectancy&nbsp;", 2026-12-15)
    if (Number.isFinite(start) && Number.isFinite(end) && body.trim()) cues.push({ start, end, text: body.trim() });
  }
  return cues.sort((x, y) => x.start - y.start);
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const html = (t) => esc(t).replace(/\u0001(\/?)(i|b|u)\u0002/g, '<$1$2>').replace(/\n/g, '<br>');

export class CaptionLayer {
  constructor(el) { this.el = el; this.cues = []; this.shown = ''; }
  set(cues) { this.cues = cues || []; this.render(-1); }
  clear() { this.set([]); }
  render(t) {
    let out = '';
    if (this.cues.length && t >= 0) {
      // Few cues are on screen at once; a linear scan from a binary-search start is plenty.
      let lo = 0, hi = this.cues.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.cues[m].end < t) lo = m + 1; else hi = m; }
      const on = [];
      for (let i = Math.max(0, lo - 3); i < this.cues.length && this.cues[i].start <= t; i++) if (this.cues[i].end > t) on.push(this.cues[i]);
      out = on.map(c => `<span>${html(c.text)}</span>`).join('<br>');
    }
    if (out !== this.shown) { this.shown = out; this.el.innerHTML = out; this.el.hidden = !out; }
  }
}

// Subtitles on a screen showing another screen's picture (a following screen, public/follow.js; a watch-along device,
// public/watch.js). Asked for a stretch at a time, the stretches the main screen asks for (public/playback.js), so a track
// inside the video file comes in seconds and is read once for every screen; a track that comes whole (a sidecar file,
// YouTube's) is kept whole. Still being read (202): asked again in 4 s. Refused or unanswered: again in 15 s, or when the
// server's `wait` says asking is next worth it (it alone decides when YouTube is asked: lib/youtube.js subtitle()). Either
// way, for as long as that track is wanted: a screen never ends up without the subtitles the main screen has. None (404): done.
export const SUB_WINDOW = 900;
const wait = (ms) => new Promise(ok => setTimeout(ok, ms));
export class SubLoader {
  constructor(layer) { this.layer = layer; this.key = null; this.got = new Map(); }
  /** Track `key` (null: none), its stretch from `from` s at `url(from)`. */
  want(key, url) {
    if (key === this.key) return;
    this.key = key; this.url = url; this.got = new Map(); this.k = -1; this.whole = false; this.retry = 0;
    this.layer.clear();
  }
  /** As the picture moves (`t`: the place shown): the stretch for now on screen, the next asked for a minute ahead. */
  tick(t) {
    if (this.key && t >= 0 && !this.whole) {
      const k = Math.floor(t / SUB_WINDOW);
      if (k !== this.k) { this.k = k; this.layer.set(this.got.get(k) || []); }
      if (Date.now() >= this.retry) {
        if (!this.got.has(k)) this._ask(k);
        else if (t > (k + 1) * SUB_WINDOW - 60 && !this.got.has(k + 1)) this._ask(k + 1);
      }
    }
    this.layer.render(t);
  }
  async _ask(k) {
    const key = this.key, url = this.url(k * SUB_WINDOW), get = () => fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    this.got.set(k, null); // (asked for)
    try {
      let r = await get();
      while (r.status === 202 && this.key === key) { await wait(4000); if (this.key === key) r = await get(); }
      if (this.key !== key) return;
      if (r.status === 404) { this.whole = true; this.layer.clear(); return; } // (the track has none: nothing more to ask)
      if (!r.ok) { // (the server says when asking again is worth it: until then it would only answer the same from memory)
        const wait = Number((await r.json().catch(() => ({}))).wait) || 0;
        if (this.key === key) { this.got.delete(k); this.retry = Date.now() + Math.max(15000, Math.min(30 * 60e3, wait * 1000)); }
        return;
      }
      const text = await r.text();
      if (this.key !== key) return;
      const cues = parseVtt(text);
      if (!/^WEBVTT windowed/.test(text)) { this.whole = true; this.layer.set(cues); return; }
      this.got.set(k, cues);
      if (this.k === k) this.layer.set(cues);
    } catch { if (this.key === key) { this.got.delete(k); this.retry = Date.now() + 15000; } }
  }
}
