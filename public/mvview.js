// A multi-view on this screen, the parts that are only arithmetic: where each tile is shown (clear of the player's own
// buttons), which packing of the sheet a frame belongs to, a tile's own time and its time bar, what a touch lands on (the
// Remove target among them), and adding tiles from the app's pages. Nothing here touches
// the page, so the tests run it as it is (test/multiview-ui-test.mjs); public/multiview.js and public/mvadd.js use it.
//
// Two rectangles a tile: its cell on the sheet (the server's packing, lib/multiview.js, one per epoch) and where this
// screen shows it (`arrange`). They are the same shape but not always the same place: the screen keeps its own order of
// the equal tiles, a small tile drawn over the large one can be dropped anywhere, and a change of layout is shown at once,
// before the server's new packing reaches the picture (the small picture stretched until then).

export const W = 1920, H = 1080; // the sheet (public/mvlayout.js SHEET), and this screen's canvas
export const SLOTS = 4;
export const TAP_SLOP = 10;      // CSS px: a press that moves less than this is a tap, more is a drag
export const EASE_MS = 200;      // a change of layout or a swap, eased on the canvas
export const AIR = 8;            // CSS px kept between a small tile and a button of the player's own
// The corner the large tile's controls take in the full screen layout (style.css .mv-ctl and .mv-time: 10 px in, a pill
// 58 high, 8 between, a time bar 50 high and at most 400 wide), with air, in CSS px: kept clear whether or not they show.
export const CORNER = { w: 420, h: 136 };
// The player's own buttons a small tile keeps clear of in the full screen layout, in sheet px, as a 1920×1080 screen has
// them (style.css): the close button, the large tile's speaker, the layout pill, the large tile's controls' corner, the
// volume slider at the left edge. Each with its air. The view measures them on the page (public/multiview.js keepNow);
// these are for when it can't.
export const KEEP = [{ x: 28, y: 22, w: 76, h: 76 }, { x: 1854, y: 2, w: 64, h: 64 }, { x: 1814, y: 414, w: 78, h: 252 }, { x: 0, y: 1080 - CORNER.h, w: CORNER.w, h: CORNER.h }, { x: 28, y: 307, w: 100, h: 316 }];

const CELLS = {
  side: { big: { x: 0, y: 0, w: 1280, h: 720 }, small: [{ x: 1280, y: 0, w: 640, h: 360 }, { x: 1280, y: 360, w: 640, h: 360 }, { x: 1280, y: 720, w: 640, h: 360 }] },
  // (over: the large tile fills the screen, stretched from its 1440×810 cell; the small ones start in a row along the foot, from the right, clear of the layout buttons)
  over: { big: { x: 0, y: 0, w: 1920, h: 1080 }, small: [{ x: 1416, y: 786, w: 480, h: 270 }, { x: 920, y: 786, w: 480, h: 270 }, { x: 424, y: 786, w: 480, h: 270 }] },
};
const corner = (k) => ({ x: (k % 2) * (W / 2), y: Math.floor(k / 2) * (H / 2), w: W / 2, h: H / 2 });
export const SHAPES = ['grid', 'side', 'over'];

/** This screen's order of the four slots (`arr[k]` is the slot in place k), from what was kept: a permutation of 0..3. */
export function ownOrder(kept) {
  const a = Array.isArray(kept) ? kept.map(Number).filter(s => Number.isInteger(s) && s >= 0 && s < SLOTS) : [];
  const out = [...new Set(a)];
  for (let s = 0; s < SLOTS; s++) if (!out.includes(s)) out.push(s);
  return out.slice(0, SLOTS);
}
/** Two tiles change places in this screen's order. */
export function swapOrder(arr, a, b) {
  const o = ownOrder(arr), i = o.indexOf(a), j = o.indexOf(b);
  if (i < 0 || j < 0 || i === j) return o;
  [o[i], o[j]] = [o[j], o[i]];
  return o;
}
/** The large tile of a layout: `large` when it is in use, else the lowest slot in use (as the server packs it,
 *  public/mvlayout.js pack). Null in the grid. */
export function largeOf(shape, large, slots) {
  if (shape === 'grid' || !slots.length) return null;
  return slots.includes(large) ? large : Math.min(...slots);
}
/** Keep a dropped small tile on the sheet. */
export function clampRect(r) {
  return { ...r, x: Math.round(Math.max(0, Math.min(W - r.w, r.x))), y: Math.round(Math.max(0, Math.min(H - r.h, r.y))) };
}
/** Do two rectangles overlap (more than touch)? */
export const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
/** A small tile at `r` kept clear of the player's own buttons (`keep`, sheet px): where it is when it is clear, else the
 *  nearest place on the sheet that is. (The nearest clear place lies against an edge of a button, or of the sheet, in one
 *  direction or both: those are the places tried.) Other tiles are not kept clear of. */
export function keepClear(r, keep = []) {
  const c = clampRect(r), hits = (p) => keep.some(k => overlaps(p, k));
  if (!hits(c)) return c;
  const xs = [c.x, 0, W - c.w], ys = [c.y, 0, H - c.h];
  for (const k of keep) { xs.push(Math.floor(k.x - c.w), Math.ceil(k.x + k.w)); ys.push(Math.floor(k.y - c.h), Math.ceil(k.y + k.h)); } // (whole pixels, outward: a button measured on the page has fractions)
  let best = null, d = Infinity;
  for (const x0 of xs) for (const y0 of ys) {
    const p = { ...c, x: Math.max(0, Math.min(W - c.w, x0)), y: Math.max(0, Math.min(H - c.h, y0)) };
    const dd = (p.x - c.x) ** 2 + (p.y - c.y) ** 2;
    if (dd < d && !hits(p)) { d = dd; best = p; }
  }
  return best || c;
}

/** Where this screen shows each tile in use: [{slot, x, y, w, h, big, float}] in drawing order (what is drawn later is on
 *  top: in `over` the small tiles, after the large one). `slots`: the slots in use; `arr`: this screen's order (ownOrder);
 *  `floats`: in `over`, a small tile's dropped place {slot: {x, y}}. In the grid a slot keeps its corner (by the order);
 *  beside and over, the small tiles follow the order, top to bottom. `keep`: in `over`, the player's own buttons (sheet
 *  px, KEEP), which a small tile is kept clear of, at its first place or one kept from before (keepClear). */
export function arrange(shape, large, slots, arr, floats = {}, keep = []) {
  const used = [...new Set((slots || []).filter(s => Number.isInteger(s) && s >= 0 && s < SLOTS))];
  const o = ownOrder(arr);
  if (!SHAPES.includes(shape) || shape === 'grid') {
    // (Four keep their corners. Fewer are set out for the eye, not as the sheet packs them: one fills the screen, two sit
    //  side by side at mid height, the third of three is centred under the first two.)
    const here = o.filter(s => used.includes(s)), n = here.length, half = { w: W / 2, h: H / 2 };
    const spot = n === 1 ? [{ x: 0, y: 0, w: W, h: H }] : n === 2 ? [{ x: 0, y: H / 4, ...half }, { x: W / 2, y: H / 4, ...half }] : n === 3 ? [corner(0), corner(1), { x: W / 4, y: H / 2, ...half }] : null;
    return spot ? here.map((slot, k) => ({ slot, ...spot[k], big: false, float: false })) : o.map((slot, k) => (used.includes(slot) ? { slot, ...corner(k), big: false, float: false } : null)).filter(Boolean);
  }
  if (!used.length) return [];
  const L = largeOf(shape, large, used), c = CELLS[shape];
  // (beside: the large tile is 720 lines of the screen's 1080, so it sits at mid height, with one or two small ones level with it; three fill the side from top to foot)
  const drop = shape === 'side' ? (H - c.big.h) / 2 : 0, few = shape === 'side' && used.length < 4 ? drop : 0;
  const out = [{ slot: L, ...c.big, y: c.big.y + drop, big: true, float: false }];
  o.filter(s => used.includes(s) && s !== L).forEach((slot, k) => {
    const f = shape === 'over' && floats && floats[slot];
    let r = f && Number.isFinite(f.x) && Number.isFinite(f.y) ? clampRect({ ...c.small[k], x: f.x, y: f.y }) : { ...c.small[k], y: c.small[k].y + few };
    if (shape === 'over') r = keepClear(r, keep);
    out.push({ slot, x: r.x, y: r.y, w: r.w, h: r.h, big: false, float: shape === 'over' });
  });
  return out;
}

/** The packing a frame with timestamp `ts` was made with: the epoch with the greatest s <= ts (else the oldest kept). */
export function epochAt(epochs, ts) {
  if (!Array.isArray(epochs) || !epochs.length) return null;
  let best = null;
  for (const e of epochs) if (e.s <= ts && (!best || e.s >= best.s)) best = e;
  return best || epochs.reduce((a, b) => (b.s < a.s ? b : a));
}
export const cellOf = (epoch, slot) => (epoch && Array.isArray(epoch.cells) ? epoch.cells.find(c => c.slot === slot) || null : null);
/** Epochs as kept here: the server's last few, with any older ones it has let go of still kept a while (a frame a few
 *  seconds behind may need one), newest last. */
export function mergeEpochs(had, got, keep = 6) {
  const m = new Map();
  for (const e of [...(had || []), ...(got || [])]) if (e && Number.isFinite(e.s)) m.set(e.s, e);
  return [...m.values()].sort((a, b) => a.s - b.s).slice(-keep);
}

/** A tile's anchors as kept here, newest last (a state arrives before the picture it describes: the one in force at a
 *  moment of the sheet is the newest with s at or before it). */
export function keepAnchor(list, a, keep = 6) {
  const l = Array.isArray(list) ? list.slice() : [];
  if (!a || !Number.isFinite(a.s) || !Number.isFinite(a.t)) return l;
  const i = l.findIndex(x => x.s === a.s);
  if (i >= 0) l[i] = { s: a.s, t: a.t, playing: !!a.playing }; else l.push({ s: a.s, t: a.t, playing: !!a.playing });
  return l.sort((x, y) => x.s - y.s).slice(-keep);
}
export function anchorAt(list, S) {
  if (!Array.isArray(list) || !list.length) return null;
  let best = null;
  for (const a of list) if (a.s <= S && (!best || a.s >= best.s)) best = a;
  return best || list[0];
}
/** The tile's own second at sheet second S: from the anchor in force then (playing: on from it at the sheet's pace). */
export function tileTime(list, S) {
  const a = anchorAt(list, S);
  if (!a) return null;
  return Math.max(0, a.playing ? a.t + Math.max(0, S - a.s) : a.t);
}

/** On a screen following the view (public/mvmirror.js): a new anchor `a` of a tile that says its own screen changed it
 *  (paused it, moved it in its film, took it back to live), heard of at sheet second `S` before the picture shows it. Its
 *  own screen held it still and silent from the press until its picture reached the change (public/multiview.js freeze);
 *  the follower does the same from now: answers the sheet second to hold it until (a.s), else null. An anchor is given
 *  where the sheet is being made (lib/multiview/feed.js: the tick a picture went into the sheet), which every screen shows
 *  a little later, so one ahead of `S` is one not yet shown. Not every new anchor is a press: one that goes on from where
 *  the last would have it (a tile that ran dry and came back, its first picture) is shown as the picture has it. `list`:
 *  the anchors kept before it; `was`, `now`: its status before and now. */
export function heldUntil(list, a, was, now, S) {
  if (!a || !Number.isFinite(a.s) || !Number.isFinite(a.t) || !(a.s > S) || !Array.isArray(list) || !list.length || list.some(x => x.s === a.s)) return null;
  if (!a.playing) return now === 'paused' && was !== 'paused' ? a.s : null; // (paused; not one held where it ran dry)
  const b = anchorAt(list, a.s), at = b.playing ? b.t + (a.s - b.s) : b.t;
  return Math.abs(a.t - at) > 1 ? a.s : null; // (moved: not where the one before would have it now)
}

/** The sheet's place on a box of `bw`×`bh` (the canvas is drawn object-fit: contain): its scale and offset. */
export function contain(bw, bh, w = W, h = H) {
  const k = Math.min(bw / w, bh / h) || 1;
  return { k, x: (bw - w * k) / 2, y: (bh - h * k) / 2, w: w * k, h: h * k };
}
/** A point on the box (px from its corner) as a point on the sheet. */
export const toSheet = (fit, px, py) => ({ x: (px - fit.x) / fit.k, y: (py - fit.y) / fit.k });
/** The tile under a point of the sheet: the last drawn that holds it (a small tile over the large one first). */
export function hitTile(rects, x, y, except = null) {
  for (let i = (rects || []).length - 1; i >= 0; i--) {
    const r = rects[i];
    if (r.slot !== except && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return r.slot;
  }
  return null;
}
/** A press that moved (dx, dy) CSS px: a tap, or a drag. */
export const isTap = (dx, dy) => Math.hypot(dx, dy) < TAP_SLOP;
/** Is a finger at sheet point (x, y) over the Remove target at the foot of the screen (a tile let go there is removed)?
 *  The middle two fifths of the width, the lowest fifth or so of the height: wider than the target itself, as a finger
 *  holding a tile is not exact. */
export const overBin = (x, y) => x >= W * 0.3 && x <= W * 0.7 && y >= H * 0.78;
/** What a drag of tile `slot` let go at sheet point (x, y) does in `shape`: {kind: 'swap', with}, {kind: 'large', with}
 *  (one of the two is the large tile: the server makes the other large), {kind: 'float', x, y} (over: a small tile stays
 *  where it is dropped, `rect` its place as dragged, or the nearest place clear of the player's buttons `keep`: `moved`)
 *  or {kind: 'back'}. */
export function dropOf(shape, large, rects, slot, x, y, rect = null, keep = []) {
  if (shape === 'over') {
    const me = (rects || []).find(r => r.slot === slot);
    if (!me || me.big || !rect) return { kind: 'back' };
    const c = clampRect(rect), k = keepClear(c, keep);
    return { kind: 'float', x: k.x, y: k.y, moved: k.x !== c.x || k.y !== c.y };
  }
  const t = hitTile(rects, x, y, slot);
  if (t == null) return { kind: 'back' };
  if (shape === 'side' && (t === large || slot === large)) return { kind: 'large', with: t, large: t === large ? slot : t };
  return { kind: 'swap', with: t };
}

// The eased curve of the app's motion, cubic-bezier(.2, .8, .2, 1): the share of the way at share `k` of the time.
export function ease(k) {
  if (!(k > 0)) return 0;
  if (k >= 1) return 1;
  const x1 = 0.2, y1 = 0.8, x2 = 0.2, y2 = 1;
  const bx = (t) => 3 * x1 * t * (1 - t) ** 2 + 3 * x2 * t * t * (1 - t) + t ** 3;
  const by = (t) => 3 * y1 * t * (1 - t) ** 2 + 3 * y2 * t * t * (1 - t) + t ** 3;
  let lo = 0, hi = 1, t = k;
  for (let i = 0; i < 30; i++) { t = (lo + hi) / 2; if (bx(t) < k) lo = t; else hi = t; }
  return by(t);
}
export const lerpRect = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, w: a.w + (b.w - a.w) * k, h: a.h + (b.h - a.h) * k });

/** The server's state of a view, in the shape this screen works with (the first server answered with one grid and
 *  `at`/`w`/`h`/`cells`; it is read the same way). */
export function normState(st) {
  if (!st || typeof st !== 'object') return null;
  const sheet = st.sheet && st.sheet.w ? st.sheet : { w: Number(st.w) || W, h: Number(st.h) || H };
  const s = Number.isFinite(Number(st.s)) ? Number(st.s) : Number(st.at) || 0;
  const epochs = Array.isArray(st.epochs) && st.epochs.length ? st.epochs.filter(e => e && Array.isArray(e.cells)).map(e => ({ s: Number(e.s) || 0, shape: e.shape || 'grid', large: e.large ?? null, cells: e.cells }))
    : [{ s: 0, shape: st.shape || 'grid', large: st.large ?? null, cells: Array.isArray(st.cells) ? st.cells : [] }];
  const tiles = (Array.isArray(st.tiles) ? st.tiles : []).filter(t => t && Number.isInteger(t.slot)).map(t => ({ ...t, sk: t.sk || '', id: t.id != null ? String(t.id) : '', title: t.title || '', art: t.art || '', live: !!t.live, duration: Number(t.duration) || 0, status: t.status || 'starting', message: t.message || '' }));
  return { id: st.id, s, shape: SHAPES.includes(st.shape) ? st.shape : 'grid', large: Number.isInteger(st.large) ? st.large : null, sheet, epochs, tiles: st.ended ? [] : tiles, ended: !!st.ended,
    heard: Number.isInteger(st.heard) ? st.heard : null };
}
/** A view's state `st` (normState) taken into `m`, a screen's own record of it: {st, who: Map slot -> its title's key,
 *  anchors: Map slot -> list (keepAnchor), gone: Set of slots taken away here and not yet by the server, hold: a change of
 *  shape asked for and not yet answered, shape, large}. Each tile's anchors are kept (another title in its slot: its own
 *  from then on); a slot taken away here is forgotten once the server has it gone too; the shape and large tile are the
 *  server's unless one is held. Answers the tiles shown: the state's, less those taken away here. (The view's own screen,
 *  public/multiview.js, and a screen following it, public/mvmirror.js; a watch-along device is told no source or id, so
 *  its tiles' anchors run on in a slot whatever plays there: a newer anchor is in force from its second all the same.) */
export function applyTiles(m, st) {
  m.st = st;
  for (const t of st.tiles) {
    const who = `${t.sk}/${t.id}`;
    if (m.who.get(t.slot) !== who) { m.who.set(t.slot, who); m.anchors.delete(t.slot); } // (another title in that place now: its own anchors)
    if (t.anchor) m.anchors.set(t.slot, keepAnchor(m.anchors.get(t.slot), t.anchor));
  }
  for (const s of [...m.gone]) if (!st.tiles.some(t => t.slot === s)) m.gone.delete(s);
  if (!m.hold) { m.shape = st.shape; m.large = st.large; }
  return st.tiles.filter(t => !m.gone.has(t.slot));
}
/** Can tile `t` be paused? Not a live channel of a service whose own player only plays it at live (YouTube TV's, Prime
 *  Video's live channels and events: lib/multiview/services.js canPause). */
export const pausable = (t) => !!t && !(t.sk === 'ytv' || (t.sk === 'prime' && t.live));
/** Can tile `t` be moved through (a time bar)? A film with a length, whose service lets it be paused (lib/multiview.js
 *  control refuses a seek on a live one). */
export const seekable = (t) => !!t && Number(t.duration) > 0 && !t.live && pausable(t);
/** Second `s` as a clock ("4:05", "1:02:09"); in hours too when the whole (`dur`) runs an hour or more, so the two line up. */
export function clockOf(s, dur = 0) {
  s = Math.max(0, Math.floor(Number(s) || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h || dur >= 3600 ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}
/** The share of a time bar `width` px wide, starting at `left`, under a finger at `x` (0 to 1). */
export const fracAt = (x, left, width) => (width > 0 ? Math.max(0, Math.min(1, (x - left) / width)) : 0);
/** The second a share `f` of a film `dur` long is (to a tenth; never its very end, where the server stops too). */
export const seekTime = (f, dur) => (dur > 0 ? Math.round(Math.max(0, Math.min(dur - 1, f * dur)) * 10) / 10 : 0);
/** What a tile shows over its picture: null while it plays; else its line ("Starting…", the source's message, "Ended"). */
export function tileSay(t) {
  if (!t || t.status === 'playing' || t.status === 'paused') return null;
  if (t.status === 'error') return t.message || 'Couldn’t play this';
  if (t.status === 'ended') return 'Ended';
  return 'Starting…';
}

// ---- Adding tiles from the app's pages ("adding mode") --------------------------------------------------------------
// While it is on, Play on anything adds it as a tile and the person stays where they are. What plays already is the first
// tile: a view (its tiles), or one title (`base`), which becomes a view when the first tile is added to it. Done goes back
// to the player: the view, or with one tile left, that one played the ordinary way.
// `io` does what touches the server and the player, so this runs as well against stand-ins (the tests):
//   create(tiles) -> state, add(view, tile) -> state, remove(view, slot) -> state (null: the view has ended),
//   openSmall(view, state) (the view's picture in the small player, in the place of what played), closeBase() (what
//   plays in the small player stops, the mode staying on),
//   toView(view), toOrdinary(tile), toBase(base), toast(text), changed().
export const FULL_SAY = 'Multi-view is full.';
const same = (a, b) => !!a && !!b && a.sk === b.sk && String(a.id) === String(b.id);
export function makeAdding(io) {
  const A = {
    on: false, view: null, base: null, tiles: [], pending: [], chain: Promise.resolve(), arts: new Map(), // (arts: the picture each was added with, for a tile the server has none for)
    /** On: `from` {view, tiles} (a view plays) or {base: {sk, id, title, art, live, t()}} (one title does). */
    start(from = {}) {
      A.on = true; A.pending = [];
      if (from.base && from.base.art) A.arts.set(`${from.base.sk}/${from.base.id}`, from.base.art);
      A.view = from.view || null;
      A.base = A.view ? null : from.base || null;
      A.tiles = A.view ? (from.tiles || []).slice() : [];
      io.changed();
    },
    stop() { if (!A.on) return; A.on = false; A.pending = []; io.changed(); },
    /** What the bar shows, in order: [{slot, sk, id, title, art, status, pending}]. */
    shown() {
      const have = A.view ? A.tiles.slice().sort((a, b) => a.slot - b.slot).map(t => (t.art ? t : { ...t, art: A.arts.get(`${t.sk}/${t.id}`) || '' })) : A.base ? [{ slot: 0, ...A.base, status: 'playing' }] : [];
      return [...have, ...A.pending.map(p => ({ ...p, slot: null, status: 'starting', pending: true }))];
    },
    count() { return A.shown().length; },
    has(item) { return A.shown().some(t => same(t, item)); },
    /** Play was pressed on `item` {sk, id, title, art}: true when it is taken here (it must not play). */
    take(item) {
      if (!A.on || !item || !item.sk || item.id == null || item.sk === 'multi') return false;
      const it = { sk: item.sk, id: String(item.id), title: item.title || '', art: item.art || '' };
      if (A.has(it)) return true;
      if (A.count() >= SLOTS) { io.toast(FULL_SAY); return true; }
      if (it.art) A.arts.set(`${it.sk}/${it.id}`, it.art);
      A.pending.push(it);
      io.changed();
      A.chain = A.chain.then(async () => {
        try {
          let st;
          if (A.view) st = await io.add(A.view, { sk: it.sk, id: it.id });
          else {
            const first = A.base ? [{ sk: A.base.sk, id: A.base.id, ...(A.base.live ? {} : { t: Number((A.base.t && A.base.t()) || 0) }) }] : [];
            st = await io.create([...first, { sk: it.sk, id: it.id }]);
            A.view = st && st.id; A.base = null;
            if (A.view) await io.openSmall(A.view, st);
          }
          A.saw(st);
        } catch (err) { io.toast((err && err.message) || 'Couldn’t add that'); }
        finally { A.pending = A.pending.filter(p => p !== it); io.changed(); }
      });
      return true;
    },
    /** The view's state as it changes (from the player's own subscription). */
    saw(st) { if (st && st.id && st.id === A.view && Array.isArray(st.tiles)) { A.tiles = st.tiles.slice(); io.changed(); } },
    remove(slot) {
      A.chain = A.chain.then(async () => {
        try {
          if (A.view) {
            const st = await io.remove(A.view, slot);
            if (!st || st.ended || !st.tiles || !st.tiles.length) { A.view = null; A.tiles = []; io.closeBase(); } else A.saw(st); // (the last one: the view has ended, and its small picture goes)
          } else if (A.base && slot === 0) { A.base = null; io.closeBase(); }
        } catch (err) { io.toast((err && err.message) || 'Couldn’t remove that'); }
        io.changed();
      });
      return A.chain;
    },
    /** Done (or the small picture tapped): back to the player. */
    done() {
      A.chain = A.chain.then(async () => {
        if (!A.on) return;
        const view = A.view, tiles = A.tiles.slice(), base = A.base;
        A.on = false; A.pending = [];
        io.changed();
        if (view && tiles.length >= 2) return io.toView(view);
        if (view && tiles.length === 1) return io.toOrdinary(tiles[0]);
        if (!view && base) return io.toBase(base);
      });
      return A.chain;
    },
  };
  return A;
}
