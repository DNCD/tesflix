// Apple TV's pages, read as data. tv.apple.com carries no catalogue in the page itself: the page asks
// Apple's own service for it (/api/uts/v3/canvases/channels/tvs.sbd.4000, Apple TV's own channel, with
// a handful of parameters the page sets: caller, locale, pfm, sf, utscf, utsk, v). The scripts here run
// in the person's hidden tv.apple.com page (lib/appletv.js) and ask the same address the page itself
// asked, with the page's own sign-in, and hand back what it answered. The same parameters ask for:
//   - the channel's next part, with `nextToken` (Apple's page asks it as it is scrolled down),
//   - more of one row, /api/uts/v3/shelves/<shelf id> with the row's own `nextToken` (Apple's "see all" page
//     of a row asks exactly that, seen 2026-12-07),
//   - a room (a collection, as "Sci-Fi" or "Kids & Family"), /api/uts/v3/canvases/rooms/<id>, a page of rows
//     as the channel is (Apple's room pages come drawn by its server; this address answered with the room's
//     rows, 2026-12-07),
//   - a search, /api/uts/v3/search with the words in `searchTerm`.
// Continue Watching is the person's own and the channel answers it empty: Apple's signed-in front page draws
// it, and UPNEXT_JS reads those cards off the page.
//
// The pure readers (homeOf, shelfOf, roomOf, upNextOf) check, filter and cut that down before a page of ours is
// told it. What is kept: shows and films only (`type` Show or Movie, with a tv.apple.com address of a show or a
// film), rooms of Apple TV's own (`type` Room), episodes only in Continue Watching, pictures only from Apple's
// own picture servers (mzstatic.com). Offers to subscribe (`channelUpsell` shelves), brands, trailers and empty
// shelves are dropped. (Verified signed in, 2026-12-07.)

// The address parameters Apple's page sets on its own requests, taken from one of them as they are.
const PARAMS = ['caller', 'locale', 'pfm', 'sf', 'utscf', 'utsk', 'v'];
// Run in tv.apple.com's page: find (or make) an address of Apple's service, the way the page itself asked for it.
// (Opened directly, tv.apple.com's pages come drawn by Apple's server and ask its service nothing at first, so there is no
// request of the page's to take the parameters from: seen 2026-12-07. Apple TV's pages ask for their shelves from inside
// the page as they are scrolled down, so the page is scrolled to its foot, as a person reading on would, and the
// parameters are in that request; lib/appletv.js reads from the search page when the page showing asks nothing. A link
// pressed by a script loads the next page from Apple's server whole, so that is no help.)
// Apple's page asks its service only while it is drawn: in a tab behind another of the person's (until 2026-12-10 the
// person's one Chrome showed one tab at a time) it asks nothing at all, however long it is left (seen 2026-12-08: the cause of the catalogue
// that came back empty after updates). So the parameters it asked with are kept (paramsOf, lib/appletv.js) and handed to
// these scripts (withAsk) for when the page itself has asked nothing; the page's own, when there is one, comes first.
// When nothing can be handed back, what was found is said instead (WHY, read by whyOf): fixed words and numbers only.
const FIND = String.raw`const all = performance.getEntriesByType('resource'), mine = all.filter(e => { try { const u = new URL(String(e.name || '')); return u.protocol === 'https:' && u.hostname === location.hostname && u.pathname.startsWith('/api/uts/v3/'); } catch { return false; } });
    const names = mine.map(e => String(e.name));
    const why = (w, s = 0) => JSON.stringify({ why: w, s, own: names.length, os: names.length ? Number(mine[0].responseStatus) || 0 : 0, n: all.length, hid: document.visibilityState !== 'visible' });
    const kept = typeof globalThis.__tcAsk === 'string' ? globalThis.__tcAsk : '';
    const own = (path) => { const any = names[0]; if (!any && !kept) return ''; const from = any ? new URL(any).searchParams : new URLSearchParams(kept), p = new URLSearchParams(); for (const k of ${JSON.stringify(PARAMS)}) { const v = from.get(k); if (v) p.set(k, v); } return p.has('utsk') ? location.origin + path + '?' + p.toString() : ''; };
    const nudge = () => {
      if (names.length) return;
      const s = document.scrollingElement || document.documentElement;
      s.scrollTop = s.scrollHeight;
      for (const e of document.querySelectorAll('main, [class*="scroll" i], [data-testid*="scroll" i]')) if (e.scrollHeight > e.clientHeight + 50) e.scrollTop = e.scrollHeight;
    };
    const ask = async (url) => { const r = await fetch(url, { credentials: 'include' }); return r.ok ? await r.text() : why('answered', r.status); };`;
const NOT_HERE = `JSON.stringify({ why: 'not on Apple TV' })`, BROKE = `JSON.stringify({ why: 'script failed' })`;
// What a script above can say of a read that gave nothing.
const WHYS = ['not on Apple TV', 'asked nothing', 'no key', 'answered', 'script failed'];
/** What a script said instead of Apple's answer, checked: {why, s (our request's status), own (the page's own requests
 *  to its service seen), os (the first one's status), n (every request the page has made), hid (the page isn't drawn: its
 *  tab is behind another)}; null for anything else. */
export function whyOf(raw) {
  const j = parse(raw);
  if (!j || typeof j !== 'object' || !WHYS.includes(j.why)) return null;
  const n = (x) => (Number.isFinite(Number(x)) && Number(x) >= 0 ? Math.min(99999, Math.round(Number(x))) : 0);
  return { why: j.why, s: n(j.s), own: n(j.own), os: n(j.os), n: n(j.n), hid: j.hid === true };
}
/** Run in tv.apple.com's page: the query its own first request to its service was made with ('' when it has made none). */
export const ASKED_JS = String.raw`(() => { try { const n = performance.getEntriesByType('resource').map(e => String(e.name || '')).find(n => { try { const u = new URL(n); return u.protocol === 'https:' && u.hostname === location.hostname && u.pathname.startsWith('/api/uts/v3/'); } catch { return false; } }); return n ? new URL(n).search : ''; } catch { return ''; } })()`;
// Each kept value: Apple's own short words and keys ("web", "en-US", "143441", "6e30…::::::9318…", "OjAA…~~").
const PARAM_VALUE = /^[A-Za-z0-9:._~-]{1,100}$/;
/** The parameters Apple's page asked its service with (a query, as ASKED_JS gives it), checked and cut to the ones a read
 *  needs (PARAMS) as a query; '' when it isn't one or has no key (`utsk`). */
export function paramsOf(q) {
  if (typeof q !== 'string' || q.length > 2000) return '';
  let from; try { from = new URLSearchParams(q); } catch { return ''; }
  const p = new URLSearchParams();
  for (const k of PARAMS) { const v = from.get(k); if (v && PARAM_VALUE.test(v)) p.set(k, v); }
  return p.has('utsk') ? p.toString() : '';
}
/** A script of the ones here, run with the kept parameters (paramsOf) at hand, for when the page itself has asked nothing. */
export const withAsk = (js, q) => (paramsOf(q) ? `(globalThis.__tcAsk = ${JSON.stringify(paramsOf(q))}, ${js})` : js);

// Apple's own tokens for "more of this": short, of letters, digits and a few marks ("10", "1:0:20").
const TOKEN = /^[A-Za-z0-9:._-]{1,60}$/;
/** Apple's token for the next part of a page or a row, checked; '' when it isn't one. */
export const tokenOf = (t) => (typeof t === 'string' || typeof t === 'number') && TOKEN.test(String(t)) ? String(t) : '';
// Apple's ids for a row (uts.col.…) and for a room.
const SHELF_ID = /^uts\.col\.[A-Za-z0-9._-]{1,100}$/;
const ROOM_ID = /^(edt\.item|uts\.room)\.[A-Za-z0-9._-]{2,100}$/; // (edt.item.<uuid>, or uts.room.<name> for some: both answered, 2026-12-07)
/** Apple's id of a row whose further titles can be asked for, checked; '' otherwise. */
export const shelfIdOf = (id) => (typeof id === 'string' && SHELF_ID.test(id) ? id : '');
/** Apple's id of a room, checked; '' otherwise. */
export const roomIdOf = (id) => (typeof id === 'string' && ROOM_ID.test(id) ? id : '');

/** Run in tv.apple.com's page: Apple TV's channel, as the page's own service answered it (JSON text), or what was found
 *  instead (whyOf: the page hasn't asked its service anything yet, and the reader waits and asks again). `next`: the channel's next part. */
export function canvasJs(next = '') {
  const token = tokenOf(next);
  return String.raw`(async () => {
  try {
    if (location.hostname !== 'tv.apple.com') return ${NOT_HERE};
    ${FIND}
    const url = names.find(n => /\/api\/uts\/v3\/canvases\/channels\/tvs\.sbd\.4000\?/.test(n) && !/[?&]nextToken=/.test(n)) || own('/api/uts/v3/canvases/channels/tvs.sbd.4000');
    if (!url) { nudge(); return why(names.length ? 'no key' : 'asked nothing'); }
    const u = new URL(url); if (${JSON.stringify(token)}) u.searchParams.set('nextToken', ${JSON.stringify(token)});
    return await ask(u.href);
  } catch { return ${BROKE}; }
})()`;
}
/** canvasJs() for the channel's first part. */
export const CANVAS_JS = canvasJs('');

// Run in tv.apple.com's page: one address of Apple's service with the page's parameters (JSON text), or what was found instead.
const askJs = (path, extra = '') => String.raw`(async () => {
  try {
    if (location.hostname !== 'tv.apple.com') return ${NOT_HERE};
    ${FIND}
    const base = own(${JSON.stringify(path)});
    if (!base) { nudge(); return why(names.length ? 'no key' : 'asked nothing'); }
    return await ask(base + ${JSON.stringify(extra)});
  } catch { return ${BROKE}; }
})()`;
/** Run in tv.apple.com's page: the rest of one row (Apple's id for it and its token), as Apple's "see all" page asks it. */
export const SHELF_JS = (id, next) => (shelfIdOf(id) && tokenOf(next) ? askJs(`/api/uts/v3/shelves/${shelfIdOf(id)}`, `&nextToken=${encodeURIComponent(tokenOf(next))}`) : 'null');
/** Run in tv.apple.com's page: a room's rows (Apple's id for it). */
export const ROOM_JS = (id) => (roomIdOf(id) ? askJs(`/api/uts/v3/canvases/rooms/${roomIdOf(id)}`) : 'null');
/** Run in tv.apple.com's page: what Apple TV's own search finds for these words (JSON text), or what was found instead. */
export const SEARCH_JS = (q) => String.raw`(async () => {
  try {
    if (location.hostname !== 'tv.apple.com') return ${NOT_HERE};
    ${FIND}
    const base = own('/api/uts/v3/search');
    if (!base) { nudge(); return why(names.length ? 'no key' : 'asked nothing'); }
    return await ask(base + '&searchTerm=' + encodeURIComponent(${JSON.stringify(String(q || '').slice(0, 120))}));
  } catch { return ${BROKE}; }
})()`;

/** Run in tv.apple.com's signed-in front page: its Continue Watching row as Apple draws it (the first row whose cards link
 *  to episodes), as JSON text: {drawn, cards: [{href, label, pic, frac}]}. `drawn` is false while the page has no rows yet.
 *  (Seen 2026-12-07: each card is an a[data-testid="continue-watching-lockup"] to /us/episode/…, its words in a hidden
 *  span for screen readers, "Bad Monkey, The Floating-Human-Body-Parts Capital of America, S1, E1, 59 min left", and its
 *  picture a srcset on mzstatic. None showed a bar that day; a progress element, where there is one, is read as a fraction.) */
export const UPNEXT_JS = String.raw`(() => {
  try {
    if (location.hostname !== 'tv.apple.com') return null;
    const shelves = [...document.querySelectorAll('[data-testid="shelf-component"]')];
    const shelf = shelves.find(s => s.querySelector('a[href*="/episode/"]'));
    if (!shelf) return JSON.stringify({ drawn: shelves.length > 0, cards: [] });
    const cards = [...shelf.querySelectorAll('a[href*="/episode/"]')].slice(0, 16).map(a => {
      const label = String((a.querySelector('.visually-hidden') || {}).textContent || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      const set = [...a.querySelectorAll('source[type="image/webp"]')].concat([...a.querySelectorAll('img')]).map(e => String(e.getAttribute('srcset') || e.currentSrc || e.getAttribute('src') || '')).find(Boolean) || '';
      const pics = set.split(',').map(s => s.trim().split(/\s+/)).filter(p => p[0]).map(([u, w]) => ({ u, w: parseInt(w, 10) || 0 }));
      const pic = pics.sort((x, y) => Math.abs(x.w - 600) - Math.abs(y.w - 600))[0];
      const bar = a.querySelector('progress, [role="progressbar"]');
      let frac = null;
      if (bar) { const v = Number(bar.getAttribute('value') ?? bar.getAttribute('aria-valuenow')), m = Number(bar.getAttribute('max') ?? bar.getAttribute('aria-valuemax') ?? 1); if (v >= 0 && m > 0) frac = v / m; }
      return { href: a.href, label: label.slice(0, 300), pic: pic ? pic.u : '', frac };
    });
    return JSON.stringify({ drawn: true, cards });
  } catch { return null; }
})()`;

// Control characters read as a space; the invisible joiners Apple writes into some names (between the letters) are taken out.
const shown = (c) => { const n = c.charCodeAt(0); return n < 32 || n === 127 ? ' ' : (n >= 0x200b && n <= 0x200f) || (n >= 0x2028 && n <= 0x202e) || (n >= 0x2060 && n <= 0x206f) || n === 0xfeff ? '' : c; };
const str = (v, max) => (typeof v === 'string' ? Array.from(v.slice(0, max * 4), shown).join('').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const parse = (raw) => { try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; } };

// A show's or a film's own page on tv.apple.com: /<country>/show/<name>/umc.…, /<country>/movie/<name>/umc.….
const TITLE = /^\/[a-z]{2}\/(show|movie)\/(?:[A-Za-z0-9%._~-]{1,160}\/)?umc\.[A-Za-z0-9.]{4,80}$/;
const EPISODE = /^\/[a-z]{2}\/episode\/(?:[A-Za-z0-9%._~-]{1,160}\/)?umc\.[A-Za-z0-9.]{4,80}$/;
const appleUrl = (url) => { let u; try { u = new URL(String(url || '')); } catch { return null; } return u.protocol === 'https:' && u.hostname === 'tv.apple.com' && !u.port && !u.username && !u.password ? u : null; };
/** The path of a show's or a film's page on tv.apple.com (what /api/appletv/open takes), from Apple's address for it; '' for anything else. */
export function linkOf(url, kind) {
  const u = appleUrl(url); if (!u) return '';
  const p = u.pathname.replace(/\/$/, ''), m = TITLE.exec(p);
  return m && (!kind || m[1] === kind) ? p : '';
}
/** The path of an episode's page on tv.apple.com, from Apple's address for it; '' for anything else. */
export function episodeOf(url) {
  const u = appleUrl(url); if (!u) return '';
  const p = u.pathname.replace(/\/$/, '');
  return EPISODE.test(p) ? p : '';
}

// Apple's pictures are a template on its own picture servers: https://is1-ssl.mzstatic.com/image/thumb/<id>/{w}x{h}{c}.{f}.
// Most templates already carry their own crop code after the size (CA.TVA23C01, EST.TVAESD01, sr, bb…): that is kept as
// it is, and the size asked for is the shape the card draws, which that code crops to. A template with `{c}` (the
// featured pictures) is given the crop code asked for ('sr': cropped by Apple's own choice of where).
const PIC_HOST = /(^|\.)mzstatic\.com$/i;
const CROP = /^[A-Za-z0-9._-]{0,24}$/;
const FORMATS = ['jpg', 'png', 'webp'];
const safePic = (s) => { try { const u = new URL(s); return u.protocol === 'https:' && PIC_HOST.test(u.hostname) && !u.port && !u.username && !u.password ? u.href : ''; } catch { return ''; } };
/** One of Apple's pictures at `w`×`h` pixels (`h` left out: in the picture's own proportion), in `format`, with `crop` for a
 *  template that asks for one; '' when it isn't one of Apple's. */
export function picOf(im, w, h, format = 'jpg', crop = '') {
  if (!im || typeof im !== 'object' || typeof im.url !== 'string' || im.url.length > 600) return '';
  const iw = Number(im.width), ih = Number(im.height);
  w = Math.round(Number(w)); h = Number(h) > 0 ? Math.round(Number(h)) : iw > 0 && ih > 0 ? Math.round(w * ih / iw) : Math.round(w * 9 / 16);
  if (!(w > 0 && w <= 4000 && h > 0 && h <= 4000) || !FORMATS.includes(format) || !CROP.test(crop)) return '';
  const filled = im.url.replace(/\{w\}/g, String(w)).replace(/\{h\}/g, String(h)).replace(/\{c\}/g, crop).replace(/\{f\}/g, format);
  return /[{}]/.test(filled) ? '' : safePic(filled);
}
/** A title's name as Apple draws it (its logo), `w` across with its height in proportion and no more than `maxH`. */
export function logoOf(im, w, maxH) {
  const iw = Number(im && im.width), ih = Number(im && im.height);
  if (!(iw > 0 && ih > 0)) return '';
  let h = Math.round(w * ih / iw);
  if (h > maxH) { w = Math.round(w * maxH / h); h = maxH; }
  return picOf(im, w, h, 'png');
}

const ratioOf = (im) => { const w = Number(im && im.width), h = Number(im && im.height); return w > 0 && h > 0 ? w / h : 0; };
// Kinds that are never a card's picture: the title's name drawn as a logo (`contentLogo`), and the see-through art Apple
// lays over its featured pictures (`shelfItemOverlayImage`).
const NOT_A_PICTURE = /logo|overlay/i;
// The picture of an item nearest a shape (width over height), among the kinds Apple gives it; one too far from it isn't taken.
// `first`: the kinds to prefer when two are as near.
function nearest(images, want, first) {
  let best = null, score = Infinity;
  for (const [k, im] of Object.entries(images || {})) {
    const r = ratioOf(im);
    if (!r || NOT_A_PICTURE.test(k) || !im || typeof im.url !== 'string') continue;
    const s = Math.abs(Math.log(r / want)) + (first.includes(k) ? first.indexOf(k) * 0.01 : 0.05);
    if (s < score) { best = im; score = s; }
  }
  return score <= 0.4 ? best : null;
}
// A poster's picture: Apple's own tall picture for the shelf (its crop code makes it a poster), else the 2:3 poster.
const upright = (im) => { const r = ratioOf(im); return r > 0 && r < 1; };
const posterIm = (im) => (upright(im.shelfItemImage) ? im.shelfItemImage : null) || nearest(im, 2 / 3, ['posterArt', 'shelfItemImage']);
// The sizes a card asks for: about twice what it is drawn at on the vehicle's screen.
const POSTER = [366, 549], SHOWCASE = [680, 850], WIDE = [600, 338];

const genreOf = (e) => (Array.isArray(e.genres) && e.genres[0] && typeof e.genres[0] === 'object' ? str(e.genres[0].name, 40) : '');
const kindOf = (e) => (e && e.type === 'Show' ? 'show' : e && e.type === 'Movie' ? 'movie' : '');

/** One of Apple's items as a card of ours, in the row kind it is drawn in ('showcase', 'chart', 'brick', 'lockup', 'wide');
 *  null when it isn't a show or a film of tv.apple.com's with an address and a picture of its own. */
export function cardOf(e, kind = 'lockup') {
  if (!e || typeof e !== 'object') return null;
  const k = kindOf(e);
  if (!k) return null; // (a brand, a channel, an episode, a trailer, an offer: not a card)
  const id = linkOf(e.url, k), title = str(e.title, 200);
  if (!id || !title) return null;
  const im = e.images && typeof e.images === 'object' ? e.images : {};
  const out = { id, title, kind: k, genre: genreOf(e) };
  if (kind === 'showcase') { out.pic = picOf(posterIm(im), ...SHOWCASE, 'webp'); out.note = str(e.longNote, 160); out.type = str(e.localizedType, 30); }
  else if (kind === 'chart') out.pic = picOf(im.posterArt || posterIm(im), ...POSTER, 'webp');
  else if (kind === 'brick') { out.pic = picOf(posterIm(im), ...POSTER, 'webp'); out.logo = logoOf(im.contentLogo, 300, 120); out.note = str(e.note, 60); }
  else if (kind === 'wide') out.pic = picOf(nearest(im, 16 / 9, ['shelfImageBackground', 'transitionImage']), ...WIDE, 'webp', 'sr');
  else out.pic = picOf(posterIm(im), ...POSTER, 'webp');
  return out.pic ? out : null;
}
/** One of Apple's rooms (a collection of its own, as "Sci-Fi") as a tile: {room, title, pic}; null for anything else. */
export function roomTileOf(e) {
  if (!e || typeof e !== 'object' || e.type !== 'Room') return null;
  const room = roomIdOf(e.id), title = str(e.title, 80);
  const u = appleUrl(e.url);
  if (!room || !title || !u || !new RegExp(`^/[a-z]{2}/room/[A-Za-z0-9%._~-]{1,160}/${room.replace(/\./g, '\\.')}$`).test(u.pathname)) return null;
  const im = e.images && typeof e.images === 'object' ? e.images : {};
  const pic = picOf(posterIm(im), ...POSTER, 'webp');
  return pic ? { room, title, pic } : null;
}

/** One title of Apple's featured shelf, for the billboard: its picture (two sizes: one to draw, one small for the page's
 *  backdrop), Apple's art laid over it where there is some, its name as Apple draws it, and Apple's words for it. */
export function featuredOf(e) {
  const k = kindOf(e);
  if (!k) return null; // (the shelf's first item is an offer, a Brand: never shown)
  const id = linkOf(e.url, k), title = str(e.title, 200);
  if (!id || !title) return null;
  const im = e.images && typeof e.images === 'object' ? e.images : {};
  const bgIm = ratioOf(im.shelfImageBackground) >= 1.2 ? im.shelfImageBackground : nearest(im, 16 / 9, ['shelfImageBackground', 'transitionImage']);
  const bg = picOf(bgIm, 2400, 1350, 'jpg', 'sr');
  if (!bg) return null;
  const rating = e.rating && typeof e.rating === 'object' ? str(e.rating.displayName, 12) : '';
  return { id, title, kind: k, bg, bgSmall: picOf(bgIm, 640, 360, 'jpg', 'sr'), over: picOf(im.shelfItemOverlayImage, 726, Math.round(726 / (ratioOf(im.shelfItemOverlayImage) || 1.375)), 'png'),
    logo: logoOf(im.contentLogo, 1100, 330), badge: str(e.badge, 40), type: str(e.localizedType, 30),
    genres: (Array.isArray(e.genres) ? e.genres : []).map(g => (g && typeof g === 'object' ? str(g.name, 30) : '')).filter(Boolean).slice(0, 2),
    rating, line: str(e.explainabilityLine, 120) };
}

// Shelves that are Apple's offers, never shown.
const OFFER = /upsell|offer|subscribe|promo/i;
const titleOfShelf = (s) => str(s.title || (s.header && typeof s.header === 'object' ? s.header.title : '') || '', 120);
// The row kind a shelf is drawn as, from Apple's own `displayType`: its tall showcase, its charts, its upright bricks and
// lockups; a row of rooms; and, for a shelf of another kind, posters, or wide pictures where its titles have no upright one.
function kindOfShelf(s, raws) {
  const t = String(s.displayType || '');
  if (raws.some(e => e && e.type === 'Room')) return 'rooms';
  if (/^epicShowcase$/i.test(t)) return 'showcase';
  if (/^chart$/i.test(t)) return 'chart';
  if (/^brick$/i.test(t)) return 'brick';
  if (/^lockup$/i.test(t)) return 'lockup';
  const up = raws.filter(e => e && e.images && posterIm(e.images)).length;
  return up >= raws.length / 2 ? 'lockup' : 'wide';
}
const MAX_ROWS = 40, MAX_ITEMS = 60;
// One shelf as a row: {title, kind, items, shelf, next}; null when nothing in it is kept.
function rowOf(s) {
  if (!s || typeof s !== 'object' || !Array.isArray(s.items)) return null;
  const type = String(s.displayType || '');
  if (OFFER.test(type) || /^epicStage/i.test(type)) return null;
  const raws = s.items.slice(0, MAX_ITEMS), kind = kindOfShelf(s, raws);
  const items = kind === 'rooms' ? raws.map(roomTileOf).filter(Boolean) : raws.map(e => cardOf(e, kind)).filter(Boolean);
  const title = titleOfShelf(s);
  if (!items.length || !title) return null;
  const row = { title, kind, items };
  const shelf = shelfIdOf(s.id), next = tokenOf(s.nextToken);
  if (shelf && next && kind !== 'rooms') { row.shelf = shelf; row.next = next; } // (more of it can be asked for: SHELF_JS)
  return row;
}

/** What canvasJs(), ROOM_JS or SEARCH_JS gave (JSON text or the parsed object), checked and cut to size:
 *  {featured: [title for the billboard], rows: [{title, kind, items, shelf?, next?} | {kind: 'upnext', title}], next},
 *  or null when it isn't Apple's answer. `next` is Apple's token for the page's next part ('' when there is none). */
export function homeOf(raw) {
  raw = parse(raw);
  const canvas = raw && typeof raw === 'object' && raw.data && typeof raw.data === 'object' ? raw.data.canvas : null;
  if (!canvas || typeof canvas !== 'object' || !Array.isArray(canvas.shelves)) return null;
  const featured = [], rows = [];
  for (const s of canvas.shelves.slice(0, 60)) {
    if (!s || typeof s !== 'object') continue;
    const type = String(s.displayType || '');
    if (/^epicStage/i.test(type)) { // (the featured carousel: the billboard's titles, its offer dropped by featuredOf)
      if (!featured.length && Array.isArray(s.items)) featured.push(...s.items.slice(0, 12).map(featuredOf).filter(Boolean));
      continue;
    }
    if (/^upNext/i.test(type)) { if (!rows.some(r => r.kind === 'upnext')) rows.push({ kind: 'upnext', title: 'Continue Watching' }); continue; } // (its place: the front page's own row goes there)
    const row = rowOf(s);
    if (row) rows.push(row);
    if (rows.length >= MAX_ROWS) break;
  }
  return { featured, rows, next: tokenOf(canvas.nextToken), title: str(canvas.title, 80) };
}
/** Two parts of the same page as one (the second's rows after the first's), cut to the same number of rows. */
export function joinHome(a, b) {
  if (!a) return b; if (!b) return a;
  return { ...a, featured: a.featured.length ? a.featured : b.featured, rows: [...a.rows, ...b.rows.filter(r => r.kind !== 'upnext' || !a.rows.some(x => x.kind === 'upnext'))].slice(0, MAX_ROWS), next: b.next };
}

/** What SHELF_JS gave: the row's next titles, {items, next}, drawn as the row's own kind; null when it isn't Apple's answer. */
export function shelfOf(raw) {
  raw = parse(raw);
  const s = raw && typeof raw === 'object' && raw.data && typeof raw.data === 'object' ? raw.data.shelf : null;
  if (!s || typeof s !== 'object' || !Array.isArray(s.items)) return null;
  const raws = s.items.slice(0, MAX_ITEMS), kind = kindOfShelf(s, raws);
  if (kind === 'rooms') return { kind, items: [], next: '' };
  return { kind, items: raws.map(e => cardOf(e, kind)).filter(Boolean), next: tokenOf(s.nextToken) };
}

/** What ROOM_JS gave, as one grid of posters: {title, items}, every show and film in the room's rows once, in its order;
 *  null when it isn't Apple's answer. */
export function roomOf(raw) {
  raw = parse(raw);
  const canvas = raw && typeof raw === 'object' && raw.data && typeof raw.data === 'object' ? raw.data.canvas : null;
  if (!canvas || typeof canvas !== 'object' || !Array.isArray(canvas.shelves)) return null;
  const items = [], seen = new Set();
  for (const s of canvas.shelves.slice(0, 60)) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.items) || OFFER.test(String(s.displayType || ''))) continue;
    for (const e of s.items.slice(0, MAX_ITEMS)) {
      const c = cardOf(e, 'lockup');
      if (c && !seen.has(c.id)) { seen.add(c.id); items.push(c); }
      if (items.length >= 150) break;
    }
  }
  return { title: str(canvas.title, 80).replace(/ on Apple TV$/, ''), items };
}

/** What UPNEXT_JS gave, checked: {drawn, items: [{id, show, title, code, left, label, pic, frac}]}, at most 12; null when it
 *  isn't its answer. Episodes of tv.apple.com only (`id`, what /api/appletv/open takes), pictures of mzstatic only. */
export function upNextOf(raw) {
  raw = parse(raw);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.cards)) return null;
  const items = [], seen = new Set();
  for (const c of raw.cards.slice(0, 20)) {
    if (!c || typeof c !== 'object') continue;
    const id = episodeOf(c.href);
    if (!id || seen.has(id)) continue;
    const label = str(c.label, 200);
    const m = /^(.*?), (.+), (S\d{1,3}, E\d{1,4})(?:, (.{1,40}))?$/.exec(label);
    const pic = typeof c.pic === 'string' && c.pic.length <= 600 ? safePic(c.pic) : '';
    const frac = typeof c.frac === 'number' && c.frac >= 0 && c.frac <= 1 ? Math.round(c.frac * 1000) / 1000 : null;
    if (!label || !pic) continue;
    seen.add(id);
    items.push({ id, show: m ? m[1] : '', title: m ? m[2] : label, code: m ? m[3] : '', left: m && m[4] ? m[4] : '', label, pic, frac });
    if (items.length >= 12) break;
  }
  return { drawn: !!raw.drawn, items };
}
