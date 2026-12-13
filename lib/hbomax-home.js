// HBO Max's pages, read as data. Its web app draws each page from its own catalogue service
// (default.*.prd.api.hbomax.com/cms/routes/<page> and /cms/collections/<row>), which answers in one
// shape: a route whose target is a page, whose items are rows ("collections"), whose items are titles
// ("show", a series or a film), each with its own address (a "route") and its pictures. Those answers
// need the app's own session headers to ask for: TAP_JS, put in the page before HBO Max's own scripts,
// keeps a copy of each as the app receives it and how the app asked; FILL_JS asks the same way for the
// rows and pages the app would only load on scrolling; and HOME_JS reads the page showing out of those
// copies. The pure reader homeOf() checks, filters and sizes what it
// gave before a page of ours is told it. (Seen signed in, 2026-12-07.)
//
// What is kept: series and films the account can play now. Live and upcoming events (rows of videos
// with no series or film), titles not yet available ("Coming to HBO Max"), channel and genre tiles,
// and the menu's own collections are dropped.

// Put in HBO Max's page before its own scripts (Page.addScriptToEvaluateOnNewDocument): a copy of each catalogue answer
// the page receives (the last 300 kept), and how the app asked for them (its service's address, its own headers, each row's
// settings) for FILL_JS. Nothing is changed or sent.
export const TAP_JS = String.raw`(() => {
  if (window.__tcCms) return;
  const keep = window.__tcCms = [];
  const how = window.__tcHow = { base: '', q: '', headers: {}, pf: {} };
  const want = (u) => /\/cms\/(routes|collections)\//.test(String(u || ''));
  const put = (u, j) => { if (j && typeof j === 'object') { keep.push({ u: String(u).slice(0, 300), j }); if (keep.length > 300) keep.shift(); } };
  const learn = (u, h) => {
    try {
      const url = new URL(String(u), location.href), at = url.pathname.indexOf('/cms/');
      if (at < 0) return;
      how.base = url.origin + url.pathname.slice(0, at + 5);
      how.q = ['include', 'decorators'].filter(k => url.searchParams.has(k)).map(k => k + '=' + encodeURIComponent(url.searchParams.get(k))).join('&');
      const m = /\/cms\/collections\/([^/?]+)/.exec(url.pathname); if (m && url.searchParams.has('pf[wpo.page]')) how.pf[m[1]] = url.searchParams.get('pf[wpo.page]');
      const hs = {}; const add = (k, v) => { if (/^(x-[\w-]+|tracestate)$/i.test(k)) hs[k.toLowerCase()] = String(v); };
      if (h && typeof h.forEach === 'function') h.forEach((v, k) => add(k, v)); else if (h && typeof h === 'object') for (const [k, v] of Object.entries(h)) add(k, v);
      if (Object.keys(hs).length) how.headers = hs;
    } catch {}
  };
  const f = window.fetch;
  if (f) window.fetch = async function (...a) {
    try { const u = (a[0] && a[0].url) || a[0]; if (want(u)) learn(u, (a[1] && a[1].headers) || (a[0] && a[0].headers)); } catch {}
    const r = await f.apply(this, a);
    try { const u = (a[0] && a[0].url) || a[0]; if (want(u)) r.clone().json().then(j => put(u, j)).catch(() => {}); } catch {}
    return r;
  };
  const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send, setH = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (m, u, ...rest) { this.__tcU = String(u); this.__tcH = {}; return open.call(this, m, u, ...rest); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (this.__tcH) this.__tcH[k] = v; return setH.call(this, k, v); };
  XMLHttpRequest.prototype.send = function (...a) {
    if (want(this.__tcU)) { learn(this.__tcU, this.__tcH); this.addEventListener('load', () => { try { put(this.__tcU, JSON.parse(this.responseText)); } catch {} }); }
    return send.apply(this, a);
  };
})()`;

// Run in HBO Max's page once its own answer for the page is in (HOME_JS reads it): the page's rows it hasn't asked for yet,
// and the rest of each long row (A-Z), asked for at once, as the app asks (its own service, its own headers), 30 titles at a
// time, 60 asks at most. What comes back is kept with the app's own answers. {asked, got} as a JSON string. (Without this,
// they come only as the page is scrolled to them: an A-Z page took 15-20 s.)
export const FILL_JS = String.raw`(async () => {
  const keep = window.__tcCms || [], how = window.__tcHow || {};
  if (!/^https:\/\/[a-z0-9.-]+\.hbomax\.com\/cms\/$/.test(how.base || '') || !how.headers || !Object.keys(how.headers).length) return JSON.stringify({ asked: 0, got: 0, why: 'not seen how it asks' });
  const attr = (x) => (x && x.attributes) || {};
  const cols = new Map(), pages = [];
  const col = (id) => { if (!cols.has(id)) cols.set(id, { comp: '', name: '', kids: [], seen: 0, size: 0, total: 0 }); return cols.get(id); };
  for (const b of keep) {
    const m = new Map();
    for (const x of [...(b.j.included || []), ...[].concat(b.j.data || [])]) if (x && x.type && x.id) m.set(x.type + ':' + x.id, x);
    const get = (r) => (r && m.get(r.type + ':' + r.id)) || null;
    const rel = (x, k) => ((x && x.relationships) || {})[k] ? x.relationships[k].data : null;
    for (const x of m.values()) {
      if (x.type === 'route') { const pg = get(rel(x, 'target')); if (pg && pg.type === 'page') pages.push({ url: attr(x).url || '', rows: (rel(pg, 'items') || []).map(get).map(pi => (rel(pi, 'collection') || {}).id).filter(Boolean) }); }
      if (x.type !== 'collection') continue;
      const c = col(x.id), a = attr(x), items = rel(x, 'items') || [], meta = x.meta || {};
      if ((a.component || {}).id) c.comp = a.component.id; if (a.name) c.name = a.name;
      for (const it of items.map(get).filter(Boolean)) { const sub = rel(it, 'collection'); if (sub && !c.kids.includes(sub.id)) c.kids.push(sub.id); }
      if (items.length) { c.seen += items.length; c.size = Math.max(c.size, meta.itemsPageSize || items.length); c.total = Math.max(c.total, meta.itemsTotalPages || 1); }
    }
  }
  const here = location.pathname.replace(/\/+$/, '') || '/';
  const page = pages.filter(p => (p.url.replace(/\/+$/, '') || '/') === here).pop();
  if (!page) return JSON.stringify({ asked: 0, got: 0, why: 'page not in' });
  const tab = new URLSearchParams(location.search).get('tab') || '', want = [];
  const walk = (id, depth) => {
    const c = cols.get(id);
    if (depth > 3) return;
    if (c && c.comp === 'tab-group') { const on = c.kids.find(k => (cols.get(k) || {}).name === tab) || c.kids[0]; if (on) for (const k of (cols.get(on) || { kids: [] }).kids) walk(k, depth + 1); return; }
    if (c && (c.comp === 'hero' || c.comp === 'tab')) return;
    if (!c || !c.seen || c.seen < c.total * c.size) want.push(id);
  };
  for (const id of page.rows) walk(id, 0);
  let asked = 0, got = 0;
  const ask = async (id, n) => {
    if (asked >= 60 || !/^[\w-]{1,80}$/.test(id)) return null;
    asked++;
    const pf = how.pf[id] ? '&pf[wpo.page]=' + encodeURIComponent(how.pf[id]) : '';
    const u = how.base + 'collections/' + id + '?' + how.q + pf + '&page[items.number]=' + n + '&page[items.size]=30';
    try { const r = await fetch(u, { credentials: 'include', headers: how.headers }); if (!r.ok) return null; const j = await r.json(); keep.push({ u, j }); got++; return j; } catch { return null; }
  };
  await Promise.all(want.slice(0, 30).map(async (id) => {
    const first = await ask(id, 1), pages = Math.min(15, ((((first || {}).data || {}).meta || {}).itemsTotalPages) || 1);
    const rest = []; for (let n = 2; n <= pages; n++) rest.push(ask(id, n));
    await Promise.all(rest);
  }));
  return JSON.stringify({ asked, got });
})()`;

// Run in HBO Max's page: the page showing (its path; on a page of tabs, the tab named in its address, else its first),
// as {hero: [title], rows: [{title, comp, items: [title]}]} where a title is {id, name, kind, about, from, link, pics: {kind: src}}.
// A JSON string, or null when no copy of this page's answer is there yet. Each answer is read on its own: the short ids in
// one (a route's, a row's entry's) are reused by others for something else (seen 2026-12-07: titles took other pages' links).
export const HOME_JS = String.raw`(() => {
  try {
    const keep = window.__tcCms || [];
    const attr = (x) => (x && x.attributes) || {};
    const KIND = { MOVIE: 'movie', SERIES: 'show', MINISERIES: 'mini-series', STANDALONE: 'standalone', TOPICAL: 'topical' };
    const cols = new Map(), pages = [];
    // (a series' or film's id and a picture's are unique, so they are looked for in every answer: a row's titles can come in another, Continue Watching's do)
    const shared = new Map();
    for (const b of keep) for (const x of (b.j.included || [])) if (x && (x.type === 'show' || x.type === 'image') && x.id && !shared.has(x.type + ':' + x.id)) shared.set(x.type + ':' + x.id, x);
    for (const b of keep) {
      const m = new Map();
      for (const x of [...(b.j.included || []), ...[].concat(b.j.data || [])]) if (x && x.type && x.id) m.set(x.type + ':' + x.id, x);
      const get = (r) => (r && (m.get(r.type + ':' + r.id) || ((r.type === 'show' || r.type === 'image') && shared.get(r.type + ':' + r.id)))) || null;
      const rel = (x, k) => ((x && x.relationships) || {})[k] ? x.relationships[k].data : null;
      const titleOf = (it) => {
        const s = get(rel(it, 'show')) || get(rel(get(rel(it, 'video')), 'show')); // (Continue Watching's entries are the episode or film being watched)
        if (!s) return null;
        const a = attr(s), pics = {};
        for (const r of (rel(s, 'images') || [])) { const im = get(r); if (im && attr(im).kind && attr(im).src && !pics[attr(im).kind]) pics[attr(im).kind] = attr(im).src; }
        const kind = KIND[String(a.showType || '').toUpperCase()] || '';
        return { id: s.id, name: a.name || '', kind: a.showType || '', about: a.description || '', from: a.firstAvailableDate || '', link: kind ? '/' + kind + '/' + s.id : '', pics };
      };
      for (const x of m.values()) {
        if (x.type === 'route') { const pg = get(rel(x, 'target')); if (pg && pg.type === 'page') pages.push({ url: attr(x).url || '', rows: (rel(pg, 'items') || []).map(get).map(pi => (rel(pi, 'collection') || {}).id).filter(Boolean) }); }
        if (x.type !== 'collection') continue;
        const c = cols.get(x.id) || { title: '', name: '', comp: '', kids: [], titles: [] }, a = attr(x);
        if (a.title) c.title = a.title; if (a.name) c.name = a.name; if ((a.component || {}).id) c.comp = a.component.id;
        // (a long row comes a page at a time, in any order and of any size: its titles gathered from every page of it seen, each
        // put at its place in the row)
        const meta = x.meta || {}, start = ((meta.itemsCurrentPage || 1) - 1) * (meta.itemsPageSize || 0);
        (rel(x, 'items') || []).map(get).forEach((it, i) => {
          if (!it) return;
          const sub = rel(it, 'collection'); if (sub && !c.kids.includes(sub.id)) c.kids.push(sub.id);
          const t = titleOf(it); if (t && !c.titles.some(y => y.id === t.id)) { t.at = start + i; c.titles.push(t); }
        });
        cols.set(x.id, c);
      }
    }
    const here = location.pathname.replace(/\/+$/, '') || '/';
    const page = pages.filter(p => (p.url.replace(/\/+$/, '') || '/') === here).pop();
    if (!page) return null;
    const tab = new URLSearchParams(location.search).get('tab') || '';
    const rows = [], hero = [];
    const walk = (id, depth) => {
      const c = cols.get(id);
      if (!c || depth > 3) return;
      if (c.comp === 'tab-group') { const on = c.kids.find(k => (cols.get(k) || {}).name === tab) || c.kids[0]; if (on) for (const k of (cols.get(on) || { kids: [] }).kids) walk(k, depth + 1); return; }
      if (c.comp === 'hero') { if (!hero.length) hero.push(...c.titles); return; }
      if (c.titles.length) rows.push({ title: c.title, comp: c.comp, items: c.titles.sort((a, b) => a.at - b.at) });
    };
    for (const id of page.rows) walk(id, 0);
    return JSON.stringify({ hero, rows });
  } catch { return null; }
})()`;

const CTRL = /[\u0000-\u001f\u200b-\u200f\u2066-\u2069]/g;
const str = (v, max) => (typeof v === 'string' ? v.replace(CTRL, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
// A title's own page on HBO Max, by its own id: what opens it (lib/webservices.js `link`).
const LINK = /^\/(movie|show|mini-series|standalone|topical)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const linkOf = (v) => (typeof v === 'string' && LINK.test(v) ? v : '');
// HBO Max's pictures come from its own picture server, at one of the widths it makes (it refuses others: 640 is refused,
// seen 2026-12-07), as webp.
const WIDTHS = [300, 400, 500, 800, 1000, 1280, 1920];
export const pic = (v, w) => {
  try {
    const u = new URL(String(v));
    if (u.protocol !== 'https:' || u.hostname !== 'images.cdn.prd.api.discomax.com' || !/^\/[\w/.-]{1,200}\.(jpe?g|png|webp)$/i.test(u.pathname)) return '';
    const at = WIDTHS.find(x => x >= w) || WIDTHS[WIDTHS.length - 1];
    return `https://${u.hostname}${u.pathname}?w=${at}&f=webp`;
  } catch { return ''; }
};
// Rows drawn as upright posters on HBO Max (its "2-3" and its numbered Top 10); the rest are wide.
const POSTER_ROWS = new Set(['2-3', 'numbered']);

/** One title as one of ours, or null when it isn't a series or film the account can play now. */
export function titleOf(t, now = Date.now()) {
  if (!t || typeof t !== 'object') return null;
  const link = linkOf(t.link), title = str(t.name, 200);
  if (!link || !title) return null;
  const from = Date.parse(t.from);
  if (from > now) return null; // (not yet available: "Coming to HBO Max")
  const p = (t.pics && typeof t.pics === 'object') ? t.pics : {};
  return {
    id: link, title, kind: /movie/i.test(t.kind) || link.startsWith('/movie/') ? 'movie' : 'show', about: str(t.about, 400),
    art: pic(p['cover-artwork-horizontal'] || p.default, 800), poster: pic(p['poster-with-logo'], 400),
    hero: pic(p.default || p['cover-artwork-horizontal'], 1920), logo: pic(p['logo-left'] || p['logo-centered'], 800),
  };
}

/** What HOME_JS gave (a JSON string or the parsed object), checked and cut to size:
 *  {hero: [{id, title, about, art, logo}], rows: [{title, shape, items: [{id, title, kind, art}]}]}, or null. */
export function homeOf(raw, now = Date.now()) {
  try { if (typeof raw === 'string') raw = JSON.parse(raw); } catch { return null; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rows)) return null;
  const hero = (Array.isArray(raw.hero) ? raw.hero : []).slice(0, 8).map(t => titleOf(t, now)).filter(t => t && t.hero)
    .map(t => ({ id: t.id, title: t.title, about: t.about, art: t.hero, logo: t.logo }));
  const rows = raw.rows.slice(0, 40).map(r => {
    if (!r || typeof r !== 'object') return null;
    const shape = POSTER_ROWS.has(r.comp) ? 'poster' : 'wide';
    const seen = new Set();
    const items = (Array.isArray(r.items) ? r.items : []).slice(0, 500).map(t => titleOf(t, now))
      .filter(t => t && !seen.has(t.id) && seen.add(t.id))
      .map(t => ({ id: t.id, title: t.title, kind: t.kind, art: shape === 'poster' ? (t.poster || t.art) : (t.art || t.poster) }));
    return { title: str(r.title, 120), shape, items };
  }).filter(r => r && r.title && r.items.length);
  return { hero, rows };
}
