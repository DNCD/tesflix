// Scores in the player (lib/scores.js): a strip UNDER the picture, for a person who turned it on in Settings → Playback → Scores. The
// scoreboard button in the player's tools (and in a multi-view's layout pill: the tools aren't there) shows and hides it;
// whether it shows is kept on this screen. With it showing, the picture and everything laid over it end above it
// (style.css #player.sc-on): nothing is covered.
//
// Scrolling: the games move left on one layer (a transform, each animation frame), about 60 px a second on a screen 1920
// wide; a drag moves them either way, and they wait 3 s after it is let go. Each league's run starts with its pill, and
// the tab at the left edge names the league whose games are at the left. "A page at a time": one league's games that fit
// whole, 5 s a page, a league with more taking several pages in turn (its tab says which, "2/3"); a swipe goes to the next
// or the last page. With reduced motion, pages and no movement between them.
//
// Never on the small player, a following screen or an upright phone; it asks the server every 20 s while it shows, and
// not at all while it doesn't (hidden, the player put away, the tab hidden). Whatever goes wrong, it shows nothing.
import { $, esc, onPhone, onPhoneChange } from './util.js';
import { api, clock, pref, session, sized } from './core.js';
import { blurred, isFav, leagueAt, loser, ordered, pageSteps, pagesOf, speedFor, stepOn } from './scoresview.js';

const EVERY = 20e3, KEEP_FOR = 5 * 60e3, WAIT = 3000, PAGE_MS = 5000, SWIPE = 40;
const motion = matchMedia('(prefers-reduced-motion: reduce)'), reduced = () => motion.matches;
const S = { data: null, at: 0, timer: 0, asking: false, sig: '', mode: '', raf: 0, page: null, held: null, x: 0, half: 0, marks: [], holdUntil: 0, last: 0, lg: '' };

/** Offered on this server and turned on by this person: the button shows. */
const offered = () => !!session.scoresOk && !!session.scores;
const wanted = () => offered() && pref.get('scoresShown', true);
const visible = () => wanted() && !$('player').hidden && !onPhone() && !document.body.classList.contains('following') && !document.hidden;
const buttons = () => [$('p-sc'), $('mv-sc')].filter(Boolean);

/** The scoreboard button pressed: the strip shows or goes, and this screen remembers which. */
export function toggleScores() { pref.set('scoresShown', !pref.get('scoresShown', true)); sync(); }
/** Settings → Playback → Scores changed this person's settings (or the session was taken again): drawn as they now are,
 *  a league just unticked gone at once, and the server asked again now (not at the next 20 s). */
export function scoresChanged(settings) {
  if (settings) {
    session.scores = !!settings.on; S.sig = '';
    if (S.data) S.data = { ...S.data, on: !!settings.on, settings, leagues: S.data.leagues.filter(l => (settings.leagues || []).includes(l.id)) };
  }
  sync();
  if (settings && S.timer) ask();
}

/** The buttons drawn again (a multi-view's pill is made after the player opens: multiview.js). */
export const scoresSync = () => sync();

// Whether the strip asks, and shows: worked out again whenever anything it hangs on changes.
function sync() {
  const pressed = wanted();
  for (const b of buttons()) { b.hidden = !offered(); b.classList.toggle('on', pressed); b.setAttribute('aria-pressed', String(pressed)); }
  const go = visible();
  if (go && !S.timer) { ask(); S.timer = setInterval(ask, EVERY); }
  if (!go && S.timer) { clearInterval(S.timer); S.timer = 0; }
  if (S.data && Date.now() - S.at > KEEP_FOR) S.data = null; // (nothing new for a while: nothing shown rather than old scores)
  const games = !!S.data && S.data.on && S.data.leagues.length > 0;
  show(go && games);
}
async function ask() {
  if (S.asking) return;
  S.asking = true;
  try {
    const r = await api('/api/scores', { timeout: 15000 });
    if (r && Array.isArray(r.leagues)) { S.data = r; S.at = Date.now(); if (!r.on) session.scores = false; }
  } catch {} finally { S.asking = false; } // (nothing to say: the last answer stays a while, then nothing shows)
  sync();
}

// ---- Showing it ------------------------------------------------------------------------------------------------------
function show(on) {
  const strip = $('sc-strip'), pl = $('player');
  if (!strip) return;
  if (on !== !strip.hidden) {
    strip.hidden = !on;
    pl.classList.toggle('sc-on', on);
    if (on) S.sig = ''; else stop();
    dispatchEvent(new Event('resize')); // (a multi-view lays its tiles' controls over the picture again: multiview.js place)
  }
  if (on) draw(); // (shown first: what is drawn is measured)
}
function stop() { cancelAnimationFrame(S.raf); S.raf = 0; clearInterval(S.page && S.page.timer); S.page = null; S.held = null; }

const said = (g) => {
  if (g.state !== 'pre' || !g.start) return g.detail;
  const d = new Date(g.start), today = new Date();
  return d.toDateString() === today.toDateString() ? clock(g.start) : `${d.toLocaleDateString([], { weekday: 'short' })} ${clock(g.start)}`;
};
const logo = (u, cls = '') => (u ? `<img${cls ? ` class="${cls}"` : ''} src="${esc(sized(u, 96, 96))}" alt="" draggable="false">` : '');
function gameHtml(g, lg, st) {
  const lose = loser(g), pre = g.state === 'pre';
  const team = (t, k) => `<span class="sc-t${k === lose ? ' lose' : ''}${isFav(st.teams, lg, t) ? ' fav' : ''}">${logo(t.logo)}${esc(t.abbr)}</span>${pre ? '' : `<span class="sc-s">${esc(t.score)}</span>`}`;
  return `<span class="sc-g${blurred(g, st.spoilers) ? ' hide' : ''}">${g.teams.map(team).join('')}<span class="sc-st${g.state === 'in' ? ' live' : ''}">${esc(said(g))}</span></span>`;
}
const markHtml = (l) => `${logo(l.logo)}<span>${esc(l.name)}</span>`;
function setTab(l, page = '') {
  const tab = $('sc-tab'), k = `${l.id}|${page}`;
  if (S.lg === k) return;
  S.lg = k;
  tab.innerHTML = `${markHtml(l)}${page ? `<small class="sc-pg">${esc(page)}</small>` : ''}`;
}

// The tab as wide as the widest league's (with room for "2/3" in pages): the games' room doesn't change as it changes,
// so a page measured for it is still whole when its tab is shown, and the run doesn't jump.
function fixTab(leagues, paged) {
  const tab = $('sc-tab');
  tab.style.minWidth = '';
  let w = 0;
  for (const l of leagues) { tab.innerHTML = `${markHtml(l)}${paged ? '<small class="sc-pg">8/8</small>' : ''}`; w = Math.max(w, tab.getBoundingClientRect().width); }
  tab.style.minWidth = `${Math.ceil(w)}px`;
  S.lg = '';
}

// The strip drawn afresh when what it shows changes (scores, settings, mode), not with every answer.
function draw() {
  const d = S.data;
  if (!d) return;
  const st = d.settings || {}, mode = reduced() || st.move === 'page' ? 'page' : 'scroll';
  const leagues = d.leagues.map(l => ({ ...l, games: ordered(l.games, l.id, st.teams, st.favFirst) }));
  const sig = JSON.stringify([mode, st.spoilers, st.favFirst, st.teams, leagues, new Date().toDateString()]);
  if (sig === S.sig) return;
  S.sig = sig;
  const keep = S.mode === mode;
  S.mode = mode;
  if (mode === 'scroll') drawRun(leagues, st, keep); else drawPages(leagues, st, keep);
}

// Scrolling: the leagues one after another, twice, on one layer that comes round.
function drawRun(leagues, st, keep) {
  if (!keep) stop();
  clearInterval(S.page && S.page.timer); S.page = null;
  const win = $('sc-win');
  const one = leagues.map(l => `<span class="sc-div" data-l="${esc(l.id)}">${markHtml(l)}</span>${l.games.map(g => gameHtml(g, l.id, st)).join('')}`).join('');
  win.innerHTML = `<div class="sc-run" id="sc-run">${one}${one}</div>`;
  S.leagues = leagues;
  fixTab(leagues, false);
  measure();
  if (!S.raf) { S.last = performance.now(); S.raf = requestAnimationFrame(step); }
}
function measure() {
  const run = $('sc-run');
  if (!run) return;
  S.half = run.scrollWidth / 2;
  const divs = [...run.querySelectorAll('.sc-div')].slice(0, S.leagues.length);
  S.marks = divs.map(el => ({ left: el.offsetLeft, id: el.dataset.l }));
  S.fits = S.half <= $('sc-win').clientWidth; // (all of it fits: it stands still)
  put();
}
function put() {
  const run = $('sc-run');
  if (!run || !S.half) return;
  if (S.fits) S.x = 0; else S.x = ((S.x % S.half) - S.half) % S.half;
  run.style.transform = `translate3d(${S.x.toFixed(1)}px, 0, 0)`;
  const id = leagueAt(S.marks, S.x, S.half), l = S.leagues.find(x => x.id === id);
  if (l) setTab(l);
}
function step(now) {
  const dt = Math.min(100, now - S.last); // (a tab hidden for a while doesn't jump the strip on)
  S.last = now;
  if (!S.held && now > S.holdUntil && !S.fits) S.x -= dt * speedFor($('sc-strip').clientWidth);
  put();
  S.raf = requestAnimationFrame(step);
}

// A page at a time: each league's games, measured as drawn, in pages of whole games that fit; every page in turn.
function drawPages(leagues, st, keep) {
  cancelAnimationFrame(S.raf); S.raf = 0;
  const win = $('sc-win'), at = keep && S.page ? S.page.steps[S.page.i] : null;
  clearInterval(S.page && S.page.timer);
  fixTab(leagues, true);
  // (Measured on one line, out of sight, then put in pages.)
  win.innerHTML = `<div class="sc-measure" aria-hidden="true">${leagues.map(l => l.games.map(g => gameHtml(g, l.id, st)).join('')).join('')}</div>`;
  const widths = [...win.firstChild.children].map(el => el.getBoundingClientRect().width), avail = win.clientWidth;
  let k = 0;
  const html = leagues.map(l => l.games.map(g => gameHtml(g, l.id, st)));
  const counts = leagues.map(l => { const w = widths.slice(k, k + l.games.length); k += l.games.length; return { id: l.id, pages: pagesOf(w, avail) }; });
  const steps = pageSteps(counts.map(c => ({ id: c.id, pages: c.pages.length })));
  let i = at ? steps.findIndex(s => s.league === at.league && s.page === Math.min(at.page, s.of - 1)) : 0;
  S.page = { leagues, html, counts, steps, i: Math.max(0, i), avail, timer: 0 };
  win.innerHTML = '';
  turn(0);
}
function turn(d) {
  const P = S.page;
  if (!P || !P.steps.length) return;
  P.i = stepOn(P.i, d, P.steps.length);
  const s = P.steps[P.i], li = P.leagues.findIndex(l => l.id === s.league), l = P.leagues[li];
  const idx = P.counts[li].pages[s.page];
  setTab(l, s.of > 1 ? `${s.page + 1}/${s.of}` : '');
  $('sc-win').innerHTML = `<div class="sc-page${reduced() || !d ? '' : ' sc-in'}">${idx.map(n => P.html[li][n]).join('')}</div>`;
  clearInterval(P.timer);
  P.timer = setInterval(() => turn(1), PAGE_MS);
}
// The pages again when the strip's width changes (the vehicle's screen turned, the window resized), and the run's length.
function resized() {
  if ($('sc-strip').hidden || !S.data) return;
  if (S.mode === 'page' && S.page && Math.abs($('sc-win').clientWidth - S.page.avail) > 1) { S.sig = ''; draw(); }
  else if (S.mode === 'scroll' && S.leagues) { fixTab(S.leagues, false); measure(); }
}

// ---- Touch: a drag moves the strip, a swipe turns the page; neither is a tap on the picture or a tile's drag ---------
function wire() {
  const strip = $('sc-strip'), win = $('sc-win');
  if (!strip) return;
  // (Its own presses: the player doesn't show or hide its controls, a multi-view doesn't take them for a tile's drag
  //  (multiview.js OWN) and the player isn't swiped down into the small one (playback.js).)
  // (Not its pointer moves: a swipe of the player or a tile's drag passing over it with a mouse carries on.)
  for (const ev of ['click', 'dblclick']) strip.addEventListener(ev, (e) => e.stopPropagation());
  win.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button > 0) return;
    e.preventDefault();
    try { win.setPointerCapture(e.pointerId); } catch {}
    S.held = { id: e.pointerId, x0: e.clientX, at: S.x, on: S.mode === 'scroll' };
    win.classList.toggle('held', S.held.on);
  });
  win.addEventListener('pointermove', (e) => {
    const h = S.held;
    if (!h || e.pointerId !== h.id || !h.on) return;
    S.x = h.at + e.clientX - h.x0;
    put();
  });
  const end = (e) => {
    const h = S.held;
    if (!h || e.pointerId !== h.id) return;
    S.held = null;
    win.classList.remove('held');
    if (h.on) { S.holdUntil = performance.now() + WAIT; return; } // (it waits, then moves on)
    const dx = e.clientX - h.x0;
    if (e.type === 'pointerup' && Math.abs(dx) > SWIPE) turn(dx < 0 ? 1 : -1);
  };
  win.addEventListener('pointerup', end);
  win.addEventListener('pointercancel', end);
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => resized()).observe(strip);
  // What it hangs on: the player shown, put away or closed, the tab, an upright phone. (Not the player's class: this
  // changes it. A multi-view's pill asks for its button itself: scoresSync.)
  new MutationObserver(() => sync()).observe($('player'), { attributes: true, attributeFilter: ['hidden'] });
  document.addEventListener('visibilitychange', sync);
  onPhoneChange(sync);
  motion.addEventListener('change', () => { S.sig = ''; if (!$('sc-strip').hidden) draw(); }); // (hidden: drawn as it shows, show)
}
wire();
