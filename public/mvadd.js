// Adding tiles to a multi-view from anywhere in the app ("adding mode", public/mvview.js makeAdding).
//
// The player's Multi-view button puts what plays into the small player and turns the mode on; so does "+" in a view. While
// it is on, a bar at the bottom left of every page shows the view's four places, and Play on anything (a card, a title's
// Play, a channel, a service's own row) adds that as a tile instead of playing it: the person stays where they are and can
// add up to four, then Done (or a tap on the small picture) goes back to the player. What played first becomes a view with
// the first tile added to it. The cards that play something wear a "+" while the mode is on, and a tick once added
// (style.css body.mv-adding: done in the cards' own markup, by what they link to, so no page draws them differently).
//
// Every way something starts playing asks takeTile first: a link to #/play/… (taken here, before the page moves), the
// player itself (public/playback.js openPlayer), and each service that asks the server to open a title before the player
// takes it (Netflix, the web services, Prime Video, Apple TV, YouTube TV: their own play functions). Songs are not tiles:
// a song plays as ever, and the view in the small player gives way to it as any small video does.
import { $, enc, esc, goTo, routeNow } from './util.js';
import { toast } from './core.js';
import { ICONS } from './icons.js';
import { SLOTS, makeAdding } from './mvview.js';
import { closePlayer, current, minimizePlayer, openPlayer, openViewSmall, player } from './playback.js';
import { pageBehind } from './app.js';
import { mvServer, toOrdinary, viewNow } from './multiview.js';

// A service whose player plays its own page's film ('film'): the title its "open" was last given, so what plays can be a tile.
const openedAs = new Map();
let quiet = 0; // (the mode's own closing of what plays: not the person's, so the mode stays on)
const keepOn = (fn) => { quiet++; try { return fn(); } finally { quiet--; } };

const A = makeAdding({
  create: (tiles) => mvServer.create(tiles),
  add: (id, tile) => mvServer.add(id, tile),
  remove: (id, slot) => mvServer.remove(id, slot),
  openSmall: (id) => openViewSmall(id),
  closeBase: () => keepOn(() => { if (current && current.mini) closePlayer(); }),
  toView: (id) => goTo(`#/multi/${enc(id)}`),
  toOrdinary: (t) => toOrdinary(t),
  // (What played first, never added to: its own player again, as it was.)
  toBase: () => { if (current && current.mini) openPlayer(current.sk, current.id, true, true); },
  toast,
  changed: () => render(),
});
export const adding = () => A.on;

/** Play was pressed on `sk`/`id` (`info`: {title, art} where the card says): true when the mode took it as a tile (it must
 *  not play). Not in the mode, a service's title is only noted (what its 'film' is). */
export function takeTile(sk, id, info = {}) {
  if (sk === 'test' && (id == null || id === '')) id = '1'; // (the test stream: a test tile's colour bars)
  if (!A.on) { if (id != null && id !== 'film') openedAs.set(sk, String(id)); return false; }
  if (!sk || sk === 'multi' || id == null) return false;
  if (id === 'film') { toast('Add it from its card.'); return true; } // (a film found on the service's own page: no title to add it by)
  return A.take({ sk, id: String(id), title: info.title || '', art: info.art || '' });
}

/** The player's Multi-view button (or "+" in a view): what plays goes into the small player, and the mode starts. */
export function startAdding() {
  if (!current || !player || A.on) return;
  if (current.sk === 'multi') {
    const v = viewNow();
    A.start({ view: current.id, tiles: v ? v.tiles : [] });
  } else {
    const id = current.sk === 'test' ? '1' : current.id === 'film' ? openedAs.get(current.sk) : current.id;
    if (!id && current.id === 'film') { toast('Add it from its card.'); return; } // (a film found on its service's own page: no title to make it a tile by)
    const p = player;
    A.start({ base: id ? { sk: current.sk, id: String(id), title: current.title || '', art: current.thumb || '', live: !!current.live, t: () => (player === p ? p.currentTime : 0) } : null });
  }
  current.pipWanted = true;
  const onItsPage = /^#\/(play|multi)\//.test(routeNow());
  if (!minimizePlayer()) keepOn(() => closePlayer()); // (it can't carry on small, an error say: it is still the first tile)
  if (onItsPage) goTo(pageBehind());
}
/** Done, or the small picture tapped while the mode is on: true when it was taken here. */
export function addingDone() { if (!A.on) return false; A.done(); return true; }
/** What played was closed by the person (the small player's stop, a song starting): the mode ends with it. */
export function playerClosed() { if (A.on && !quiet) A.stop(); }
/** The view's state, as the player hears it (public/multiview.js). */
export function addingSaw(st) { A.saw(st); }

// ---- The bar --------------------------------------------------------------------------------------------------------
function render() {
  document.body.classList.toggle('mv-adding', A.on);
  let bar = $('mv-bar');
  if (!A.on) { if (bar) bar.hidden = true; marks([]); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'mv-bar'; bar.className = 'mv-bar glass'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Multi-view');
    document.body.append(bar);
    bar.addEventListener('click', (e) => {
      const x = e.target.closest('[data-x]');
      if (x) return void A.remove(Number(x.dataset.x));
      if (e.target.closest('[data-done]')) A.done();
    });
  }
  const list = A.shown();
  const slot = (t) => !t ? '<li class="mv-slot" aria-label="Empty"></li>'
    : `<li class="mv-slot on${t.pending ? ' pending' : ''}">${t.art ? `<img src="${esc(t.art)}" alt="" loading="lazy">` : ''}<span class="sr-only">${esc(t.title || '')}</span>${t.slot != null ? `<button class="mv-x" type="button" data-x="${t.slot}" aria-label="Remove ${esc(t.title || 'this tile')}">${ICONS.close}</button>` : ''}</li>`;
  bar.innerHTML = `<span class="mv-bar-i" aria-hidden="true">${ICONS.mvAdd}</span><b class="mv-bar-h">Multi-view</b>
    <ul class="mv-slots">${Array.from({ length: SLOTS }, (_, k) => slot(list[k])).join('')}</ul>
    <span class="mv-count" aria-live="polite">${list.length} of ${SLOTS}</span>
    <button class="btn-s primary mv-done" type="button" data-done="1">Done</button>`;
  bar.hidden = false;
  marks(list);
}
// The cards already added wear a tick: a rule for each, by what the card plays (its link, or its service's own attribute).
// (A sheet made here, not a style element: the page's rules allow no styles but its own file's, and rules set through the page's
// script are its own.)
let sheet = null;
export function marksCss(list) {
  const q = (s) => `"${String(s).replace(/["\\]/g, '\\$&').replace(/[\n\r]/g, '')}"`;
  const sel = list.flatMap(t => [`[href=${q(`#/play/${t.sk}/${enc(t.id)}`)}]`, `[data-play=${q(t.id)}]`, `[data-nf-play=${q(t.id)}]`, `[data-w-play=${q(t.id)}]`])
    .map(a => `body.mv-adding :is(.card, .ep)${a}`);
  return sel.length ? `${sel.map(s => `${s} > .art`).join(',')} { outline: 3px solid var(--fg); outline-offset: -3px; }
${sel.map(s => `${s} > .art::after`).join(',')} { background-color: var(--fg) !important; background-image: var(--mv-tick); border-color: var(--fg); }` : '';
}
function marks(list) {
  try {
    if (!sheet) { sheet = new CSSStyleSheet(); document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]; }
    sheet.replaceSync(marksCss(list));
  } catch {}
}

// A link that plays something, while the mode is on: taken before the page moves (so the page under it stays as it is).
document.addEventListener('click', (e) => {
  if (!A.on || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey) return;
  const a = e.target.closest && e.target.closest('a[href^="#/play/"]');
  if (!a || a.closest('#mini, #player')) return;
  const m = /^#\/play\/([^/]+)(?:\/(.+))?$/.exec(a.getAttribute('href'));
  if (!m) return;
  e.preventDefault(); e.stopPropagation();
  const img = a.querySelector('.art img, img');
  takeTile(m[1], m[2] != null ? decodeURIComponent(m[2]) : null, { title: ((a.querySelector('.t') || {}).textContent || a.getAttribute('aria-label') || '').trim(), art: img ? img.getAttribute('src') : '' });
}, true);
