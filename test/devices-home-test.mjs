// Every service's home screen drawn at a phone's size (390×844 at 3×, touch, an iPhone's Safari name), a computer's
// (1440×900) and the vehicle's (1280×800, touch, the vehicle browser's name: public/util.js teslaBrowser; 1280×800 is
// where the billboard's words met the service's name, 2026-12-12), in a real Chrome with no window, and measured in the
// page. A stand-in serves public/ as it is and answers each service with an invented catalogue: seven featured titles (a
// tall logo under a badge, a very wide logo, a long list of genres), Continue Watching with its bars, rows of posters;
// every picture is drawn here (no address outside this test is asked for).
// Checked at each size: nothing wider than the screen; no words over other words (the header, the billboard's words, the
// service's name over them); the billboard's parts not under the header or the bar, and the last row clear of the bar at
// the page's end; the pager inside the screen; no SD marker on any page; no script errors. On the phone also: the
// billboard's one line on one line with no dot starting it, its logo inside its 60×260 box, Play and the pager side by
// side, 44 px targets and 15 px words (the bar's names aside). Then the bar and the header: the page's name, search opened
// in the header and cancelled; Watch's and Music's sheet (opens, lists, marks this page's app, closes by its tab, the dim
// area, Escape and a drag down); pins held on and off (0 to 3, the fourth refused), the fan inside the screen with the
// widest mark fitting; the same holds on the vehicle's dock. And each service's sign-in says "Plays in standard
// definition." where it plays in SD only (services.js `sd`), and nowhere else.
// No Chrome on this machine: one line says so and the test passes.
// Usage: node test/devices-home-test.mjs   (part of npm test)
//   DEVICES_SHOTS=<folder>: a picture of every page at every size. DEVICES_CHROME=<path>: the Chrome to use.
//   DEVICES_PUBLIC=<folder>: serve another copy of public/ (pictures of the app as it was, to compare).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { DESK, PHONE, VEHICLE, findChrome, openTab, startChrome, wait } from './headless-chrome.mjs';

const t0 = Date.now();
const PUBLIC = process.env.DEVICES_PUBLIC || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SHOTS = process.env.DEVICES_SHOTS || '';
const ONLY = process.env.DEVICES_ONLY ? process.env.DEVICES_ONLY.split(',') : null; // (some pages only, while working on them; the chrome and sign-in checks are left out)
const CHROME = findChrome();
if (!CHROME) { console.log('devices (home screens): skipped, no Chrome on this machine (DEVICES_CHROME names one)'); process.exit(0); }

let failed = 0, passed = 0;
const ok = (cond, what) => { if (!cond || process.env.DEVICES_VERBOSE) console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (cond) passed++; else failed++; };
const none = (list, what) => ok(!list.length, `${what}${list.length ? ` (${[...new Set(list)].slice(0, 4).join('; ')})` : ''}`);

// ---- Pictures, drawn here ---------------------------------------------------------------------------------------------
const PAL = [['#0f2a3f', '#2f7a8a', '#f2c14e'], ['#2b0f2f', '#8c2f5a', '#ffb4a2'], ['#10261b', '#3b7d4f', '#e9f5db'], ['#1b1b3a', '#4b3f8c', '#ffcf56'], ['#3a1c0f', '#b5562b', '#ffe0b5'], ['#0d3b66', '#5fa8d3', '#faf0ca'], ['#2d1e2f', '#6b4e71', '#f7c59f']];
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function scene(n, w, h) {
  const P = PAL[n % PAL.length];
  return svg(w, h, `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${P[1]}"/><stop offset="1" stop-color="${P[0]}"/></linearGradient></defs>
    <rect width="${w}" height="${h}" fill="url(#g)"/><circle cx="${w * (.3 + (n % 3) * .2)}" cy="${h * .45}" r="${h * .16}" fill="${P[2]}"/>
    <path d="M0 ${h * .72}q${w * .25} -${h * .12} ${w * .5} 0t${w * .5} 0V${h}H0z" fill="${P[0]}" opacity=".8"/>`);
}
const word = (text, w, h, size, extra = '') => `<text x="${w / 2}" y="${h * .78}" text-anchor="middle" font-family="Georgia, serif" font-size="${size}" fill="#fff" textLength="${w * .96}" lengthAdjust="spacingAndGlyphs"${extra}>${xml(text)}</text>`;
const LOGO_SHAPES = { tall: [300, 420], wide: [2000, 170], plain: [600, 200] };
function logoSvg(kind, text) {
  const [w, h] = LOGO_SHAPES[kind] || LOGO_SHAPES.plain;
  if (kind === 'tall') return svg(w, h, text.split(' ').slice(0, 3).map((t, i) => `<text x="${w / 2}" y="${120 + i * 130}" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="120" fill="#fff" textLength="${w * .94}" lengthAdjust="spacingAndGlyphs">${xml(t.toUpperCase())}</text>`).join(''));
  return svg(w, h, word(text.toUpperCase(), w, h, h * .8));
}
function poster(n, title, w = 400, h = 600) {
  const P = PAL[n % PAL.length];
  return svg(w, h, `<rect width="${w}" height="${h}" fill="${P[0]}"/><circle cx="${w / 2}" cy="${h * .4}" r="${w * .3}" fill="${P[1]}"/><text x="${w / 2}" y="${h * .85}" text-anchor="middle" font-family="Arial, sans-serif" font-weight="800" font-size="${w * .11}" fill="#fff">${xml(title.slice(0, 14))}</text>`);
}
// /art/<kind>-<n>[-<words>].svg (a query, as the app's image sizes add, is ignored)
function art(name) {
  const m = /^(bg|wide|poster|tall|square|logo-tall|logo-wide|logo-plain)-(\d+)(?:-(.*))?$/.exec(name);
  if (!m) return null;
  const n = Number(m[2]), words = decodeURIComponent(m[3] || `Title ${n}`).replace(/_/g, ' ');
  if (m[1] === 'bg') return scene(n, 1600, 900);
  if (m[1] === 'wide') return svg(640, 360, scene(n, 640, 360).replace(/^<svg[^>]*>|<\/svg>$/g, '') + `<text x="24" y="330" font-family="Arial" font-weight="800" font-size="40" fill="#fff">${xml(words.slice(0, 18))}</text>`);
  if (m[1] === 'poster') return poster(n, words);
  if (m[1] === 'tall') return poster(n, words, 480, 600);
  if (m[1] === 'square') return poster(n, words, 400, 400);
  return logoSvg(m[1].slice(5), words);
}
const A = (kind, n, words = '') => `/art/${kind}-${n}${words ? `-${encodeURIComponent(words.replace(/ /g, '_'))}` : ''}.svg`;

// ---- The catalogues: invented titles ----------------------------------------------------------------------------------
const TITLES = ['Low Tide Hotel', 'The Cartographers of Everywhere', 'Hum', 'Brightwater', 'Night Shift at Orbit 9', 'The Long Rally', 'Paper Kites'];
const LONG_GENRES = ['Adventure', 'Documentary', 'Travel', 'History', 'Nature', 'Family'];
// Seven featured titles: the first has a badge, a tall logo and a line; the second a very wide logo, a badge and a long list of genres.
const FEAT = TITLES.map((t, i) => ({ i, t, logo: i === 0 ? 'tall' : i === 1 ? 'wide' : i === 3 ? '' : 'plain', badge: i === 0 ? 'New episode' : i === 1 ? 'New' : i === 4 ? 'New season' : '',
  genres: i === 1 ? LONG_GENRES : [['Drama', 'Mystery'], [], ['Drama', 'Music'], ['Thriller', 'Mystery', 'Crime'], ['Sci-fi', 'Comedy'], ['Documentary', 'Sport'], ['Kids', 'Family', 'Animation']][i], rating: ['TV-MA', 'TV-PG', 'TV-14', 'R', 'TV-MA', 'TV-PG', 'TV-Y7'][i] }));
const NAMES = ['Glasshouse', 'The Fifth Ferry', 'Copper Season', 'Small Hours', 'Wildline', 'Saltmarsh', 'Afterglow Avenue', 'North of Nowhere', 'The Understudy', 'Marigold', 'Static Bloom', 'Kingfisher'];
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i, NAMES[i % NAMES.length]));
const plexItem = (i, t, type = 'movie') => ({ sk: 'plex1', id: `p${type}${i}`, type, title: t, year: 2020 + (i % 6), poster: A('poster', i, t), thumb: A('poster', i, t) });
const now = Date.now();

const C = {
  plexHome: {
    continue: FEAT.slice(0, 5).map((f, i) => ({ sk: 'plex1', id: `c${i}`, type: i % 2 ? 'movie' : 'episode', title: i % 2 ? f.t : 'Room 12', grandparent: f.t, showId: i % 2 ? undefined : `s${i}`, parentIndex: 1, index: 3, duration: 3000, viewOffset: 600 + i * 400, at: now - i * 1e6,
      year: 2024, contentRating: f.rating, resolution: '1080', thumb: A('wide', i, f.t), art: A('bg', i), bg: A('bg', i), logo: f.logo ? A(`logo-${f.logo}`, i, f.t) : undefined, poster: A('poster', i, f.t) })),
    sections: [{ key: '1', title: 'Movies', type: 'movie' }, { key: '2', title: 'TV shows', type: 'show' }, { key: '3', title: 'Music', type: 'music' }],
    rows: [{ title: 'Recently added movies', section: '1', library: 'Movies', items: many(12, (i, t) => plexItem(i, t)) }, { title: 'Recently added TV', section: '2', library: 'TV shows', items: many(12, (i, t) => plexItem(i + 3, t, 'show')) }],
  },
  appletv: {
    signedIn: true,
    featured: FEAT.map((f) => ({ id: `a${f.i}`, title: f.t, bg: A('bg', f.i), bgSmall: A('bg', f.i), over: f.i === 0 ? A('square', 9, 'Quietly devastating') : undefined, logo: f.logo ? A(`logo-${f.logo}`, f.i, f.t) : undefined, badge: f.badge || undefined, type: 'TV Show', genres: f.genres, rating: f.rating, line: f.i === 0 ? '#1 in Drama' : '' })),
    rows: [{ kind: 'upnext', title: 'Continue Watching', items: [] }, { kind: 'lockup', title: 'New this week', items: many(12, (i, t) => ({ id: `l${i}`, title: t, pic: A('poster', i, t) })) }, { kind: 'chart', title: 'Top 10', items: many(10, (i, t) => ({ id: `ch${i}`, title: t, pic: A('poster', i + 2, t), genre: 'Comedy' })) }, { kind: 'showcase', title: 'Top picks', items: many(6, (i, t) => ({ id: `sc${i}`, title: t, pic: A('tall', i, t), note: 'Winner of three awards this year', type: 'TV Show', genre: 'Drama' })) }],
    upNext: many(6, (i, t) => ({ id: `u${i}`, show: t, title: 'Check-in', label: `${t} S1 E${i + 1}`, code: `S1, E${i + 1}`, left: `${12 + i * 7} min left`, frac: .15 + i * .13, pic: A('wide', i, t) })),
  },
  prime: {
    signedIn: true, now: 0, more: false,
    featured: FEAT.map((f) => ({ id: `pv${f.i}`, name: f.t, hero: A('bg', f.i + 1), small: A('bg', f.i + 1), logo: f.logo ? A(`logo-${f.logo}`, f.i, f.t) : undefined, kind: 'TV Show', year: '2025', runtime: '', genres: f.genres.slice(0, 6), rating: f.rating, badge: f.badge || '', line: f.i === 0 ? '#4 in the US' : '' })),
    rows: [{ title: 'Continue watching', kind: 'cw', items: many(6, (i, t) => ({ id: `w${i}`, name: t, pic: A('wide', i, t), pct: 20 + i * 10, left: 23, part: 'Season 2', kind: 'TV Show' })) }, { title: 'Top 10 in the US', kind: 'chart', items: many(10, (i, t) => ({ id: `t${i}`, name: t, pic: A('wide', i + 1, t), rank: i + 1, badge: 'Prime' })) }, { title: 'Originals', kind: 'poster', items: many(12, (i, t) => ({ id: `o${i}`, name: t, pic: A('poster', i, t) })) }],
  },
  netflix: {
    heroes: FEAT.slice(0, 5).map((f) => ({ id: `n${f.i}`, play: `n${f.i}`, title: f.t, art: A('bg', f.i + 2), logo: f.logo ? A(`logo-${f.logo}`, f.i, f.t) : undefined, kind: f.i % 2 ? 'movie' : 'show', year: 2025, seasons: f.i % 2 ? '' : '3 Seasons', rating: f.rating, text: 'A night manager keeps a seaside hotel running through the off season.', notes: ['#1 in TV Shows Today'] })),
    rows: [{ title: 'Continue Watching for you', cw: true, items: many(8, (i, t) => ({ id: `nc${i}`, play: `nc${i}`, title: t, art: A('wide', i, t), at: 600 + i * 200, len: 3000 })) }, { title: 'Trending now', items: many(12, (i, t) => ({ id: `nt${i}`, play: `nt${i}`, title: t, art: A('wide', i + 3, t) })) }],
    more: false, profiles: [],
  },
  web: (id) => ({
    heroes: FEAT.slice(0, 7).map((f) => ({ id: `${id}${f.i}`, title: f.t, art: A('bg', f.i + 3), logo: f.logo ? A(`logo-${f.logo}`, f.i, f.t) : undefined, text: 'A night manager keeps a seaside hotel running.' })),
    rows: [{ title: 'Continue watching', items: many(8, (i, t) => ({ id: `${id}c${i}`, title: t, art: A('wide', i, t) })) }, { title: 'Originals', items: many(12, (i, t) => ({ id: `${id}o${i}`, title: t, art: A('poster', i, t), tall: true })) }],
    chips: [], tabs: [{ k: 'home', l: 'Home' }, { k: 'movies', l: 'Movies' }, { k: 'series', l: 'Series' }],
  }),
  video: (i, t) => ({ sk: 'youtube', id: `v${i}`, type: 'video', title: `${t}: the whole story, start to finish`, channel: 'Harbour Films', thumb: A('wide', i, t), duration: 600 + i * 30, viewOffset: i % 3 ? 0 : 120 }),
};
const WEBS = ['disney', 'hbomax', 'paramount', 'hulu'];
const SD_ONLY = { appletv: true, prime: true, disney: true, hbomax: true, paramount: true, netflix: false, hulu: false }; // (services.js `sd`)

// ---- The stand-in server: public/ as it is, and every address these pages ask ------------------------------------------
const people = new Map(); // a tab's own state, by its cookie `who`: its pins, and whether it is signed out of the services
const cookie = (req, k) => decodeURIComponent((String(req.headers.cookie || '').match(new RegExp(`(?:^|; )${k}=([^;]*)`)) || [])[1] || '');
const person = (req) => { const w = cookie(req, 'who') || '-'; if (!people.has(w)) people.set(w, { pins: [] }); return people.get(w); };
const out = (req) => cookie(req, 'out') === '1';
function session(req) {
  const p = person(req), signed = !out(req);
  return { authed: true, role: 'owner', version: 'stand-in', pins: p.pins, notices: [], friendRequests: 0, friendAsking: [], nameNow: [], newsSeen: '9999', tipsSeen: [], profile: { id: null, chosen: true, ask: false }, watchAlong: false,
    sources: [
      { id: 'plex1', kind: 'plex', type: 'watch', name: 'Home server', librariesChosen: true },
      { id: 'youtube', kind: 'youtube', type: 'watch', name: 'YouTube', librariesChosen: true, youtube: true, signedIn: true },
      { id: 'twitch', kind: 'twitch', type: 'watch', name: 'Twitch', librariesChosen: true, twitch: true, signedIn: true },
      { id: 'stremio', kind: 'stremio', type: 'watch', name: 'Stremio', librariesChosen: true, stremio: true, signedIn: true },
      { id: 'tv1', kind: 'm3u', type: 'watch', name: 'Live TV', librariesChosen: true, live: true, hiddenGroups: 0 },
      { id: 'spotify', kind: 'spotify', type: 'music', name: 'Spotify', librariesChosen: true, spotify: true, signedIn: true },
      { id: 'ytmusic', kind: 'ytmusic', type: 'music', name: 'YouTube Music', librariesChosen: true, ytmusic: true, signedIn: true }],
    netflixOk: true, netflix: signed, primeOk: true, prime: signed, appletvOk: true, appletvListed: true, appletv: signed, ytvOk: true, ytv: true,
    ...Object.fromEntries(WEBS.flatMap(w => [[`${w}Ok`, true], [w, signed]])), xbox: false, gfn: false, psn: false };
}
const FORM = { state: 'form', form: { head: 'Continue with Email', notes: [], fields: [{ i: 0, label: 'Email', kind: 'email', max: 0 }], buttons: [{ i: 0, text: 'Continue', main: true }] } };
const PAIR = { code: 'stand-in', pretty: '', expiresIn: 600, url: '', qr: '<svg viewBox="0 0 1 1"></svg>' };
const app = express();
app.use(express.json());
app.get(/^\/art\/(.+)\.svg$/, (req, res) => { const s = art(req.params[0]); if (!s) return res.status(404).end(); res.set({ 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=600' }).send(s); });
app.get('/api/session', (req, res) => res.json(session(req)));
app.get('/api/profiles', (req, res) => res.json({ profiles: [] }));
app.post('/api/pins', (req, res) => { const p = person(req); p.pins = Array.isArray(req.body && req.body.pins) ? req.body.pins.slice(0, 3) : []; res.json({ pins: p.pins }); });
app.get('/api/car/events', (req, res) => res.status(204).end()); // (no events; a stream held open used up the browser's few connections and stalled the pages)
// TesFlix's own sources
app.get('/api/src/plex1/home', (req, res) => res.json(C.plexHome));
app.get('/api/src/plex1/section/:key/rows', (req, res) => res.json({ rows: [{ title: 'Recently added', items: many(12, (i, t) => plexItem(i, t)) }, { title: 'Top rated', items: many(12, (i, t) => plexItem(i + 4, t)) }] }));
app.get('/api/src/plex1/section/:key', (req, res) => res.json({ items: many(12, (i, t) => plexItem(i, t)), start: 0, total: 12 }));
app.get('/api/src/youtube/home', (req, res) => res.json({ continue: many(4, (i, t) => ({ ...C.video(i, t), viewOffset: 120 })), sections: [] }));
app.get('/api/yt/status', (req, res) => res.json({ signedIn: true }));
app.get('/api/yt/feed/home', (req, res) => res.json({ items: many(12, C.video), shorts: many(6, (i, t) => ({ short: true, sk: 'youtube', id: `sh${i}`, title: t, channel: 'Harbour Films', thumb: A('tall', i, t) })), next: '' }));
app.get('/api/ytv/status', (req, res) => res.json({ signedIn: true, on: true }));
app.get('/api/ytv/home', (req, res) => res.json({ chips: [{ p: 'c1', title: 'Sports' }, { p: 'c2', title: 'Movies' }, { p: 'c3', title: 'News' }], rows: [{ title: 'Live now', items: many(8, (i, t) => ({ t, sub: 'Channel 4', pic: A('wide', i, t), play: `y${i}`, live: true, b: now - 9e5, e: now + 9e5 })) }, { title: 'Recommended', items: many(8, (i, t) => ({ t, sub: 'Channel 2', pic: A('wide', i + 2, t), play: `x${i}` })) }] }));
for (const m of ['spotify', 'ytmusic']) {
  app.get(`/api/src/${m}/home`, (req, res) => res.json({ continue: [], sections: [{ key: 'library', title: m === 'spotify' ? 'Spotify' : 'YouTube Music', type: 'music' }] }));
  app.get(`/api/src/${m}/music/library`, (req, res) => res.json({ rows: [{ title: 'Recently played', items: many(10, (i, t) => ({ sk: m, id: `al${i}`, type: 'album', title: t, artist: 'The Harbour Band', year: 2024, cover: A('square', i, t) })) }],
    artists: many(8, (i, t) => ({ sk: m, id: `ar${i}`, type: 'artist', title: t, thumb: A('square', i + 1, t) })), playlists: many(8, (i, t) => ({ sk: m, id: `pl${i}`, type: 'mplaylist', title: t, count: 50, cover: A('square', i + 2, t) })) }));
}
app.get('/api/twitch/status', (req, res) => res.json({ signedIn: true }));
app.get('/api/twitch/following', (req, res) => res.json({ channels: many(8, (i, t) => ({ login: `c${i}`, name: t, avatar: A('square', i, t), live: i < 5 ? { sk: 'twitch', id: `c${i}`, type: 'video', live: true, title: `Playing ${t}`, channel: t, watching: '1.2K', thumb: A('wide', i, t), avatar: A('square', i, t) } : null })) }));
app.get('/api/src/stremio/home', (req, res) => res.json({ continue: [{ sk: 'stremio', id: 'tt1', type: 'movie', title: 'Saltmarsh', art: A('bg', 5), bg: A('bg', 5), logo: A('logo-plain', 5, 'Saltmarsh'), duration: 6000, viewOffset: 1000, at: now - 5e6 }], sections: [], browse: [{ title: 'Popular movies', section: 'cinemeta:movie:top', items: many(12, (i, t) => ({ sk: 'stremio', id: `tt${i + 2}`, type: 'movie', title: t, poster: A('poster', i, t) })) }] }));
app.get('/api/games', (req, res) => res.json({ pcs: [{ id: 'pc1', name: 'Gaming PC', games: [...many(8, (i, t) => ({ key: `g${i}`, name: t, source: 'epic', art: A('wide', i, t) })), { key: 'bp', name: 'Big Picture', source: 'bigpicture' }, { key: 'desk', name: 'Desktop', source: 'desktop' }] }], ps: { consoles: [] } }));
app.get('/api/games/pc/:id/status', (req, res) => res.json({ online: true, busy: false }));
app.get('/api/src/tv/live/groups', (req, res) => res.json({ groups: [{ name: 'News', count: 8 }, { name: 'Sports', count: 3 }], favorites: 0, recent: 0 }));
app.get('/api/src/tv/live/channels', (req, res) => res.json({ channels: many(8, (i, t) => ({ sk: 'tv1', id: `ch${i}`, name: `${t} News`, num: 101 + i, logo: A('square', i, t), fav: false, now: { title: 'Evening news', start: now - 9e5, stop: now + 9e5 }, next: { title: 'Late news', start: now + 9e5 },
  airs: [{ b: now - 9e5, e: now + 9e5, t: 'Evening news' }, { b: now + 9e5, e: now + 45e5, t: 'Late news', se: 3, ep: 12, nw: 1 }, { b: now + 45e5, e: now + 81e5, t: 'Overnight' }] })) }));
// The services in their servers' Chrome: signed in, each its catalogue; signed out (cookie `out`), each its sign-in.
app.get('/api/appletv/home', (req, res) => res.json(out(req) ? { signedIn: false } : C.appletv));
app.post('/api/appletv/pair', (req, res) => res.json(PAIR));
app.get('/api/prime/home', (req, res) => res.json(out(req) ? { signedIn: false } : C.prime));
app.post('/api/prime/signin', (req, res) => res.json({ code: 'ABC123', url: 'https://www.amazon.com/code', qr: '<svg viewBox="0 0 1 1"></svg>' }));
app.get('/api/prime/signin', (req, res) => res.json({}));
app.get('/api/netflix/status', (req, res) => res.json({ available: true, signedIn: !out(req), kept: !out(req) }));
app.get('/api/netflix/home', (req, res) => res.json(C.netflix));
app.post('/api/netflix/pair', (req, res) => res.json(PAIR));
for (const w of WEBS) {
  app.get(`/api/web/${w}/status`, (req, res) => res.json({ available: true, signedIn: !out(req), kept: !out(req), tabs: C.web(w).tabs }));
  app.get(`/api/web/${w}/home`, (req, res) => res.json(C.web(w)));
  app.post(`/api/web/${w}/pair`, (req, res) => res.json(PAIR));
}
for (const p of ['/api/appletv/signin/:code', '/api/netflix/signin/:code', '/api/web/:svc/signin/:code']) app.get(p, (req, res) => res.set('Cache-Control', 'no-store').json(FORM));
app.all(/^\/api\//, (req, res) => res.json({}));
app.use(express.static(PUBLIC));
const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;

let browser = null;
async function cleanup() { if (browser) await browser.cleanup(); server.closeAllConnections(); server.close(); }
const guard = setTimeout(async () => { console.log('FAIL the test took over 120 s: stopped'); await cleanup(); process.exit(1); }, 120e3);

// ---- The pages ----------------------------------------------------------------------------------------------------------
// `ready`: what is there once the page has drawn its catalogue; `hero`: it has a billboard of seven (or five) titles.
const PAGES = [
  { id: 'home', url: '#/', ready: '#bb .bb-text [href^="#/play"], #bb .bb-text .btn', hero: 'bb', app: 'home' },
  { id: 'appletv', url: '#/appletv', ready: '#atv-bb .bb-text .btn', hero: 'bb', app: 'appletv', brand: true },
  { id: 'prime', url: '#/prime', ready: '#pv-bb .bb-text .btn', hero: 'bb', app: 'prime', brand: true },
  { id: 'netflix', url: '#/netflix', ready: '.nfh-hero .nfh-slide .btn', hero: 'nfh', app: 'netflix' },
  ...WEBS.map(w => ({ id: w, url: `#/w/${w}`, ready: '.wv .nfh-hero .nfh-slide .btn', hero: 'nfh', app: w })),
  { id: 'youtube', url: '#/yt', ready: '.view .card .art img', app: 'yt' },
  { id: 'youtube-tv', url: '#/ytv', ready: '.view .card .art img', app: 'ytv' },
  { id: 'spotify', url: '#/lib/spotify/library', ready: '.view .mz-card', app: 'spotify/library' },
  { id: 'youtube-music', url: '#/lib/ytmusic/library', ready: '.view .mz-card', app: 'ytmusic/library' },
  { id: 'twitch', url: '#/twitch', ready: '.view .card', app: 'twitch' },
  { id: 'stremio', url: '#/stremio', ready: '.view .card', app: 'stremio' },
  { id: 'live-tv', url: '#/tv', ready: '.view .epg-row', app: 'tv' },
  { id: 'games', url: '#/games', ready: '.view .g-dev, .view .card', app: 'games' },
  { id: 'plex-library', url: '#/lib/plex1/1', ready: '.view .card', app: 'plex1/1' },
];

// ---- Measured in the page (each runs in the page: no closures) -----------------------------------------------------------
function measure(phone, hero) {
  const W = innerWidth, H = innerHeight, out = { overflow: [], overlap: [], covered: [], pager: [], meta: [], logo: [], small: [], short: [], sd: [], brand: [], clip: [], broken: [] };
  const name = (el) => { if (!el) return 'nothing'; const t = (el.textContent || '').trim().replace(/\s+/g, ' '); return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/)[0] : ''}${t ? ` “${t.slice(0, 24)}”` : el.getAttribute('aria-label') ? ` [${el.getAttribute('aria-label')}]` : ''}`; };
  const seen = (el) => { if (!el || !el.isConnected) return false; const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return false; } return !el.closest('.sr-only'); };
  const meets = (a, b, tol = 0.5) => a.left < b.right - tol && b.left < a.right - tol && a.top < b.bottom - tol && b.top < a.bottom - tol;
  const textRects = (el) => { const res = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { if (!n.textContent.trim() || !seen(n.parentElement)) continue; const rg = document.createRange(); rg.selectNodeContents(n); for (const r of rg.getClientRects()) if (r.width > 0.5) res.push({ r, el: n.parentElement }); } return res; };
  const de = document.documentElement;
  if (de.scrollWidth > W + 0.5) out.overflow.push(`the page is ${de.scrollWidth}px wide on a ${W}px screen`);
  for (const el of document.querySelectorAll('.view *, .bar *, .dock *')) {
    if (el.closest('.row, .eps, .chips, .pv-tabs, .vgrid-row, .rw, .nfh-grid, .lib-tabs, .g-devs, .shelf-tiles, .rail, .set-nav, .wv-cats, .dock, .epg-in, .epg-hours, [data-nav]')) continue; // (rows that scroll sideways, and a guide's times)
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > W + 1 || r.left < -1) && seen(el) && getComputedStyle(el).position !== 'fixed' && !el.closest('.bb-art, .nfh-hero .nfh-bg, .page-art')) { out.overflow.push(`${name(el)} reaches ${Math.round(r.left)}–${Math.round(r.right)}px`); if (out.overflow.length > 6) break; }
  }
  // Words over words: the header's, the billboard's (the slide showing), its pager's and the service's name over it.
  const zones = [document.querySelector('#bar'), document.querySelector('.view .bb'), document.querySelector('.nfh-hero .nfh-slide.on'), document.querySelector('.nfh-hero .nfh-ticks')].filter(seen);
  const all = zones.flatMap(textRects);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j];
    if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    if (meets(a.r, b.r, 1)) out.overlap.push(`${name(a.el)} over ${name(b.el)}`);
  }
  // The billboard's parts at rest: not under the header or the bar (each part's middle and corners find it on top).
  const parts = [...document.querySelectorAll('.bb .bb-text > *, .bb .bb-ticks, .nfh-slide.on .nfh-in > *, .nfh-ticks, .bar-name, #search-open, #settings-btn')].filter(seen);
  for (const el of parts) {
    const r = el.getBoundingClientRect();
    for (const [x, y] of [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 3, r.top + 3], [r.right - 3, r.bottom - 3]]) {
      if (x < 0 || y < 0 || x >= W || y >= H) { out.covered.push(`${name(el)} is off the screen at rest`); break; }
      const hit = document.elementFromPoint(x, y);
      if (hit && hit.closest('#dock, #bar') && !el.contains(hit) && !hit.contains(el) && !el.closest('#bar')) { out.covered.push(`${name(el)} is under ${name(hit)}`); break; }
    }
  }
  // The pager: inside the screen; on a phone beside Play, not over it.
  const ticks = document.querySelector('.bb .bb-ticks, .nfh-hero .nfh-ticks');
  if (hero && !seen(ticks)) out.pager.push('no pager is shown');
  if (seen(ticks)) {
    const r = ticks.getBoundingClientRect();
    if (r.left < -0.5 || r.right > W + 0.5) out.pager.push(`the pager runs ${Math.round(r.left)}–${Math.round(r.right)}px`);
    for (const t of ticks.querySelectorAll('.bb-tick, .nfh-tick')) { const q = t.getBoundingClientRect(); if (q.left < -0.5 || q.right > W + 0.5) { out.pager.push('a segment is off the screen'); break; } }
    const play = document.querySelector('.bb .bb-text .btn, .nfh-slide.on .nfh-btns .btn');
    if (phone && seen(play)) { const p = play.getBoundingClientRect(); if (meets(p, r)) out.pager.push('the pager is over Play'); if (Math.abs((p.top + p.bottom) / 2 - (r.top + r.bottom) / 2) > 6) out.pager.push('the pager is not on Play’s line'); }
    if (phone && r.height < 43.5) out.pager.push(`the pager is ${Math.round(r.height)}px tall`);
  }
  // The billboard's line and logo on a phone: one line, no dot to start it; the logo in its box.
  if (phone) {
    for (const m of [...document.querySelectorAll('.bb .bb-meta, .nfh-slide.on .nfh-meta')].filter(seen)) {
      const kids = [...m.children].filter(seen);
      const tops = new Set(kids.map(k => Math.round(k.getBoundingClientRect().top + k.getBoundingClientRect().height / 2)));
      if (tops.size > 1 || m.scrollWidth > m.clientWidth + 1) out.meta.push(`“${m.textContent.trim().slice(0, 40)}” is not one line`);
      if (kids[0] && !/^(none|normal|"")$/.test(getComputedStyle(kids[0], '::before').content)) out.meta.push(`“${m.textContent.trim().slice(0, 40)}” starts with ${getComputedStyle(kids[0], '::before').content}`);
      if (/kind/.test([...m.children].map(k => seen(k) && k.classList.contains('bb-kind') ? 'kind' : '').join(''))) out.meta.push('the kind is shown');
    }
    for (const box of [document.querySelector('.bb .bb-text'), document.querySelector('.nfh-slide.on .nfh-in')].filter(Boolean)) { const lines = [...box.children].filter(seen); if (lines.length > 3) out.meta.push(`the billboard has ${lines.length} lines (${lines.map(name).join(', ')})`); }
    for (const l of [...document.querySelectorAll('.bb .bb-logo, .nfh-slide.on .nfh-logo')].filter(seen)) { const r = l.getBoundingClientRect(); if (r.height > 60.5 || r.width > 260.5) out.logo.push(`a logo ${Math.round(r.width)}×${Math.round(r.height)}`); }
  }
  // The service's name over its billboard: the words under it, never reaching it (wide screens).
  const brand = document.querySelector('.atv-brand, .pv-top');
  if (seen(brand)) {
    const b = brand.getBoundingClientRect();
    for (const el of [...document.querySelectorAll('.bb .bb-text > *')].filter(seen)) { const r = el.getBoundingClientRect(); if (r.top < b.bottom - 0.5) out.brand.push(`${name(el)} reaches up to ${Math.round(r.top)}px, the name ends at ${Math.round(b.bottom)}px`); }
    if (!phone) for (const h of [...document.querySelectorAll('.bb .bb-text > .atv-name')].filter(seen)) { const i = h.querySelector('img'), a = h.getBoundingClientRect(), c = i && i.getBoundingClientRect(); if (c && a.height - c.height > 1.5) out.brand.push(`the logo’s box is ${Math.round(a.height - c.height)}px taller than the logo`); }
  }
  // The hero's words inside it (Netflix's and the web services' card cut a tall logo off at its top).
  const card = document.querySelector('.nfh-hero');
  if (seen(card)) { const c = card.getBoundingClientRect(); for (const el of [...document.querySelectorAll('.nfh-slide.on .nfh-in > *')].filter(seen)) { const r = el.getBoundingClientRect(); if (r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5) out.clip.push(`${name(el)} runs ${Math.round(r.top)}–${Math.round(r.bottom)}px, the hero ${Math.round(c.top)}–${Math.round(c.bottom)}px`); } }
  // A phone: 44 px targets, 15 px words (the bar's names aside).
  if (phone) {
    for (const el of document.querySelectorAll('.view a[href], .view button, .view input, .view [role="button"], .bar a, .bar button, .dock a, .dock button')) {
      if (!seen(el) || el.matches('.bb-tick, .nfh-tick') || getComputedStyle(el).pointerEvents === 'none') continue;
      const r = el.getBoundingClientRect();
      if (r.height < 43.5 || r.width < 43.5) out.short.push(`${name(el)} ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    for (const { el } of [...document.querySelectorAll('.view, .bar')].flatMap(textRects)) { const px = parseFloat(getComputedStyle(el).fontSize); if (px < 14.5) out.small.push(`${name(el)} ${px}px`); }
  }
  // No standard-definition marker on a browse page.
  for (const el of document.querySelectorAll('.pv-sd, .atv-tools, .pv-sd-note, .pv-sd-inline')) out.sd.push(name(el));
  // No picture that didn't load shows the browser's broken-picture mark (public/pics.js hides it).
  for (const img of document.querySelectorAll('.view img, .bar img, .dock img')) if (img.complete && img.getAttribute('src') && img.naturalWidth === 0 && seen(img)) out.broken.push(img.getAttribute('src').slice(0, 60));
  for (const el of document.querySelectorAll('.view *')) if (el.children.length === 0 && el.textContent.trim() === 'SD' && seen(el)) out.sd.push(name(el));
  return out;
}
// Scrolled to its end: the last row's cards clear of the bar.
function atEnd() {
  scrollTo(0, document.documentElement.scrollHeight);
  const dock = document.querySelector('#dock'), d = dock && !dock.hidden ? dock.getBoundingClientRect() : null;
  const cards = [...document.querySelectorAll('.view .card, .view .mz-card, .view .chan, .view .g-dev')].filter(c => { const r = c.getBoundingClientRect(); return r.width && r.height && r.left < innerWidth && r.right > 0; });
  if (!d || !cards.length) return '';
  const last = Math.max(...cards.map(c => c.getBoundingClientRect().bottom));
  scrollTo(0, 0);
  return last > d.top + 0.5 ? `the last row ends at ${Math.round(last)}px, the bar starts at ${Math.round(d.top)}px` : '';
}

async function pages(tab) {
  const z = tab.size.id, phone = !!tab.size.mobile, who = `${z}-pages`;
  for (const pg of PAGES.filter(p => !ONLY || ONLY.includes(p.id))) {
    const where = `${pg.id} ${z}:`;
    await tab.go(`index.html${pg.url}`, { who, out: '' });
    const drawn = await tab.until(`!!document.querySelector(${JSON.stringify(pg.ready)})`, 9000);
    ok(drawn, `${where} the page is drawn`);
    if (!drawn) { await tab.shot(`${pg.id}-${z}`, { screen: true }); console.log(`     page errors: ${tab.errors.slice(-3).join(' | ') || 'none'}`); continue; }
    await tab.call(() => document.fonts.ready.then(() => new Promise(r => setTimeout(r, 120))));
    const m = await tab.call(measure, phone, !!pg.hero);
    await tab.shot(`${pg.id}-${z}`, { screen: true });
    none(m.overflow, `${where} nothing wider than the screen`);
    none(m.overlap, `${where} no words over other words`);
    none(m.covered, `${where} the billboard and the header’s parts not under the bar or the header at rest`);
    none(m.pager, `${where} the pager inside the screen${phone ? ', on Play’s line' : ''}`);
    none(m.sd, `${where} no SD marker`);
    none(m.broken, `${where} no broken-picture mark`);
    if (pg.hero === 'nfh') none(m.clip, `${where} the hero’s words inside it`);
    if (pg.brand) none(m.brand, `${where} the billboard’s words under the service’s name`);
    if (phone) { none(m.meta, `${where} the billboard: three lines, its line on one line, no dot first, no kind`); none(m.logo, `${where} the logo inside its 260×60 box`); none(m.short, `${where} targets 44px or more`); none(m.small, `${where} words 15px or more`); }
    const end = await tab.call(atEnd);
    ok(!end, `${where} the last row clears the bar at the page’s end${end ? ` (${end})` : ''}`);
    if (SHOTS && pg.hero) await tab.shot(`${pg.id}-${z}-page`);
    // Every featured title: its line and logo in their places too (the pager's segments pressed one by one).
    if (pg.hero) {
      const bad = [];
      for (let i = 1; i < (pg.hero === 'nfh' ? (pg.id === 'netflix' ? 5 : 7) : pg.id === 'home' ? 5 : 7); i++) {
        await tab.call((i) => { const t = document.querySelectorAll('.bb .bb-tick, .nfh-hero .nfh-tick')[i]; if (t) t.click(); }, i);
        await wait(pg.hero === 'bb' ? 300 : 60);
        const n = await tab.call(measure, phone, true);
        bad.push(...n.meta, ...n.logo, ...n.overlap, ...n.pager, ...n.clip, ...n.brand);
      }
      none(bad, `${where} every featured title: one line, its logo in its box, nothing over anything`);
    }
  }
}

// ---- The bar, the header, the sheet and the pins -------------------------------------------------------------------------
function barState() {
  const seen = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return false; } return true; };
  const dock = document.querySelector('#dock'), items = [...dock.children].filter(el => seen(el) && !el.matches('.dock-sep'));
  const d = dock.getBoundingClientRect();
  const fan = document.querySelector('#fan'), pills = [...fan.querySelectorAll('.fan-pill')].filter(seen), f = fan.getBoundingClientRect();
  const marks = pills.map(p => { const m = p.querySelector('svg.mark'); if (!m) return null; const r = m.getBoundingClientRect(), q = p.getBoundingClientRect(); return { w: r.width, h: r.height, fits: r.left >= q.left + 8 && r.right <= q.right - 8 }; }).filter(Boolean);
  const shelf = document.querySelector('#shelf'), s = shelf.getBoundingClientRect();
  const labels = items.map(el => { const l = el.querySelector('.dl, .pin-name:not(.sr-only)'); return l && seen(l) ? l.textContent.trim() : el.querySelector('svg.mark') ? '(mark)' : ''; });
  const styles = new Set(items.map(el => { const r = el.getBoundingClientRect(), svg = el.querySelector('svg:not(.mark)'), l = el.querySelector('.dl, .pin-name:not(.sr-only)'); return svg && l && seen(l) ? (svg.getBoundingClientRect().bottom <= l.getBoundingClientRect().top + 1 ? 'over' : 'beside') + Math.round(r.height) : `mark${Math.round(r.height)}`; }));
  return { n: items.length, labels, styles: [...styles], inScreen: d.left >= 0 && d.right <= innerWidth && d.bottom <= innerHeight, dockTop: d.top, chevrons: [...dock.querySelectorAll('.dock-up')].filter(seen).length,
    fanOpen: seen(fan) && fan.classList.contains('open'), pills: pills.length, marks, fanIn: f.left >= 0 && f.right <= innerWidth && f.top >= 0 && f.bottom <= d.top + 1,
    sheetOpen: shelf.classList.contains('open') && seen(shelf), sheetIn: s.left >= 0 && s.right <= innerWidth && s.top >= 0 && s.bottom <= d.top + 1, role: shelf.getAttribute('role'), sheetName: (shelf.querySelector('.shelf-head h2') || {}).textContent || '',
    tiles: [...shelf.querySelectorAll('.shelf-tile')].map(t => t.dataset.app), on: [...shelf.querySelectorAll('.shelf-tile.on[aria-current="page"]')].map(t => t.dataset.app), cols: new Set([...shelf.querySelectorAll('.shelf-tile')].map(t => Math.round(t.getBoundingClientRect().left))).size,
    scrim: seen(document.querySelector('#shelf-scrim')), toast: seen(document.querySelector('#toast')) ? document.querySelector('#toast').textContent : '', route: (history.state && history.state.r) || '' }; // (the app keeps its page in history.state: util.js routeNow)
}
async function chromeChecks(tab) {
  const z = tab.size.id, phone = !!tab.size.mobile, who = `${z}-bar`, where = `the bar ${z}:`;
  const st = () => tab.call(barState);
  const settle = (ms = 420) => wait(ms); // (a phone's next tap waits out the last one's: taps closer together were not taken as taps)
  const toastSays = async (re) => tab.until(`(() => { const t = document.querySelector('#toast'); return !!t && !t.hidden && ${re}.test(t.textContent); })()`, 3000);
  await tab.go('index.html#/appletv', { who, out: '' });
  await tab.until('!!document.querySelector("#atv-bb .bb-text .btn")', 9000);
  let s = await st();
  if (phone) {
    // The header: the page's name, the round search button and the gear; no logo.
    const h = await tab.call(() => { const v = (sel) => { const e = document.querySelector(sel); return !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== 'none'; }; return { name: document.querySelector('#bar-name').textContent, nameShown: v('#bar-name'), search: v('#search-open'), gear: v('#settings-btn'), brand: v('.bar .brand'), field: v('#search-form'), label: document.querySelector('#search-open').getAttribute('aria-label') }; });
    ok(h.name === 'Apple TV' && h.nameShown && h.search && h.gear && !h.brand && !h.field, `${where} the header has the page’s name, search and the gear, no logo, no field (${JSON.stringify(h)})`);
    ok(h.label === 'Search Apple TV', `${where} the search button is named for the page (${h.label})`);
    await tab.press('#search-open', { stay: true });
    await settle(150);
    const o = await tab.call(() => { const f = document.querySelector('#search'), r = f.getBoundingClientRect(), c = document.querySelector('#search-cancel').getBoundingClientRect(); return { focused: document.activeElement === f, inside: r.left >= 0 && r.right <= innerWidth && r.width > 200, cancel: c.width >= 44 || c.height >= 44, name: getComputedStyle(document.querySelector('#bar-name')).display }; });
    ok(o.focused && o.inside && o.cancel && o.name === 'none', `${where} search opens its field in the header, with Cancel (${JSON.stringify(o)})`);
    await tab.press('#search-cancel', { stay: true });
    await settle(150);
    ok(await tab.call(() => !document.querySelector('#bar').classList.contains('searching') && getComputedStyle(document.querySelector('#search-form')).display === 'none'), `${where} Cancel closes it`);
    // The bar: four places with no pins, one style, no chevrons, docked inside the screen.
    ok(s.n === 4 && s.chevrons === 0 && s.styles.length === 1 && s.styles[0].startsWith('over') && s.inScreen && JSON.stringify(s.labels) === '["Home","Watch","Music","Games"]', `${where} no pins: four places of one style, icon over name (${JSON.stringify(s)})`);
  } else ok(s.n === 4, `${where} no pins: four tabs`);
  // The Watch sheet (a phone) or shelf (wider): its apps, this page's marked; closed by its tab, the dim area, Escape, a drag down.
  const watch = '#dock a[data-kind="watch"]', music = '#dock a[data-kind="music"]';
  await tab.press(watch, { stay: true }); await settle();
  s = await st();
  const watchApps = ['plex1/1', 'plex1/2', 'appletv', 'disney', 'hbomax', 'hulu', 'tv', 'netflix', 'paramount', 'prime', 'stremio', 'twitch', 'yt', 'ytv'];
  ok(s.sheetOpen && watchApps.every(a => s.tiles.includes(a)) && s.tiles.length === watchApps.length, `${where} Watch opens its ${phone ? 'sheet' : 'shelf'} with every watch app (${s.tiles.join(', ')})`);
  if (phone) {
    ok(s.sheetIn && s.role === 'dialog' && s.sheetName === 'Watch' && s.cols === 2 && s.scrim, `${where} the sheet: inside the screen over the bar, “Watch”, two to a row, the page dimmed (${JSON.stringify({ sheetIn: s.sheetIn, role: s.role, name: s.sheetName, cols: s.cols, scrim: s.scrim })})`);
    ok(JSON.stringify(s.on) === '["appletv"]', `${where} the sheet marks this page’s app (${s.on})`);
    await tab.press(watch, { stay: true }); await settle();
    ok(!(await st()).sheetOpen, `${where} its tab closes it`);
    await tab.press(watch, { stay: true }); await settle();
    await tab.press(null, { point: { x: 195, y: 30 } }); await settle();
    s = await st();
    ok(!s.sheetOpen && s.route === '#/appletv', `${where} the dim area closes it, and presses nothing under it (${s.route})`);
    await tab.press(watch, { stay: true }); await settle();
    await tab.key('Escape', 'Escape', 27); await settle();
    ok(!(await st()).sheetOpen, `${where} Escape closes it`);
    await tab.press(watch, { stay: true }); await settle();
    const g = await tab.at('#shelf .shelf-grab', true);
    await tab.drag(g, { x: g.x, y: g.y + 160 }, 8); await settle(800);
    ok(!(await st()).sheetOpen, `${where} a drag down from its handle closes it`);
    await tab.press(music, { stay: true }); await settle();
    s = await st();
    ok(s.sheetOpen && s.sheetName === 'Music' && ['plex1/3', 'spotify/library', 'ytmusic/library'].every(a => s.tiles.includes(a)) && s.sheetIn, `${where} Music opens its sheet with every music app (${s.tiles.join(', ')})`);
    await tab.press(music, { stay: true }); await settle();
  } else { await tab.press(watch, { stay: true }); await settle(); ok(!(await st()).sheetOpen, `${where} its tab closes it`); }
  // Pins held on from the sheet, one to three; a fourth refused; held off from the fan.
  // (A tile is brought into view by scrolling the sheet alone: scrolling the page under it as well moved the phone's screen
  // away from where the bar was measured.)
  const pinFrom = async (app) => {
    await settle(400); await tab.press(watch, { stay: true }); await settle();
    await tab.call((app) => { const t = document.querySelector(`#shelf .shelf-tile[data-app="${app}"]`), sh = document.querySelector('#shelf'); if (t && sh.scrollHeight > sh.clientHeight) sh.scrollTop += t.getBoundingClientRect().top - sh.getBoundingClientRect().top - 60; }, app);
    return tab.press(`#shelf .shelf-tile[data-app="${app}"]`, { hold: 750, stay: true });
  };
  const word = phone ? 'bar' : 'dock';
  await pinFrom('hbomax');
  ok(await toastSays('/^Pinned HBO Max$/'), `${where} holding a tile pins it (“Pinned HBO Max”)`);
  await settle();
  s = await st();
  if (phone) ok(s.n === 5 && s.labels[4] === '(mark)' && !s.fanOpen, `${where} one pin: the fifth place is the pin itself (${JSON.stringify(s.labels)})`);
  else ok(s.n === 5, `${where} one pin after the tabs`);
  await pinFrom('tv');
  await toastSays('/^Pinned Live TV$/'); await settle();
  s = await st();
  if (phone) {
    ok(s.n === 5 && s.labels[4] === 'Pinned' && s.styles.length === 1, `${where} two pins: the fifth place is “Pinned” (${JSON.stringify(s.labels)})`);
    await tab.press('#dock .dock-fan', { stay: true }); await settle();
    s = await st();
    ok(s.fanOpen && s.pills === 2 && s.fanIn && s.scrim, `${where} “Pinned” raises the two inside the screen (${JSON.stringify({ open: s.fanOpen, pills: s.pills, inside: s.fanIn })})`);
    await tab.press('#dock .dock-fan', { stay: true }); await settle();
  } else ok(s.n === 6, `${where} two pins after the tabs`);
  await pinFrom('netflix'); await toastSays('/^Pinned Netflix$/'); await settle();
  await pinFrom('prime');
  ok(await toastSays(`/^Three pinned\\. Hold one in the ${word} to remove it\\.$/`), `${where} a fourth is refused, in the ${word}’s word`);
  await tab.key('Escape', 'Escape', 27); await settle();
  if (phone) {
    await tab.press('#dock .dock-fan', { stay: true }); await settle();
    s = await st();
    const hb = s.marks.find(m => m.w / m.h > 5);
    ok(s.fanOpen && s.pills === 3 && s.fanIn, `${where} three pins: the fan holds three inside the screen`);
    ok(!!hb && hb.fits && hb.h >= 12, `${where} the widest mark (HBO Max) fits its pill and stays readable (${JSON.stringify(s.marks)})`);
    await tab.shot(`bar-fan-3-open-${z}`, { screen: true });
    await tab.press('#fan .fan-pill[data-app="tv"]', { hold: 750, stay: true });
    ok(await toastSays('/^Removed Live TV from the bar$/'), `${where} holding a pin in the fan removes it, in the bar’s word`);
    await settle();
    s = await st();
    ok(s.n === 5 && s.labels[4] === 'Pinned' && !s.fanOpen, `${where} two left: still “Pinned”, the fan closed`);
    await tab.press('#dock .dock-fan', { stay: true }); await settle();
    await tab.press('#fan .fan-pill[data-app="netflix"]', { stay: true }); await settle(600);
    ok((await st()).route === '#/netflix', `${where} a pill opens its app`);
  } else {
    await tab.press('#dock .dock-pin[data-app="tv"]', { hold: 750, stay: true });
    ok(await toastSays('/^Removed Live TV from the dock$/'), `${where} holding a pin removes it, in the dock’s word`);
  }
  await tab.shot(`bar-${z}`, { screen: true });
  ok(!tab.errors.length, `${where} no script errors${tab.errors.length ? ` (${[...new Set(tab.errors)].slice(0, 3).join(' | ')})` : ''}`);
}
// The bar's four states on a phone, each drawn (pins set on the stand-in, the page loaded with them).
async function barPictures(tab) {
  if (!SHOTS || !tab.size.mobile) return;
  const sets = [[], ['hbomax'], ['hbomax', 'tv'], ['hbomax', 'tv', 'netflix']];
  for (const [n, pins] of sets.entries()) {
    const who = `${tab.size.id}-pics-${n}`;
    people.set(who, { pins });
    await tab.go('index.html#/appletv', { who, out: '' });
    await tab.until('!!document.querySelector("#atv-bb .bb-text .btn")', 9000);
    await tab.call(() => document.fonts.ready);
    await tab.shot(`bar-${n}-${tab.size.id}`, { screen: true });
  }
  await tab.press('#dock a[data-kind="watch"]', { stay: true }); await wait(300);
  await tab.shot(`sheet-${tab.size.id}`, { screen: true });
}

// ---- Each service's sign-in: the standard-definition line where it plays in SD only ---------------------------------------
async function signIns(tab) {
  const z = tab.size.id, where = `sign-in ${z}:`;
  for (const [svc, sd] of Object.entries(SD_ONLY)) {
    const url = svc === 'appletv' ? '#/appletv' : svc === 'prime' ? '#/prime' : svc === 'netflix' ? '#/netflix' : `#/w/${svc}`;
    await tab.go(`index.html${url}`, { who: `${z}-out`, out: '1' });
    const drawn = await tab.until('!!document.querySelector(".setup-card .nfp-form, .setup-card .sc-qr, .setup-card .sc-steps")', 9000);
    ok(drawn, `${where} ${svc}’s sign-in is drawn`);
    const line = await tab.call(() => { const l = [...document.querySelectorAll('.setup-card .nf-sd')].find(e => e.getBoundingClientRect().height > 0); return l ? l.textContent.trim() : ''; });
    ok(sd ? line === 'Plays in standard definition.' : line === '', `${where} ${svc}: ${sd ? '“Plays in standard definition.”' : 'no standard-definition line'} (${JSON.stringify(line)})`);
    await tab.shot(`signin-${svc}-${z}`, { screen: true });
  }
  if (!tab.size.mobile) return;
  for (const svc of ['appletv', 'disney', 'hulu']) {
    await tab.go(`web.html#s=${svc}&c=stand-in`, { who: `${z}-out` });
    await tab.until('!!document.querySelector("#form .nfp-field")', 6000);
    const line = await tab.call(() => { const l = document.querySelector('#cap-sd'); return l && !l.hidden ? l.textContent.trim() : ''; });
    ok(SD_ONLY[svc] ? line === 'Plays in standard definition.' : line === '', `${where} the phone page for ${svc}: ${SD_ONLY[svc] ? 'says it plays in standard definition' : 'no such line'} (${JSON.stringify(line)})`);
  }
}

let crashed = null;
try {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  browser = await startChrome(CHROME);
  const sizes = [PHONE, DESK, VEHICLE];
  const tabs = [];
  for (const z of sizes) tabs.push(await openTab(browser, z, { base: BASE, shots: SHOTS }));
  // (Each size on its own: one that stops early says so, and the others still finish.)
  await Promise.all(tabs.map(async (t) => {
    try { await pages(t); if (ONLY) { if (ONLY.includes('bar')) await chromeChecks(t); if (ONLY.includes('signin')) await signIns(t); return; } await chromeChecks(t); await signIns(t); await barPictures(t); }
    catch (err) { ok(false, `${t.size.id}: ${String(err && err.message || err).split('\n')[0]}`); }
  }));
  for (const t of tabs) ok(!t.errors.length, `${t.size.id}: no script errors in the pages${t.errors.length ? ` (${[...new Set(t.errors)].slice(0, 3).join(' | ')})` : ''}`);
} catch (err) { crashed = err; }
clearTimeout(guard);
await cleanup();
if (crashed) { console.log(`FAIL ${crashed.stack || crashed}`); failed++; }
console.log(`\ndevices (home screens): ${passed} passed, ${failed} failed, ${((Date.now() - t0) / 1000).toFixed(1)} s${SHOTS ? ` (pictures in ${SHOTS})` : ''}`);
process.exit(failed ? 1 : 0);
