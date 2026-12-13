// Amazon Prime Video's pages, read as data. Each of its catalogue pages (Home, Movies, TV, a search) carries what it is
// about to draw in one <script id="dv-web-page-hydration-data">: a list of containers (rows), each with a kind, a name and
// its titles, and the address of the page's next rows (`pagination.url`, which the page itself asks for as it is scrolled).
// The scripts here run in the person's hidden Prime Video page (lib/primeplay.js) and hand back only the parts of each
// title that are drawn; the pure readers below (pageOf, gridOf, gridMoreOf) check, filter and cut that down before a page
// of ours is told it. What the page itself asks for is asked the same way, from inside it, with its own sign-in:
//   - the next rows of Home, Movies or TV: `pagination.url` (a GET of /storefront?…, /movie?… or /tv?…, answered with the
//     next containers and the address of the part after, seen 2026-12-07),
//   - a row's own page ("See more"): its `seeMore.link.url` (/browse?…), answered with one Grid of its titles; the rest of
//     the grid is a POST of /api/paginateCollection with the grid's own paging values, as Prime Video's page asks it.
//
// The one rule that matters: only ever show or play what is included with the membership, never a rental, a purchase or
// a paid channel. A title is included when its entity says entitlementCues.entitlementType === 'Entitled' and it carries a
// playbackAction (verified against the live site, 2026-12-07: 'Entitled' always has a playbackAction and means "Included
// with Prime"; 'Unentitled' means "Rent or buy" and never has one). Everything else is dropped, and no offer or price is
// ever read out of the page.

// Run in Prime Video's page (inside each script below): the parts of a container and of a title that are drawn, and
// nothing else of the page (its account menus, offers and prices stay where they are). `same` keeps an address only if it
// is one of this site's own. (lib/prime-live.js builds its own reads of the live pages on these.)
export const TRIM = String.raw`
  const pic = (im, k) => (im && im[k] && typeof im[k].url === 'string') ? { url: im[k].url } : undefined;
  const msg = (m) => (m && typeof m.message === 'string' ? { message: m.message } : undefined);
  const ent = (e) => {
    if (!e || typeof e !== 'object') return null;
    const c = e.entitlementCues || {}, p = e.playbackAction, im = e.images || {}, g = e.categorizedGenres;
    return { title: e.title, displayTitle: e.displayTitle, titleID: e.titleID, entityType: e.entityType, releaseYear: e.releaseYear, runtime: e.runtime,
      maturityRatingBadge: e.maturityRatingBadge ? { displayText: e.maturityRatingBadge.displayText } : undefined,
      entitlementCues: { entitlementType: c.entitlementType, titleMetadataBadge: msg(c.titleMetadataBadge), highValueMessage: msg(c.highValueMessage) },
      playbackAction: p ? {} : undefined,
      progress: e.progress ? { percentage: e.progress.percentage } : undefined,
      categorizedGenres: g ? { primaryGenre: g.primaryGenre, secondaryGenres: g.secondaryGenres } : undefined,
      images: { hero: pic(im, 'hero'), cover: pic(im, 'cover'), poster2x3: pic(im, 'poster2x3'), titleLogo: pic(im, 'titleLogo') } };
  };
  const box = (c) => ({ containerType: c.containerType, title: c.title, text: c.text, isContinueWatching: !!c.isContinueWatching,
    seeMore: c.seeMore && c.seeMore.link && typeof c.seeMore.link.url === 'string' ? { link: { url: c.seeMore.link.url } } : undefined,
    entities: (Array.isArray(c.entities) ? c.entities : []).slice(0, 80).map(ent).filter(Boolean) });
  const find = (o, d) => { if (!o || typeof o !== 'object' || d > 6) return null; if (Array.isArray(o.containers)) return o; for (const v of Object.values(o)) { const f = find(v, d + 1); if (f) return f; } return null; };
  const same = (u) => { try { const x = new URL(String(u || ''), location.origin); return x.origin === location.origin ? x.pathname + x.search : ''; } catch { return ''; } };
  const rows = (b) => JSON.stringify({ containers: b.containers.slice(0, 60).map(box), next: same(b.pagination && b.pagination.url) });
  const ask = async (u, init) => { const r = await fetch(u, { credentials: 'include', ...init, headers: { accept: 'application/json', ...((init || {}).headers || {}) } }); return r.ok ? r.json() : null; };`;

/** Run in Prime Video's page: its own containers and the address of its next rows, as JSON text; null while the page
 *  carries none yet (the reader waits and asks again). */
export const HOME_JS = String.raw`(() => {
  try {
    ${TRIM}
    const el = document.getElementById('dv-web-page-hydration-data');
    if (!el) return null;
    const b = find(JSON.parse(el.textContent || 'null'), 0);
    if (!b || !b.containers.length) return null;
    return rows(b);
  } catch { return null; }
})()`;

// A Prime Video address of its own pages, kept only as a plain relative path on the site (never another site's).
const PATH = /^\/(?![/\\])[A-Za-z0-9/_.~-]{0,60}(\?[^\s"'<>\\`#]{0,12000})?$/;
/** A Prime Video address of the site's own (a next page of rows, a row's own page), checked; '' when it isn't one. */
export const pathOf = (u) => (typeof u === 'string' && PATH.test(u) ? u : '');

/** Run in Prime Video's page: the next rows at this address (pathOf), as the page itself asks for them, as JSON text. */
export const moreJs = (u) => (pathOf(u) ? String.raw`(async () => {
  try {
    ${TRIM}
    if (location.hostname !== 'www.primevideo.com') return null;
    const j = await ask(same(${JSON.stringify(pathOf(u))}));
    const b = j && find(j, 0);
    return b ? rows(b) : null;
  } catch { return null; }
})()` : 'null');

/** Run in Prime Video's page: a row's own page (its See more address), as JSON text: {title, entities, next}, `next` being
 *  the grid's own paging values for the rest of it (or null when the grid is whole). */
export const gridJs = (u) => (pathOf(u) ? String.raw`(async () => {
  try {
    ${TRIM}
    if (location.hostname !== 'www.primevideo.com') return null;
    const j = await ask(same(${JSON.stringify(pathOf(u))}));
    const b = j && find(j, 0);
    if (!b) return null;
    const g = b.containers.find(c => c && c.containerType === 'Grid') || b.containers.find(c => c && Array.isArray(c.entities) && c.entities.length);
    if (!g) return null;
    const sp = b.swiftPageParameters || {}, sw = b.swiftParameters || {};
    const next = g.paginationServiceToken ? { pageType: sp.pageType, pageId: sp.pageId, target: g.paginationTargetId, token: g.paginationServiceToken, start: g.paginationStartIndex,
      decorationScheme: sw.decorationScheme, featureScheme: sw.featureScheme, widgetScheme: sw.widgetScheme, variant: sw.variant, dynamicFeatures: sw.dynamicFeatures, jic: g.journeyIngressContext || b.journeyIngressContext } : null;
    return JSON.stringify({ title: g.title || g.text || (b.pageMetadata || {}).title || '', entities: box(g).entities, next });
  } catch { return null; }
})()` : 'null');

/** Run in Prime Video's page: the next titles of a row's own page, asked as Prime Video's page asks them (its paging values,
 *  checked by gridNextOf), as JSON text: {entities, next}. */
export const gridMoreJs = (n) => { n = gridNextOf(n); return n ? String.raw`(async () => {
  try {
    ${TRIM}
    if (location.hostname !== 'www.primevideo.com') return null;
    const n = ${JSON.stringify(n)};
    const p = new URLSearchParams();
    p.set('pageType', n.pageType); p.set('pageId', n.pageId); p.set('collectionType', 'Container'); p.set('paginationTargetId', n.target); p.set('serviceToken', n.token); p.set('startIndex', String(n.start));
    p.set('actionScheme', 'default'); p.set('payloadScheme', 'default');
    for (const k of ['decorationScheme', 'featureScheme']) if (n[k]) p.set(k, n[k]);
    for (const f of n.dynamicFeatures) p.append('dynamicFeatures', f);
    for (const k of ['widgetScheme', 'variant']) if (n[k]) p.set(k, n[k]);
    if (n.jic) p.set('journeyIngressContext', n.jic);
    const a = await ask('/api/paginateCollection', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-requested-with': 'XMLHttpRequest' }, body: p.toString() });
    if (!a) return null;
    const pg = a.pagination || {};
    const more = a.hasMoreItems && pg.serviceToken && pg.startIndex != null ? { ...n, token: pg.serviceToken, start: pg.startIndex } : null;
    return JSON.stringify({ entities: box({ entities: a.entities }).entities, next: more });
  } catch { return null; }
})()` : 'null'; };

const CTRL = /[\u0000-\u001f]/g;
const str = (v, max) => (typeof v === 'string' ? v.replace(CTRL, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const TOKENISH = /^[A-Za-z0-9+/=_%.:|~-]{1,8000}$/;
const word = (v, max = 80) => (typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(v) ? v.slice(0, max) : '');
/** A grid's paging values (gridJs's `next`), checked: every one a short plain word or a token of Prime Video's; null when
 *  any is missing or odd. */
export function gridNextOf(n) {
  if (!n || typeof n !== 'object') return null;
  const start = Number(n.start);
  const out = { pageType: word(n.pageType), pageId: word(n.pageId), target: typeof n.target === 'string' && TOKENISH.test(n.target) ? n.target : '', token: typeof n.token === 'string' && TOKENISH.test(n.token) ? n.token : '',
    start: Number.isInteger(start) && start >= 0 && start < 10000 ? start : -1,
    decorationScheme: word(n.decorationScheme), featureScheme: word(n.featureScheme), widgetScheme: word(n.widgetScheme), variant: word(n.variant),
    dynamicFeatures: (Array.isArray(n.dynamicFeatures) ? n.dynamicFeatures : []).map(f => word(f, 60)).filter(Boolean).slice(0, 40),
    jic: typeof n.jic === 'string' && TOKENISH.test(n.jic) && n.jic.length <= 400 ? n.jic : '' };
  return out.pageType && out.pageId && out.target && out.token && out.start >= 0 ? out : null;
}

// Prime Video's own title id (e.g. "B0GJ2T2CJL").
const TITLEID = /^[A-Za-z0-9]{6,20}$/;
// Prime Video's pictures come from Amazon's own picture servers, and from nowhere else.
export const pic = (v) => {
  try { const u = new URL(String(v)); return u.protocol === 'https:' && /^(images-na\.ssl-images-amazon\.com|images-[a-z0-9-]+\.ssl-images-amazon\.com|m\.media-amazon\.com|[a-z0-9-]+\.media-amazon\.com)$/i.test(u.hostname) ? u.href.slice(0, 1200) : ''; }
  catch { return ''; }
};
/** One of Amazon's pictures, clean and at so many pixels across. Its picture servers take the size (and any cut or overlay)
 *  in the name, after the first "._": Prime Video's row pictures come with its logo and a corner shade laid on there, so
 *  the name is cut at the first "._" for the picture alone, and the size put back: <name>._SX<w>_.<ending>. */
export function picOf(u, w) {
  u = pic(u);
  if (!u) return '';
  const end = (/\.(jpe?g|png)$/i.exec(u) || [, 'jpg'])[1].toLowerCase();
  const i = u.indexOf('._');
  const base = i > 0 ? u.slice(0, i) : u.replace(/\.(jpe?g|png)$/i, '');
  return `${base}._SX${w}_.${end}`;
}
/** A title's name as a picture (its logo), asked for as a PNG: without "FMpng" it comes back as a JPEG on black. */
export function logoOf(u) {
  u = pic(u);
  if (!u) return '';
  const i = u.indexOf('._');
  return `${i > 0 ? u.slice(0, i) : u.replace(/\.(jpe?g|png)$/i, '')}._SX900_FMpng_.png`;
}
/** Prime Video's badges come in capitals ("NEW SEASON"): written as a sentence ("New season"). */
export const sentence = (s) => { s = str(s, 40); if (!s) return ''; const l = s.toLowerCase(); return l[0].toUpperCase() + l.slice(1); };
/** A running time as Prime Video writes it ("1 h 47 min", "58 min") in minutes; 0 when there is none. */
export const minutes = (r) => { const m = /^\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*min)?\s*$/.exec(String(r || '')); return m ? Number(m[1] || 0) * 60 + Number(m[2] || 0) : 0; };
/** What a title's full name adds to its name, as "Season 3" in "Reacher - Season 3"; '' when nothing. */
export const partOf = (title, name) => { const t = str(title, 200), d = str(name, 200); return d && t.length > d.length && t.startsWith(d) ? t.slice(d.length).replace(/^[\s:,–—-]+/, '').slice(0, 60) : ''; };

/** Included with the membership: 'Entitled' with something to play, a title id of Prime Video's, and a film or a show. */
export const included = (e) => !!e && typeof e === 'object' && (e.entitlementCues || {}).entitlementType === 'Entitled' && !!e.playbackAction
  && TITLEID.test(String(e.titleID || '')) && (e.entityType === 'Movie' || e.entityType === 'TV Show');

/** Each title's genres (up to two), by Prime Video's title id, from every row that gives them (the featured titles carry
 *  none of their own; of the rows only Top 10 and the poster rows do, seen 2026-12-08). A show's are also kept by its name
 *  (showKey), since a season is featured while a row often carries another season of it, with an id of its own. */
export function genresOf(containers) {
  const out = new Map();
  for (const c of Array.isArray(containers) ? containers : []) for (const e of (c && Array.isArray(c.entities) ? c.entities : [])) {
    const g = e && e.categorizedGenres;
    if (!g || out.has(e.titleID)) continue;
    const list = [g.primaryGenre, ...(Array.isArray(g.secondaryGenres) ? g.secondaryGenres : [])].map(x => str(x, 30)).filter(Boolean);
    if (!list.length) continue;
    const two = [...new Set(list)].slice(0, 2);
    out.set(String(e.titleID), two);
    const show = e.entityType === 'TV Show' && showKey(e.displayTitle);
    if (show && !out.has(show)) out.set(show, two);
  }
  return out;
}
/** The key a show's genres are kept under by its name ('' for none). */
export const showKey = (name) => { const n = str(name, 200).toLowerCase(); return n ? `show:${n}` : ''; };
/** A featured title's genres from `genres` (genresOf): its own, else for a show those of another season of it; null when neither is known. */
export const genresFor = (genres, f) => (genres && (genres.get(f.id) || (f.kind === 'TV Show' && showKey(f.name) && genres.get(showKey(f.name))))) || null;

/** The shape a row is drawn in, from its kind of container: Continue watching ('cw', any container that says it is),
 *  Top 10 ('chart'), upright posters ('poster'), wide pictures ('wide'); '' for what is left out (live channels, links,
 *  the featured titles, which are the billboard). A Grid (a search's, a See more page's) is wide. */
export const kindOf = (c) => (!c || typeof c !== 'object') ? '' : c.isContinueWatching ? 'cw'
  : { Charts: 'chart', SuperCarousel: 'poster', StandardCarousel: 'wide', Grid: 'wide' }[c.containerType] || '';

const WIDTH = { wide: 640, chart: 640, cw: 640, poster: 480 };
/** One title as a card of ours, in the shape of its row; null when it isn't included (or is malformed). */
export function itemOf(e, kind = 'wide') {
  if (!included(e)) return null;
  const title = str(e.title, 200);
  if (!title) return null;
  const ec = e.entitlementCues || {}, im = e.images || {}, at = (k) => (im[k] || {}).url || '';
  const name = str(e.displayTitle, 200) || title;
  const up = kind === 'poster';
  const out = { id: String(e.titleID), name, kind: e.entityType, pic: up ? picOf(at('poster2x3') || at('cover'), WIDTH.poster) : picOf(at('cover') || at('hero'), WIDTH[kind] || 640), badge: sentence((ec.titleMetadataBadge || {}).message) };
  const part = partOf(title, name);
  if (part) out.part = part;
  if (kind === 'cw') {
    // Continue watching: how far along (Prime Video's own percentage), and a film's minutes left.
    const pct = Number((e.progress || {}).percentage);
    if (pct > 0 && pct < 100) out.pct = Math.round(pct * 10) / 10;
    const run = e.entityType === 'Movie' ? minutes(e.runtime) : 0;
    if (run && out.pct) out.left = Math.max(1, Math.round(run * (1 - out.pct / 100)));
  }
  return out;
}

/** The featured titles (the billboard's): only those included, and only films and shows (not live events), each with what
 *  its billboard line shows. `genres`: genresOf the page. */
export function featuredOf(containers, genres = genresOf(containers)) {
  const hero = (Array.isArray(containers) ? containers : []).find(c => c && c.containerType === 'StandardHero');
  const out = [], seen = new Set();
  for (const e of (hero && Array.isArray(hero.entities) ? hero.entities : []).slice(0, 20)) {
    if (!included(e) || seen.has(e.titleID)) continue;
    const im = e.images || {}, ec = e.entitlementCues || {};
    const big = picOf((im.hero || {}).url, 2400);
    if (!big) continue;
    seen.add(e.titleID);
    const year = Number(e.releaseYear), id = String(e.titleID), name = str(e.displayTitle, 200) || str(e.title, 200);
    out.push({ id, name, kind: e.entityType, year: year > 1900 && year < 2100 ? year : 0,
      runtime: e.entityType === 'Movie' ? str(e.runtime, 20) : '', genres: genresFor(genres, { id, name, kind: e.entityType }) || [], rating: str((e.maturityRatingBadge || {}).displayText, 12),
      badge: sentence((ec.titleMetadataBadge || {}).message), line: str((ec.highValueMessage || {}).message, 80),
      hero: big, small: picOf((im.hero || {}).url, 640), logo: logoOf((im.titleLogo || {}).url) });
  }
  return out;
}

const MAX_ROW = 60;
/** The rows of one answer, each named (from `title`, or `text` where Prime Video leaves the title empty), in its shape,
 *  with only included titles; rows left empty and rows already given (`seen`, their names) are dropped. `more`: the
 *  row's own page (See more), where it has one. */
export function rowsOf(containers, seen = new Set()) {
  const out = [];
  for (const c of (Array.isArray(containers) ? containers : []).slice(0, 60)) {
    const kind = kindOf(c);
    if (!kind) continue;
    const title = str(c.title, 120) || str(c.text, 120);
    const key = title.toLowerCase();
    if (!title || seen.has(key)) continue;
    const ids = new Set(), items = [];
    (Array.isArray(c.entities) ? c.entities : []).forEach((e, i) => {
      const it = itemOf(e, kind);
      if (!it || ids.has(it.id) || items.length >= MAX_ROW) return;
      ids.add(it.id);
      if (kind === 'chart') it.rank = i + 1; // (its place in Prime Video's own list, whatever was left out of it)
      items.push(it);
    });
    if (!items.length) continue;
    seen.add(key);
    out.push({ title, kind, items, more: kind === 'wide' || kind === 'poster' ? pathOf(((c.seeMore || {}).link || {}).url || '') : '' });
  }
  return out;
}

/** What HOME_JS or moreJs gave (a JSON string or the object), checked and filtered: {featured, rows, next}, Continue
 *  watching first of the rows; null when there is nothing usable. `seen`: the names of rows already given for this page. */
export function pageOf(raw, seen = new Set()) {
  try { if (typeof raw === 'string') raw = JSON.parse(raw); } catch { return null; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.containers)) return null;
  const rows = rowsOf(raw.containers, seen);
  const cw = rows.findIndex(r => r.kind === 'cw');
  if (cw > 0) rows.unshift(...rows.splice(cw, 1));
  return { featured: featuredOf(raw.containers), rows, next: pathOf(raw.next) };
}

const GRID_MAX = 400;
/** A row's own page as gridJs gave it: {title, kind, items, next}; null when there is nothing usable. Its kind is the
 *  shape most of its titles have a picture for (wide, or upright posters). */
export function gridOf(raw) {
  try { if (typeof raw === 'string') raw = JSON.parse(raw); } catch { return null; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.entities)) return null;
  const ents = raw.entities.filter(included);
  const up = ents.filter(e => (e.images || {}).poster2x3 && !(e.images || {}).cover).length > ents.length / 2;
  const { items } = gridMoreOf({ entities: raw.entities }, new Set(), up ? 'poster' : 'wide');
  return { title: str(raw.title, 120), kind: up ? 'poster' : 'wide', items, next: gridNextOf(raw.next) };
}
/** The next titles of a row's own page as gridMoreJs gave them: {items, next}, leaving out titles already given (`had`,
 *  their ids: Prime Video's next part can repeat some). */
export function gridMoreOf(raw, had = new Set(), kind = 'wide') {
  try { if (typeof raw === 'string') raw = JSON.parse(raw); } catch { return { items: [], next: null }; }
  const items = [];
  for (const e of (raw && Array.isArray(raw.entities) ? raw.entities : []).slice(0, 200)) {
    const it = itemOf(e, kind);
    if (!it || had.has(it.id) || had.size >= GRID_MAX) continue;
    had.add(it.id);
    items.push(it);
  }
  return { items, next: gridNextOf(raw && raw.next) };
}
