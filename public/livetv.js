// Live TV: the channel guide. One list for every provider a person has added (and Plex Channels, when they have turned it
// on): groups with the same name are one group, Favorites and Recent hold channels from all of them, and a channel says
// which provider it is from only where two share a name.
// The guide is the app's own (.epg, as YouTube TV's and Prime Video's, public/cards.js): a row a channel, its logo, number,
// name and star at the left, then time running left to right with a line at now. What is on plays at a tap; a later
// programme says when it starts. A channel with no guide has its name where its programmes would be, and plays at a tap.
import { $, esc, enc } from './util.js';
import { goTo, routeNow } from './util.js';
import { backdrop, chrome } from './app.js';
import { allSections, api, clock, liveSources, sized, smooth, toast, view } from './core.js';
import { EPG_HALF as HALF, EPG_PPM as PPM, epgDay, epgDragged, epgHead, epgHours, epgNow, epgPin, epgPlace, epgStep, epgWatch, fitGuide, playHref, skeletonChannels } from './cards.js';
import { handChannels } from './playback.js';
import { logoAttrs, tileClass } from './pics.js';

// ---- Live TV ------------------------------------------------------------------------

export let tvTimer = null;
// A group's rows are drawn a batch at a time, more as the end of the list comes near (as YouTube TV's guide draws its
// channels), so a long provider list scrolls as smoothly as a short one.
const BATCH = 40, DAY = 864e5, HOUR = 3600e3;
// How far on the guide goes: a day from now at first, and, where Plex Channels are in the list (their guide goes on), a day
// more each time its end comes near, three days in all. A provider's list goes as far as its guide does (about 12 hours).
const FIRST_END = DAY, MOST = 3 * DAY;
// Plex Channels' guides are asked for a channel at a time (lib/plexlive.js): rows as they are drawn, 12 an ask (several
// asks at once, so the first rows fill first), for the stretch on screen and three hours past it.
const ASK = 12, PAST = 3 * HOUR;
const IDS = { in: 'ltv-in', now: 'ltv-now', tag: 'ltv-now-tag', hours: 'ltv-hours', live: 'ltv-live', day: 'ltv-day' };
let G = null; // what is drawn: {group, list, t0, end, more, shown, left, rowH}
const kept = new Map(); // where each group's channels were scrolled to: the guide opens there again
let lastAll = null; // All as it was last drawn (its parts), kept while another group is open

const x = (ms) => Math.round((ms - G.t0) / 60e3 * PPM);
const W = () => x(G.end);
const asks = (c) => 'later' in c; // (a channel whose guide is asked for apart from the list: Plex Channels)
const onNow = (c, now = Date.now()) => (c.airs || []).find(a => a.b <= now && a.e > now);
const dayWord = (ms) => epgDay(ms, Date.now());
const placeNow = () => epgNow(IDS, x(Date.now()));

// ---- Rows ----------------------------------------------------------------------------
// What Plex's guide says under a programme's name: its season and episode, or a film's year, and New on a first airing.
// (A season that is a year, as a sports channel's "2025", is said as Plex says it: 2025 · E128.)
function subHtml(a) {
  const what = a.se != null && a.ep != null ? `${a.se >= 1900 ? '' : 'S'}${a.se} · E${a.ep}` : a.ep != null ? `E${a.ep}` : a.y ? String(a.y) : '';
  return what || a.nw ? `<span class="epg-sub">${a.nw ? '<b class="epg-new">New</b>' : ''}${what ? `<span>${esc(what)}</span>` : ''}</span>` : '';
}
// `until`: when the next one starts (a programme listed past it is cut there). What is on starts at the left edge.
function cell(c, i, a, k, all, now) {
  const on = a.b <= now && a.e > now, until = all[k + 1] ? Math.min(a.e, all[k + 1].b) : a.e;
  const l = on ? 0 : Math.max(0, x(a.b)), r = Math.min(W(), x(until));
  if (a.e <= now || r - l < 30) return '';
  return `<a class="epg-cell${on ? ' on' : ''}" href="${on ? playHref(c) : `#/tv/${enc(G.group)}`}" ${on ? `data-i="${i}"` : `data-later="${a.b}"`} data-cl="${l}" data-cw="${r - l - 6}" data-t="${esc(a.t)}" title="${esc(a.t)}"><span class="epg-txt"><span class="epg-title">${esc(a.t)}</span>${subHtml(a)}</span></a>`;
}
// Placeholders where a channel's guide is coming: an hour each, from where what is held ends to the end of what is asked.
function waitHtml(c) {
  if (!c.wait) return '';
  const held = (c.airs || []).reduce((m, a) => Math.max(m, a.e), 0);
  let h = '';
  for (let t = Math.max(c.wait[0], held, G.t0); t < Math.min(c.wait[1], G.end) - 20 * 60e3; t += HOUR) {
    const l = x(t), r = Math.min(W(), x(Math.min(t + HOUR, c.wait[1])));
    h += `<span class="epg-skc sk" data-cl="${l}" data-cw="${r - l - 6}" aria-hidden="true"></span>`;
  }
  return h;
}
function lineHtml(c, i) {
  const now = Date.now(), airs = (c.airs || []).filter(a => a.e > G.t0 && a.b < G.end);
  c.drawnOn = (onNow(c, now) || {}).b || 0;
  if (airs.length || c.wait) return airs.map((a, k) => cell(c, i, a, k, airs, now)).join('') + waitHtml(c);
  // No guide: the channel's name where its programmes would be, the whole way along, and it plays.
  return `<a class="epg-cell on ltv-none" href="${playHref(c)}" data-i="${i}" data-cl="0" data-cw="${W() - 6}" title="${esc(c.name)}"><span class="epg-txt"><span class="epg-title">${esc(c.name)}</span></span></a>`;
}
// (No logo: the name's initials, "PN" for Provider News, or a one-word name's first letters.)
const initials = (name) => { const w = String(name || '?').trim().split(/\s+/); return w.length > 1 ? w.map(s => s[0]).join('').slice(0, 4).toUpperCase() : w[0].slice(0, 4); };
const logoHtml = (c) => (c.logo ? `<img loading="lazy" src="${sized(c.logo, 176, 176)}" alt=""${logoAttrs(c)}>` : `<span>${esc(initials(c.name))}</span>`);
// (A logo's tile, dark or white: public/pics.js.)
function rowInner(c, i) {
  const play = playHref(c), a = onNow(c), name = c.num ? `${c.num} ${c.name}` : c.name;
  return `<div class="epg-chan"><a class="chan-logo${tileClass(c)}" data-tile href="${play}" data-i="${i}" aria-label="${esc(a ? `${name}, ${a.t}` : name)}">${logoHtml(c)}</a>`
    + `<a class="ltv-name" href="${play}" data-i="${i}" tabindex="-1" aria-hidden="true">${c.num ? `<span class="num">${c.num}</span>` : ''}<span class="nm">${esc(c.name)}</span>${c.from ? `<span class="from">${esc(c.from)}</span>` : ''}</a>`
    + `<button class="star${c.fav ? ' on' : ''}" type="button" data-fav="${esc(c.id)}" data-sk="${esc(c.sk)}" aria-label="${c.fav ? 'Remove from favorites' : 'Add to favorites'}" aria-pressed="${c.fav}">${c.fav ? '★' : '☆'}</button></div>`
    + `<div class="epg-line" data-wide="1">${lineHtml(c, i)}</div>`;
}
const rowHtml = (c, i) => { G.full.add(i); return `<div class="epg-row" data-ch="${i}">${rowInner(c, i)}</div>`; };
// One row's programmes drawn again where it stands (its guide came, or what is on changed). A row far off screen is an
// empty shell (rows() below): it is drawn whole as it comes near.
function redraw(i) {
  if (!G.full.has(i)) return false;
  const row = rowAt(i);
  if (!row) return false;
  row.lastElementChild.innerHTML = lineHtml(G.list[i], i);
  epgPlace(row, W());
  return true;
}
const rowAt = (i) => { const sc = $(IDS.in); return sc ? sc.firstElementChild.children[i] : null; };
// A long list's rows far off screen are emptied to shells of the same height, and drawn whole again as they come near:
// every drawn row keeps a channel's part that stays put and its programmes, and the browser carries each of them as
// the guide moves sideways (measured at 560 rows: sideways moves took five times as long as with 10). Rows within 30 of
// the screen are whole; a row is emptied once it is 60 away.
const NEAR = 30, FAR = 60;
function rows() {
  const sc = $(IDS.in);
  if (!sc || !G || !G.rowH) return;
  const kids = sc.firstElementChild.children, a = Math.floor(sc.scrollTop / G.rowH), b = Math.ceil((sc.scrollTop + sc.clientHeight) / G.rowH);
  for (const i of [...G.full]) if (i < a - FAR || i > b + FAR) { const r = kids[i]; if (r && !r.contains(document.activeElement)) { r.className = 'epg-row ltv-shell'; r.textContent = ''; G.full.delete(i); } }
  for (let i = Math.max(0, a - NEAR); i < Math.min(G.shown, b + NEAR); i++) {
    if (G.full.has(i)) continue;
    const r = kids[i];
    if (!r) continue;
    r.className = 'epg-row'; r.innerHTML = rowInner(G.list[i], i); G.full.add(i);
    epgPlace(r, W()); epgPin(sc, r);
  }
}

// ---- Guides asked for (Plex Channels) ------------------------------------------------------
// Each channel keeps the stretches it has (`got`), and the one being asked for (`wait`, its placeholders).
const has = (c, f, t) => (c.got || []).some(([a, b]) => a <= f && b >= t) || (!!c.wait && c.wait[0] <= f && c.wait[1] >= t);
function keep(c, f, t) {
  const all = [...(c.got || []), [f, t]].sort((p, q) => p[0] - q[0]), out = [];
  for (const s of all) { const last = out[out.length - 1]; if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else out.push([...s]); }
  c.got = out;
}
function merge(c, airs) {
  const by = new Map((c.airs || []).map(a => [a.b, a]));
  for (const a of airs || []) by.set(a.b, a);
  c.airs = [...by.values()].sort((p, q) => p.b - q.b);
}
// The stretch on screen and three hours past it (whole half hours), within the guide. (Before the guide is drawn: from
// its start, as wide as the window less the channels' part.)
function stretch() {
  const sc = $(IDS.in), from = G.t0 + (sc ? sc.scrollLeft : 0) / PPM * 60e3, wide = ((sc ? sc.clientWidth : innerWidth - 300) - (G.left || 352)) / PPM * 60e3;
  return [Math.max(G.t0, Math.floor(from / HALF) * HALF), Math.min(G.end, Math.ceil((from + Math.max(wide, 0) + PAST) / HALF) * HALF)];
}
// Rows (by their place in the list) whose guide for the stretch on screen is to be asked for: marked as waiting for it,
// and asked for. `drawn`: they are on the page already, and get their placeholders now (else they are drawn with them).
function fill(idx, drawn = true) {
  const g = G, [f, t] = stretch();
  const by = new Map(); // source -> channels to ask for
  for (const i of idx) {
    const c = g.list[i];
    if (!c || !asks(c) || has(c, f, t)) continue;
    c.wait = [f, t];
    if (drawn) redraw(i);
    if (!by.has(c.sk)) by.set(c.sk, []);
    by.get(c.sk).push(i);
  }
  return () => ask(g, f, t, by);
}
async function ask(g, f, t, by) {
  const parts = [];
  for (const [sk, list] of by) for (let k = 0; k < list.length; k += ASK) parts.push([sk, list.slice(k, k + ASK)]);
  await Promise.all(parts.map(async ([sk, part]) => {
    const got = await api(`/api/src/${enc(sk)}/live/guide?ids=${enc(part.map(i => g.list[i].id).join(','))}&from=${f}&to=${t}`).catch(() => null);
    if (G !== g) return;
    const ch = new Map(((got && got.channels) || []).map(c => [c.id, c]));
    for (const i of part) {
      const c = g.list[i], n = ch.get(c.id);
      c.wait = null;
      if (n) { merge(c, n.airs); keep(c, f, t); c.later = false; }
      redraw(i);
    }
    pinNear();
  }));
}
// The rows on screen (and six either side) that haven't the stretch on screen: asked for. (Rows are all one height:
// which are on screen is worked out, not measured.)
// Only rows drawn whole are asked for: a shell's guide is asked for once it is drawn whole again and the list rests there,
// so a long list opened again far down asks for what is around the screen, not for every row.
function fillInView() {
  const sc = $(IDS.in);
  if (!G || !sc || !G.rowH) return;
  const a = Math.max(0, Math.floor(sc.scrollTop / G.rowH) - 6), b = Math.min(G.shown, Math.ceil((sc.scrollTop + sc.clientHeight) / G.rowH) + 6);
  fill(Array.from({ length: Math.max(0, b - a) }, (_, k) => a + k).filter(i => G.full.has(i)))();
}

// ---- The guide -------------------------------------------------------------------------
function draw() {
  const el = $('chans');
  const back = kept.has(G.group) ? { top: kept.get(G.group) } : null;
  G.shown = Math.min(G.list.length, Math.max(BATCH, G.shown || 0));
  const at = back ? Math.floor(back.top / 113) : 0, whole = (i) => i >= at - NEAR && i <= at + 12 + NEAR; // (opened again far down: the rows away from there drawn as shells)
  const asking = fill(Array.from({ length: G.shown }, (_, i) => i).filter(whole), false); // (the rows drawn whole: their guides asked for as they are drawn)
  const html = G.list.slice(0, G.shown).map((c, i) => (whole(i) ? rowHtml(c, i) : `<div class="epg-row ltv-shell" data-ch="${i}"></div>`)).join('');
  el.innerHTML = `<div class="epg glass ltv-epg">${epgHead(IDS, epgHours(G.t0, G.end, x))}<div class="epg-in" id="${IDS.in}"><div class="epg-rows">${html}<i class="epg-now" id="${IDS.now}"></i></div><div class="grid-end" id="ltv-end"></div></div></div>`;
  epgPlace(el, W()); placeNow();
  fitGuide();
  const sc = $(IDS.in), first = sc.querySelector('.epg-row');
  G.left = parseFloat(getComputedStyle(el.firstElementChild).getPropertyValue('--epg-left')) || 352;
  G.rowH = first ? first.offsetHeight : 0;
  if (back) sc.scrollTop = back.top;
  rows();
  let rest = null, pinning = false;
  epgWatch(el, IDS, {
    t0: () => G.t0, now: Date.now, placeNow, more: () => G.more, pin: pinNear,
    any: () => {
      kept.set(G.group, sc.scrollTop);
      clearTimeout(rest); rest = setTimeout(fillInView, 250); // (moved on in time: the rows on screen asked for it once it rests)
      if (!pinning) { pinning = true; requestAnimationFrame(() => { pinning = false; rows(); if (sc.scrollLeft > 0) pinNear(); }); } // (rows coming on screen, and far ones emptied)
    },
    side: () => { if (G.more && sc.scrollLeft > sc.scrollWidth - sc.clientWidth * 2.5) further(); },
  });
  // More channels as the end of the list comes into view, each batch's guides asked for as it is drawn.
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es) => { if (es.some(e => e.isIntersecting)) more(); }, { root: sc, rootMargin: '900px' }).observe($('ltv-end'));
  else { // (no way to see the end come near: the rest drawn at once)
    const ask = fill(Array.from({ length: G.list.length - G.shown }, (_, k) => G.shown + k), false);
    $(IDS.now).insertAdjacentHTML('beforebegin', G.list.slice(G.shown).map((c, k) => rowHtml(c, G.shown + k)).join(''));
    G.shown = G.list.length; epgPlace(el, W()); ask();
  }
  asking();
}
// The next batch of rows. All comes from the server a part at a time: the next part is asked for a batch ahead, so it is
// there by the time it is drawn; a fling that outruns it waits for it, and goes on once it has come.
const nearEnd = () => { const e = $('ltv-end'), sc = $(IDS.in); return !!e && !!sc && e.getBoundingClientRect().top - sc.getBoundingClientRect().bottom < 900; };
function more() {
  const g = G, sc = $(IDS.in);
  if (!g || !sc) return;
  if (g.next != null && !g.fetching && g.shown + BATCH >= g.list.length) part(g);
  if (g.shown >= g.list.length) return;
  const from = g.shown, to = Math.min(g.list.length, from + BATCH), tmp = document.createElement('div');
  const ask = fill(Array.from({ length: to - from }, (_, k) => from + k), false);
  tmp.innerHTML = g.list.slice(from, to).map((c, k) => rowHtml(c, from + k)).join('');
  g.shown = to;
  epgPlace(tmp, W()); while (tmp.firstChild) $(IDS.now).before(tmp.firstChild);
  rows();
  pinNear();
  ask();
  if (nearEnd()) requestAnimationFrame(more); // (still near the end: a quick scroll)
}
async function part(g) {
  g.fetching = true;
  const r = await api(`/api/src/tv/live/channels?group=${enc(':all')}&grid=1&start=${g.next}`).catch(() => null);
  g.fetching = false;
  if (G !== g || !r || !Array.isArray(r.channels)) return; // (failed: asked again as the end comes near again)
  const add = r.channels.filter(c => !g.keys.has(`${c.sk}|${c.id}`)); // (the list changed on the server between parts: none twice)
  prep(g, add);
  g.list.push(...add); g.next = r.next; g.total = r.total;
  if (nearEnd()) more();
}
// A row's words kept in view as the guide moves sideways: the rows on screen only (a long list's other rows aren't
// touched each frame); rows that come on screen later are done as they come.
function pinNear() {
  const sc = $(IDS.in);
  if (!sc || !G || !G.rowH) return;
  const rows = sc.firstElementChild.children, a = Math.max(0, Math.floor(sc.scrollTop / G.rowH) - 2), b = Math.min(G.shown, Math.ceil((sc.scrollTop + sc.clientHeight) / G.rowH) + 2);
  for (let i = a; i < b; i++) if (rows[i]) epgPin(sc, rows[i]);
}
// A day more on the guide's end, where Plex Channels are in it: the times and every row's length set again.
function further() {
  G.end = Math.min(G.t0 + MOST, G.end + DAY);
  G.more = G.end < G.t0 + MOST;
  $(IDS.hours).innerHTML = `${epgHours(G.t0, G.end, x)}<b class="epg-now-tag" id="${IDS.tag}" aria-label="Now"></b>`;
  G.list.slice(0, G.shown).forEach((c, i) => { if (!(c.airs || []).length && !c.wait) redraw(i); }); // (a channel's name runs the whole way along)
  epgPlace($('chans'), W()); placeNow();
}
// Every half minute: the line at now, and a row whose programme has changed drawn again; each minute, the list asked for
// again (a provider's guide read since, Plex Channels' kept ones), rows changed where they stand.
let ticks = 0;
// The guide starts at the half hour now is in. Left open, it moves on with the clock: once its start is an hour behind,
// it starts again at the half hour now is in, and the place being read stays where it was on the screen (the list moves
// the same way under it, so only the time behind now goes). A provider's guide goes on as far as its programmes do.
const lastEnd = (g) => g.list.reduce((m, c) => (c.airs || []).reduce((n, a) => Math.max(n, a.e), m), 0);
function moveOn(g) {
  const t0 = Math.floor(Date.now() / HALF) * HALF, end = g.plex ? Math.max(g.end, t0 + FIRST_END) : Math.min(t0 + FIRST_END, Math.max(g.end, t0 + 3 * HOUR, lastEnd(g)));
  if (t0 - g.t0 < HOUR && end === g.end) return;
  const sc = $(IDS.in), left = sc ? sc.scrollLeft : 0, px = (t0 - g.t0) / 60e3 * PPM;
  g.t0 = t0; g.end = end; g.more = g.plex && end < t0 + MOST;
  $(IDS.hours).innerHTML = `${epgHours(g.t0, g.end, x)}<b class="epg-now-tag" id="${IDS.tag}" aria-label="Now"></b>`;
  for (const i of g.full) redraw(i);
  epgPlace($('chans'), W());
  if (sc) sc.scrollLeft = Math.max(0, left - px);
  placeNow(); pinNear();
}
async function tick(g) {
  if (G !== g || !routeNow().startsWith('#/tv') || !$(IDS.now)) return;
  moveOn(g);
  placeNow();
  const now = Date.now();
  g.list.slice(0, g.shown).forEach((c, i) => { if (((onNow(c, now) || {}).b || 0) !== c.drawnOn) redraw(i); });
  if (++ticks % 2 === 0) {
    // (All: the part the rows on screen are in.)
    const sc = $(IDS.in), at = g.all ? Math.floor(Math.floor((sc ? sc.scrollTop : 0) / (g.rowH || 113)) / g.partSize) * g.partSize : 0;
    const r = await api(`/api/src/tv/live/channels?group=${enc(g.group)}&grid=1${g.all ? `&start=${at}` : ''}`).catch(() => null);
    if (G !== g || !r || !r.channels) return schedule(g);
    if (!g.all && r.channels.map(key).join() !== g.list.map(key).join()) { start(g.group, r); return; } // (the group itself changed)
    const where = new Map(g.list.map((c, i) => [key(c), i]));
    r.channels.forEach((n) => {
      const i = where.get(key(n));
      if (i === undefined) return;
      const c = g.list[i], was = (c.airs || []).map(a => a.b).join();
      c.fav = n.fav;
      if (!asks(c)) c.airs = n.airs || c.airs;
      else if (!n.later) { merge(c, n.airs); keep(c, g.t0, now + 4 * HOUR - 60e3); }
      else if (!(c.airs || []).length && !c.wait) c.got = []; // (it failed before: asked again)
      if ((c.airs || []).map(a => a.b).join() !== was && i < g.shown) redraw(i);
    });
    moveOn(g); // (a provider's guide read since may go further)
    pinNear();
    fillInView();
  }
  schedule(g);
}
const schedule = (g) => { clearTimeout(tvTimer); tvTimer = setTimeout(() => tick(g), 30000); };
const key = (c) => `${c.sk}|${c.id}`;
// Channels as a list answered them, made ready to draw. (A channel of Plex Channels whose first stretch came with the list
// has it; the rest are asked for as they are drawn.)
function prep(g, list) {
  const now = Date.now();
  for (const c of list) { c.airs = c.airs || []; c.wait = null; if (asks(c) && !c.later) keep(c, g.t0, now + 4 * HOUR - 60e3); g.keys.add(key(c)); }
}
// A group's channels, as the list answered them (`r`: {channels}, and for All {total, next}), drawn as the guide. All
// opened again keeps the parts it had (the first one fresh), so it opens where it was.
function start(group, r) {
  const now = Date.now(), t0 = Math.floor(now / HALF) * HALF, all = group === ':all', was = G && G.group === group ? G : all ? lastAll : null;
  const plex = all ? liveSources().some(s => s.kind === 'plexlive') : r.channels.some(asks);
  const last = r.channels.reduce((m, c) => (c.airs || []).reduce((n, a) => Math.max(n, a.e), m), 0);
  G = { group, all, plex, list: [], keys: new Set(), full: new Set(), t0, next: all ? r.next : null, partSize: (all && r.next) || r.channels.length || 1,
    end: plex ? t0 + FIRST_END : Math.min(t0 + FIRST_END, Math.max(t0 + 3 * HOUR, last)), more: plex, shown: was ? was.shown : 0 };
  prep(G, r.channels); G.list.push(...r.channels);
  if (all && was && was.list.length > G.list.length) {
    const rest = was.list.slice(G.list.length).filter(c => !G.keys.has(key(c)));
    prep(G, rest); G.list.push(...rest); G.next = was.next;
  }
  draw();
  schedule(G);
}

// #/tv, #/tv/<group>. (An older address named a provider first, #/tv/<source>/<group>: its group is still read.)
// (Each opening is numbered: an answer that comes after the page has been opened again, on another group, is let go.
// What is asked later for the guide drawn, its parts, guides and minute's refresh, checks it is still the one drawn, G.)
let opened = 0;
export async function showTv(a, b) {
  const live = liveSources();
  if (!live.length) { goTo('#/', true); return; }
  const me = ++opened, gone = () => me !== opened || !routeNow().startsWith('#/tv');
  let group = b !== undefined ? b : live.some(s => s.id === a) ? undefined : a;
  await allSections();
  if (gone()) return;
  chrome(true, 'tv');
  backdrop(null);
  const g = await api('/api/src/tv/live/groups');
  if (gone()) return;
  // (Live TV opens on All, every channel in one list, as Plex's own Live TV page does; a group is opened by its address.)
  if (!group || (!group.startsWith(':') && !g.groups.some(x => x.name === group))) group = ':all';
  const rail = [
    `<a class="rail-item${group === ':fav' ? ' on' : ''}" href="#/tv/${enc(':fav')}">★ Favorites <span>${g.favorites}</span></a>`,
    `<a class="rail-item${group === ':recent' ? ' on' : ''}" href="#/tv/${enc(':recent')}">Recent <span>${g.recent}</span></a>`,
    `<a class="rail-item${group === ':all' ? ' on' : ''}" href="#/tv/${enc(':all')}">All <span>${g.all || 0}</span></a>`,
    ...g.groups.map(x => `<a class="rail-item${x.name === group ? ' on' : ''}" href="#/tv/${enc(x.name)}">${esc(x.name)} <span>${x.count}</span></a>`),
  ].join('');
  view.innerHTML = `<div class="tv ltv"><nav class="rail glass" aria-label="Channel groups">${rail}</nav><div class="chan-list" id="chans">${skeletonChannels()}</div></div>`;
  clearTimeout(tvTimer);
  if (G && G.group !== group) { if (G.all) lastAll = G; G = null; }
  const r = await api(`/api/src/tv/live/channels?group=${enc(group)}&grid=1`).catch(err => ({ error: err.message }));
  const el = $('chans');
  if (!el || gone()) return;
  if (r.error) { el.innerHTML = `<p class="err">${esc(r.error)}</p>`; return; }
  if (!r.channels.length) {
    el.innerHTML = `<p class="muted">${group === ':fav' ? 'Tap ☆ on a channel to keep it here.' : group === ':recent' ? 'Channels you watch show up here.' : 'This group is empty.'}</p>`;
    return;
  }
  start(group, r);
  // The list as shown goes to the player with the channel tapped: the steering wheel's next and previous go along it.
  const ring = () => G.list.map(c => ({ sk: c.sk, id: c.id, name: c.num ? `${c.num} ${c.name}` : c.name }));
  const open = (c) => { goTo(playHref(c), true); return new Promise(res => setTimeout(res, 50)); }; // (as a tap does; the player has the new one once the address has moved)
  el.onclick = async (e) => {
    if (epgDragged()) { e.preventDefault(); return; }
    if (epgStep(e, $(IDS.in), smooth())) return;
    const f = e.target.closest('[data-fav]');
    if (f) {
      const on = !f.classList.contains('on');
      await api(`/api/src/${f.dataset.sk}/live/fav`, { body: { id: f.dataset.fav, on } }).catch(() => {});
      const c = G && G.list.find(q => q.sk === f.dataset.sk && q.id === f.dataset.fav); if (c) c.fav = on;
      f.classList.toggle('on', on); f.textContent = on ? '★' : '☆'; f.setAttribute('aria-pressed', String(on)); f.setAttribute('aria-label', on ? 'Remove from favorites' : 'Add to favorites');
      return;
    }
    const l = e.target.closest('[data-later]'), row = e.target.closest('.epg-row[data-ch]');
    if (l && row) {
      e.preventDefault();
      const b = Number(l.dataset.later), i = Number(row.dataset.ch);
      if (b <= Date.now()) { handChannels(ring(), i, open); goTo(playHref(G.list[i])); return; } // (it has begun since it was drawn: it plays)
      toast(`${l.dataset.t} · ${dayWord(b) === 'Today' ? '' : `${dayWord(b)} `}${clock(b)}`);
      return;
    }
    const p = e.target.closest('[data-i]');
    if (p) handChannels(ring(), Number(p.dataset.i), open);
  };
}
