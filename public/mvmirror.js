// A multi-view that a main screen plays, on a screen that follows it (public/follow.js) or a watch-along device
// (public/watch.js): the same tiles, the tile heard heard, in step with the main screen.
//
// Nothing is made again for it: the picture is the main screen's own sheet from the server's splitter (server.js
// /api/car/mirror, /api/watch/mirror), cut into tiles by the view's player (public/multiplayer.js) on the follow clock
// (player.js `follow`: the main screen's place, as for any film followed). The view's state comes as it changes (server.js
// /api/car/mirror/view, /api/watch/view: a device's has tiles' titles and times only), and is asked for every 2 s while those
// can't be had. From it: which packing each picture was made with (epochs), each tile's own time (anchors), the layout's
// shape and large tile, and the tile heard. A tile the main screen pauses or moves in its film stops here as it does there,
// still and silent from when that is heard of until the picture reaches the moment it shows from (heldUntil).
//
// It watches; it changes nothing of the view. Its own: where its small tiles sit in the full-screen layout and its own order
// of the others (dragged, kept for this view on this device: `mvFollow`), never the large tile, never a tile taken away. A
// tap on a tile is the page's: at Control it hears that tile for everyone (through the main screen, as its own tap would).
// Over each tile only what one not playing says ("Starting…", "Ended", why it stopped).
import { MultiPlayer } from './multiplayer.js';
import { EASE_MS, TAP_SLOP, W, H, AIR, applyTiles, arrange, contain, dropOf, heldUntil, hitTile, mergeEpochs, normState, ownOrder, swapOrder, tileSay, tileTime, toSheet } from './mvview.js';
import { pref } from './core.js';
import { esc } from './util.js';

const POLL_MS = 2000;    // the state asked for this often while its event stream is away
const QUIET_MS = 12000;  // an event stream that has said nothing for this long (it says the state every 10 s) is taken as away
const THAW_MS = 10000;   // a tile held still is let go after this long, whatever the picture has reached
const motion = matchMedia('(prefers-reduced-motion: reduce)');

/** Show the view on `canvas` (in `box`, which takes the layer of tiles' lines and the drags). `urlFor(t)`: its stream from
 *  second t; `stateUrl`: its state's events (`once=1` added: the state once); `follow`, `movedOn`: as player.js Player's;
 *  `keepOf()`: the page's own buttons a small tile keeps clear of. Answers the mirror (`p`: its player). */
export function openMirror({ canvas, box, urlFor, stateUrl, follow, movedOn, keepOf = () => [] }) {
  const p = new MultiPlayer(canvas, urlFor, { silent: true, follow, movedOn });
  const m = { st: null, who: new Map(), anchors: new Map(), gone: new Set(), hold: 0, shape: 'grid', large: null, status: new Map(), frozen: new Map() };
  const layer = document.createElement('div');
  layer.className = 'mv-layer';
  canvas.after(layer);
  let id = '', own = { arr: ownOrder(null), floats: {} }, es = null, heardAt = 0, poll = null, closed = false, drag = null, noClick = false;
  const M = { p, ended: false, onChange: null };

  // ---- The state ----
  function apply(raw) {
    const st = normState(raw);
    if (closed || !st) return;
    if (st.ended || !st.tiles.length) { M.ended = true; if (M.onChange) M.onChange(); return; }
    if (st.id && st.id !== id) { id = st.id; const k = pref.get('mvFollow', null); own = k && k.id === id ? { arr: ownOrder(k.arr), floats: k.floats || {} } : { arr: ownOrder(null), floats: {} }; } // (a device isn't told the view's id: its own places last while it watches that view)
    const first = !m.st, S = p.currentTime;
    // (A change the main screen made to a tile, heard of before the picture shows it: held still and silent here until then.)
    for (const t of st.tiles) {
      const until = first ? null : heldUntil(m.anchors.get(t.slot), t.anchor, m.status.get(t.slot), t.status, S);
      if (until != null) { m.frozen.set(t.slot, { until, at: Date.now() }); p.freeze(t.slot); }
      m.status.set(t.slot, t.status);
    }
    const tiles = applyTiles(m, st);
    for (const s of [...m.frozen.keys()]) if (!tiles.some(t => t.slot === s)) thaw(s);
    p.setEpochs(mergeEpochs(p.epochs, st.epochs));
    p.setTiles(tiles);
    const heard = tiles.some(t => t.slot === st.heard) ? st.heard : tiles[0].slot;
    if (heard !== p.heard) p.hear(heard);
    layout(first ? 0 : EASE_MS);
    if (M.onChange) M.onChange();
  }
  function feed() {
    try {
      es = new EventSource(stateUrl);
      es.addEventListener('state', (e) => { heardAt = Date.now(); try { apply(JSON.parse(e.data)); } catch {} });
      es.onerror = () => { if (es && es.readyState === 2) es = null; }; // (closed for good: refused, or not there)
    } catch { es = null; }
    poll = setInterval(() => {
      if (closed || (es && es.readyState === 1 && Date.now() - heardAt < QUIET_MS)) return;
      fetch(`${stateUrl}${stateUrl.includes('?') ? '&' : '?'}once=1`, { credentials: 'same-origin', cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(apply).catch(() => {});
    }, POLL_MS);
  }

  // ---- Held still: a tile its main screen changed, until the picture shows the change ----
  function thaw(slot) { m.frozen.delete(slot); p.thaw(slot); }
  p.onTick = () => {
    if (!m.frozen.size) return;
    const S = p.currentTime;
    for (const [slot, f] of m.frozen) if (S >= f.until || Date.now() - f.at > THAW_MS) thaw(slot);
  };

  // ---- Where each tile is drawn: the main screen's shape and large tile, this screen's own order and places ----
  const slotsNow = () => (m.st ? m.st.tiles.map(t => t.slot) : []);
  function fit() { const r = canvas.getBoundingClientRect(); return { r, f: contain(r.width, r.height) }; }
  // The page's own buttons a small tile keeps clear of in the full screen layout, in sheet px, each with its air.
  function keepNow() {
    const { r, f } = fit();
    if (!f.k || !r.width) return [];
    const air = AIR / f.k;
    return keepOf().map(el => el && !el.hidden && el.getBoundingClientRect()).filter(b => b && b.width)
      .map(b => ({ x: (b.left - r.left - f.x) / f.k - air, y: (b.top - r.top - f.y) / f.k - air, w: b.width / f.k + 2 * air, h: b.height / f.k + 2 * air }));
  }
  function layout(ms = EASE_MS, force = false) {
    if (drag && drag.on) return renderLayer();
    const rects = arrange(m.shape, m.large, slotsNow(), own.arr, own.floats, m.shape === 'over' ? keepNow() : []);
    if (force || p.drag || JSON.stringify(rects) !== JSON.stringify(p.shown)) p.setShown(rects, motion.matches ? 0 : ms);
    renderLayer();
  }
  // The layer covers the sheet as drawn (the canvas is scaled to fit); a tile's box is its share of it.
  function renderLayer() {
    const { r, f } = fit(), br = box.getBoundingClientRect();
    p.scale = f.k || 1;
    Object.assign(layer.style, { left: `${r.left - br.left + f.x}px`, top: `${r.top - br.top + f.y}px`, width: `${f.w}px`, height: `${f.h}px` });
    const seen = new Set();
    p.shown.forEach((x, i) => {
      const t = m.st && m.st.tiles.find(y => y.slot === x.slot);
      if (!t) return;
      seen.add(String(x.slot));
      let el = layer.querySelector(`[data-slot="${x.slot}"]`);
      if (!el) { el = document.createElement('div'); el.className = 'mv-tile'; el.dataset.slot = String(x.slot); layer.append(el); }
      Object.assign(el.style, { left: `${(x.x / W) * 100}%`, top: `${(x.y / H) * 100}%`, width: `${(x.w / W) * 100}%`, height: `${(x.h / H) * 100}%`, zIndex: String(i + 1) });
      const say = tileSay(t), html = say ? `<div class="mv-say"><b>${esc(t.title)}</b><span>${esc(say)}</span></div>` : '';
      if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
    });
    for (const el of [...layer.children]) if (!seen.has(el.dataset.slot)) el.remove();
  }
  const onResize = () => layout(0);
  addEventListener('resize', onResize);

  // ---- Its own places: a small tile dragged (never the large one, never away) ----
  const OWN = 'button, input, a, [data-f], .menu, .vbright, .p-tools, .glass';
  const sheetAt = (e, g) => toSheet(g.f, e.clientX - g.r.left, e.clientY - g.r.top);
  const movable = (slot) => { const r = p.shown.find(x => x.slot === slot); return !!r && (m.shape === 'grid' || !r.big) && p.shown.length > 1; };
  function down(e) {
    if (!e.isPrimary || (e.button || 0) > 0 || closed || M.ended || e.target.closest(OWN)) return;
    const g = fit(), pt = sheetAt(e, g), slot = hitTile(p.shown, pt.x, pt.y);
    drag = slot != null && movable(slot) ? { id: e.pointerId, x0: e.clientX, y0: e.clientY, slot, from: p.shown.find(x => x.slot === slot), on: false, g } : null;
  }
  function move(e) {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
    if (!d.on) { if (Math.hypot(dx, dy) < TAP_SLOP) return; d.on = true; }
    d.rect = { x: d.from.x + dx / d.g.f.k, y: d.from.y + dy / d.g.f.k, w: d.from.w, h: d.from.h };
    p.setDrag(d.slot, d.rect);
  }
  function up(e) {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    drag = null;
    if (!d.on) return;
    noClick = true; setTimeout(() => { noClick = false; }, 0); // (the click after a drag is not a tap)
    if (e.type === 'pointercancel') return layout(EASE_MS, true);
    const pt = sheetAt(e, d.g), large = m.shape === 'grid' ? null : (p.shown.find(x => x.big) || {}).slot;
    const r = dropOf(m.shape, large, p.shown, d.slot, pt.x, pt.y, d.rect, m.shape === 'over' ? keepNow() : []);
    if (r.kind === 'swap') own = { ...own, arr: swapOrder(own.arr, d.slot, r.with) };
    else if (r.kind === 'float') own = { ...own, floats: { ...own.floats, [d.slot]: { x: r.x, y: r.y } } };
    if (r.kind === 'swap' || r.kind === 'float') pref.set('mvFollow', { id, arr: own.arr, floats: own.floats }); // (the large tile is the main screen's: a drop onto it goes back)
    layout(EASE_MS, true);
  }
  const click = (e) => { if (noClick) { e.stopPropagation(); e.preventDefault(); noClick = false; } };
  box.addEventListener('pointerdown', down, true);
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
  box.addEventListener('click', click, true);

  /** The tile under a point of the page (a tap), or null. */
  M.tileAt = (x, y) => { if (!m.st) return null; const g = fit(), pt = toSheet(g.f, x - g.r.left, y - g.r.top); return hitTile(p.shown, pt.x, pt.y); };
  /** The tile heard ({slot, title, live, duration, status, …}), and its own second now (by the sheet's clock). */
  M.heardTile = () => (m.st ? m.st.tiles.find(t => t.slot === p.heard) || null : null);
  M.heardTime = () => tileTime(m.anchors.get(p.heard), p.currentTime);
  M.state = () => m.st;
  M.anchorsOf = (slot) => (m.anchors.get(slot) || []).slice(); // (what a test reads, and the playback details)
  M.close = () => {
    if (closed) return;
    closed = true;
    clearInterval(poll);
    if (es) { try { es.close(); } catch {} es = null; }
    removeEventListener('resize', onResize);
    box.removeEventListener('pointerdown', down, true);
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    box.removeEventListener('click', click, true);
    layer.remove();
    p.destroy();
  };
  feed();
  return M;
}
