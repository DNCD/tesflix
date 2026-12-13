// A film's page, a show's page, Netflix's title sheet, the player and a following screen's player, drawn at a phone's size
// upright (390×844 at 3×, touch, an iPhone's Safari name) and on its side (844×390), a computer's (1440×900) and the
// vehicle's (1280×800, touch, the vehicle browser's name), in a real Chrome with no window, and measured in the page. A
// stand-in serves public/ as it is and answers with invented titles: a film partly watched, a show of twelve seasons with a
// very long episode name and an episode under way, a Netflix show with episodes. Every picture is drawn here. The player
// can't be fed video by a stand-in: it opens an episode for real (its title, menus and the season's list are the app's own),
// and its stream's failure card is put away.
// Checked on a phone: the art at the top, the logo in its 260×64 box, the facts on one line with no dot first (the source's
// name off first), Resume and ⋯ on one line, Start over and Up Next on the next, the synopsis after them, Up Next adding;
// the season button and its sheet (two to a row, the season lit, the watched ones ticked; closed by the dimmed page, Escape,
// a drag down, the button; a season picked opens it); the episodes down the page (still 128×72, name on two lines at most,
// the time left of the one under way, lit; the watched ones ticked); Netflix's sheet edge to edge, each episode's name
// beside its still and its story under both; the player upright (the picture at the top at 16:9, Close over it, the tools
// on one strip under it, the season's episodes, a tap on one playing it, the controls staying, a menu as a sheet over a
// dimmed player) and on its side (the controls inside the screen, nothing held on the right, a menu as a sheet at the
// right); no brightness, and a level saved earlier leaving nothing over the picture; a following screen's sound one button.
// Everywhere: nothing outside the screen and no sideways scroll, no controls over each other, buttons on one line, and on a
// phone 44 px targets and 15 px words. On the vehicle and the computer: the season chips and the sideways row of episodes,
// the one-line facts, brightness, the player's tools over the picture, and none of the phone's parts.
// No Chrome on this machine: one line says so and the test passes.
// Usage: node test/devices-title-test.mjs   (part of npm test)
//   DEVICES_SHOTS=<folder>: a picture of every screen at every size. DEVICES_CHROME=<path>: the Chrome to use.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { DESK, PHONE, VEHICLE, findChrome, openTab, startChrome, wait } from './headless-chrome.mjs';

const t0 = Date.now();
const PUBLIC = process.env.DEVICES_PUBLIC || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SHOTS = process.env.DEVICES_SHOTS || '';
const CHROME = findChrome();
if (!CHROME) { console.log('devices (title pages and player): skipped, no Chrome on this machine (DEVICES_CHROME names one)'); process.exit(0); }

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
const LOGOS = { tall: [300, 420], wide: [2000, 170], plain: [600, 200] };
function logoSvg(kind, text) {
  const [w, h] = LOGOS[kind] || LOGOS.plain;
  if (kind === 'tall') return svg(w, h, text.split(' ').slice(0, 3).map((t, i) => `<text x="${w / 2}" y="${120 + i * 130}" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="120" fill="#fff" textLength="${w * .94}" lengthAdjust="spacingAndGlyphs">${xml(t.toUpperCase())}</text>`).join(''));
  return svg(w, h, `<text x="${w / 2}" y="${h * .78}" text-anchor="middle" font-family="Georgia, serif" font-size="${h * .8}" fill="#fff" textLength="${w * .96}" lengthAdjust="spacingAndGlyphs">${xml(text.toUpperCase())}</text>`);
}
function art(name) {
  const m = /^(bg|wide|poster|logo-tall|logo-wide|logo-plain)-(\d+)(?:-(.*))?$/.exec(name);
  if (!m) return null;
  const n = Number(m[2]), words = decodeURIComponent(m[3] || `Title ${n}`).replace(/_/g, ' ');
  if (m[1] === 'bg') return scene(n, 1600, 900);
  if (m[1] === 'wide') return scene(n, 640, 360);
  if (m[1] === 'poster') return svg(400, 600, `<rect width="400" height="600" fill="${PAL[n % PAL.length][0]}"/><text x="200" y="510" text-anchor="middle" font-family="Arial" font-weight="800" font-size="44" fill="#fff">${xml(words.slice(0, 14))}</text>`);
  return logoSvg(m[1].slice(5), words);
}
const A = (kind, n, words = '') => `/art/${kind}-${n}${words ? `-${encodeURIComponent(words.replace(/ /g, '_'))}` : ''}.svg`;

// ---- The titles: invented ---------------------------------------------------------------------------------------------
const SUM = 'A night manager keeps a seaside hotel running through the off season, while the guests who never check out start asking for their old rooms back.';
const MOVIES = {
  m1: { sk: 'plex1', id: 'm1', type: 'movie', title: 'Brightwater', year: 2025, duration: 7020, viewOffset: 2400, contentRating: 'R', genres: ['Thriller', 'Mystery', 'Crime'], summary: 'Two sisters inherit a lighthouse on a lake that freezes overnight, and with it a ledger of every ship that never arrived. One of them wants to sell. The other has started reading the ledger.', bg: A('bg', 3), thumb: A('poster', 3, 'Brightwater'), logo: A('logo-plain', 3, 'Brightwater') },
  m2: { sk: 'plex1', id: 'm2', type: 'movie', title: 'Night Shift at Orbit 9', year: 2024, duration: 6100, viewOffset: 0, contentRating: 'PG-13', genres: ['Sci-fi', 'Comedy', 'Adventure', 'Documentary', 'Family'], summary: 'The last janitor on a closing space station finds out the station is not closing.', bg: A('bg', 4), thumb: A('poster', 4, 'Orbit 9'), logo: A('logo-tall', 4, 'Night Shift Orbit') },
};
const SHOW = { sk: 'plex1', id: 's1', type: 'show', title: 'Low Tide Hotel', year: 2024, summary: SUM, contentRating: 'TV-MA', genres: ['Drama', 'Mystery'], bg: A('bg', 1), thumb: A('poster', 1, 'Low Tide Hotel') };
const SEASONS = Array.from({ length: 12 }, (_, i) => ({ sk: 'plex1', id: `se${i + 1}`, type: 'season', title: `Season ${i + 1}`, index: i + 1, leafCount: 8, viewedLeafCount: i < 2 ? 8 : i === 2 ? 2 : 0, unwatched: i < 2 ? 0 : i === 2 ? 6 : 8, thumb: A('poster', i, `Season ${i + 1}`) }));
const LONG = 'Tide tables and the long argument about who left the boathouse door open on the night of the storm';
const EPN = [['Check-in', 3120], ['The quiet floor', 2880], ['Room 12', 3060], [LONG, 2820], ['Off season', 3300], ['Housekeeping', 2940], ['The night porter', 3180], ['Checkout', 3660]];
const eps = (s) => EPN.map(([t, d], i) => ({ sk: 'plex1', id: `e${s}-${i + 1}`, type: 'episode', title: t, index: i + 1, parentIndex: s, showId: 's1', grandparent: 'Low Tide Hotel', duration: d, viewOffset: s === 3 && i === 2 ? 1700 : 0, watched: s < 3 || (s === 3 && i < 2), thumb: A('wide', i, t), summary: 'The hotel’s oldest guest asks for a wake-up call for a date forty years ago.' }));
const EPISODES = Object.fromEntries(SEASONS.flatMap(s => eps(s.index)).map(e => [e.id, e]));
const NF_TITLE = { id: 'n0', title: 'Low Tide Hotel', kind: 'show', year: 2025, rating: 'TV-MA', art: A('bg', 2), text: SUM, current: 'ne2-3',
  seasons: Array.from({ length: 6 }, (_, s) => ({ n: s + 1, title: `Season ${s + 1}`, episodes: EPN.map(([t, d], i) => ({ id: `ne${s + 1}-${i + 1}`, n: i + 1, title: t, len: d, at: s === 1 && i === 2 ? 1700 : s === 0 ? d : 0, art: A('wide', i + s, t), text: 'The hotel’s oldest guest asks for a wake-up call for a date forty years ago, and the night manager decides to give her one.' })) })) };
const NAMES = ['Glasshouse', 'The Fifth Ferry', 'Copper Season', 'Small Hours', 'Wildline', 'Saltmarsh', 'Afterglow Avenue', 'North of Nowhere'];

// ---- The stand-in server ----------------------------------------------------------------------------------------------
const queued = [];
const session = () => ({ authed: true, role: 'owner', version: 'stand-in', pins: [], notices: [], friendRequests: 0, friendAsking: [], nameNow: [], newsSeen: '9999', tipsSeen: [], profile: { id: null, chosen: true, ask: false }, watchAlong: false,
  sources: [{ id: 'plex1', kind: 'plex', type: 'watch', name: 'Home server', librariesChosen: true }], netflixOk: true, netflix: true, primeOk: false, appletvOk: false, xbox: false, gfn: false, psn: false });
const app = express();
app.use(express.json());
app.get(/^\/art\/(.+)\.svg$/, (req, res) => { const s = art(req.params[0]); if (!s) return res.status(404).end(); res.set({ 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=600' }).send(s); });
app.get('/api/session', (req, res) => res.json(session()));
app.get('/api/profiles', (req, res) => res.json({ profiles: [] }));
app.get('/api/car/events', (req, res) => res.status(204).end());
app.post('/api/car/queue', (req, res) => { queued.push(req.body); res.json({ ok: true }); });
app.get('/api/src/plex1/home', (req, res) => res.json({ continue: [], sections: [{ key: '1', title: 'Movies', type: 'movie' }, { key: '2', title: 'TV shows', type: 'show' }], rows: [{ title: 'Recently added', section: '1', library: 'Movies', items: NAMES.map((t, i) => ({ sk: 'plex1', id: `p${i}`, type: 'movie', title: t, poster: A('poster', i, t), thumb: A('poster', i, t) })) }] }));
app.get('/api/src/plex1/item/:id', (req, res) => {
  const id = req.params.id;
  if (MOVIES[id]) return res.json(MOVIES[id]);
  if (id === 's1') return res.json(SHOW);
  if (EPISODES[id]) return res.json({ ...EPISODES[id], tracks: { audio: [{ id: 1, label: 'English · 5.1', default: true }, { id: 2, label: 'Spanish · Stereo' }], subs: [{ id: 's1', label: 'English' }, { id: 's2', label: 'Spanish' }] } });
  res.json({});
});
app.get('/api/src/plex1/next/:id', (req, res) => res.json({ next: null }));
app.get('/api/src/plex1/children/:id', (req, res) => { const id = req.params.id; if (id === 's1') return res.json({ title: 'Low Tide Hotel', items: SEASONS }); const m = /^se(\d+)$/.exec(id); if (m) return res.json({ title: `Season ${m[1]}`, items: eps(Number(m[1])) }); res.json({ items: [] }); });
app.get('/api/netflix/status', (req, res) => res.json({ available: true, signedIn: true, kept: true }));
app.get('/api/netflix/home', (req, res) => res.json({ heroes: [{ id: 'n0', play: 'n0', title: 'Low Tide Hotel', art: A('bg', 2), logo: A('logo-plain', 2, 'Low Tide Hotel'), kind: 'show', year: 2025, seasons: '6 Seasons', rating: 'TV-MA', text: SUM, notes: [] }], rows: [{ title: 'Trending now', items: NAMES.map((t, i) => ({ id: `nt${i}`, play: `nt${i}`, title: t, art: A('wide', i + 3, t) })) }], more: false, profiles: [] }));
app.get('/api/netflix/title/:id', (req, res) => res.json(NF_TITLE));
app.all(/^\/api\//, (req, res) => res.json({}));
app.use(express.static(PUBLIC));
const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
let browser = null;
async function cleanup() { if (browser) await browser.cleanup(); server.closeAllConnections(); server.close(); }
const guard = setTimeout(async () => { console.log('FAIL the test took over 120 s: stopped'); await cleanup(); process.exit(1); }, 120e3);

// ---- Measured in the page (each runs in the page: no closures) -------------------------------------------------------------
// The screen's common faults under `scope`: wider than the screen, parts outside it, controls over each other, a button's
// words on two lines, and on a phone targets under 44 px and words under 15 px.
function faults(scope, phone) {
  const W = innerWidth, H = innerHeight, out = { wide: [], outside: [], over: [], wrapped: [], small: [], tiny: [] };
  const root = document.querySelector(scope);
  const name = (el) => { const t = (el.textContent || '').trim().replace(/\s+/g, ' '); return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/)[0] : ''}${t ? ` “${t.slice(0, 22)}”` : el.getAttribute('aria-label') ? ` [${el.getAttribute('aria-label')}]` : ''}`; };
  const seen = (el) => { if (!el || !el.isConnected) return false; const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return false; } return !el.closest('.sr-only'); };
  const scroller = (el) => { for (let e = el.parentElement; e && e !== root; e = e.parentElement) { const cs = getComputedStyle(e); if (/(auto|scroll|hidden)/.test(cs.overflowX) && e.scrollWidth > e.clientWidth + 1) return e; } return null; };
  // What of it is on the screen: its box cut by every box above it that clips (a list scrolled under the picture is not seen).
  const visible = (el) => { const r = el.getBoundingClientRect(); let c = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; for (let e = el.parentElement; e && e.nodeType === 1; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') { const q = e.getBoundingClientRect(); c = { left: Math.max(c.left, q.left), top: Math.max(c.top, q.top), right: Math.min(c.right, q.right), bottom: Math.min(c.bottom, q.bottom) }; } } return c.right - c.left > 1 && c.bottom - c.top > 1 ? c : null; };
  if (document.documentElement.scrollWidth > W + 0.5) out.wide.push(`the page is ${document.documentElement.scrollWidth}px wide`);
  if (!root) return out;
  // (A sticky part, such as the X of Netflix's sheet, is meant to ride over what scrolls under it.)
  const ctl = [...root.querySelectorAll('a[href], button, input, [role="button"], [role="slider"]')].filter(seen).filter(el => getComputedStyle(el).pointerEvents !== 'none' && visible(el) && getComputedStyle(el).position !== 'sticky');
  for (const el of root.querySelectorAll('*')) {
    if (!seen(el) || el.closest('svg, .page-art, .nft-top img, .rw, .chips')) continue;
    const r = el.getBoundingClientRect(), s = scroller(el);
    const box = s ? s.getBoundingClientRect() : { left: 0, right: W };
    if (r.right > Math.min(W, box.right) + 1 || r.left < Math.max(0, box.left) - 1) { if (!s || r.right > W + 1 || r.left < -1) out.outside.push(`${name(el)} ${Math.round(r.left)}–${Math.round(r.right)}px`); }
  }
  for (let i = 0; i < ctl.length; i++) for (let j = i + 1; j < ctl.length; j++) {
    const a = ctl[i], b = ctl[j]; if (a.contains(b) || b.contains(a)) continue;
    const p = visible(a), q = visible(b);
    if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) { const hit = document.elementFromPoint((Math.max(p.left, q.left) + Math.min(p.right, q.right)) / 2, (Math.max(p.top, q.top) + Math.min(p.bottom, q.bottom)) / 2); if (hit && (a.contains(hit) || b.contains(hit))) out.over.push(`${name(a)} and ${name(b)}`); }
  }
  for (const el of ctl.filter(e => e.matches('.btn, .cap, .season-pick, .chip, .ss-tile, .toast-act, .mi'))) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), tops = new Set();
    for (let n; (n = w.nextNode());) { if (!n.textContent.trim() || !seen(n.parentElement)) continue; const rg = document.createRange(); rg.selectNodeContents(n); for (const q of rg.getClientRects()) if (q.width > 1) tops.add(Math.round(q.top + q.height / 2)); }
    if ([...tops].some(t => [...tops].some(u => Math.abs(t - u) > 4))) out.wrapped.push(name(el));
  }
  if (phone) {
    for (const el of ctl) { const r = el.getBoundingClientRect(); if ((r.height < 43.5 || r.width < 43.5) && !el.matches('.seek, .ep, .nft-ep')) out.small.push(`${name(el)} ${Math.round(r.width)}×${Math.round(r.height)}`); }
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    // (The 10 and 30 drawn in the skip buttons' marks are a picture, not words.)
    for (let n; (n = w.nextNode());) { const el = n.parentElement; if (!n.textContent.trim() || !seen(el) || el.closest('#dock, svg')) continue; const px = parseFloat(getComputedStyle(el).fontSize); if (px < 14.5) out.tiny.push(`${name(el)} ${px}px`); }
  }
  return out;
}
const report = async (tab, scope, where) => {
  const phone = tab.size.width <= 640 || tab.size.height <= 520;
  const f = await tab.call(faults, scope, phone);
  none(f.wide, `${where} no sideways scroll`);
  none(f.outside, `${where} nothing outside the screen`);
  none(f.over, `${where} no controls over each other`);
  none(f.wrapped, `${where} buttons on one line`);
  if (phone) { none(f.small, `${where} targets 44px or more`); none(f.tiny, `${where} words 15px or more`); }
};
// A picture of the screen as it is, scrolled or not (DEVICES_SHOTS). (headless-chrome.mjs's own clips the page from its top,
// which drew a scrolled page shifted down under a black band.)
const snap = async (tab, name) => { if (!SHOTS) return; const r = await tab.s('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64')); };
const box = (tab, sel) => tab.call((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, shown: r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' }; }, sel);
const shown = async (tab, sel) => { const b = await box(tab, sel); return !!b && b.shown; };

// ---- A film's page ----------------------------------------------------------------------------------------------------------
async function filmPage(tab) {
  const z = tab.size.id, phone = z === 'phone', where = `film ${z}:`;
  await tab.go('index.html#/movie/plex1/m1');
  ok(await tab.until('!!document.querySelector(".movie-head .row-btns .btn")', 9000), `${where} the page is drawn`);
  await tab.call(() => document.fonts.ready.then(() => new Promise(r => setTimeout(r, 200))));
  await snap(tab, `film-${z}`);
  await report(tab, '.view', where);
  const m = await tab.call(() => {
    const q = (s) => document.querySelector(s), R = (e) => e && e.getBoundingClientRect(), vis = (e) => !!e && R(e).width > 0 && getComputedStyle(e).display !== 'none';
    const line = q('.tp-meta'), parts = line ? [...line.children].filter(vis) : [];
    const btns = q('.tp-head .row-btns'), main = q('.tp-head .row-btns > .btn'), more = q('.tp-head .more-btn'), over = q('#start-over'), next = q('.tp-queue'), sum = q('.tp-head .show-sum');
    const mid = (e) => R(e).top + R(e).height / 2;
    return { art: vis(q('.tp-art')) ? [R(q('.tp-art')).top, R(q('.tp-art')).left, R(q('.tp-art')).width, R(q('.tp-art')).height] : null,
      logo: vis(q('.title-logo')) ? [R(q('.title-logo')).width, R(q('.title-logo')).height] : null,
      lineShown: vis(line), plainShown: vis(q('.tp-plain')), plain: (q('.tp-plain') || {}).textContent, oneLine: line ? new Set(parts.map(p => Math.round(mid(p)))).size === 1 && line.scrollWidth <= line.clientWidth + 1 : false,
      firstDot: parts[0] ? getComputedStyle(parts[0], '::before').content : '', srcHidden: !vis(q('.tp-src')), genresHidden: [...line.querySelectorAll('.g')].filter(g => !vis(g)).map(g => g.textContent),
      words: parts.map(p => p.textContent).join('|'),
      resumeRow: vis(main) && vis(more) && Math.abs(mid(main) - mid(more)) < 2, secondRow: vis(over) && vis(next) && Math.abs(mid(over) - mid(next)) < 2 && R(over).top > R(main).bottom - 1,
      sumAfter: vis(sum) && vis(btns) && R(sum).top >= R(btns).bottom - 1, upNextShown: vis(next), resume: main ? main.innerText.replace(/\s+/g, ' ').trim() : '' };
  });
  if (phone) {
    ok(m.art && m.art[0] <= 0.5 && m.art[1] <= 0.5 && Math.abs(m.art[2] - 390) < 1 && m.art[3] >= 330, `${where} the art is the top of the page, the screen’s width (${m.art})`);
    ok(m.logo && m.logo[0] <= 260.5 && m.logo[1] <= 64.5, `${where} the logo inside 260×64 (${m.logo})`);
    ok(m.lineShown && !m.plainShown && m.oneLine && /^(none|normal)$/.test(m.firstDot), `${where} the facts on one line, no dot first (${m.words})`);
    ok(!m.genresHidden.length || m.srcHidden, `${where} the source’s name comes off before the genres (${m.genresHidden})`);
    ok(m.resumeRow && m.secondRow && m.sumAfter, `${where} Resume and ⋯ on one line, Start over and Up Next under them, the synopsis after (${JSON.stringify({ r: m.resumeRow, s: m.secondRow, sum: m.sumAfter })})`);
    ok(m.resume === 'Resume 1 h 17 min left', `${where} Resume says the time left (${m.resume})`);
    const before = queued.length;
    await tab.press('.tp-queue', { stay: true });
    ok(await tab.until('(() => { const t = document.querySelector("#toast"); return !!t && !t.hidden && /Added to Up Next/.test(t.textContent); })()', 3000) && queued.length === before + 1 && queued[queued.length - 1].id === 'm1', `${where} Up Next adds the film`);
    // A tall logo and a long list of genres, never started: Play alone on its line with ⋯, the line still one line.
    await tab.go('index.html#/movie/plex1/m2');
    await tab.until('!!document.querySelector(".movie-head .row-btns .btn")', 9000);
    await tab.call(() => document.fonts.ready);
    const n = await tab.call(() => { const l = document.querySelector('.tp-meta'), g = document.querySelector('.title-logo').getBoundingClientRect(); return { one: l.scrollWidth <= l.clientWidth + 1, src: getComputedStyle(document.querySelector('.tp-src')).display, logo: [g.width, g.height] }; });
    ok(n.one && n.src === 'none' && n.logo[1] <= 64.5 && n.logo[0] <= 260.5, `${where} a tall logo and six genres: the logo in its box, one line, the source’s name off (${JSON.stringify(n)})`);
    await report(tab, '.view', `${where} (a tall logo)`);
  } else {
    ok(!m.lineShown && m.plainShown && m.plain === '2025 · 1 h 57 min · R · Thriller, Mystery, Crime · Home server' && !m.upNextShown, `${where} the facts as one line of words as before, no phone parts (${m.plain})`);
    ok(m.resume === 'Resume 1h 17m left', `${where} Resume says the time left as before (${m.resume})`);
  }
}

// ---- A show's page, its seasons and episodes ------------------------------------------------------------------------------
const showState = () => {
  const q = (s) => document.querySelector(s), R = (e) => e.getBoundingClientRect(), vis = (e) => !!e && R(e).width > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
  const eps = [...document.querySelectorAll('.tp-eps .ep')].filter(vis);
  const sheet = q('.ss-sheet'), s = sheet && R(sheet), tiles = sheet ? [...sheet.querySelectorAll('.ss-tile')] : [];
  return { scrollY: Math.round(scrollY), route: (history.state && history.state.r) || location.hash,
    pick: vis(q('.season-pick')) ? q('.season-pick').textContent.trim() : '', count: vis(q('.season-n')) ? q('.season-n').textContent.trim() : '',
    chips: [...document.querySelectorAll('.season-chips .chip')].filter(vis).length,
    eps: eps.map(e => { const a = R(e.querySelector('.art')), t = e.querySelector('.t'), d = e.querySelector('.d'); return { l: Math.round(R(e).left), top: Math.round(R(e).top), art: [Math.round(a.width), Math.round(a.height)], tH: Math.round(R(t).height), tLine: parseFloat(getComputedStyle(t).lineHeight), d: d.innerText.trim(), cur: e.classList.contains('current'), lit: getComputedStyle(e).backgroundColor, done: vis(e.querySelector('.done')) }; }),
    sheetOpen: !!sheet && sheet.classList.contains('open') && vis(sheet), sheetIn: !!s && s.left >= 0 && s.right <= innerWidth && s.top >= 0 && s.bottom <= innerHeight,
    cols: new Set(tiles.map(t => Math.round(R(t).left))).size, tiles: tiles.length, on: tiles.filter(t => t.classList.contains('on')).map(t => t.textContent.trim()), ticked: tiles.filter(t => t.querySelector('.ss-done')).map(t => t.querySelector('.ss-name').textContent),
    scrim: vis(q('.ss-scrim')) && getComputedStyle(q('.ss-scrim')).opacity === '1', rowTop: q('.season-row') ? Math.round(R(q('.season-row')).top) : null };
};
async function showPage(tab) {
  const z = tab.size.id, phone = z === 'phone', where = `show ${z}:`;
  await tab.go('index.html#/show/plex1/s1');
  ok(await tab.until('!!document.querySelector(".show-head .row-btns .btn")', 9000), `${where} the page is drawn`);
  await tab.call(() => document.fonts.ready.then(() => new Promise(r => setTimeout(r, 200))));
  await snap(tab, `series-${z}`);
  let s = await tab.call(showState);
  if (!phone) {
    const e = s.eps;
    ok(s.chips === 12 && !s.pick, `${where} the season chips, no season button (${s.chips} chips)`);
    ok(e.length === 8 && e.every(x => x.top === e[0].top) && e[1].l > e[0].l, `${where} the episodes in one sideways row`);
    await report(tab, '.show-head', where);
    return;
  }
  ok(s.scrollY === 0, `${where} the page opens at its top (${s.scrollY})`);
  ok(s.pick === 'Season 3' && s.count === '8 episodes' && s.chips === 0, `${where} one season button and the count, no chips (${s.pick}, ${s.count}, ${s.chips})`);
  const e = s.eps;
  ok(e.length === 8 && e.every((x, i) => !i || (x.top > e[i - 1].top && x.l === e[0].l)), `${where} the episodes run down the page`);
  ok(e.every(x => x.art[0] === 128 && x.art[1] === 72), `${where} each still 128×72 (${e.map(x => x.art.join('×'))[0]})`);
  ok(e[3].tH <= e[3].tLine * 2 + 1 && e[3].tH > e[3].tLine, `${where} a very long name on two lines at most (${e[3].tH}px)`);
  ok(e[2].cur && e[2].d === '23 min left' && e[2].lit !== 'rgba(0, 0, 0, 0)' && e[0].d === '52 min', `${where} the one under way lit with its time left, the others their length (${e[2].d}; ${e[0].d})`);
  ok(e[0].done && e[1].done && !e[2].done && !e[3].done, `${where} the watched ones ticked`);
  await report(tab, '.view', where);
  await tab.call(() => { const r = document.querySelector('.season-row'); scrollTo(0, r.getBoundingClientRect().top + scrollY - 70); });
  await wait(150);
  await snap(tab, `series-list-${z}`);
  await report(tab, '.view', `${where} (at the list)`);
  // The sheet: opened by the button, closed by the dimmed page, Escape, a drag down, the button; a season opens it.
  const open = async () => { await tab.press('.season-pick', { stay: true }); await wait(420); return tab.call(showState); };
  s = await open();
  ok(s.sheetOpen && s.sheetIn && s.cols === 2 && s.tiles === 12 && s.scrim, `${where} the button opens the sheet: inside the screen, two to a row, twelve seasons, the page dimmed (${JSON.stringify({ open: s.sheetOpen, in: s.sheetIn, cols: s.cols, tiles: s.tiles })})`);
  ok(JSON.stringify(s.on) === '["Season 3"]' && JSON.stringify(s.ticked) === '["Season 1","Season 2"]', `${where} the season lit, the watched ones ticked (${s.on}; ${s.ticked})`);
  await snap(tab, `season-sheet-${z}`);
  await report(tab, '.ss-sheet', `${where} the sheet:`);
  await tab.press(null, { point: { x: 195, y: 30 } }); await wait(420);
  s = await tab.call(showState);
  ok(!s.sheetOpen && s.route.endsWith('#/show/plex1/s1'), `${where} the dimmed page closes it, pressing nothing under it (${s.route})`);
  await open(); await tab.key('Escape', 'Escape', 27); await wait(420);
  ok(!(await tab.call(showState)).sheetOpen, `${where} Escape closes it`);
  await open();
  const g = await tab.at('.ss-sheet .shelf-grab', true);
  await tab.drag(g, { x: g.x, y: g.y + 160 }, 8); await wait(500);
  ok(!(await tab.call(showState)).sheetOpen, `${where} a drag down from its handle closes it`);
  await open(); await tab.press('.season-pick', { stay: true }); await wait(420);
  ok(!(await tab.call(showState)).sheetOpen, `${where} the button again closes it`);
  await open();
  await tab.press('.ss-tile[href$="/se5"]', { stay: true });
  ok(await tab.until('(() => { const p = document.querySelector(".season-pick"); return !!p && p.textContent.trim() === "Season 5"; })()', 6000), `${where} a season picked opens it`);
  await wait(300);
  s = await tab.call(showState);
  ok(s.eps.length === 8 && s.eps.every(x => !x.done) && s.eps[0].cur && !s.sheetOpen && s.rowTop !== null && s.rowTop >= 40 && s.rowTop <= 120, `${where} …its episodes listed, the season button at the top under the header (${s.rowTop}px)`);
}

// ---- Netflix's title sheet ----------------------------------------------------------------------------------------------------
async function netflixSheet(tab) {
  const z = tab.size.id, phone = z === 'phone', where = `Netflix’s sheet ${z}:`;
  await tab.go('index.html#/netflix');
  await tab.until('!!document.querySelector(".nfh-hero .nfh-slide .btn")', 9000);
  await tab.call(() => document.querySelector('.nfh-slide.on [data-nf-title]').click());
  ok(await tab.until('!!document.querySelector(".nft-modal .nft-ep")', 6000), `${where} it opens with its episodes`);
  await tab.call(() => document.fonts.ready.then(() => new Promise(r => setTimeout(r, 200))));
  await snap(tab, `netflix-${z}`);
  await report(tab, '.nft-modal', where);
  await tab.call(() => { const s = document.querySelector('.nft-sheet'); s.scrollTop = document.querySelector('.nft-eps-head').offsetTop - 40; });
  await wait(200);
  await snap(tab, `netflix-episodes-${z}`);
  await report(tab, '.nft-modal', `${where} (at the episodes)`);
  const m = await tab.call(() => {
    const R = (e) => e.getBoundingClientRect(), sh = R(document.querySelector('.nft-sheet')), x = R(document.querySelector('.nft-x'));
    const ep = document.querySelector('.nft-ep'), st = R(ep.querySelector('.nft-still')), t = R(ep.querySelector('.nft-ep-t')), p = R(ep.querySelector('.nft-ep-in p'));
    return { sheet: [sh.left, sh.right], x: [x.width, x.height, x.top], still: st.width, beside: t.left >= st.right - 1 && t.top < st.bottom, under: p.top >= st.bottom - 1, right: p.left > st.right };
  });
  if (phone) {
    ok(m.sheet[0] === 0 && m.sheet[1] === 390, `${where} edge to edge (${m.sheet})`);
    ok(m.x[0] >= 44 && m.x[1] >= 44 && m.x[2] >= 0 && m.x[2] < 70, `${where} its X 44px, held at the top as the sheet scrolls (${m.x.map(Math.round)})`);
    ok(m.still === 128 && m.beside && m.under, `${where} each episode’s name and length beside its still, the story under both (${JSON.stringify(m)})`);
  } else ok(m.right && m.still > 128, `${where} each episode as before: its words beside the still (${m.still}px)`);
  await tab.key('Escape', 'Escape', 27);
}

// ---- The player ----------------------------------------------------------------------------------------------------------------
const playerState = () => {
  const q = (s) => document.querySelector(s), R = (e) => e.getBoundingClientRect(), vis = (e) => !!e && R(e).width > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
  const sc = R(q('#screen')), close = R(q('#p-back')), tools = R(q('#player .p-tools')), menu = q('#p-menu'), mr = R(menu);
  const caps = [...document.querySelectorAll('#player .p-tools > *')].filter(vis).map(R);
  return { screen: [sc.left, sc.top, sc.width, sc.height], close: [close.left, close.top, close.right, close.bottom], tools: [tools.left, tools.top, tools.right, tools.bottom],
    capsIn: caps.every(c => c.left >= tools.left - 0.5 && c.right <= tools.right + 0.5), capsLine: new Set(caps.map(c => Math.round(c.top + c.height / 2))).size === 1, label: vis(q('#p-cc-label')),
    bottom: (() => { const b = R(q('#player .p-bottom')); return [b.left, b.top, b.right, b.bottom]; })(), transport: R(q('#player .transport')).top,
    bright: vis(q('#p-bright')), dim: getComputedStyle(q('#dim')).display !== 'none' ? Number(getComputedStyle(q('#dim')).opacity) : -1,
    hidden: q('#controls').classList.contains('hide'), eps: [...document.querySelectorAll('#p-eps .ep')].filter(vis).map(e => ({ cur: e.classList.contains('current'), d: e.querySelector('.d').innerText.trim(), href: e.getAttribute('href') })),
    epsHead: vis(q('#p-eps')) ? q('#p-eps h2').textContent : '', menu: vis(menu) ? [mr.left, mr.top, mr.right, mr.bottom, mr.width] : null, scrim: getComputedStyle(q('#controls'), '::after').content !== 'none',
    title: q('#p-title').textContent };
};
async function openEpisode(tab, id = 'e3-3') {
  await tab.go(`index.html#/play/plex1/${id}`);
  const ok1 = await tab.until(`document.getElementById("p-title").textContent === ${JSON.stringify(EPISODES[id].title)}`, 9000);
  await wait(500);
  // (The stand-in has no stream: its failure card and the loading ring are put away, and the picture painted.)
  await tab.call(async () => {
    const $ = (i) => document.getElementById(i);
    $('perror').hidden = true; $('spinner').hidden = true;
    const c = $('screen'); c.width = 1920; c.height = 1080;
    const img = new Image(); img.src = '/art/bg-1.svg'; await img.decode();
    c.getContext('2d').drawImage(img, 0, 0, 1920, 1080);
  });
  return ok1;
}
async function player(tab) {
  const z = tab.size.id, upright = z === 'phone', side = z === 'land', phone = upright || side, where = `player ${z}:`;
  // A brightness saved earlier on this screen: a phone leaves nothing over its picture; the vehicle and computer dim it.
  await tab.go('index.html#/');
  await tab.call(() => localStorage.setItem('tesflix.brightness', '40'));
  ok(await openEpisode(tab), `${where} an episode opens`);
  if (upright) await tab.until('document.querySelectorAll("#p-eps .ep").length === 8', 5000);
  await snap(tab, `player-${z}`);
  let p = await tab.call(playerState);
  const W = tab.size.width, H = tab.size.height;
  const meets = (a, b) => a[0] < b[2] - 1 && b[0] < a[2] - 1 && a[1] < b[3] - 1 && b[1] < a[3] - 1;
  ok(!meets(p.close, p.tools), `${where} Close and the tools apart`);
  ok(p.capsIn && p.capsLine, `${where} the tools on one line inside their strip`);
  await report(tab, '#player', where);
  if (phone) ok(!p.bright && p.dim === -1, `${where} no brightness, and the level saved earlier leaves nothing over the picture (${p.bright}, ${p.dim})`);
  else ok(p.bright && Math.abs(p.dim - 0.6) < 0.01, `${where} brightness as before, the saved level dimming the picture (${p.dim})`);
  if (upright) {
    ok(p.screen[1] === 0 && p.screen[2] === W && Math.abs(p.screen[3] - W * 9 / 16) < 1, `${where} the picture at the top at 16:9 (${p.screen.map(Math.round)})`);
    ok(p.close[1] >= p.screen[1] && p.close[3] <= p.screen[1] + p.screen[3], `${where} Close over the picture`);
    ok(p.bottom[1] >= p.screen[1] + p.screen[3] - 0.5 && p.transport > p.bottom[1] && p.tools[1] > p.transport && p.label, `${where} under the picture: the title and bar, the play controls, then the tools with Subtitles named`);
    ok(p.epsHead === 'Season 3' && p.eps.length === 8 && p.eps.filter(e => e.cur).length === 1 && p.eps[2].cur && p.eps[2].d === '23 min left', `${where} the season’s episodes under the tools, the one playing lit (${p.epsHead}, ${p.eps.length})`);
    await tab.press(null, { point: { x: W / 2, y: p.screen[3] / 2 } }); await wait(200);
    ok(!(await tab.call(playerState)).hidden, `${where} a tap on the picture leaves the controls shown`);
    // The list scrolls under the picture, not the page; then a tap on an episode plays it.
    await tab.call(() => { const u = document.querySelector('#p-under'); u.scrollTop = u.scrollHeight; });
    await wait(150);
    await snap(tab, `player-list-${z}`);
    await report(tab, '#player', `${where} (scrolled to the episodes)`);
    await tab.press('#p-eps .ep[href$="/e3-4"]', { stay: true });
    ok(await tab.until(`document.getElementById("p-title").textContent === ${JSON.stringify(LONG)}`, 6000), `${where} a tap on an episode plays it`);
    await openEpisode(tab);
    await tab.until('document.querySelectorAll("#p-eps .ep").length === 8', 5000);
  }
  if (side) ok(p.close[0] >= 0 && p.tools[2] <= W && p.bottom[2] >= W - 20 && p.bottom[3] <= H, `${where} the controls inside the screen, nothing held on the right (${p.bottom.map(Math.round)})`);
  if (!phone) ok(p.tools[1] < 60 && p.tools[2] > W - 60 && !p.epsHead, `${where} the tools over the picture at its top right, no episode list`);
  // A menu: a sheet from the foot (upright), standing at the right (on its side), the popover as before elsewhere.
  await tab.press('#p-cc', { stay: true }); await wait(400);
  p = await tab.call(playerState);
  await snap(tab, `player-menu-${z}`);
  if (upright) ok(p.menu && p.menu[0] === 8 && p.menu[2] === W - 8 && p.menu[3] >= H - 9 && p.menu[3] <= H && p.scrim, `${where} Subtitles opens a sheet from the foot over a dimmed player (${p.menu && p.menu.map(Math.round)})`);
  else if (side) ok(p.menu && Math.round(p.menu[4]) === 340 && p.menu[2] >= W - 15 && p.menu[1] <= 11 && p.menu[3] >= H - 9 && p.scrim, `${where} Subtitles opens a sheet standing at the right (${p.menu && p.menu.map(Math.round)})`);
  else ok(p.menu && !p.scrim && p.menu[4] === 380, `${where} Subtitles opens its popover as before (${p.menu && p.menu.map(Math.round)})`);
  await report(tab, '#p-menu', `${where} the menu:`);
  if (phone) {
    await tab.press(null, { point: { x: 40, y: upright ? 300 : 200 } }); await wait(300);
    ok(!(await tab.call(playerState)).menu, `${where} a tap on the dimmed player closes the menu`);
  }
  if (upright) {
    await tab.press('#p-speed', { stay: true }); await wait(400);
    const g = await tab.at('#p-menu .m-grab', true);
    ok(!!g, `${where} the speed menu is a sheet with a handle`);
    if (g) { await tab.drag(g, { x: g.x, y: g.y + 160 }, 8); await wait(300); ok(!(await tab.call(playerState)).menu, `${where} a drag down from its handle closes it`); }
  }
  await tab.call(() => localStorage.removeItem('tesflix.brightness'));
}

// ---- A following screen's player (follow.js) ------------------------------------------------------------------------------
async function following(tab) {
  const z = tab.size.id, phone = z === 'phone' || z === 'land', where = `following ${z}:`;
  await tab.go('index.html#/');
  await wait(600);
  await tab.call(async () => {
    const f = await import('/follow.js');
    f.follow('lead1', { view: 'player', sk: 'plex1', id: 'e3-3', title: 'Low Tide Hotel', sub: 'S3, E3 · Room 12', state: 'paused', duration: 3060, time: 1300, tracks: { subs: [] } }, 'watch', { name: 'Vehicle' });
    await new Promise(r => setTimeout(r, 400));
    document.querySelector('.follow [data-f="vol"]').hidden = false; // (the stand-in sends no sound: shown as a screen that can play it)
    document.querySelector('.follow .controls').classList.remove('hide');
  });
  await wait(200);
  await snap(tab, `follow-${z}`);
  const m = await tab.call(() => {
    const v = document.querySelector('.player.follow'), vol = v.querySelector('[data-f="vol"]'), r = vol.getBoundingClientRect(), bright = v.querySelector('[data-f="bright"]');
    return { inTools: !!vol.closest('.p-tools'), size: [Math.round(r.width), Math.round(r.height)], role: vol.getAttribute('role'), bright: getComputedStyle(bright).display !== 'none', dim: getComputedStyle(v.querySelector('.dim')).display };
  });
  if (phone) {
    ok(m.inTools && m.size[0] === 44 && m.size[1] === 44 && m.role === 'button' && !m.bright && m.dim === 'none', `${where} the sound is one 44px button in the tools, no brightness (${JSON.stringify(m)})`);
    await tab.press('.follow [data-f="vol"]', { stay: true }); await wait(200);
    const on = await tab.call(() => { const vol = document.querySelector('.follow [data-f="vol"]'); return { off: vol.classList.contains('off'), pressed: vol.getAttribute('aria-pressed'), level: localStorage.getItem('tesflix.rearVolume') }; });
    ok(!on.off && on.pressed === 'true', `${where} a tap turns the sound on (${JSON.stringify(on)})`);
  } else ok(!m.inTools && m.role === 'slider' && m.bright && m.dim !== 'none', `${where} the sound slider and brightness as before (${JSON.stringify(m)})`);
  await report(tab, '.player.follow', where);
  await tab.call(async () => (await import('/follow.js')).follow(null));
}

let crashed = null;
try {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  browser = await startChrome(CHROME);
  const LAND = { ...PHONE, id: 'land', width: 844, height: 390 };
  const tabs = [];
  for (const z of [PHONE, LAND, DESK, VEHICLE]) tabs.push(await openTab(browser, z, { base: BASE, shots: SHOTS }));
  // (Each size on its own: one that stops early says so, and the others still finish.)
  await Promise.all(tabs.map(async (t) => {
    try {
      if (t.size.id !== 'land') { await filmPage(t); await showPage(t); await netflixSheet(t); }
      await player(t);
      await following(t);
    } catch (err) { ok(false, `${t.size.id}: ${String(err && err.message || err).split('\n')[0]}`); }
  }));
  for (const t of tabs) ok(!t.errors.length, `${t.size.id}: no script errors${t.errors.length ? ` (${[...new Set(t.errors)].slice(0, 3).join(' | ')})` : ''}`);
} catch (err) { crashed = err; }
clearTimeout(guard);
await cleanup();
if (crashed) { console.log(`FAIL ${crashed.stack || crashed}`); failed++; }
console.log(`\ndevices (title pages and player): ${passed} passed, ${failed} failed, ${((Date.now() - t0) / 1000).toFixed(1)} s${SHOTS ? ` (pictures in ${SHOTS})` : ''}`);
process.exit(failed ? 1 : 0);
