// Netflix's pages, read as data. Netflix's own page (in the person's hidden Chrome) holds what
// it is about to draw: the rows, in order, each with its label and its titles. The scripts here,
// run in that page, turn it into plain rows for TesFlix's own pages to draw (public/netflix-home.js).
//
// Nothing is looked up by a row's words (they change with the season): a row is whatever
// Netflix lists, in its order, with its own label. What is told apart is told by kind: the
// one-title section at the top is the hero, a row whose titles carry a place to resume from
// is Continue Watching, and a title is known by Netflix's own number for it. A row of something
// that isn't a film or a show (its games) has no such numbers, and is left out.

// Shared by the scripts below. `data`: Netflix's page data (its entries point at one another by
// name; `de` follows such a pointer) or {} for an answer that came whole.
const HELP = String.raw`
  const de = (v) => (v && v.__ref ? data[v.__ref] : v);
  const pick = (o, start) => { const k = o && Object.keys(o).find(k => k === start || k.startsWith(start + '(')); return k ? de(o[k]) : null; };
  const art = (ca, ...types) => {
    ca = de(ca); if (!ca) return '';
    const keys = Object.keys(ca).filter(k => k.startsWith('artwork')).sort((a, b) => (/HighRes/.test(b) ? 1 : 0) - (/HighRes/.test(a) ? 1 : 0));
    for (const t of types.length ? types : ['']) { const k = keys.find(k => !t || k.includes('"' + t)); const a = k && de(ca[k]); if (a && a.url) return a.url; }
    return '';
  };
  const title = (u, label) => {
    u = de(u); if (!u || !u.videoId) return null;
    const show = de(u.parentShow) || u, ep = de(show.currentEpisode), mark = ep && de(ep.bookmark);
    const cm = de(de(show.contentMetadata) && de(show.contentMetadata).contentLabelMetadata) || {}, ca = de(show.contentAdvisory) || {};
    const movie = /movie|film/i.test(cm.text || '') || /^Movie$/.test(show.__typename || '');
    return { id: show.videoId, title: String(label || show.title || ''), kind: movie ? 'movie' : 'show', year: show.releaseYear || 0, seasons: String(show.numSeasonsLabel || ''), rating: String(ca.certificationValue || ''),
      play: (ep && ep.videoId) || show.videoId, at: (mark && mark.position) || 0, len: (ep && ep.runtimeSec) || show.runtimeSec || 0 };
  };
  // Netflix's sections, as a hero (the first one-title section) and rows.
  const rowsOf = (edges, out) => {
    for (const e of edges || []) {
      const s = de(e.node); if (!s) continue;
      const one = de(s.entity);
      if (one && !out.hero && out.hero !== false) {
        const b0 = de((one.buttons || [])[0]) || {}, press = de(b0.onPress) || {};
        const t = title(press.unifiedEntity || one.promotedEntity);
        if (t) out.hero = { ...t, art: art(one.contextualArtwork, 'ECLIPSE_BILLBOARD', 'BILLBOARD', 'VERTICAL_BILLBOARD', ''), logo: art(one.contextualArtwork, 'LOGO_UNBRANDED', 'BRAND_LOGO'),
          text: String((de(one.contextualSynopsis) || {}).text || ''), notes: ((de(one.callouts) || {}).inFocus || []).map(c => String((de(c) || {}).text || '')).filter(Boolean).slice(0, 2) };
        continue;
      }
      const list = de(s.entities);
      if (!list || !list.edges) continue;
      let cw = false;
      const items = [];
      for (const x of list.edges) {
        const n = de(x.node); if (!n) continue;
        if (/ContinueWatching/.test(n.__typename || '')) cw = true;
        const t = title(n.unifiedEntity, n.displayString);
        if (t && t.title) items.push({ ...t, art: art(n.contextualArtwork) });
      }
      if (items.length) out.rows.push({ title: String(s.displayString || ''), cw, items });
    }
    return out;
  };`;

/** Run in Netflix's page: {profile, profiles, hero, rows: [{title, cw, items: [{id, title, kind, year, seasons, rating, play, at, len, art}]}], more, page, cursor}, or null when the page hasn't its rows as data. */
export const HOME_JS = String.raw`(() => {
  const g = (((window.netflix || {}).reactContext || {}).models || {}).graphql, data = g && g.data;
  if (!data || !data.ROOT_QUERY) return null;` + HELP + String.raw`
  const page = pick(data.ROOT_QUERY, 'pinotBrowsePage');
  const secs = page && pick(page, 'sections'), info = (secs && de(secs.pageInfo)) || {};
  const me = de(data.ROOT_QUERY.currentProfile) || {};
  // Which page these rows are of (cat: '' for Home, 'genre-83' for Shows…), and whether Netflix is asking who is watching:
  // at that question every address carries Home's rows, whatever page was asked for.
  const key = Object.keys(data.ROOT_QUERY).find(k => k.startsWith('pinotBrowsePage(')) || '', cm = /"categoryId":"([^"]*)"/.exec(key);
  const out = { cat: cm ? cm[1] : '', gate: !!document.querySelector('[data-uia^="profile-selector+tile-"]'), me: String(me.guid || ''), profile: String(me.name || ''), hero: null, rows: [], more: !!info.hasNextPage, page: String((page && page.id) || ''), cursor: String(info.endCursor || ''),
    profiles: Object.keys(data).filter(k => k.startsWith('Profile:')).map(k => { const p = data[k], ic = de(p.icon) || {}, ik = Object.keys(ic).find(x => x.startsWith('image')), im = ik && de(ic[ik]);
      return { id: String(p.guid || ''), name: String(p.name || ''), kids: !!p.isKids, locked: !!p.isPinLocked, icon: (im && im.url) || '', current: !!me.guid && p.guid === me.guid }; }) };
  return rowsOf(secs && secs.edges, out);
})()`;

// More of a page's rows. Netflix's page asks for them as it is scrolled, with a question whose
// name Netflix changes when it changes its site; so the question is learnt from the page itself
// (LEARN_JS: the page is scrolled and what it asks is noted) and asked again, for the rows after
// the ones in hand (MORE_JS), with only the page and the place in it changed.
/** Run in Netflix's page while it is in front: what it asks for more rows ({operationName, variables, extensions}), or null if it asked nothing in 6 s. */
export const LEARN_JS = String.raw`(async () => {
  const was = window.fetch;
  let got = null;
  window.fetch = function (u, o) { try { if (String((u && u.url) || u).includes('/graphql') && o && typeof o.body === 'string') { const b = JSON.parse(o.body); if (b.operationName === 'FetchMoreSections' && b.variables && b.extensions) got = b; } } catch {} return was.apply(this, arguments); };
  try {
    for (let i = 0; i < 30 && !got; i++) { window.scrollTo(0, document.documentElement.scrollHeight); window.scrollBy(0, -200 * (i % 2)); await new Promise(r => setTimeout(r, 200)); }
  } finally { window.fetch = was; window.scrollTo(0, 0); }
  return got ? JSON.stringify(got) : null;
})()`;
/** A script for Netflix's page: ask `ask` (what LEARN_JS learnt) for the rows of `page` after `cursor`: {rows, more, cursor}, {stale: true} when Netflix no longer knows the question, or null. */
export const MORE_JS = (ask, page, cursor) => String.raw`(async () => {
  try {
    const ask = ${JSON.stringify(ask)};
    ask.variables.pageId = ${JSON.stringify(String(page))}; ask.variables.sectionsAfterCursor = ${JSON.stringify(String(cursor))};
    const r = await fetch('/graphql', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ask) });
    const j = await r.json(), secs = ((j.data || {}).page || {}).sections;
    if (!secs) return { stale: !!(j.errors && j.errors.length) || !r.ok };
    const data = {};` + HELP + String.raw`
    const out = rowsOf(secs.edges, { hero: false, rows: [] });
    return { rows: out.rows, more: !!(secs.pageInfo || {}).hasNextPage, cursor: String((secs.pageInfo || {}).endCursor || '') };
  } catch { return null; }
})()`;

const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
const int = (v, max) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(max, Math.round(Number(v)))) : 0);
// Netflix's pictures come from its own picture servers, and from nowhere else.
const pic = (v) => { try { const u = new URL(String(v)); return u.protocol === 'https:' && /(^|\.)(nflxso\.net|nflximg\.net|nflximg\.com|nflxext\.com)$/i.test(u.hostname) ? u.href.slice(0, 600) : ''; } catch { return ''; } };
const titleOf = (t) => {
  if (!t || typeof t !== 'object' || !/^\d{1,12}$/.test(String(t.id)) || !str(t.title, 200)) return null;
  return { id: String(t.id), title: str(t.title, 200), kind: t.kind === 'movie' ? 'movie' : 'show', year: int(t.year, 3000), seasons: str(t.seasons, 40), rating: str(t.rating, 20),
    play: /^\d{1,12}$/.test(String(t.play)) ? String(t.play) : String(t.id), at: int(t.at, 1e6), len: int(t.len, 1e6), art: pic(t.art) };
};
// A page of ours grows as it is scrolled, a part of Netflix's at a time, to this many rows and parts at most (so a fault
// can't ask for ever).
export const MAX_ROWS = 200, MAX_PARTS = 30;
/** A further part's rows (as MORE_JS gave them), checked: those whose name was given already (`seen`: Netflix repeats some)
 *  left out, cut to `room`; the names of those kept are added to `seen`. */
export function newRows(rows, seen, room) {
  const out = [];
  for (const r of rowsOf(rows)) { if (out.length >= room) break; if (!seen.has(r.title)) { seen.add(r.title); out.push(r); } }
  return out;
}
/** Is there a part after part `i` (1: the page's first answer) of a kept page: one read already, or one Netflix still has that the caps allow? */
export const further = (p, i) => i < p.parts.length + 1 || (!!p.next && p.parts.length + 1 < MAX_PARTS && p.count < MAX_ROWS);
/** Rows as a script gave them, checked and cut to size. */
export const rowsOf = (rows) => (Array.isArray(rows) ? rows : []).slice(0, MAX_ROWS).map(r => r && typeof r === 'object' ? { title: str(r.title, 120), cw: !!r.cw, items: (Array.isArray(r.items) ? r.items : []).slice(0, 60).map(titleOf).filter(Boolean) } : null).filter(r => r && r.items.length);
/** What HOME_JS (or DOM_JS) gave, checked and cut to size before a page of ours is told it; null when it gave nothing usable. */
export function homeOf(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.rows)) return null;
  const hero = titleOf(v.hero);
  return {
    profile: str(v.profile, 60),
    profiles: (Array.isArray(v.profiles) ? v.profiles : []).slice(0, 8).map(p => p && /^[A-Z0-9]{10,40}$/.test(String(p.id)) && str(p.name, 60) ? { id: String(p.id), name: str(p.name, 60), kids: !!p.kids, locked: !!p.locked, icon: pic(p.icon), current: !!p.current } : null).filter(Boolean),
    hero: hero ? { ...hero, logo: pic(v.hero.logo), text: str(v.hero.text, 400), notes: (Array.isArray(v.hero.notes) ? v.hero.notes : []).map(n => str(n, 80)).filter(Boolean).slice(0, 2) } : null,
    rows: rowsOf(v.rows),
    more: !!v.more,
  };
}

// Some of Netflix's pages (New & Popular, My List, its search) don't carry their rows as data:
// they are read off the page as drawn. A row is a block with a heading and title cards; a page
// that is one plain grid of cards is one row.
/** Run in Netflix's page once it has drawn: the same shape as HOME_JS gives, or null when there are no title cards yet. */
export const DOM_JS = String.raw`(() => {
  const idOf = (a) => { const h = a.getAttribute('href') || ''; const m = /\/(?:watch|title)\/(\d+)/.exec(h) || /[?&]jbv=(\d+)/.exec(h); return m ? m[1] : ''; };
  const card = (a) => {
    const id = idOf(a); if (!id) return null;
    const img = a.querySelector('img'), label = a.getAttribute('aria-label') || (img && img.getAttribute('alt')) || (a.textContent || '').trim();
    return label ? { id, title: label, kind: 'show', year: 0, seasons: '', rating: '', play: id, at: 0, len: 0, art: (img && (img.currentSrc || img.src)) || '' } : null;
  };
  const cardsIn = (el) => { const seen = new Set(), out = []; for (const a of el.querySelectorAll('a[href*="/watch/"], a[href*="/title/"], a[href*="jbv="]')) { const c = card(a); if (c && !seen.has(c.id)) { seen.add(c.id); out.push(c); } } return out; };
  const rows = [];
  for (const r of document.querySelectorAll('.lolomoRow, [data-uia^="carousel-row-section"], [class*="lolomoRow"]')) {
    const h = r.querySelector('h2, .rowHeader, [class*="row-header"]'), items = cardsIn(r);
    if (items.length) rows.push({ title: h ? (h.textContent || '').trim() : '', cw: false, items });
  }
  if (!rows.length) { const items = cardsIn(document.querySelector('[data-uia="gallery"], [data-uia="search-page"], main') || document); if (items.length) rows.push({ title: '', cw: false, items }); }
  return rows.length ? { profile: '', hero: null, rows, more: false } : null;
})()`;

// One title: Netflix's own description of it (the one its page asks for), seasons and episodes included.
/** `TITLE_JS(id)` → a script for Netflix's page (any of its pages) that gives {id, title, kind, text, rating, art, current, at, len, seasons: [{n, title, episodes: [{id, n, title, text, len, at, art}]}]} or null. */
export const TITLE_JS = (id) => String.raw`(async () => {
  try {
    const v = (await (await fetch('/nq/website/memberapi/release/metadata?movieid=${Number(id) || 0}', { credentials: 'include' })).json()).video;
    if (!v || !v.id) return null;
    const big = (list) => { const a = (list || []).slice().sort((x, y) => (y.w || 0) - (x.w || 0))[0]; return (a && a.url) || ''; };
    const mark = (b) => (b && b.offset > 0 ? b.offset : 0);
    return {
      id: v.id, title: v.title || '', kind: v.type === 'movie' ? 'movie' : 'show', text: v.synopsis || '', rating: v.rating || '', year: v.year || 0, art: big(v.storyart) || big(v.artwork) || big(v.boxart),
      current: v.currentEpisode || v.id, at: mark(v.bookmark), len: v.runtime || 0,
      seasons: (v.seasons || []).map(s => ({ n: s.seq, title: s.title || s.longName || '', episodes: (s.episodes || []).map(e => ({ id: e.id || e.episodeId, n: e.seq, title: e.title || '', text: e.synopsis || '', len: e.runtime || e.displayRuntime || 0, at: mark(e.bookmark), art: big(e.stills) || big(e.thumbs) })) })),
    };
  } catch { return null; }
})()`;
/** What TITLE_JS gave, checked and cut to size; null when it gave nothing usable. */
export function titlePageOf(v) {
  if (!v || typeof v !== 'object' || !/^\d{1,12}$/.test(String(v.id)) || !str(v.title, 200)) return null;
  const num = (x) => (/^\d{1,12}$/.test(String(x)) ? String(x) : '');
  return {
    id: String(v.id), title: str(v.title, 200), kind: v.kind === 'movie' ? 'movie' : 'show', text: str(v.text, 700), rating: str(v.rating, 20), year: int(v.year, 3000), art: pic(v.art),
    current: num(v.current) || String(v.id), at: int(v.at, 1e6), len: int(v.len, 1e6),
    seasons: (Array.isArray(v.seasons) ? v.seasons : []).slice(0, 60).map(s => s && typeof s === 'object' ? { n: int(s.n, 999), title: str(s.title, 80), episodes: (Array.isArray(s.episodes) ? s.episodes : []).slice(0, 400)
      .map(e => (e && num(e.id) ? { id: num(e.id), n: int(e.n, 9999), title: str(e.title, 200), text: str(e.text, 500), len: int(e.len, 1e6), at: int(e.at, 1e6), art: pic(e.art) } : null)).filter(Boolean) } : null).filter(s => s && s.episodes.length),
  };
}
/** What LEARN_JS learnt, checked: a question with a name, things to say with it, and Netflix's own name for it; null otherwise. */
export function askOf(v) {
  try { if (typeof v === 'string') v = JSON.parse(v); } catch { return null; }
  const id = v && v.extensions && v.extensions.persistedQuery && v.extensions.persistedQuery.id;
  if (!v || v.operationName !== 'FetchMoreSections' || !v.variables || typeof v.variables !== 'object' || !/^[0-9a-f-]{20,60}$/i.test(String(id)) || JSON.stringify(v).length > 20000) return null;
  return { operationName: 'FetchMoreSections', variables: v.variables, extensions: { persistedQuery: { id: String(id), version: int(v.extensions.persistedQuery.version, 1e6) } } };
}
