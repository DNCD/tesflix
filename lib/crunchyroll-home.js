// Crunchyroll's pages, read as data. Its web app draws each page from its own catalogue on www.crunchyroll.com: Home from
// a feed (/f/v1/home) whose rows are filled one by one (/personalization/v2/personalization), its other pages from its
// browse (/content/v2/discover/browse), and what someone left partway and kept from their history and watchlist
// (/content/v2/discover/<account>/history, …/watchlist). Asking needs the app's own sign-in (a bearer token it renews
// every few minutes), so TAP_JS, put in the page before Crunchyroll's own scripts, notes how the app asks; READ_JS asks
// the same way, from inside the page; the pure reader homeOf() checks, filters and sizes what it gave. (Seen signed in:
// a plain request from the server is stopped by its bot check, so every ask is the page's own.)
//
// What is kept: series and films, and episodes someone left partway or kept (each opening its own episode). Manga,
// games, music videos, news and banners are dropped. Continue Watching is Home's first row, then the watchlist.

// Put in Crunchyroll's page before its own scripts (Page.addScriptToEvaluateOnNewDocument): the sign-in its app sends its
// own catalogue, the language it asks in and the dub it prefers, for READ_JS. Nothing is changed or sent.
export const TAP_JS = String.raw`(() => {
  if (window.__tcCr) return;
  const how = window.__tcCr = { auth: '', locale: '', audio: '' };
  const learn = (u, h) => {
    try {
      const x = new URL(String(u || ''), location.href);
      if (x.origin !== 'https://www.crunchyroll.com') return;
      let a = '';
      if (h && typeof h.forEach === 'function') h.forEach((v, k) => { if (/^authorization$/i.test(k)) a = String(v); });
      else if (h && typeof h === 'object') for (const [k, v] of Object.entries(h)) if (/^authorization$/i.test(k)) a = String(v);
      if (/^Bearer [\w.~+/=-]{20,4000}$/.test(a)) how.auth = a;
      const l = x.searchParams.get('locale');
      if (l && /^[a-z]{2}(-[A-Za-z0-9]{2,3})?$/.test(l)) how.locale = l;
      const d = x.searchParams.get('preferred_audio_language');
      if (d && /^[a-z]{2}(-[A-Za-z0-9]{2,3})?$/.test(d)) how.audio = d;
    } catch {}
  };
  const f = window.fetch;
  if (f) window.fetch = function (...a) { try { const u = (a[0] && a[0].url) || a[0]; learn(u, (a[1] && a[1].headers) || (a[0] && a[0].headers)); } catch {} return f.apply(this, a); };
  const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send, setH = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (m, u, ...rest) { this.__tcU = String(u); this.__tcH = {}; return open.call(this, m, u, ...rest); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (this.__tcH) this.__tcH[k] = v; return setH.call(this, k, v); };
  XMLHttpRequest.prototype.send = function (...a) { learn(this.__tcU, this.__tcH); return send.apply(this, a); };
})()`;

// Run in Crunchyroll's page: {hero, cw, watchlist, rows: [{title, shape, items}]} as a JSON string (titles as {kind, id,
// slug, title, tall, wide}, episodes as {kind, id, slug, title, series, wide, season, num, name, at, dur}), or null when this page isn't one it
// has rows for (a title's own page, search). The account's id is asked for its history and watchlist and stays in the page.
// readAt(path): the rows of its page at `path` ('/discover', '/videos/popular'…), read from any of its pages (its player's
// too, while a film plays there): nothing is asked of the page but its app's sign-in, so nothing is drawn or moved.
export const readAt = (at) => String.raw`(async () => {
  try {
    const path = String(${at == null ? 'location.pathname' : JSON.stringify(String(at).slice(0, 200))}).replace(/^\/[a-z]{2}(-[a-z0-9]{2,3})?(?=\/)/, '');
    const season = (/^\/simulcasts\/seasons\/([a-z0-9-]{1,40})\/?$/.exec(path) || [])[1] || '';
    const page = /^\/(discover\/?)?$/.test(path) ? 'home' : /^\/videos\/new\/?$/.test(path) ? 'new' : /^\/videos\/popular\/?$/.test(path) ? 'popular'
      : /^\/watchlist\/?$/.test(path) ? 'watchlist' : season || /^\/simulcasts?\/?$/.test(path) ? 'simulcast' : '';
    if (!page) return null;
    for (let i = 0; i < 20 && !(window.__tcCr && window.__tcCr.auth); i++) await new Promise(r => setTimeout(r, 250)); // (the app's first ask)
    const how = window.__tcCr || {};
    if (!how.auth) return null;
    const loc = /^[a-z]{2}(-[A-Za-z0-9]{2,3})?$/.test(how.locale || '') ? how.locale : 'en-US';
    // (its sign-in runs out every 5 minutes and its app renews it a moment later, on its next ask: refused with the old one, the new one is waited for, 8 s at most, and asked with once)
    const get = async (p, plain) => {
      for (let k = 0; k < 2; k++) {
        const a = how.auth;
        try {
          const r = await fetch(p + (plain ? '' : (p.includes('?') ? '&' : '?') + 'locale=' + loc), { headers: { authorization: a } });
          if (r.status === 401 && !k) { for (let i = 0; i < 32 && how.auth === a; i++) await new Promise(res => setTimeout(res, 250)); if (how.auth !== a) continue; }
          return r.ok ? await r.json() : null;
        } catch { return null; }
      }
      return null;
    };
    const img = (o, k) => { const l = ((o && o.images) || {})[k]; const x = (Array.isArray(l) ? l.flat() : []).find(x => x && typeof x.source === 'string'); return x ? x.source : ''; };
    const title = (o) => ({ kind: o.type, id: o.id, slug: o.slug_title, title: o.title, tall: img(o, 'poster_tall'), wide: img(o, 'poster_wide') });
    const titles = (l) => (Array.isArray(l) ? l : []).filter(o => o && /^(series|movie_listing)$/.test(o.type)).map(title);
    // (an episode as the series it is of, opening the episode itself; a new episode, listed once for each dub, in the dub the person prefers, else its original)
    const ep = (p, x) => {
      const m = (p && (p.episode_metadata || p.movie_metadata)) || {}, vs = (Array.isArray(m.versions) ? m.versions : []).filter(v => v && v.guid), pick = vs.find(v => v.audio_locale === how.audio) || vs.find(v => v.original);
      return { kind: p.type, id: x && x.dub && pick ? pick.guid : p.id, slug: p.slug_title, title: m.series_title || m.movie_listing_title || p.title, series: m.series_id || '', wide: img(p, 'thumbnail'), season: m.season_number, num: m.episode || m.episode_number, name: p.title,
        at: x ? Number(x.playhead) || 0 : 0, dur: (Number(m.duration_ms) || 0) / 1000, done: !!(x && x.fully_watched) };
    };
    const browse = async (q) => titles(((await get('/content/v2/discover/browse?n=100&type=series,movie_listing&' + q)) || {}).data);
    const acct = async () => { const me = await get('/accounts/v1/me', true); return me && /^[\w-]{1,80}$/.test(String(me.account_id || '')) ? String(me.account_id) : ''; };
    const mine = async (a, what, n) => { const j = a ? await get('/content/v2/discover/' + a + '/' + what + '?n=' + n) : null; return ((j && j.data) || []).filter(x => x && x.panel).map(x => ep(x.panel, x)); };
    if (page === 'new') return JSON.stringify({ rows: [{ title: 'New', shape: 'poster', items: await browse('sort_by=newly_added') }] });
    if (page === 'popular') return JSON.stringify({ rows: [{ title: 'Popular', shape: 'poster', items: await browse('sort_by=popularity') }] });
    if (page === 'watchlist') return JSON.stringify({ rows: [{ title: 'Watchlist', shape: 'wide', items: await mine(await acct(), 'watchlist', 100) }] });
    if (page === 'simulcast') {
      // (the season its address names, and the one before it: its page names the coming season weeks ahead, with only a few titles yet)
      const tags = (((await get('/content/v2/discover/seasonal_tags')) || {}).data || []).filter(t => t && /^[a-z0-9-]{1,40}$/.test(t.id || ''));
      const at = Math.max(0, tags.findIndex(t => t.id === season)), two = season && !tags.some(t => t.id === season) ? [{ id: season }] : tags.slice(at, at + 2);
      if (!two.length) return null;
      return JSON.stringify({ rows: await Promise.all(two.map(async t => ({ title: ((t.localization || {}).title || 'Simulcasts'), shape: 'poster', items: await browse('sort_by=popularity&seasonal_tag=' + t.id) }))) });
    }
    const feed = await get('/f/v1/home');
    if (!feed || !Array.isArray(feed.children)) return null;
    const kids = feed.children.filter(c => c && typeof c === 'object');
    const cards = kids.filter(c => c.type === 'HeroMediaCard').concat(...kids.filter(c => c.type === 'HeroCollection').map(c => (c.children || []).filter(k => k && k.type === 'HeroMediaCard')));
    const heroIds = [...new Set(cards.map(c => String((c.props || {}).contentId || '')).filter(x => /^G[A-Z0-9]{5,19}$/.test(x)))].slice(0, 10);
    const a = await acct();
    const [objs, cw, watchlist, ...rows] = await Promise.all([
      heroIds.length ? get('/content/v2/cms/objects/' + heroIds.join(',')) : null, mine(a, 'history', 50), mine(a, 'watchlist', 50),
      ...kids.map(async (c) => {
        const p = c.props || {}, link = String(p.link || '');
        if (c.type === 'PersonalizedCollection' && /^\/v1\/personalization\?/.test(link)) {
          const q = new URLSearchParams(link.split('?')[1]), vendor = q.get('vendor') || '', id = q.get('collectionId') || '';
          if (!/^[\w-]{1,40}$/.test(vendor) || !id || id.length > 300) return null;
          const j = await get('/personalization/v2/personalization?vendor=' + encodeURIComponent(vendor) + '&collectionId=' + encodeURIComponent(id));
          return { title: p.title || '', shape: 'poster', items: titles(j && j.recommendations) };
        }
        if (c.type === 'RecentEpisodesCollection' && /^\/content\/v2\/discover\/browse\?/.test(link)) {
          const j = await get(link);
          return { title: p.title || '', shape: 'wide', items: ((j && j.data) || []).filter(x => x && x.type === 'episode').map(x => ep(x, { dub: true })) };
        }
        return null;
      })]);
    const kinds = new Map(((objs && objs.data) || []).map(o => [o.id, o]));
    const hero = cards.map(c => { const p = c.props || {}, o = kinds.get(p.contentId) || {}; return { kind: o.type || '', id: p.contentId, slug: o.slug_title, title: p.title, about: p.description, art: p.wideImage, logo: p.logoImage }; });
    return JSON.stringify({ hero, cw, watchlist, rows: rows.filter(Boolean) });
  } catch { return null; }
})()`;
export const READ_JS = readAt();

// Run in Crunchyroll's search page: its series and films for these words ({rows: [{title, shape, items}]}, as READ_JS), or
// null. (The page's own results draw no names, and only blurred pictures until each is scrolled to.)
export const searchJs = (q) => String.raw`(async () => {
  try {
    const Q = ${JSON.stringify(String(q || '').replace(/\s+/g, ' ').trim().slice(0, 80))};
    for (let i = 0; i < 20 && !(window.__tcCr && window.__tcCr.auth); i++) await new Promise(r => setTimeout(r, 250));
    const how = window.__tcCr || {};
    if (!Q || !how.auth) return null;
    const loc = /^[a-z]{2}(-[A-Za-z0-9]{2,3})?$/.test(how.locale || '') ? how.locale : 'en-US';
    const ask = (a) => fetch('/content/v2/discover/search?q=' + encodeURIComponent(Q) + '&n=30&type=series,movie_listing&locale=' + loc, { headers: { authorization: a } });
    const was = how.auth;
    let r = await ask(was);
    if (r.status === 401) { for (let i = 0; i < 32 && how.auth === was; i++) await new Promise(res => setTimeout(res, 250)); if (how.auth !== was) r = await ask(how.auth); } // (its sign-in just renewed: as READ_JS's get)
    if (!r.ok) return null;
    const img = (o, k) => { const l = ((o && o.images) || {})[k]; const x = (Array.isArray(l) ? l.flat() : []).find(x => x && typeof x.source === 'string'); return x ? x.source : ''; };
    const items = [].concat(...(((await r.json()) || {}).data || []).map(g => (g && g.items) || []))
      .filter(o => o && /^(series|movie_listing)$/.test(o.type)).map(o => ({ kind: o.type, id: o.id, slug: o.slug_title, title: o.title, tall: img(o, 'poster_tall'), wide: img(o, 'poster_wide') }));
    return JSON.stringify({ rows: [{ title: 'Results', shape: 'poster', items }] });
  } catch { return null; }
})()`;
/** What searchJs gave, checked: [{id, title, art, tall}], or [] (the page's own results are read instead). */
export const foundOf = (raw) => { const h = homeOf(raw); return h ? h.rows.flatMap(r => r.items.map(t => ({ id: t.id, title: t.title, art: t.art, tall: r.shape === 'poster' }))).slice(0, 60) : []; };

const CTRL = /[\u0000-\u001f\u200b-\u200f\u2066-\u2069]/g;
const str = (v, max) => (typeof v === 'string' ? v.replace(CTRL, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const ID = /^G[A-Z0-9]{5,19}$/, SLUG = /^[a-z0-9][a-z0-9-]*$/;
const PATH = { series: 'series', movie_listing: 'series', episode: 'watch', movie: 'watch' };
const KIND = { series: 'show', movie_listing: 'movie', episode: 'show', movie: 'movie' };
// A title's own page on Crunchyroll: a series' or film's (/series/<id>/<slug>, as its pages link a film too), or an
// episode's player (/watch/<id>/<slug>).
export const linkOf = (kind, id, slug) => {
  if (!PATH[kind] || !ID.test(String(id || ''))) return '';
  const s = String(slug || '');
  return `/${PATH[kind]}/${id}${s.length <= 150 && SLUG.test(s) ? `/${s}` : ''}`;
};
// Crunchyroll's pictures, from its own picture server at any width (as its pages ask for them): a catalogue picture
// (www.crunchyroll.com/imgsrv/display/thumbnail/<size>/catalog/…, or already on imgsrv), or a banner's (/CurationAssets/…).
const PART = /^\/(catalog\/[\w-]{1,40}\/[\w.-]{1,120}|CurationAssets\/[\w%.~()!,'+/-]{1,300}|display\/keyart\/[\w.-]{1,120})$/;
export const pic = (v, w) => {
  try {
    const s = String(v || '');
    const u = s.startsWith('/') && !s.startsWith('//') ? new URL(s, 'https://imgsrv.crunchyroll.com') : new URL(s);
    if (u.protocol !== 'https:' || u.port || u.username) return '';
    let part = '';
    if (u.hostname === 'imgsrv.crunchyroll.com') part = s.startsWith('/') ? u.pathname : (/^\/cdn-cgi\/image\/[^/]{1,200}(\/.*)$/.exec(u.pathname) || [])[1];
    else if (u.hostname === 'www.crunchyroll.com') part = (/^\/imgsrv\/display\/thumbnail\/\d{1,4}x\d{1,4}(\/.*)$/.exec(u.pathname) || [])[1];
    if (!part || !PART.test(part) || part.includes('..') || part.includes('//')) return '';
    return `https://imgsrv.crunchyroll.com/cdn-cgi/image/fit=contain%2Cformat=auto%2Cquality=85%2Cwidth=${Math.round(w)}${part}`;
  } catch { return ''; }
};

// Which episode a tile is: "S1 E3 · Its Name" (a film, or an episode named as its series, has no line of its own).
const subOf = (t, series) => {
  const s = Number(t.season), n = /^[\w.]{1,8}$/.test(String(t.num == null ? '' : t.num)) ? String(t.num) : '', name = str(t.name, 120);
  const which = [Number.isInteger(s) && s > 0 && s < 1000 ? 'S' + s : '', n ? 'E' + n : ''].filter(Boolean).join(' ');
  return [which, name && name !== series ? name : ''].filter(Boolean).join(' · ');
};

/** What READ_JS gave (a JSON string or the parsed object), checked and cut to size:
 *  {hero: [{id, title, about, art, logo}], rows: [{title, shape, items: [{id, title, kind, art}]}]}, or null. An episode
 *  also says which it is (sub: "S1 E3 · its name") and, left partway, how far (at, len: seconds). Continue
 *  Watching (unfinished episodes, latest first, one a series) is the first row, then the watchlist, then the page's own. */
export function homeOf(raw) {
  try { if (typeof raw === 'string') raw = JSON.parse(raw); } catch { return null; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rows)) return null;
  const list = (v) => (Array.isArray(v) ? v : []).slice(0, 300).filter(t => t && typeof t === 'object');
  const hero = [];
  for (const h of list(raw.hero)) {
    const id = linkOf(h.kind, h.id, h.slug), title = str(h.title, 200), art = pic(h.art, 1920);
    if (hero.length < 8 && id && title && art && !hero.some(x => x.id === id)) hero.push({ id, title, about: str(h.about, 400), art, logo: pic(h.logo, 600) });
  }
  // A row of titles: each once, with a picture of the row's shape. A row of episodes: each series once, its latest.
  const rowOf = (title, shape, items, eps) => {
    const seen = new Set();
    return { title: str(title, 120), shape, items: list(items).map(t => {
      const id = linkOf(t.kind, t.id, t.slug), name = str(t.title, 200), art = pic(shape === 'poster' ? t.tall : t.wide, shape === 'poster' ? 400 : 800);
      const key = eps && ID.test(String(t.series || '')) ? t.series : id;
      if (!(id && name && art && !seen.has(key) && seen.add(key))) return null;
      const out = { id, title: name, kind: KIND[t.kind], art };
      if (eps) {
        const sub = subOf(t, name);
        if (sub) out.sub = sub;
        if (t.at > 0 && t.dur > 0 && t.at < t.dur) { out.at = Math.round(t.at); out.len = Math.round(t.dur); }
      }
      return out;
    }).filter(Boolean) };
  };
  const left = list(raw.cw).filter(t => !t.done && !(t.dur > 0 && t.at >= t.dur - 30)); // (watched to its credits: not partway)
  const rows = [rowOf('Continue Watching', 'wide', left, true), rowOf('Watchlist', 'wide', raw.watchlist, true),
    ...raw.rows.slice(0, 60).map(r => (r && typeof r === 'object' ? rowOf(r.title, r.shape === 'wide' ? 'wide' : 'poster', r.items, r.shape === 'wide') : null))];
  return { hero, rows: rows.filter(r => r && r.title && r.items.length) };
}
