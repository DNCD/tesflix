// Where each tile of a multi-view sits: on the sheet the server packs (lib/multiview.js), and on the screen that shows it
// (public/multiplayer.js). Both import this, so the two never disagree about a rectangle.
//
// The sheet is one picture that holds every tile's picture side by side; the vehicle decodes that one picture and cuts
// each tile back out of it. A cell's edges fall on even pixels: the sheet's colour is stored at half size (yuv420p), so
// a cell starting on an odd pixel would share its colour with its neighbour.
//
// The sheet is always 1920×1080, whatever the shape and however many tiles: its encoder never starts again and the
// stream's header never changes. Three shapes:
//   grid  four 960×540 cells, each slot in its own corner;
//   side  the large tile 1280×720 at the top left, the others 640×360 down the right, in slot order;
//   over  the large tile 1440×810 at the top left, the others 480×270 down the right, in slot order.
// Whatever no cell covers is black.

export const SLOTS = 4;               // tiles a view can have, and sound tracks its stream always carries
export const SHEET = { w: 1920, h: 1080 };
export const SHAPES = ['grid', 'side', 'over'];
const BIG = { side: { w: 1280, h: 720 }, over: { w: 1440, h: 810 } }; // (the others fill the strip beside it, from the top)

/** The sheet and its cells for `shape`, with tile `large` made large, and `slots` in use (a count, or the list of slots):
 * {shape, large, w, h, cells: [{slot, x, y, w, h}]}, a cell for each slot in use, in slot order. `large` is a slot in use
 * (the lowest when the one given isn't), or null with none in use; the grid keeps it too, for the shape chosen next. */
export function pack(shape = 'grid', large = null, slots = SLOTS) {
  if (!SHAPES.includes(shape)) throw Object.assign(new Error(`No multi-view shape “${String(shape).slice(0, 20)}”`), { status: 400 });
  const used = [...new Set((Array.isArray(slots) ? slots : Array.from({ length: Math.max(0, Math.min(SLOTS, Number(slots) || 0)) }, (_, i) => i))
    .filter(s => Number.isInteger(s) && s >= 0 && s < SLOTS))].sort((a, b) => a - b);
  const big = used.includes(large) ? large : used.length ? used[0] : null;
  let cells;
  if (shape === 'grid') {
    // (The grid keeps each slot in its own corner however many are in use: a tile never moves on the sheet when
    // another comes or goes, so the vehicle's cut of it stays where it was.)
    const w = SHEET.w / 2, h = SHEET.h / 2;
    cells = used.map(slot => ({ slot, x: (slot % 2) * w, y: Math.floor(slot / 2) * h, w, h }));
  } else {
    const B = BIG[shape], w = SHEET.w - B.w, h = w * 9 / 16; // (the small ones are 16:9 too: 640×360, 480×270)
    let k = 0;
    cells = used.map(slot => (slot === big ? { slot, x: 0, y: 0, w: B.w, h: B.h } : { slot, x: B.w, y: h * k++, w, h }));
  }
  return { shape, large: big, w: SHEET.w, h: SHEET.h, cells };
}

/** The cell under point (x, y) of a picture laid out as `layout` (from pack()), or null. */
export function cellAt(layout, x, y) {
  for (const c of (layout && layout.cells) || []) if (x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h) return c;
  return null;
}
