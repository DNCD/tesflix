// Disney+'s pages, read as data. Its web app draws each page from its own catalogue service
// (disney.api.edge.bamgrid.com/explore/v1.21/…): a page's id from its address (deeplink?refId=home), then the page, whose
// rows ("sets") come a few filled at a time. Asking needs the app's own sign-in (its bearer token and its own x-… headers),
// so TAP_JS, put in the page before Disney+'s own scripts, notes how the app asks; READ_JS asks the same way for the page
// with every row filled at once; the pure reader homeOf() checks, filters and sizes what it gave. (Seen signed in,
// 2026-12-07: Home's 50 rows in about 2 s, Movies' 20 in 0.6 s, where scrolling took 15 s.)
//
// The service answers for any of its pages from any other (2026-12-11, signed in: Home in 0.9 s, Movies 0.4 s, Series
// 0.6 s, a category's 500 titles 0.3 s, a search 0.3 s), so lib/webvideo.js asks from wherever the tab is, without
// opening the page asked for: readJs(cat, ref) with the page's name (refs), searchJs(words). Between reads the tab rests
// on its search page (quiet), which plays nothing and whose app asks the service as it opens, so the headers are known.
//
// What is kept: series and films (titles whose own page is an entity page). Collections, brands and other pages' tiles are
// dropped.

// Put in Disney+'s page before its own scripts (Page.addScriptToEvaluateOnNewDocument): the headers its app sends its own
// catalogue service, for READ_JS. Nothing is changed or sent.
export const TAP_JS = String.raw`(() => {
  if (window.__tcDis) return;
  const how = window.__tcDis = { headers: null, version: '' };
  const API = /^https:\/\/disney\.api\.edge\.bamgrid\.com\/explore\/(v\d+(\.\d+)?)\//;
  const learn = (u, h) => {
    try {
      const m = API.exec(String(u || '')); if (!m) return;
      const hs = {}; const add = (k, v) => { if (/^(authorization|x-[\w-]+)$/i.test(k)) hs[k.toLowerCase()] = String(v); };
      if (h && typeof h.forEach === 'function') h.forEach((v, k) => add(k, v)); else if (h && typeof h === 'object') for (const [k, v] of Object.entries(h)) add(k, v);
      if (hs.authorization) { how.headers = hs; how.version = m[1]; }
    } catch {}
  };
  const f = window.fetch;
  if (f) window.fetch = function (...a) { try { const u = (a[0] && a[0].url) || a[0]; learn(u, (a[1] && a[1].headers) || (a[0] && a[0].headers)); } catch {} return f.apply(this, a); };
  const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send, setH = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (m, u, ...rest) { this.__tcU = String(u); this.__tcH = {}; return open.call(this, m, u, ...rest); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (this.__tcH) this.__tcH[k] = v; return setH.call(this, k, v); };
  XMLHttpRequest.prototype.send = function (...a) { learn(this.__tcU, this.__tcH); return send.apply(this, a); };
})()`;

// Run in Disney+'s page: {rows: [{title, style, items: [{title, page, about, wide, tall, bg, logo}]}]} as a JSON string, or null
// when this page isn't one it has rows for (a title's own page, search). `cat`: one of the page's categories (its chips don't
// change its address), read as that row alone.
// `ref`: the page to read by its name (refs), whatever page the tab is on; then nothing is waited for: null at once when the
// app here hasn't asked its service yet.
export const readJs = (cat = '', ref = '') => String.raw`(async () => {
  const CAT = ${JSON.stringify(String(cat || '').trim().slice(0, 60))}, REF = ${JSON.stringify(/^[a-z0-9-]{1,40}$/.test(String(ref || '')) ? String(ref) : '')};
  try {
    const parts = location.pathname.split('/').filter(Boolean).filter(p => !/^[a-z]{2}-[a-z]{2}$/.test(p));
    const ref = REF || (parts[0] === 'browse' ? parts[1] : parts[0]);
    if (!/^[a-z0-9-]{1,40}$/.test(ref || '') || /^(entity-|search|video|play)/.test(ref)) return null;
    for (let i = 0; !REF && i < 20 && !(window.__tcDis && window.__tcDis.headers); i++) await new Promise(r => setTimeout(r, 250)); // (the app's first ask)
    const how = window.__tcDis || {};
    if (!how.headers) return null;
    const api = 'https://disney.api.edge.bamgrid.com/explore/' + (/^v\d+(\.\d+)?$/.test(how.version) ? how.version : 'v1.21') + '/';
    const get = async (path) => { const r = await fetch(api + path, { headers: how.headers }); return r.ok ? r.json() : null; };
    const link = await get('deeplink?refId=' + encodeURIComponent(ref) + '&refIdType=deeplinkId');
    const pageId = ((((link || {}).data || {}).deeplink || {}).actions || [])[0];
    if (!pageId || !/^page-[\w-]{1,80}$/.test(pageId.pageId || '')) return null;
    const page = (((await get('page/' + pageId.pageId + '?disableSmartFocus=true&enhancedContainersLimit=60&limit=30')) || {}).data || {}).page;
    if (!page) return null;
    const img = (o, k) => ((o || {})[k] || {}).imageId || '';
    const one = (x) => {
      const v = x.visuals || {}, a = (v.artwork || {}).standard || {}, d = v.description || {};
      const go = (x.actions || []).find(a => a && typeof a.pageId === 'string') || {};
      return { title: v.title || '', page: go.pageId || '', about: d.medium || d.brief || '',
        wide: img(a.tile, '1.78'), tall: img(a.tile, '0.71') || img(a.tile, '0.67'), bg: img(a.background, '1.78'), logo: img(a.title_treatment, '3.32') || img(a.title_treatment, '1.78') };
    };
    let sets = (page.containers || []).filter(c => c && c.type === 'set');
    // One of the page's categories (its chips: each is one of its rows, shown whole): that row alone, all its titles at once.
    const name = (c) => String((c.visuals || {}).name || '').trim().toLowerCase();
    // A page drawn with its rows as tabs (Movies, Series: style "…_with_navigation"): their names are its categories.
    const tabs = /navigation/i.test(String((page.style || {}).name || '')) ? sets.map(c => String((c.visuals || {}).name || '').trim()).filter(Boolean) : [];
    if (CAT) {
      const c = sets.find(c => name(c) === CAT.toLowerCase());
      if (!c) return null;
      const total = Math.min(Number((c.pagination || {}).totalCount) || 0, 500), have = (c.items || []).length;
      if (/^[\w-]{1,80}$/.test(c.id || '') && total > have) {
        const asks = [];
        for (let at = have; at < total; at += 100) asks.push(get('set/' + c.id + '?limit=100&offset=' + at).catch(() => null));
        for (const more of await Promise.all(asks)) c.items = (c.items || []).concat(((((more || {}).data || {}).set || {}).items) || []);
      }
      sets = [c];
    }
    const rows = sets.map(c => ({ title: (c.visuals || {}).name || '', style: (c.style || {}).name || '', items: (c.items || []).map(one) }));
    return JSON.stringify({ rows, tabs, empty: !(page.containers || []).length });
  } catch { return null; }
})()`;
export const READ_JS = readJs();
// The pages asked for by name, by TesFlix's tab of them (lib/webservices.js pages). A Watchlist with nothing saved is a
// page with nothing in it at all (seen 2026-12-11; Disney+ draws "You haven't added anything yet" from that answer): said
// as `empty`, so it isn't taken for a page that couldn't be read. One with titles saved has not been seen: its rows are
// read as any page's, and if they aren't rows of titles the page is opened and read as before.
export const refs = { home: 'home', movies: 'movies', series: 'series', watchlist: 'watchlist' };
// Where the tab rests between reads, and whether the app on the page it is on has asked its service yet.
export const quiet = '/browse/search';
export const READY_JS = '!!(window.__tcDis && window.__tcDis.headers)';
// Run in any Disney+ page: what its service finds for these words, as {rows} (homeOf's), or null when it can't be asked.
export const searchJs = (q) => String.raw`(async () => {
  try {
    const how = window.__tcDis || {};
    if (!how.headers) return null;
    const r = await fetch('https://disney.api.edge.bamgrid.com/explore/' + (/^v\d+(\.\d+)?$/.test(how.version) ? how.version : 'v1.21') + '/search?query=' + encodeURIComponent(${JSON.stringify(String(q || '').slice(0, 80))}), { headers: how.headers });
    if (!r.ok) return null;
    const page = (((await r.json()) || {}).data || {}).page;
    if (!page) return null;
    const img = (o, k) => ((o || {})[k] || {}).imageId || '';
    const one = (x) => {
      const v = x.visuals || {}, a = (v.artwork || {}).standard || {}, go = (x.actions || []).find(a => a && typeof a.pageId === 'string') || {};
      return { title: v.title || '', page: go.pageId || '', wide: img(a.tile, '1.78'), tall: img(a.tile, '0.71') || img(a.tile, '0.67') };
    };
    return JSON.stringify({ rows: (page.containers || []).filter(c => c && c.type === 'set').map(c => ({ title: 'Found', style: '', items: (c.items || []).map(one) })) });
  } catch { return null; }
})()`;
/** What searchJs gave, as titles: [{id, title, art, tall}] (none found: []), or null when it couldn't be asked. */
export function foundOf(raw) {
  const h = raw == null ? null : homeOf(raw);
  if (!h) return null;
  const seen = new Set();
  return h.rows.flatMap(r => r.items).filter(t => !seen.has(t.id) && seen.add(t.id)).slice(0, 60).map(t => ({ id: t.id, title: t.title, art: t.art, tall: false }));
}

const CTRL = /[\u0000-\u001f\u200b-\u200f\u2066-\u2069]/g;
const str = (v, max) => (typeof v === 'string' ? v.replace(CTRL, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
// A title's own page on Disney+, by the id of its entity page (what its tiles open).
const ENTITY = /^entity-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export const linkOf = (page) => { const m = ENTITY.exec(String(page || '')); return m ? `/browse/entity-${m[1].toLowerCase()}` : ''; };
// Disney+'s pictures, by their id, from its own picture server at any width, as webp.
export const pic = (imageId, w) => (/^[0-9a-f][0-9a-f-]{19,79}$/i.test(String(imageId || '')) ? `https://disney.images.edge.bamgrid.com/ripcut-delivery/v2/variant/disney/${imageId}/compose?format=webp&width=${Math.round(w)}` : '');
// Its rows drawn as upright posters; the rest are wide. Its hero is the first row drawn as one (Home's).
const POSTERS = /^(poster|hero_inline_portrait)/i, HERO = /^hero_immersive|^hero_carousel/i;

/** What READ_JS gave (a JSON string or the parsed object), checked and cut to size:
 *  {hero: [{id, title, about, art, logo}], rows: [{title, shape, items: [{id, title, kind, art}]}], tabs: [the page's
 *  categories' names, when it has them], empty: the page has nothing in it}, or null. */
export function homeOf(raw) {
  try { if (typeof raw === 'string') raw = JSON.parse(raw); } catch { return null; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rows)) return null;
  const ok = (r) => r && typeof r === 'object' && Array.isArray(r.items);
  const hero = [];
  const top = raw.rows.find(r => ok(r) && HERO.test(String(r.style || '')));
  if (top) for (const t of top.items) {
    const id = linkOf(t && t.page), title = str(t && t.title, 200), art = pic(t && (t.bg || t.wide), 1920);
    if (hero.length < 8 && id && title && art && !hero.some(h => h.id === id)) hero.push({ id, title, about: str(t.about, 400), art, logo: pic(t.logo, 1000) });
  }
  const rows = raw.rows.slice(0, 60).map(r => {
    if (!ok(r) || r === top) return null;
    const shape = POSTERS.test(String(r.style || '')) ? 'poster' : 'wide', seen = new Set();
    const items = r.items.slice(0, 300).map(t => {
      const id = linkOf(t && t.page), title = str(t && t.title, 200), art = shape === 'poster' ? pic(t && (t.tall || t.wide), 400) : pic(t && t.wide, 800);
      return id && title && art && !seen.has(id) && seen.add(id) ? { id, title, kind: 'show', art } : null;
    }).filter(Boolean);
    return { title: str(r.title, 120), shape, items };
  }).filter(r => r && r.title && r.items.length);
  return { hero, rows, tabs: (Array.isArray(raw.tabs) ? raw.tabs : []).map(t => str(t, 40)).filter(Boolean).slice(0, 40), empty: raw.empty === true && !rows.length };
}
