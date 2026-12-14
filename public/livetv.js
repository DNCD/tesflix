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
let kept = null; // where the channels were scrolled to, {group, top}: the guide opens there again

const x = (ms) => Math.round((ms - G.t0) / 60e3 * PPM);
const W = () => x(G.end);
const asks = (c) => 'later' in c; // (a channel whose guide is asked for apart from the list: Plex Channels)
const onNow = (c, now = Date.now()) => (c.airs || []).find(a => a.b <= now && a.e > now);
const dayWord = (ms) => epgDay(ms, Date.now());
const placeNow = () => epgNow(IDS, x(Date.now()));

// ---- Rows ----------------------------------------------------------------------------
// What Plex's guide says under a programme's name: its season and episode, or a film's year, and New on a first airing.
function subHtml(a) {
  const what = a.se != null && a.ep != null ? `S${a.se} · E${a.ep}` : a.ep != null ? `E${a.ep}` : a.y ? String(a.y) : '';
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
const logoHtml = (c) => (c.logo ? `<img loading="lazy" src="${sized(c.logo, 176, 176)}" alt="" data-logo="${esc(c.logo)}">` : `<span>${esc(initials(c.name))}</span>`);
// A logo's tile. Plex Channels' logos are drawn for Plex's own dark pages (many are white lettering on nothing): theirs
// sit on a dark tile, a provider's on the white one its logos are mostly drawn for. Once a logo has loaded it is looked
// at, once: lettering on nothing that would hardly show on its tile (dark on the dark one, white on the white one) gets
// the other tile, and every later drawing of that logo has it from the start (tiles).
const tiles = new Map(); // logo address -> true: on the dark tile
let looker = null;
const darkTile = (c) => (c.logo && tiles.has(c.logo) ? tiles.get(c.logo) : c.sk === 'plexlive');
function lookAt(img) {
  const tile = img.closest('.chan-logo'), u = img.dataset.logo;
  if (!tile || !u || tiles.has(u)) return;
  let dark = tile.classList.contains('on-dark');
  try {
    looker = looker || document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    looker.canvas.width = looker.canvas.height = 16;
    looker.clearRect(0, 0, 16, 16); looker.drawImage(img, 0, 0, 16, 16);
    const d = looker.getImageData(0, 0, 16, 16).data;
    let lit = 0, ink = 0, clear = 0;
    for (let k = 0; k < d.length; k += 4) { const al = d[k + 3] / 255; if (al < 0.1) clear++; ink += al; lit += al * (0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]) / 255; }
    if (clear >= 32 && ink >= 4) { const l = lit / ink; if (l > 0.62) dark = true; else if (l < 0.35) dark = false; } // (artwork with a plate of its own, or in colour: its tile as it was)
  } catch {}
  tiles.set(u, dark);
  tile.classList.toggle('on-dark', dark);
}
function rowHtml(c, i) {
  const play = playHref(c), a = onNow(c), name = c.num ? `${c.num} ${c.name}` : c.name;
  return `<div class="epg-row" data-ch="${i}"><div class="epg-chan"><a class="chan-logo${darkTile(c) ? ' on-dark' : ''}" href="${play}" data-i="${i}" aria-label="${esc(a ? `${name}, ${a.t}` : name)}">${logoHtml(c)}</a>`
    + `<a class="ltv-name" href="${play}" data-i="${i}" tabindex="-1" aria-hidden="true">${c.num ? `<span class="num">${c.num}</span>` : ''}<span class="nm">${esc(c.name)}</span>${c.from ? `<span class="from">${esc(c.from)}</span>` : ''}</a>`
    + `<button class="star${c.fav ? ' on' : ''}" type="button" data-fav="${esc(c.id)}" data-sk="${esc(c.sk)}" aria-label="${c.fav ? 'Remove from favorites' : 'Add to favorites'}" aria-pressed="${c.fav}">${c.fav ? '★' : '☆'}</button></div>`
    + `<div class="epg-line" data-wide="1">${lineHtml(c, i)}</div></div>`;
}
// One row's programmes drawn again where it stands (its guide came, or what is on changed).
function redraw(i) {
  const row = document.querySelector(`#ltv-in .epg-row[data-ch="${i}"]`);
  if (!row) return false;
  row.lastElementChild.innerHTML = lineHtml(G.list[i], i);
  epgPlace(row, W());
  return true;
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
    const sc = $(IDS.in); if (sc) epgPin(sc);
  }));
}
// The rows on screen (and six either side) that haven't the stretch on screen: asked for. (Rows are all one height:
// which are on screen is worked out, not measured.)
function fillInView() {
  const sc = $(IDS.in);
  if (!G || !sc || !G.rowH) return;
  const a = Math.max(0, Math.floor(sc.scrollTop / G.rowH) - 6), b = Math.min(G.shown, Math.ceil((sc.scrollTop + sc.clientHeight) / G.rowH) + 6);
  fill(Array.from({ length: Math.max(0, b - a) }, (_, k) => a + k))();
}

// ---- The guide -------------------------------------------------------------------------
function draw() {
  const el = $('chans');
  const back = kept && kept.group === G.group ? kept : null;
  G.shown = Math.min(G.list.length, Math.max(BATCH, G.shown || 0));
  const asking = fill(Array.from({ length: G.shown }, (_, i) => i), false); // (each batch's guides asked for as it is drawn)
  el.innerHTML = `<div class="epg glass ltv-epg">${epgHead(IDS, epgHours(G.t0, G.end, x))}<div class="epg-in" id="${IDS.in}"><div class="epg-rows">${G.list.slice(0, G.shown).map((c, i) => rowHtml(c, i)).join('')}<i class="epg-now" id="${IDS.now}"></i></div><div class="grid-end" id="ltv-end"></div></div></div>`;
  epgPlace(el, W()); placeNow();
  fitGuide();
  const sc = $(IDS.in), first = sc.querySelector('.epg-row');
  G.left = parseFloat(getComputedStyle(el.firstElementChild).getPropertyValue('--epg-left')) || 352;
  G.rowH = first ? first.offsetHeight : 0;
  if (back) sc.scrollTop = back.top;
  let rest = null;
  epgWatch(el, IDS, {
    t0: () => G.t0, now: Date.now, placeNow, more: () => G.more,
    any: () => { kept = { group: G.group, top: sc.scrollTop }; clearTimeout(rest); rest = setTimeout(fillInView, 250); }, // (moved on in time: the rows on screen asked for it once it rests)
    side: () => { if (G.more && sc.scrollLeft > sc.scrollWidth - sc.clientWidth * 2.5) further(); },
  });
  // More channels as the end of the list comes into view, each batch's guides asked for as it is drawn.
  if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver((es, io) => {
    if (!es.some(e => e.isIntersecting) || !$(IDS.now)) return;
    if (G.shown >= G.list.length) return io.disconnect();
    const from = G.shown, to = Math.min(G.list.length, from + BATCH), tmp = document.createElement('div');
    const more = fill(Array.from({ length: to - from }, (_, k) => from + k), false);
    tmp.innerHTML = G.list.slice(from, to).map((c, k) => rowHtml(c, from + k)).join('');
    G.shown = to;
    epgPlace(tmp, W()); while (tmp.firstChild) $(IDS.now).before(tmp.firstChild);
    epgPin(sc);
    more();
  }, { root: sc, rootMargin: '900px' }).observe($('ltv-end'));
  else { // (no way to see the end come near: the rest drawn at once)
    const more = fill(Array.from({ length: G.list.length - G.shown }, (_, k) => G.shown + k), false);
    $(IDS.now).insertAdjacentHTML('beforebegin', G.list.slice(G.shown).map((c, k) => rowHtml(c, G.shown + k)).join(''));
    G.shown = G.list.length; epgPlace(el, W()); more();
  }
  asking();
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
async function tick(g) {
  if (G !== g || !routeNow().startsWith('#/tv') || !$(IDS.now)) return;
  placeNow();
  const now = Date.now();
  g.list.slice(0, g.shown).forEach((c, i) => { if (((onNow(c, now) || {}).b || 0) !== c.drawnOn) redraw(i); });
  if (++ticks % 2 === 0) {
    const r = await api(`/api/src/tv/live/channels?group=${enc(g.group)}&grid=1`).catch(() => null);
    if (G !== g || !r || !r.channels) return schedule(g);
    if (r.channels.map(c => `${c.sk}|${c.id}`).join() !== g.list.map(c => `${c.sk}|${c.id}`).join()) { start(g.group, r.channels); return; } // (the group itself changed)
    r.channels.forEach((n, i) => {
      const c = g.list[i], was = (c.airs || []).map(a => a.b).join();
      c.fav = n.fav;
      if (!asks(c)) c.airs = n.airs || c.airs;
      else if (!n.later) { merge(c, n.airs); keep(c, g.t0, now + 4 * HOUR - 60e3); }
      else if (!(c.airs || []).length && !c.wait) c.got = []; // (it failed before: asked again)
      if ((c.airs || []).map(a => a.b).join() !== was && i < g.shown) redraw(i);
    });
    epgPin($(IDS.in));
    fillInView();
  }
  schedule(g);
}
const schedule = (g) => { clearTimeout(tvTimer); tvTimer = setTimeout(() => tick(g), 30000); };
// A group's channels, as the list answered them, drawn as the guide.
function start(group, list) {
  const now = Date.now(), t0 = Math.floor(now / HALF) * HALF, plex = list.some(asks);
  const last = list.reduce((m, c) => (c.airs || []).reduce((n, a) => Math.max(n, a.e), m), 0);
  // (A channel of Plex Channels whose first stretch came with the list has it; the rest are asked for as they are drawn.)
  for (const c of list) { c.airs = c.airs || []; if (asks(c) && !c.later) keep(c, t0, now + 4 * HOUR - 60e3); }
  G = { group, list, t0, end: plex ? t0 + FIRST_END : Math.min(t0 + FIRST_END, Math.max(t0 + 3 * HOUR, last)), more: plex, shown: G && G.group === group ? G.shown : 0 };
  draw();
  schedule(G);
}

// #/tv, #/tv/<group>. (An older address named a provider first, #/tv/<source>/<group>: its group is still read.)
export async function showTv(a, b) {
  const live = liveSources();
  if (!live.length) { goTo('#/', true); return; }
  let group = b !== undefined ? b : live.some(s => s.id === a) ? undefined : a;
  await allSections();
  chrome(true, 'tv');
  backdrop(null);
  const g = await api('/api/src/tv/live/groups');
  if (!group || (!group.startsWith(':') && !g.groups.some(x => x.name === group))) group = g.favorites ? ':fav' : g.recent ? ':recent' : (g.groups[0] || {}).name || ':fav';
  const rail = [
    `<a class="rail-item${group === ':fav' ? ' on' : ''}" href="#/tv/${enc(':fav')}">★ Favorites <span>${g.favorites}</span></a>`,
    `<a class="rail-item${group === ':recent' ? ' on' : ''}" href="#/tv/${enc(':recent')}">Recent <span>${g.recent}</span></a>`,
    ...g.groups.map(x => `<a class="rail-item${x.name === group ? ' on' : ''}" href="#/tv/${enc(x.name)}">${esc(x.name)} <span>${x.count}</span></a>`),
  ].join('');
  view.innerHTML = `<div class="tv ltv"><nav class="rail glass" aria-label="Channel groups">${rail}</nav><div class="chan-list" id="chans">${skeletonChannels()}</div></div>`;
  clearTimeout(tvTimer);
  if (G && G.group !== group) G = null;
  const r = await api(`/api/src/tv/live/channels?group=${enc(group)}&grid=1`).catch(err => ({ error: err.message }));
  const el = $('chans');
  if (!el || !routeNow().startsWith('#/tv')) return;
  if (r.error) { el.innerHTML = `<p class="err">${esc(r.error)}</p>`; return; }
  if (!r.channels.length) {
    el.innerHTML = `<p class="muted">${group === ':fav' ? 'Tap ☆ on a channel to keep it here.' : group === ':recent' ? 'Channels you watch show up here.' : 'This group is empty.'}</p>`;
    return;
  }
  el.addEventListener('load', (e) => { if (e.target.tagName === 'IMG' && e.target.dataset.logo) lookAt(e.target); }, true); // (a logo's tile, as it loads)
  start(group, r.channels);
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
