// Paramount+'s pages, read as data. Its web app draws each page's rows from its own site: the home page's row list
// from /carousels/homepage/configurator/rg/, the other pages' from the page itself (`collectionConfig`), and each
// row's titles from …/configItems/rg/<row's token>/offset/<n>/limit/<n>/. READ_JS, run in its page, asks for all of
// them at once, as the app does (its own site, the person's own sign-in); the pure reader homeOf() checks, filters
// and sizes what it gave. (Seen signed in, 2026-12-07: 40 rows in under a second, where scrolling took 15 s.)
//
// What is kept: series and films. Live channels ("On Now"), promotions, collections and brands are dropped.

// Run in Paramount+'s page: {rows: [{title, wide, items: [{title, href, about, thumb}]}]} as a JSON string, or null
// when this page has no rows it knows of.
export const READ_JS = String.raw`(async () => {
  try {
    const H = { credentials: 'include', headers: { 'x-requested-with': 'XMLHttpRequest' } };
    const home = /^\/home\/?$/.test(location.pathname);
    let list = [];
    if (home) { const r = await fetch('/carousels/homepage/configurator/rg/', H); if (r.ok) list = ((await r.json()) || {}).result || []; }
    else {
      try { if (Array.isArray(collectionConfig)) list = collectionConfig; } catch {}
      if (!list.length) { // (not yet set, or kept out of reach: read from where the page writes it)
        const s = [...document.scripts].map(x => x.textContent || '').find(t => /var collectionConfig\s*=/.test(t)) || '';
        try { list = JSON.parse((/var collectionConfig\s*=\s*(\[[\s\S]*?\]);\s*\n/.exec(s) || [])[1] || '[]'); } catch {}
      }
    }
    const base = home ? '/carousels/homepage/configItems/rg/' : '/carousels/collections/configItems/rg/';
    list = list.filter(c => c && typeof c.token === 'string' && c.token.length < 4000 && !/^(promotion|onnow)$/i.test(c.model || '')).slice(0, 50);
    if (!list.length) return null;
    const ask = async (c, at, n) => { try { const r = await fetch(base + encodeURIComponent(c.token) + '/offset/' + at + '/limit/' + n + '/', H); return r.ok ? (((await r.json()) || {}).result || null) : null; } catch { return null; } };
    const name = (t) => { try { return decodeURIComponent(String(t || '').replace(/\+/g, ' ')); } catch { return String(t || ''); } };
    const rows = await Promise.all(list.map(async (c) => {
      const first = await ask(c, 0, 50);
      if (!first) return null;
      const items = [...(first.data || [])];
      const rest = [];
      for (let at = 50; at < Math.min(Number(first.total) || 0, 200); at += 50) rest.push(ask(c, at, 50));
      for (const more of await Promise.all(rest)) if (more) items.push(...(more.data || []));
      return { title: name(c.title || first.title), wide: (c.orientation || first.orientation) === 'landscape',
        items: items.map(x => ({ title: x.showSeriesTitle || x.title || '', href: x.href || '', about: x.about || '', thumb: x.thumb || '' })) };
    }));
    return JSON.stringify({ rows: rows.filter(Boolean) });
  } catch { return null; }
})()`;

const CTRL = /[\u0000-\u001f\u200b-\u200f\u2066-\u2069]/g;
const str = (v, max) => (typeof v === 'string' ? v.replace(CTRL, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
// A title's own page on Paramount+: a series' (/shows/<name>/) or a film's or episode's (/{movies,shows}/video/<id>/).
const LINK = /^\/(shows\/[a-z0-9][\w-]{0,120}\/|(movies|shows)\/video\/[\w-]{6,80}\/)$/i;
export const linkOf = (v) => (typeof v === 'string' && LINK.test(v) && !/^\/shows\/video\/?$/i.test(v) ? v : '');
// Paramount+'s pictures come from its own picture server, at any width (/w<width>-q80/), as webp.
export const pic = (v, w) => {
  try {
    const u = new URL(String(v));
    if (u.protocol !== 'https:' || !/^wwwimage-[a-z]{2}\.pplusstatic\.com$/.test(u.hostname)) return '';
    const m = /^\/thumbnails\/photos\/w\d+-q\d+(\/[\w/.-]{1,240}\.(jpe?g|png|webp))$/i.exec(u.pathname);
    return m ? `https://${u.hostname}/thumbnails/photos/w${Math.round(w)}-q80${m[1]}?format=webp` : '';
  } catch { return ''; }
};

/** What READ_JS gave (a JSON string or the parsed object), checked and cut to size:
 *  {hero: [], rows: [{title, shape, items: [{id, title, kind, art}]}]}, or null. */
export function homeOf(raw) {
  try { if (typeof raw === 'string') raw = JSON.parse(raw); } catch { return null; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rows)) return null;
  const rows = raw.rows.slice(0, 50).map(r => {
    if (!r || typeof r !== 'object') return null;
    const shape = r.wide ? 'wide' : 'poster', seen = new Set();
    const items = (Array.isArray(r.items) ? r.items : []).slice(0, 300).map(t => {
      const id = linkOf(t && t.href), title = str(t && t.title, 200), art = pic(t && t.thumb, shape === 'poster' ? 400 : 800);
      return id && title && art && !seen.has(id) && seen.add(id) ? { id, title, kind: id.startsWith('/movies/') ? 'movie' : 'show', art } : null;
    }).filter(Boolean);
    return { title: str(r.title, 120), shape, items };
  }).filter(r => r && r.title && r.items.length);
  return { hero: [], rows };
}
