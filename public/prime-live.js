// Prime Video's live pages, as drawn on its page of ours (prime.js): Sports, News, and Live TV with its guide
// (lib/prime-live.js reads them). A live channel ("station") or a live event plays as a title does: Prime Video opens it in
// the person's hidden browser and the vehicle's player takes the picture, live. An event that hasn't begun shows when it
// starts and is not a Play; a later programme in the guide shows its name and time and nothing more.
// The guide is the app's own (YouTube TV's .epg): a row a channel, its logo, what is on as a picture with how far along it
// is, then time running left to right with a line at now; it moves sideways under a finger, and more channels come as its
// end comes into view. Prime Video's category chips sit over it.
import { $, esc } from './util.js';
import { PLAY_DARK, api, clock, toast } from './core.js';
import { fitGuide } from './cards.js';

const PPM = 8, HALF = 30 * 60e3, DAY = 864e5, SPAN = 12 * 3600e3;
let off = 0; // (the server's clock less this screen's: what is on is worked out on the server's)
export const nowMs = () => Date.now() + off;
/** The server's time as it answered (each answer of a live page carries it). */
export const setNow = (n) => { if (Number(n) > 0) off = Number(n) - Date.now(); };

const dayWord = (ms) => { const d = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date(nowMs()).setHours(0, 0, 0, 0)) / DAY); return d <= 0 ? 'Today' : d === 1 ? 'Tomorrow' : new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }); };
/** When an event starts, said plainly: "6:30 PM", "Tomorrow 2:30 AM", "Thu, Dec 10 7:00 PM". */
export const whenText = (ms) => { const w = dayWord(ms); return w === 'Today' ? clock(ms) : `${w} ${clock(ms)}`; };
// (…and inside a sentence: "Starts tomorrow 2:30 AM".)
const startsText = (ms) => `Starts ${whenText(ms).replace(/^Tomorrow /, 'tomorrow ')}`;
const onNow = (s) => (s.airs || []).find(a => a.b <= nowMs() && a.e > nowMs()) || null;
const pctOf = (a) => (a ? Math.max(2, Math.min(100, Math.round((nowMs() - a.b) / (a.e - a.b) * 100))) : 0);
const minsLeft = (a) => { const m = Math.max(1, Math.round((a.e - nowMs()) / 60e3)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min left` : `${m} min left`; };

// ---- The billboard's words for a channel or an event (prime.js bbText for the rest) ---------------------------
/** A channel: its logo, what is on, LIVE and its times, and Watch live. */
export function stationText(s) {
  const a = onNow(s);
  return `${s.logo ? `<img class="pv-st-logo" src="${esc(s.logo)}" alt="${esc(s.name)}" data-onerr="remove">` : ''}
    <h1 class="pv-bb-name">${esc(a ? a.t : s.name)}</h1>
    <div class="line pv-line"><span class="pv-live">LIVE</span><span>${esc(s.name)}</span>${a ? `<span class="pv-dim">${esc(`${clock(a.b)} – ${clock(a.e)}`)}</span>` : ''}</div>
    <div class="row-btns"><button class="btn" type="button" data-play="${esc(s.id)}" data-t="${esc(a ? a.t : s.name)}" data-st="${esc(s.name)}">${PLAY_DARK}Watch live</button></div>`;
}
/** An event: its name (its logo where it has one), LIVE or when it starts, and Play only once it is on. */
export function eventText(v) {
  const tag = v.state === 'live' ? '<span class="pv-live">LIVE</span>' : v.state === 'replay' ? '<span class="atv-badge">Replay</span>' : '<span class="atv-badge">Upcoming</span>';
  const when = v.state === 'soon' && v.at ? `<span>${esc(startsText(v.at))}</span>` : '';
  return `${v.logo ? `<h1 class="atv-name"><img class="bb-logo" src="${esc(v.logo)}" alt="${esc(v.name)}" data-onerr="h1"></h1>` : `<h1 class="pv-bb-name">${esc(v.name)}</h1>`}
    <div class="line pv-line">${tag}${when}${v.rating ? `<span><b class="tag">${esc(v.rating)}</b></span>` : ''}</div>
    ${v.line ? `<div class="bb-meta"><span>${esc(v.line)}</span></div>` : ''}
    ${v.state === 'soon' ? '' : `<div class="row-btns"><button class="btn" type="button" data-play="${esc(v.id)}" data-t="${esc(v.name)}"${v.state === 'live' ? ' data-onair="1"' : ''}>${PLAY_DARK}${v.state === 'live' ? 'Watch live' : 'Play'}</button></div>`}`;
}

// ---- Cards ---------------------------------------------------------------------------------------------
const pic = (u, name) => (u ? `<img loading="lazy" src="${esc(u)}" alt="" data-onerr="noart" data-name="${esc(name)}">` : `<span class="noart">${esc(name)}</span>`);
/** An event: its wide picture with LIVE (or when it starts) in the corner, its name and when under it. Upcoming: no Play. */
export function eventCard(v) {
  const when = v.state === 'live' ? 'Live now' : v.state === 'replay' ? 'Replay' : v.at ? startsText(v.at) : 'Upcoming';
  const tag = v.state === 'live' ? '<span class="live-tag">LIVE</span>' : v.state === 'soon' ? '<span class="live-tag plain">Upcoming</span>' : '';
  const tap = v.state === 'soon' ? `data-soon="${Number(v.at) || 0}"` : `data-play="${esc(v.id)}"${v.state === 'live' ? ' data-onair="1"' : ''}`;
  return `<a class="card wide pv-ev${v.state === 'soon' ? ' soon' : ''}" href="#/prime" ${tap} data-t="${esc(v.name)}" aria-label="${esc(`${v.name}, ${when}`)}"><div class="art">${pic(v.pic, v.name)}${tag}</div>
    <div class="t">${esc(v.name)}</div><div class="s">${esc(when)}</div></a>`;
}
/** A channel: what is on as a picture (its own, which mostly carries the channel's mark), LIVE, and how far along; the
 *  programme, the channel and the time left under it. */
export function stationCard(s) {
  const a = onNow(s), t = a ? a.t : s.name;
  return `<a class="card wide pv-stc" href="#/prime" data-play="${esc(s.id)}" data-t="${esc(t)}" data-st="${esc(s.name)}" aria-label="${esc(`${s.name}, ${t}`)}"><div class="art">${pic((a && a.pic) || s.small, s.name)}<span class="live-tag">LIVE</span>${a ? `<div class="prog"><i data-w="${pctOf(a)}"></i></div>` : ''}</div>
    <div class="t">${esc(t)}</div><div class="s">${esc(a ? `${s.name} · ${minsLeft(a)}` : s.name)}</div></a>`;
}

// ---- The guide ---------------------------------------------------------------------------------------------
let G = null; // what is drawn: {chip, chips, rows, page, more, t0, end, loading}
let kept = null; // where the channels were scrolled to, {chip, top}: the guide opens there again
const x = (ms) => Math.round((ms - G.t0) / 60e3 * PPM);
const on = (a) => a.b <= nowMs() && a.e > nowMs();
const ARROW = (d) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

function cell(s, a, i, all) {
  const live = on(a), until = all[i + 1] ? Math.min(a.e, all[i + 1].b) : a.e, l = live ? 0 : Math.max(0, x(a.b)), r = Math.min(x(G.end), x(until));
  if (r - l < 30) return '';
  return `<a class="epg-cell${live ? ' on' : ''}" href="#/prime/live" ${live ? `data-play="${esc(s.id)}" data-st="${esc(s.name)}"` : `data-later="${a.b}"`} data-cl="${l}" data-cw="${r - l - 6}" data-t="${esc(a.t)}" title="${esc(a.t)}"><span class="epg-txt"><span class="epg-when">${a.b < G.t0 ? '‹ ' : ''}${esc(clock(a.b))}</span><span class="epg-title">${esc(a.t)}</span></span></a>`;
}
function rowHtml(s) {
  const a = onNow(s), t = a ? a.t : s.name, tap = `data-play="${esc(s.id)}" data-t="${esc(t)}" data-st="${esc(s.name)}"`;
  const airs = (s.airs || []).filter(q => q.e > G.t0 && q.b < G.end);
  return `<div class="epg-row" data-row="${esc(s.id)}" data-st="${esc(s.name)}"><div class="epg-chan"><a class="chan-logo" href="#/prime/live" ${tap} aria-label="${esc(`${s.name}, ${t}`)}">${s.logo ? `<img loading="lazy" src="${esc(s.logo)}" alt="">` : `<span>${esc(s.name.slice(0, 6))}</span>`}</a><a class="chan-thumb" href="#/prime/live" ${tap} tabindex="-1" aria-hidden="true">${a && a.pic ? `<img loading="lazy" src="${esc(a.pic)}" alt="">` : ''}<i class="epg-prog" data-w="${pctOf(a)}"></i></a></div><div class="epg-line" data-wide="1">${airs.map((q, i) => cell(s, q, i, airs)).join('')}</div></div>`;
}
// Sizes and places are set from here (the page's rules allow no styles written into the markup).
function place(root) {
  const W = x(G.end);
  root.querySelectorAll('[data-wide]').forEach(e => { e.style.width = `${W}px`; });
  root.querySelectorAll('.epg-cell[data-cl]').forEach(e => { e.style.left = `${e.dataset.cl}px`; e.style.width = `${e.dataset.cw}px`; });
  root.querySelectorAll('.epg-hours span[data-cl]').forEach(e => { e.style.left = `${e.dataset.cl}px`; });
}
// A programme partly off the left keeps its words in view: they are moved to the box's visible end.
function pin(sc) {
  const s = sc.scrollLeft;
  sc.querySelectorAll('.epg-cell').forEach((c) => {
    const d = s - Number(c.dataset.cl), w = Number(c.dataset.cw), v = d > 0 && d < w - 70 ? Math.round(d) : 0;
    if ((c.pinned || 0) === v) return;
    c.pinned = v;
    const t = c.firstElementChild; t.style.transform = v ? `translateX(${v}px)` : ''; t.style.maxWidth = v ? `${w - v}px` : '';
  });
}
function placeNow() {
  const n = $('pv-now'), t = $('pv-now-tag'), px = x(nowMs());
  const sc = $('pv-in'), gone = !!sc && px < sc.scrollLeft;
  if (n) { n.style.left = `calc(var(--epg-left) + ${px}px)`; n.hidden = gone; }
  if (t) { t.style.left = `${px}px`; t.hidden = gone; }
}
const hoursHtml = () => { let h = ''; for (let t = Math.ceil(G.t0 / HALF) * HALF; t < G.end; t += HALF) h += `<span data-cl="${x(t)}">${esc(clock(t))}</span>`; return h; };
const chipsHtml = () => (G.chips.length ? `<nav class="chips pv-cats" aria-label="Kinds of channel">${G.chips.map(c => `<button class="chip${c.id === G.chip ? ' on' : ''}" type="button" data-chip="${esc(c.id)}"${c.id === G.chip ? ' aria-pressed="true"' : ' aria-pressed="false"'}>${esc(c.label)}</button>`).join('')}</nav>` : '');

/** The guide's place on the Live TV page (its chips and its grid), for prime.js to put after the events; `note`, the page's
 *  line about picture quality, goes beside its heading, where it takes none of the guide's height. */
export const guideHtml = () => `<h2>Your stations</h2><div id="pv-chips"></div><div id="pv-guide"></div>`;
/** Draw the guide from Live TV's answer's `guide` ({chip, chips, stations, page, more}). */
export function startGuide(g) {
  const t0 = Math.floor(nowMs() / HALF) * HALF;
  G = { chip: g.chip || 'all', chips: g.chips || (G && G.chips) || [], rows: [...(g.stations || [])], page: g.page || 1, more: !!g.more, t0, end: t0, loading: false };
  drawGuide();
}
function spanEnd() { let e = G.t0 + 3 * 3600e3; for (const s of G.rows) for (const a of s.airs || []) e = Math.max(e, a.e); return Math.min(e, G.t0 + SPAN); }
// Which programme each channel has on: when that changes, the guide is drawn again (a cell is marked on, and playable, as it is drawn).
const sigNow = () => G.rows.map(r => (onNow(r) || {}).b || 0).join();
function drawGuide() {
  const el = $('pv-guide');
  if (!el || !G) return;
  if ($('pv-chips')) $('pv-chips').innerHTML = chipsHtml();
  G.end = spanEnd();
  G.sig = sigNow();
  if (!G.rows.length) { el.innerHTML = `<p class="muted">${G.chip === 'favorites' ? 'No favorite channels yet. Add them with the heart in Prime Video’s own guide.' : 'No free channels of this kind are on right now.'}</p>`; return; }
  el.innerHTML = `<div class="epg glass pv-epg"><div class="epg-head"><div class="epg-ctl"><span class="epg-day" id="pv-day">Today</span><button class="epg-live" id="pv-golive" type="button" data-epg-live="1" hidden>LIVE</button><button class="epg-arrow" type="button" data-epg="-1" aria-label="Earlier" disabled>${ARROW('M15 6l-6 6 6 6')}</button><button class="epg-arrow" type="button" data-epg="1" aria-label="Later">${ARROW('M9 6l6 6-6 6')}</button></div><div class="epg-hours"><div class="epg-line" id="pv-hours" data-wide="1">${hoursHtml()}<b class="epg-now-tag" id="pv-now-tag" aria-label="Now"></b></div></div></div><div class="epg-in" id="pv-in"><div class="epg-rows">${G.rows.map(rowHtml).join('')}<i class="epg-now" id="pv-now"></i></div><div class="pv-tail" id="pv-gend"></div></div></div>`;
  place(el); placeNow();
  fitGuide();
  const sc = $('pv-in');
  if (kept && kept.chip === G.chip) sc.scrollTop = kept.top;
  let pinning = false, x0 = 0;
  sc.addEventListener('scroll', () => {
    kept = { chip: G.chip, top: sc.scrollTop };
    if (sc.scrollLeft === x0) return; // (up and down: nothing here moves)
    x0 = sc.scrollLeft;
    if (!pinning) { pinning = true; requestAnimationFrame(() => { pinning = false; pin(sc); }); }
    $('pv-hours').style.transform = `translateX(${-sc.scrollLeft}px)`;
    placeNow();
    el.querySelector('[data-epg="-1"]').disabled = sc.scrollLeft < 4;
    $('pv-golive').hidden = sc.scrollLeft < 4; // (moved on from now: one press comes back to what is on)
    el.querySelector('[data-epg="1"]').disabled = sc.scrollLeft > sc.scrollWidth - sc.clientWidth - 4;
    $('pv-day').textContent = dayWord(G.t0 + sc.scrollLeft / PPM * 60e3);
  }, { passive: true });
  // More channels as the end of the list comes into view, as Prime Video's own guide has them.
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es, io) => {
    if (!es.some(e => e.isIntersecting) || !$('pv-now') || !G) return;
    if (!G.more) return io.disconnect();
    moreStations();
  }, { root: sc, rootMargin: '900px' }).observe($('pv-gend'));
}
async function moreStations() {
  if (G.loading || !G.more) return;
  const g = G;
  g.loading = true;
  let held = false;
  $('pv-gend').innerHTML = '<div class="epg-row pv-sk"><div class="epg-chan"><span class="chan-logo sk"></span></div></div>';
  try {
    let r, add = [];
    const have = new Set(g.rows.map(s => s.id));
    // (The server reads Live TV again each minute while it is open, and its guide's parts then start again from the first:
    //  it answers an earlier part than asked, with channels already here, and is asked on until a new part comes.)
    for (let k = 0; k < 12; k++) {
      r = await api(`/api/prime/guide?chip=${encodeURIComponent(g.chip)}&page=${g.page + 1}`, { timeout: 60000 });
      if (G !== g || !$('pv-in')) return;
      setNow(r.now);
      if (r.wait) { held = true; setTimeout(() => { g.loading = false; }, 15000); return; } // (a title is open: asked again later)
      add = (r.stations || []).filter(s => !have.has(s.id));
      if (add.length || !r.more || !(Number(r.page) < g.page + 1)) break;
    }
    g.rows.push(...add); g.page = Math.max(g.page + 1, Number(r.page) || 0); g.more = !!r.more && add.length > 0;
    const tmp = document.createElement('div'); tmp.innerHTML = add.map(rowHtml).join('');
    place(tmp); const sc = $('pv-in'); while (tmp.firstChild) $('pv-now').before(tmp.firstChild);
    pin(sc);
  } catch { g.more = false; }
  finally { if (!held) g.loading = false; if ($('pv-gend')) $('pv-gend').innerHTML = ''; }
}
/** Keep what is on now in step (the line, the bars): every half minute while the guide is up. */
export function tickGuide() {
  if (!G || !$('pv-now')) return false;
  if (G.sig !== sigNow()) { const at = $('pv-in').scrollLeft; drawGuide(); if ($('pv-in')) $('pv-in').scrollLeft = at; } // (a programme began: the channels stay where they were, as `kept`)
  placeNow();
  $('pv-in').querySelectorAll('.epg-row').forEach(r => { const s = G.rows.find(q => q.id === r.dataset.row), p = r.querySelector('.epg-prog'); if (s && p) p.style.width = `${pctOf(onNow(s))}%`; });
  return true;
}
async function pickChip(id) {
  if (!G || G.chip === id) return;
  const g = { ...G, chip: id, rows: [], page: 1, more: false };
  G = g;
  if ($('pv-chips')) $('pv-chips').innerHTML = chipsHtml();
  $('pv-guide').innerHTML = '<div class="epg glass pv-epg pv-wait"><div class="epg-row pv-sk"><div class="epg-chan"><span class="chan-logo sk"></span><span class="chan-thumb sk"></span></div></div></div>';
  let r;
  try { r = await api(`/api/prime/guide?chip=${encodeURIComponent(id)}`, { timeout: 60000 }); }
  catch (err) { if (G === g && $('pv-guide')) $('pv-guide').innerHTML = `<p class="err">${esc((err && err.message) || 'Prime Video didn’t answer.')}</p>`; return; }
  if (G !== g || !$('pv-guide')) return;
  setNow(r.now);
  if (r.wait) { $('pv-guide').innerHTML = '<p class="muted">Close what is playing to change the guide.</p>'; return; }
  G.rows = r.stations || []; G.page = r.page || 1; G.more = !!r.more;
  drawGuide();
}

// ---- What a tap does in the guide (prime.js plays what has data-play) ------------------------------------------
// Dragging the guide sideways with a mouse (a finger scrolls it by itself); a drag is not taken for a tap.
let drag = null, dragged = false;
document.addEventListener('pointerdown', (e) => { const sc = e.target.closest && e.target.closest('#pv-in'); dragged = false; if (sc && e.pointerType === 'mouse' && !e.target.closest('.epg-chan')) drag = { sc, x: e.clientX, at: sc.scrollLeft }; });
document.addEventListener('pointermove', (e) => { if (!drag) return; const d = e.clientX - drag.x; if (Math.abs(d) > 6) dragged = true; if (dragged) drag.sc.scrollLeft = drag.at - d; });
document.addEventListener('pointerup', () => { drag = null; });
/** A tap on the Prime Video page that is the guide's or a live card's own (true when it was): a chip, the arrows, a later
 *  programme or an event not yet begun. */
export function liveTap(e) {
  if (dragged) { dragged = false; e.preventDefault(); return true; }
  const c = e.target.closest('[data-chip]'); if (c) { e.preventDefault(); pickChip(c.dataset.chip); return true; }
  if (e.target.closest('[data-epg-live]')) { const sc = $('pv-in'); if (sc) sc.scrollTo({ left: 0, behavior: 'smooth' }); return true; }
  const n = e.target.closest('[data-epg]'); if (n) { const sc = $('pv-in'); if (sc) sc.scrollBy({ left: Number(n.dataset.epg) * 60 * PPM, behavior: 'smooth' }); return true; }
  const l = e.target.closest('[data-later]');
  if (l && Number(l.dataset.later) <= nowMs() && l.closest('[data-row]')) { // (it has begun since the guide was drawn: it plays)
    const row = l.closest('[data-row]'); l.dataset.play = row.dataset.row; l.dataset.st = row.dataset.st || ''; l.removeAttribute('data-later'); l.classList.add('on');
    return false;
  }
  if (l) { e.preventDefault(); const b = Number(l.dataset.later), row = l.closest('[data-st]'); toast(`${l.dataset.t} · ${dayWord(b) === 'Today' ? '' : `${dayWord(b)} `}${clock(b)}${row ? ` on ${row.dataset.st}` : ''}`); return true; }
  const s = e.target.closest('[data-soon]');
  if (s) { e.preventDefault(); const at = Number(s.dataset.soon); toast(at ? `${s.dataset.t} starts ${startsText(at).slice(7)}.` : `${s.dataset.t} hasn’t started yet.`); return true; }
  return false;
}
/** The guide's channels as it shows them (its chip), when `el`, the thing tapped, is in it: {list: [{sk, id, name, t}], i}
 *  for the player's next and previous (`t`: what is on, as the guide's own tap names it). Null for anything else. */
export function guideRing(el) {
  const row = G && el.closest('#pv-guide .epg-row[data-row]');
  if (!row) return null;
  return { list: G.rows.map(s => ({ sk: 'prime', id: s.id, name: s.name, t: (onNow(s) || {}).t || s.name })), i: G.rows.findIndex(s => s.id === row.dataset.row) };
}
/** Leave the guide (the page is being left or drawn again). */
export function stopGuide() { G = null; }
