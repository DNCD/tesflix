// Netflix in TesFlix's own design: its front page (the hero, then Netflix's own rows in its
// own order and with its own labels, drawn with the app's cards), its other pages as tabs, and
// a title's own page (seasons and episodes). The rows are read off Netflix's pages on the
// server (lib/netflix-home.js); nothing here knows a row by its words.
import { esc } from './util.js';
import { fmt, left, view } from './core.js';
import { fitMeta, swipeable, tickAt, turns } from './billboard.js';
import { skeletonWideCards } from './cards.js';

export const TABS = [['home', 'Home'], ['shows', 'Shows'], ['movies', 'Movies'], ['new', 'New & Popular'], ['mine', 'My Netflix']];
const play = '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2c0-.8.9-1.3 1.6-.9l10 6.4c.6.4.6 1.3 0 1.7l-10 6.4c-.7.4-1.6-.1-1.6-.9z" fill="currentColor"></path></svg>';
// (Each part a span, joined by " · " in style.css: a phone's line drops the kind and, to fit, parts off its end: billboard.js fitMeta.)
const meta = (t) => `<span class="g bb-kind">${t.kind === 'movie' ? 'Movie' : 'Show'}</span>${[t.year || '', t.seasons, t.rating].filter(Boolean).map(x => `<span class="g">${esc(String(x))}</span>`).join('')}`;
const glass = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg>';
// The page's top: Netflix's own pages as tabs, a search of Netflix, who is watching (when the account has more than one profile), and the way to Netflix's own page.
let who = []; // the account's profiles, as last read with the front page
function head(tab, q = '') {
  const me = who.find(p => p.current);
  return `<div class="lib-head nfh-head"><h1>Netflix</h1>
  <nav class="chips lib-tabs" aria-label="Netflix">${TABS.map(([k, l]) => `<button class="chip${k === tab ? ' on' : ''}" type="button" data-nf-tab="${k}"${k === tab ? ' aria-current="page"' : ''}>${l}</button>`).join('')}</nav>
  <span class="grow"></span>
  ${who.length > 1 && me ? `<button class="chip nfh-me" type="button" data-nf-who aria-label="Profile: ${esc(me.name)}">${me.icon ? `<img src="${esc(me.icon)}" alt="">` : ''}${esc(me.name)}</button>` : ''}
  <button class="chip" type="button" data-nf-own>Netflix.com</button></div>`;
}

function slide(h, i) {
  return `<div class="nfh-slide${i === 0 ? ' on' : ''}" data-i="${i}">
    ${h.art ? `<img class="nfh-bg" src="${esc(h.art)}" alt="" decoding="async"${i ? ' loading="lazy"' : ''}>` : ''}
    <div class="nfh-shade" aria-hidden="true"></div>
    <div class="nfh-in">
      ${h.logo ? `<img class="nfh-logo" src="${esc(h.logo)}" alt="${esc(h.title)}">` : `<h2 class="nfh-name">${esc(h.title)}</h2>`}
      <p class="nfh-meta">${meta(h)}</p>
      ${h.text ? `<p class="nfh-text">${esc(h.text)}</p>` : ''}
      <div class="nfh-btns"><button class="btn" type="button" data-nf-play="${esc(h.play)}">${play}${h.at ? 'Resume' : 'Play'}</button><button class="btn ghost" type="button" data-nf-title="${esc(h.id)}">More info</button></div>
    </div>
    ${h.notes && h.notes.length ? `<div class="nfh-notes">${h.notes.map(n => `<span>${esc(n)}</span>`).join('')}</div>` : ''}
  </div>`;
}
// The hero takes turns with a few more titles, as Home's does: each has the buttons for itself,
// so what Play starts is always the title that is showing. A swipe across it goes to the next or the one before.
function hero(list) {
  if (!list.length) return '';
  return `<section class="nfh-hero">${list.map(slide).join('')}
    ${list.length > 1 ? `<div class="nfh-ticks">${list.map((h, i) => `<button class="nfh-tick${i === 0 ? ' on' : ''}" type="button" aria-label="${esc(h.title)}"><i><b></b></i></button>`).join('')}<span class="nfh-count">1 of ${list.length}</span></div>` : ''}
  </section>`;
}
// Netflix's own picture for a title carries its name, so no name is written under it; a title being watched says how much is left.
function tile(t, cw) {
  const going = cw && t.at && t.len;
  return `<a class="card wide nfh-card" href="#/netflix" data-nf-${going ? 'play' : 'title'}="${esc(going ? t.play : t.id)}" aria-label="${esc(t.title)}">
    <div class="art">${t.art ? `<img loading="lazy" src="${esc(t.art)}" alt="">` : `<span class="noart">${esc(t.title)}</span>`}${going ? `<div class="prog"><i data-w="${Math.min(100, t.at / t.len * 100)}"></i></div>` : ''}</div>
    ${going ? `<div class="s">${esc(left(t.len - t.at))}</div>` : ''}</a>`;
}
// What the page's buttons do: `on.play(id, title)`, `on.title(id)`, `on.tab(k)`, `on.own()` (Netflix's own page), `on.back()`.
// (A Play's title: its card's name, else the hero slide's it is on. Up Next, from a following screen, keeps it.)
const named = (el) => { const c = el.closest('.card[aria-label]'), s = el.closest('.nfh-slide'), n = s && s.querySelector('.nfh-logo, .nfh-name'); return c ? c.getAttribute('aria-label') : n ? (n.getAttribute('alt') || n.textContent) : ''; };
function wire(root, on) {
  root.addEventListener('click', (e) => {
    const pick = (a) => e.target.closest(`[data-nf-${a}]`);
    const p = pick('play'), t = pick('title'), o = pick('own'), tb = pick('tab'), b = pick('back'), w = pick('who'), pr = pick('profile');
    if (!p && !t && !o && !tb && !b && !w && !pr) return;
    e.preventDefault();
    if (p && on.play) on.play(p.dataset.nfPlay, named(p));
    else if (t && on.title) on.title(t.dataset.nfTitle);
    else if (tb && on.tab) on.tab(tb.dataset.nfTab);
    else if (o && on.own) on.own();
    else if (b && on.back) on.back();
    else if (w) renderProfiles(on);
    else if (pr && on.profile) on.profile(who.find(x => x.id === pr.dataset.nfProfile));
  });

}

const rowsHtml = (rows) => rows.map(r => `${r.title ? `<h2>${esc(r.title)}</h2>` : ''}<div class="row">${r.items.map(t => tile(t, r.cw)).join('')}</div>`).join('');
/** More of the page's rows, drawn under those already there (the page's foot: #nfh-tail). */
export function addRows(rows) { const t = document.getElementById('nfh-tail'); if (t && rows.length) t.insertAdjacentHTML('beforebegin', rowsHtml(rows)); }
/** A quiet row of placeholders at the page's foot while its next rows are asked for (`on`), or none. */
export function asking(on) { const t = document.getElementById('nfh-tail'); if (t) t.innerHTML = on ? `<div class="sk sk-h2"></div><div class="row sk-row">${skeletonWideCards()}</div>` : ''; }

const SLIDE_SECS = 9;
let turn = null;
export function stopHome() { if (turn) turn.stop(); turn = null; closeTitle(); }
/** A Netflix-style hero's turns (Netflix's and the services' of lib/webvideo.js), run as every billboard is (billboard.js turns):
 *  a bar fills under the title showing; a tick or a sideways swipe picks one. */
export function heroTurns(root, n, secs = SLIDE_SECS) {
  const slides = [...root.querySelectorAll('.nfh-slide')], ticks = [...root.querySelectorAll('.nfh-tick')], count = root.querySelector('.nfh-count');
  let at = 0, t = null;
  const show = (i) => {
    at = (i + n) % n;
    if (t) t.restart();
    slides.forEach((s, k) => s.classList.toggle('on', k === at));
    ticks.forEach((s, k) => { s.classList.toggle('on', k === at); s.classList.toggle('done', k < at); s.querySelector('b').style.width = ''; });
    if (count) count.textContent = `${at + 1} of ${n}`;
  };
  ticks.forEach((b, k) => { b.onclick = (e) => { e.stopPropagation(); show(k); }; });
  const box = root.querySelector('.nfh-ticks');
  if (box) box.addEventListener('click', (e) => { if (e.target !== box) return; const k = tickAt(box, e); if (k >= 0) show(k); }); // (a phone's pager: a tap anywhere along it)
  fitMeta(root);
  swipeable(root, { next: () => show(at + 1), prev: () => show(at - 1), many: () => n > 1 });
  t = turns({ secs, alive: () => root.isConnected, bar: () => ticks[at] && ticks[at].querySelector('b'), next: () => show(at + 1) });
  return { stop: () => t.stop() };
}

/** The grey page shown while Netflix's rows are fetched. */
export function homeWaiting(tab, cards, q) {
  stopHome();
  view.innerHTML = `<div class="nfh">${head(tab, q)}${tab === 'home' ? '<div class="nfh-hero"></div>' : ''}<h2>&nbsp;</h2><div class="row">${cards}</div></div>`;
}
/** Draw one of Netflix's pages from what the server read. */
export function renderHome(data, tab, on = {}) {
  stopHome();
  if (Array.isArray(data.profiles) && data.profiles.length) who = data.profiles;
  const heroes = (data.heroes && data.heroes.length ? data.heroes : data.hero ? [data.hero] : []).slice(0, 5);
  view.innerHTML = `<div class="nfh fade-in">${head(tab)}${hero(heroes)}
    ${rowsHtml(data.rows)}<div class="nfh-tail" id="nfh-tail"></div>
  </div>`;
  const root = view.querySelector('.nfh');
  wire(root, on);
  fitMeta(root);
  if (heroes.length < 2) return;
  turn = heroTurns(root.querySelector('.nfh-hero'), heroes.length);
}

/** Close a title's sheet, if one is up. */
export function closeTitle() {
  const m = document.querySelector('.nft-modal');
  if (m) m.remove();
  document.documentElement.classList.remove('nft-open');
  if (onKey) { removeEventListener('keydown', onKey); onKey = null; }
}
let onKey = null;
/** A title's own sheet, over the page it was chosen from: what it is, Play, and for a show its seasons and episodes. */
export function renderTitle(t, on = {}) {
  closeTitle();
  const eps = t.seasons.flatMap(s => s.episodes), cur = eps.find(e => e.id === t.current);
  let si = Math.max(0, t.seasons.findIndex(s => s.episodes.some(e => e.id === t.current)));
  const playId = t.kind === 'movie' ? t.id : (cur ? cur.id : (eps[0] || {}).id || t.id);
  const going = t.kind === 'movie' ? t.at > 30 : !!(cur && cur.at > 30);
  const curSeason = cur ? t.seasons.find(s => s.episodes.includes(cur)) : null;
  const label = `${going ? 'Resume' : 'Play'}${cur && curSeason ? ` S${curSeason.n} E${cur.n}` : ''}`;
  const modal = document.createElement('div');
  modal.className = 'nft-modal fade-in';
  modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-label', t.title);
  const close = () => { closeTitle(); if (on.closed) on.closed(); };
  const act = { play: (id) => { closeTitle(); if (on.play) on.play(id, t.title); }, back: close };
  const draw = () => {
    const s = t.seasons[si];
    modal.innerHTML = `<div class="nft-sheet">
      <button class="glass-btn nft-x" type="button" data-nf-back aria-label="Close"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
      <div class="nft-top">${t.art ? `<img src="${esc(t.art)}" alt="" decoding="async">` : ''}<div class="nft-top-shade" aria-hidden="true"></div>
        <div class="nft-top-in"><h1>${esc(t.title)}</h1>
          <div class="nfh-btns"><button class="btn" type="button" data-nf-play="${esc(playId)}">${play}${esc(label)}</button></div></div></div>
      <div class="nft-body">
        <p class="nfh-meta">${esc([t.kind === 'movie' ? 'Movie' : 'Show', t.year || '', t.seasons.length ? `${t.seasons.length} Season${t.seasons.length > 1 ? 's' : ''}` : '', t.kind === 'movie' && t.len ? fmt(t.len) : '', t.rating].filter(Boolean).join(' · '))}</p>
        ${t.text ? `<p class="nft-text">${esc(t.text)}</p>` : ''}
        ${t.seasons.length ? `<div class="nft-eps-head"><h2>Episodes</h2>${t.seasons.length > 1 ? `<nav class="chips nft-seasons" aria-label="Seasons">${t.seasons.map((x, i) => `<button class="chip${i === si ? ' on' : ''}" type="button" data-nf-season="${i}">${esc(x.title || `Season ${x.n}`)}</button>`).join('')}</nav>` : ''}</div>` : ''}
        ${s ? `<div class="nft-eps">${s.episodes.map(e => `<a class="nft-ep${e.id === t.current ? ' cur' : ''}" href="#/netflix" data-nf-play="${esc(e.id)}">
            <div class="nft-still">${e.art ? `<img loading="lazy" src="${esc(e.art)}" alt="">` : ''}${e.at && e.len ? `<div class="prog"><i data-w="${Math.min(100, e.at / e.len * 100)}"></i></div>` : ''}</div>
            <div class="nft-ep-in"><div class="nft-ep-t"><b>${e.n}. ${esc(e.title)}</b><span>${e.len ? esc(fmt(e.len)) : ''}</span></div>${e.text ? `<p>${esc(e.text)}</p>` : ''}</div></a>`).join('')}</div>` : ''}
      </div></div>`;
    modal.querySelectorAll('[data-nf-season]').forEach(b => { b.onclick = (e) => { e.stopPropagation(); si = Number(b.dataset.nfSeason); const y = modal.querySelector('.nft-sheet').scrollTop; draw(); modal.querySelector('.nft-sheet').scrollTop = y; }; });
  };
  draw();
  wire(modal, act);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); }); // (a tap outside the sheet closes it)
  onKey = (e) => { if (e.key === 'Escape') close(); };
  addEventListener('keydown', onKey);
  view.appendChild(modal);
  document.documentElement.classList.add('nft-open');
}

/** What Netflix found for some words: one grid of its titles. */
export function renderSearch(q, items, on = {}) {
  stopHome();
  view.innerHTML = `<div class="nfh fade-in">${head('', q)}
    <h2>${items.length ? `Results for “${esc(q)}”` : `Nothing on Netflix for “${esc(q)}”`}</h2>
    <div class="nfh-grid">${items.map(t => tile(t, false)).join('')}</div></div>`;
  wire(view.querySelector('.nfh'), on);
}
/** Who is watching: the account's profiles, to choose from. */
export function renderProfiles(on = {}) {
  stopHome();
  view.innerHTML = `<div class="nfh nfh-who fade-in"><h1>Who’s watching?</h1>
    <div class="nfh-people">${who.map(p => `<button class="nfh-person${p.current ? ' on' : ''}" type="button" data-nf-profile="${esc(p.id)}">${p.icon ? `<img src="${esc(p.icon)}" alt="">` : '<span class="nfh-noicon"></span>'}<b>${esc(p.name)}</b>${p.locked ? '<small>Locked</small>' : p.kids ? '<small>Kids</small>' : ''}</button>`).join('')}</div>
    <button class="chip" type="button" data-nf-back>Cancel</button></div>`;
  wire(view.querySelector('.nfh'), on);
}

/** A locked profile's PIN, asked for here and passed on. `on.pin(digits)` resolves to '' when Netflix took it, or to what to say; `on.back()`. */
export function renderPin(p, on = {}) {
  stopHome();
  view.innerHTML = `<div class="nfh nfh-who fade-in">
    ${p.icon ? `<img class="nfh-pin-face" src="${esc(p.icon)}" alt="">` : ''}
    <h1>Enter ${esc(p.name)}’s PIN</h1>
    <form class="nfh-pin" autocomplete="off"><input type="password" name="pin" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" aria-label="PIN" enterkeyhint="done"></form>
    <p class="nfh-pin-say" role="alert"></p>
    <button class="chip" type="button" data-nf-back>Cancel</button></div>`;
  const root = view.querySelector('.nfh'), box = root.querySelector('input'), say = root.querySelector('.nfh-pin-say');
  wire(root, on);
  let busy = false;
  const go = async () => {
    const pin = box.value.replace(/[^0-9]/g, '');
    if (busy || pin.length !== 4 || !on.pin) return;
    busy = true; box.disabled = true; say.textContent = 'Checking…';
    const no = await on.pin(pin);
    if (!root.isConnected) return;
    busy = false; box.disabled = false; box.value = ''; say.textContent = no || '';
    if (no) box.focus();
  };
  box.addEventListener('input', () => { box.value = box.value.replace(/[^0-9]/g, '').slice(0, 4); if (box.value.length === 4) go(); else say.textContent = ''; });
  root.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); go(); });
  box.focus();
}
