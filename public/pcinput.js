// PC streams: a keyboard the car's browser receives goes to the PC, and the screen works
// as a touch mouse (or a real mouse, in a desktop browser).
//
// Touch: tap = click; hold = right click; drag = drag (left button held); two-finger tap =
// right click; two fingers close together then moved = scroll; two fingers apart = pinch to
// zoom the picture (up to 4×) and move it. The mode for two fingers is decided once, when
// the second finger lands, and kept: re-deciding as the fingers move makes scrolling and
// other gestures fight each other.

// Windows virtual-key codes by KeyboardEvent.code.
const VK = {
  Backspace: 0x08, Tab: 0x09, Enter: 0x0D, NumpadEnter: 0x0D, ShiftLeft: 0xA0, ShiftRight: 0xA1, ControlLeft: 0xA2, ControlRight: 0xA3,
  AltLeft: 0xA4, AltRight: 0xA5, Pause: 0x13, CapsLock: 0x14, Escape: 0x1B, Space: 0x20, PageUp: 0x21, PageDown: 0x22, End: 0x23, Home: 0x24,
  ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28, PrintScreen: 0x2C, Insert: 0x2D, Delete: 0x2E,
  MetaLeft: 0x5B, MetaRight: 0x5C, ContextMenu: 0x5D, NumpadMultiply: 0x6A, NumpadAdd: 0x6B, NumpadSubtract: 0x6D, NumpadDecimal: 0x6E, NumpadDivide: 0x6F,
  NumLock: 0x90, ScrollLock: 0x91, Semicolon: 0xBA, Equal: 0xBB, Comma: 0xBC, Minus: 0xBD, Period: 0xBE, Slash: 0xBF, Backquote: 0xC0,
  BracketLeft: 0xDB, Backslash: 0xDC, BracketRight: 0xDD, Quote: 0xDE, IntlBackslash: 0xE2,
};
export function vkOf(code) {
  if (VK[code]) return VK[code];
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1].charCodeAt(0);
  if ((m = /^Digit(\d)$/.exec(code))) return 0x30 + Number(m[1]);
  if ((m = /^Numpad(\d)$/.exec(code))) return 0x60 + Number(m[1]);
  if ((m = /^F(\d{1,2})$/.exec(code)) && m[1] >= 1 && m[1] <= 24) return 0x6F + Number(m[1]);
  return 0;
}
// Named keys the phone's keyboard sends.
export const NAMED = { enter: 0x0D, backspace: 0x08, tab: 0x09, esc: 0x1B, up: 0x26, down: 0x28, left: 0x25, right: 0x27 };

const mods = (e) => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0);

const ZOOM_MAX = 4;
/**
 * Pinch to zoom. start: {z, x, y} the zoom and shift when the pinch began, and (mx, my) where
 * its middle was, measured from the unzoomed picture's corner. Now the fingers are `ratio`
 * times as far apart with their middle at (nx, ny). Returns the new {z, x, y}: what was
 * under the fingers stays under them, and a w × h picture never leaves a gap at an edge.
 */
export function pinch(start, mx, my, ratio, nx, ny, w, h) {
  const z = Math.max(1, Math.min(ZOOM_MAX, start.z * ratio));
  const lx = (mx - start.x) / start.z, ly = (my - start.y) / start.z; // the point of the picture under the fingers
  const fit = (v, size) => Math.min(0, Math.max(size - size * z, v));
  return { z, x: fit(nx - z * lx, w), y: fit(ny - z * ly, h) };
}

/** game: the playGame object. active(): whether input should go to the PC right now. */
export function pcInput(canvas, game, active) {
  const held = new Map(); // KeyboardEvent.code -> vk, for releasing on the way out
  const onKey = (e) => {
    if (!active() || (e.target && e.target.closest && e.target.closest('input, textarea, [contenteditable]'))) return;
    const vk = vkOf(e.code);
    if (!vk) return;
    e.preventDefault();
    if (e.type === 'keydown') {
      if (e.repeat) return; // the PC repeats a held key itself
      held.set(e.code, vk);
      game.key(vk, true, mods(e));
    } else {
      held.delete(e.code);
      game.key(vk, false, mods(e));
    }
  };
  const releaseKeys = () => { for (const vk of held.values()) game.key(vk, false, 0); held.clear(); };
  addEventListener('keydown', onKey, true);
  addEventListener('keyup', onKey, true);
  addEventListener('blur', releaseKeys);

  // Where a point on screen is in the PC's picture (the canvas is letterboxed: object-fit contain).
  const at = (e) => {
    const cw = canvas.width, ch = canvas.height;
    if (!cw || !ch) return null;
    const r = canvas.getBoundingClientRect();
    const s = Math.min(r.width / cw, r.height / ch);
    const x = (e.clientX - r.left - (r.width - cw * s) / 2) / s, y = (e.clientY - r.top - (r.height - ch * s) / 2) / s;
    return { x: Math.max(0, Math.min(cw - 1, x)), y: Math.max(0, Math.min(ch - 1, y)), w: cw, h: ch };
  };
  const moveTo = (p) => { if (p) game.mouseAt(p.x, p.y, p.w, p.h); };
  const click = (b) => { game.mouseButton(b, true); game.mouseButton(b, false); };

  const pts = new Map(); // pointerId -> {x, y, x0, y0}
  let one = null;        // the one-finger gesture: {timer, dragging, done, moved}
  let two = null;        // the two-finger gesture: {mode, t0, moved, y, x, accY, accX}
  let raf = 0, pending = null;
  const flushMove = () => { raf = 0; if (pending) { moveTo(pending); pending = null; } };
  const queueMove = (p) => { pending = p; if (!raf) raf = requestAnimationFrame(flushMove); };
  const endOne = (cancel) => {
    if (!one) return;
    clearTimeout(one.timer);
    if (one.dragging) game.mouseButton(1, false);
    one = cancel ? null : one;
  };
  const mid = () => { const v = [...pts.values()]; return { x: (v[0].x + v[1].x) / 2, y: (v[0].y + v[1].y) / 2 }; };
  const gap = () => { const v = [...pts.values()]; return Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y); };
  // The picture's zoom and shift (pinch). `at` needs no change: it measures the picture as drawn.
  let view = { z: 1, x: 0, y: 0 };
  const showView = () => { canvas.style.transformOrigin = '0 0'; canvas.style.transform = view.z > 1.01 ? `translate(${view.x.toFixed(1)}px, ${view.y.toFixed(1)}px) scale(${view.z.toFixed(3)})` : ''; };
  const resetZoom = () => { view = { z: 1, x: 0, y: 0 }; showView(); };

  const down = (e) => {
    if (!active()) return;
    if (e.pointerType === 'mouse') { moveTo(at(e)); game.mouseButton([1, 2, 3][e.button] || 1, true); e.preventDefault(); return; }
    canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    if (pts.size === 1) {
      const p = at(e);
      moveTo(p);
      one = { dragging: false, done: false, moved: false };
      // Hold still: right click.
      one.timer = setTimeout(() => { if (one && !one.moved && !one.dragging && pts.size === 1) { one.done = true; click(3); } }, 550);
    } else if (pts.size === 2) {
      endOne(true);
      const spread = gap();
      const m = mid();
      // (The unzoomed picture's corner on screen: where the picture is drawn now, less its shift.)
      const r = canvas.getBoundingClientRect();
      two = { mode: spread < 150 ? 'scroll' : 'zoom', t0: performance.now(), moved: false, dist: 0, x: m.x, y: m.y, accX: 0, accY: 0,
        gap0: spread, from: { ...view }, left: r.left - view.x, top: r.top - view.y, mx: m.x, my: m.y };
    }
    e.preventDefault();
  };
  const move = (e) => {
    if (!active()) return;
    if (e.pointerType === 'mouse') { queueMove(at(e)); return; }
    const pt = pts.get(e.pointerId);
    if (!pt) return;
    pt.x = e.clientX; pt.y = e.clientY;
    if (one && pts.size === 1) {
      if (!one.moved && Math.hypot(pt.x - pt.x0, pt.y - pt.y0) > 10) one.moved = true;
      if (one.moved && !one.dragging && !one.done) { one.dragging = true; clearTimeout(one.timer); game.mouseButton(1, true); }
      queueMove(at(e));
    } else if (two && pts.size === 2) {
      const m = mid();
      const dx = m.x - two.x, dy = m.y - two.y;
      two.x = m.x; two.y = m.y;
      two.dist += Math.hypot(dx, dy);
      if (two.dist > 12 || (two.mode === 'zoom' && Math.abs(gap() - two.gap0) > 12)) two.moved = true;
      if (two.mode === 'zoom' && two.moved) {
        view = pinch(two.from, two.mx - two.left, two.my - two.top, gap() / two.gap0, m.x - two.left, m.y - two.top, canvas.clientWidth, canvas.clientHeight);
        showView();
      }
      if (two.mode === 'scroll' && two.moved) {
        // Fingers down = content down = wheel up (positive); 30 px ≈ one notch.
        two.accY += dy * 4; two.accX -= dx * 4;
        const v = Math.trunc(two.accY), h = Math.trunc(two.accX);
        if (v || h) { game.scroll(v, h); two.accY -= v; two.accX -= h; }
      }
    }
    e.preventDefault();
  };
  const up = (e) => {
    if (e.pointerType === 'mouse') { if (active()) game.mouseButton([1, 2, 3][e.button] || 1, false); return; }
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (one && pts.size === 0) {
      clearTimeout(one.timer);
      if (one.dragging) game.mouseButton(1, false);
      else if (!one.done && !one.moved && active()) click(1);
      one = null;
    }
    if (two && pts.size === 0) {
      if (!two.moved && performance.now() - two.t0 < 300 && active()) click(3); // two-finger tap
      two = null;
    }
  };
  const wheel = (e) => { if (!active()) return; e.preventDefault(); game.scroll(-Math.sign(e.deltaY) * 120, Math.sign(e.deltaX) * 120); };
  const noMenu = (e) => { if (active()) e.preventDefault(); };
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('contextmenu', noMenu);

  return {
    resetZoom,
    destroy() {
      resetZoom();
      releaseKeys();
      endOne(true);
      if (raf) cancelAnimationFrame(raf);
      removeEventListener('keydown', onKey, true);
      removeEventListener('keyup', onKey, true);
      removeEventListener('blur', releaseKeys);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('contextmenu', noMenu);
    },
  };
}
