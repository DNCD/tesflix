// Moving around without touching the screen: arrow keys and a game controller's
// D-pad or left stick move a focus ring between cards and buttons, Enter or A opens,
// Escape or B goes back. Usage: initNav({ mode, back, player }).
//   mode()    'page' (move between things), 'player' (keys drive the video) or 'off'
//             (a game is on screen: the controller and keys belong to it)
//   back()    go back a page
//   player    { toggle(), skip(seconds), close() }
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), [tabindex]:not([tabindex="-1"])';

const visible = (el) => {
  if (el.closest('[hidden]')) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return false;
  const s = getComputedStyle(el);
  return s.visibility !== 'hidden' && s.display !== 'none' && s.pointerEvents !== 'none';
};

// What can take the focus right now: only the top layer (a sheet, a menu, the player's
// controls), otherwise the page with its top bar and dock.
function layer() {
  for (const sel of ['.pin-sheet', '#sheet:not([hidden])', '#p-menu:not([hidden])', '#np:not([hidden])', '#player:not([hidden])']) {
    const el = document.querySelector(sel);
    if (el) return el;
  }
  return document.body;
}
// A dock tab's raised shelf: while it is up, moving stays on it and the dock under it (the
// tiles of the page behind showed through and the ring jumped between them and the shelf).
const shelfUp = () => { const el = document.querySelector('#shelf.open:not([hidden])'); return el && layer() === document.body ? el : null; };
// (A line of chips' arrows are left out: moving along the chips brings each into view, so the ring never stops on an arrow between two of them.)
const candidates = () => (shelfUp() ? [...document.querySelectorAll('#shelf, #dock')].flatMap(el => [...el.querySelectorAll(FOCUSABLE)]) : [...layer().querySelectorAll(FOCUSABLE)]).filter(el => visible(el) && !el.matches('.rw-chips > .rw-btn'));

// The nearest thing in a direction: mostly how far along that direction, with a
// penalty for being off to the side, so a row moves along itself and a column down itself.
function next(from, dir, list) {
  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best = null, bestScore = Infinity;
  for (const el of list) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const bx = b.left + b.width / 2, by = b.top + b.height / 2;
    const dx = bx - ax, dy = by - ay;
    const along = dir === 'left' ? -dx : dir === 'right' ? dx : dir === 'up' ? -dy : dy;
    if (along < 8) continue;
    // Overlapping on the other axis counts as in line.
    const overlap = dir === 'left' || dir === 'right' ? Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) : Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const side = overlap > 0 ? 0 : Math.abs(dir === 'left' || dir === 'right' ? dy : dx);
    const score = along + side * 3;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// The ring shows while keys or a controller are in use, and goes when a finger takes over.
const ringOn = () => document.body.classList.add('nav-on');
addEventListener('pointerdown', () => document.body.classList.remove('nav-on'), true);
function focus(el) {
  if (!el) return false;
  ringOn();
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: calm() ? 'auto' : 'smooth' });
  return true;
}

function move(dir) {
  const list = candidates();
  if (!list.length) return false;
  const at = document.activeElement;
  if (!at || at === document.body || !list.includes(at)) {
    // Nothing chosen yet: start with the first thing on the page itself, not the top bar.
    const inView = list.filter(el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
    const main = inView.find(el => el.closest('#view, .sheet-card, #p-menu, .controls, .np-main')) || inView[0] || list[0];
    return focus(main);
  }
  // (Along a raised shelf, left and right stay on it: its end isn't a way down to the dock.)
  const up = shelfUp();
  if (up && up.contains(at) && (dir === 'left' || dir === 'right')) return focus(next(at, dir, list.filter(el => up.contains(el)))) || true;
  // (The Games page's shelf is walked the same way: left and right go from case to case.)
  const cases = at.closest('.g-devs');
  if (cases && (dir === 'left' || dir === 'right')) return focus(next(at, dir, list.filter(el => cases.contains(el) && !el.closest('.g-ticks')))) || true;
  return focus(next(at, dir, list));
}

const typing = (el) => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(el.type)));

export function initNav({ mode, back, player }) {
  const act = (what) => {
    const m = mode();
    if (m === 'off') return false;
    const at = document.activeElement;
    const onControl = at && at !== document.body && layer().contains(at);
    if (m === 'player' && !onControl) {
      // Nothing chosen: the keys drive the video. Up or down brings the controls into reach.
      if (what === 'ok') return player.toggle(), true;
      if (what === 'left') return player.skip(-10), true;
      if (what === 'right') return player.skip(30), true;
      if (what === 'back') return player.close(), true;
      return move(what);
    }
    if (what === 'ok') {
      if (!onControl) return move('down');
      at.click();
      // A tab that raised its shelf: the ring goes up onto it.
      setTimeout(() => { const up = shelfUp(); if (up && !up.contains(document.activeElement)) focus(up.querySelector(FOCUSABLE)); }, 60);
      return true;
    }
    if (what === 'back') {
      // (A raised shelf is put down first, and the ring goes back to its tab.)
      const tab = shelfUp() && document.querySelector('#dock .shelf-open');
      if (tab) { tab.click(); focus(tab); return true; }
      if (at && at !== document.body) at.blur();
      const sheet = document.querySelector('.pin-sheet, #sheet:not([hidden]), #p-menu:not([hidden])');
      if (sheet) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; }
      if (m === 'player') return player.close(), true;
      back();
      return true;
    }
    return move(what);
  };

  // Keyboard
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const at = document.activeElement;
    const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[e.key];
    if (e.key === 'Tab') ringOn();
    if (document.querySelector('.pin-sheet')) return; // the PIN pad reads the keyboard itself
    if (at && at.getAttribute && at.getAttribute('role') === 'slider') return; // so does the brightness slider
    if (dir) {
      if (typing(at) && (dir === 'left' || dir === 'right')) return; // moving the caret
      if (at && at.type === 'range' && (dir === 'left' || dir === 'right')) return; // moving the slider
      if (act(dir)) e.preventDefault();
      return;
    }
    if (typing(at)) return;
    if (e.key === ' ' && mode() === 'player' && (!at || at === document.body)) { if (act('ok')) e.preventDefault(); return; }
    if (e.key === 'Backspace') { if (act('back')) e.preventDefault(); return; }
    if (e.key === 'Escape' && mode() === 'player' && !document.querySelector('.pin-sheet, #sheet:not([hidden]), #p-menu:not([hidden])')) { if (act('back')) e.preventDefault(); }
  });

  // Controller: D-pad or left stick moves (repeating while held), A opens, B goes back.
  let held = '', heldAt = 0, repeatAt = 0, wasA = false, wasB = false, polling = false;
  const poll = () => {
    const pads = (navigator.getGamepads ? [...navigator.getGamepads()] : []).filter(Boolean);
    if (!pads.length) { polling = false; return; }
    requestAnimationFrame(poll);
    if (mode() === 'off' || document.hidden) { held = ''; wasA = wasB = true; return; } // (true: a button held as a game ends doesn't fire here)
    const p = pads[0], b = (i) => !!(p.buttons[i] && p.buttons[i].pressed), ax = p.axes || [];
    const dir = b(14) || ax[0] < -0.6 ? 'left' : b(15) || ax[0] > 0.6 ? 'right' : b(12) || ax[1] < -0.6 ? 'up' : b(13) || ax[1] > 0.6 ? 'down' : '';
    const now = performance.now();
    if (dir !== held) { held = dir; heldAt = now; repeatAt = now + 380; if (dir) act(dir); }
    else if (dir && now >= repeatAt) { repeatAt = now + 140; act(dir); }
    const a = b(0), bb = b(1);
    if (a && !wasA) act('ok');
    if (bb && !wasB) act('back');
    wasA = a; wasB = bb;
  };
  const startPolling = () => { if (!polling) { polling = true; requestAnimationFrame(poll); } };
  addEventListener('gamepadconnected', startPolling);
  if (navigator.getGamepads && [...navigator.getGamepads()].some(Boolean)) startPolling();
}
