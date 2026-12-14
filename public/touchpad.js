// The on-screen touch controller for game streams: a controller drawn in thin
// white lines, seen from slightly above like the PS5's own controller screens:
// a DualSense for a PlayStation, an Xbox controller for everything else. Each
// drawing is baked from a 3D model (touchpad-model*.js, made by
// tools/touchpad/bake.mjs); the sticks are drawn live through the same camera,
// so they lean the way you push them. Press its buttons, drag its sticks; several
// fingers at once. It fades after a few seconds without a touch. A controller
// paired to the vehicle shows on it too, as a finger does: what it holds lights,
// its sticks lean, its triggers fill as far as they are squeezed.

import PS_MODEL from './touchpad-model.js';
import XBOX_MODEL from './touchpad-model-xbox.js';
import { readShownPad } from './game.js';

const MODELS = { ps: PS_MODEL, xbox: XBOX_MODEL };

// PlayStation button bits (chiaki's), as in game.js.
const BIT = {
  cross: 1 << 0, circle: 1 << 1, square: 1 << 2, triangle: 1 << 3,
  left: 1 << 4, right: 1 << 5, up: 1 << 6, down: 1 << 7,
  l1: 1 << 8, r1: 1 << 9, l3: 1 << 10, r3: 1 << 11,
  options: 1 << 12, create: 1 << 13, touchpad: 1 << 14, ps: 1 << 15,
};
const TRIG = { l2: 1 << 16, r2: 1 << 17 }; // (the triggers' bits, as game.js sends them)
const TRIGGERS = ['l2', 'r2'];
// An Xbox drawing's own part names, as the buttons they send.
const ALIAS = { a: 'cross', b: 'circle', x: 'square', y: 'triangle', lb: 'l1', rb: 'r1', lt: 'l2', rt: 'r2', view: 'create', menu: 'options', guide: 'ps' };
const ORDER = ['l2', 'r2', 'l1', 'r1', 'create', 'options', 'up', 'down', 'left', 'right', 'triangle', 'circle', 'square', 'cross'];
const LIGHTS = [...ORDER, 'ps', 'touchpad']; // (every part that lights; the sticks show L3 and R3)
const MAX_TILT = 26 * Math.PI / 180;
const STICK_PARTS = ['boot', 'stem', 'cap', 'rim', 'dish'];
export const DEAD = 0.12; // a stick on the controller wins once it's past this (game.js readPad)

// ---- what is shown: fingers and the paired controller together ----
const axis = (p, t) => Math.abs(p) > DEAD ? p : t;
/**
 * The drawing's state from the fingers on it (`touch`, as onChange gets it) and the paired controller (`pad`, as
 * game.js padShown reads it), into `out`: a button is held while either holds it; a trigger is the greater of the
 * two (0…1); each stick axis is the controller's once past 0.12, else the finger's (as game.js sends them).
 */
export function combine(touch, pad, out) {
  out.buttons = (touch.buttons | pad.buttons) & 0xffff; // (the triggers go by their amount)
  out.l2 = Math.max(pad.l2, touch.l2 / 255);
  out.r2 = Math.max(pad.r2, touch.r2 / 255);
  out.lx = axis(pad.lx, touch.lx); out.ly = axis(pad.ly, touch.ly);
  out.rx = axis(pad.rx, touch.rx); out.ry = axis(pad.ry, touch.ry);
  return out;
}
/** The parts lit, as bits: the buttons held, and a trigger squeezed past 2 %. */
export const litBits = (s) => s.buttons | (s.l2 > 0.02 ? TRIG.l2 : 0) | (s.r2 > 0.02 ? TRIG.r2 : 0);
const bitOf = (b) => BIT[b] || TRIG[b] || 0;
/** The names of the parts lit by `bits` (sticks as l3, r3). */
export const partsOf = (bits) => [...LIGHTS, 'l3', 'r3'].filter((b) => bits & bitOf(b));
/** How far a trigger's gauge fills: its amount, to the nearest hundredth. */
export const gaugeOf = (v) => Math.round(Math.max(0, Math.min(1, v || 0)) * 100) / 100;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (...vs) => [0, 1, 2].map((i) => vs.reduce((s, v) => s + v[i], 0)), mul = (v, k) => v.map((x) => x * k);
const poly = (pts) => 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L') + 'Z';
// A stick's path data, written as bytes into one buffer and read out as one string (each coordinate to a tenth, as
// toFixed(1) writes it): a few times less work than building it up from numbers, and one string made, not hundreds.
const PATH = new Uint8Array(16384), ASCII = new TextDecoder();
let pn = 0;
const digits = (w) => { if (w >= 10) digits((w - w % 10) / 10); PATH[pn++] = 48 + w % 10; };
const coord = (v) => { let q = Math.round(v * 10); if (q < 0) { PATH[pn++] = 45; q = -q; } const f = q % 10; digits((q - f) / 10); PATH[pn++] = 46; PATH[pn++] = 48 + f; };
const pathAt = (cmd, x, y) => { if (cmd === 77) pn = 0; PATH[pn++] = cmd; coord(x); PATH[pn++] = 32; coord(y); }; // (77 M, 76 L)
const pathDone = () => { PATH[pn++] = 90; return ASCII.decode(PATH.subarray(0, pn)); };
// The cos and sin of each point's angle around a ring of n points, worked out once.
const ANGLES = new Map();
const trigOf = (n) => {
  if (!ANGLES.has(n)) {
    const c = new Float64Array(n), s = new Float64Array(n);
    for (let i = 0; i < n; i++) { const g = i / n * Math.PI * 2; c[i] = Math.cos(g); s[i] = Math.sin(g); }
    ANGLES.set(n, { c, s });
  }
  return ANGLES.get(n);
};
// The rings of a lathe that can reach its outline: one whose radius is no more than the line between two others (in
// height and radius) lies inside the solid they make, so none of its points is on the hull.
function outerRings(rings) {
  const keep = [];
  for (const p of rings.slice().sort((a, b) => a[0] - b[0])) {
    while (keep.length > 1) {
      const [h0, r0] = keep[keep.length - 2], [h1, r1] = keep[keep.length - 1];
      if ((h1 - h0) * (p[1] - r0) - (r1 - r0) * (p[0] - h0) >= 0) keep.pop(); else break;
    }
    keep.push(p);
  }
  return keep;
}
const line = (pts) => 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L');
const bbox = (P) => { const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; };

// ---- face symbols, as strokes in a unit square (y up); one that ends where it starts is closed ----
const arc = (cx, cy, rx, ry, a0, a1, n = 8) => Array.from({ length: n + 1 }, (_, i) => { const g = (a0 + (a1 - a0) * i / n) * Math.PI / 180; return [cx + Math.cos(g) * rx, cy + Math.sin(g) * ry]; });
const GLYPH = {
  triangle: [[[0, 1], [.95, -.6], [-.95, -.6], [0, 1]]],
  circle: [[...arc(0, 0, 1, 1, 0, 360 - 360 / 28, 27), [1, 0]]],
  square: [[[-.8, -.8], [.8, -.8], [.8, .8], [-.8, .8], [-.8, -.8]]],
  cross: [[[-.8, -.8], [.8, .8]], [[.8, -.8], [-.8, .8]]],
  a: [[[-.7, -.85], [0, .85], [.7, -.85]], [[-.42, -.22], [.42, -.22]]],
  b: [[[-.5, -.85], [-.5, .85], ...arc(0, .45, .45, .4, 90, -90), [-.5, .05]], [...arc(.05, -.4, .5, .45, 90, -90), [-.5, -.85]]],
  x: [[[-.65, -.85], [.65, .85]], [[.65, -.85], [-.65, .85]]],
  y: [[[-.65, .85], [0, 0], [.65, .85]], [[0, 0], [0, -.85]]],
};

// A one-piece d-pad, cut into its four arms (each a quarter-turn wedge from the centre).
function clip(P, c, n) { // the part of polygon P on the n side of a line through c
  const side = (p) => (p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1], out = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], sa = side(a), sb = side(b);
    if (sa >= 0) out.push(a);
    if ((sa >= 0) !== (sb >= 0)) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
function arms(pad) {
  const out = {};
  for (const [k, d] of Object.entries({ up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] })) {
    const n = [-d[1], d[0]], h = clip(clip(pad.hull, pad.c, [d[0] + n[0], d[1] + n[1]]), pad.c, [d[0] - n[0], d[1] - n[1]]);
    if (h.length > 2) out[k] = { d: '', hull: h, c: [0, 1].map((i) => h.reduce((s, p) => s + p[i], 0) / h.length) };
  }
  return out;
}

/**
 * One stick's shape as the camera sees it, worked out live each time it moves: shape(nx, ny, dip) answers its outlines as
 * path data ({boot, stem, cap, rim, dish}), the stick leaning toward (nx, ny) (-1…1, y down) and pressed in by `dip`.
 * The camera is linear up to its divide, so each ring (a circle about the stick's axis) is its centre plus two directions,
 * each taken through the camera once a call; its points are then plain arithmetic, written into buffers kept for it.
 * A lathe's outline (boot, stem, cap) is the hull of its rings' points; a single ring's (rim, dish) is the ring itself.
 * shape.reach: how far its farthest point moves on the drawing, at most, for a push of 1 (drawing units).
 */
function stickShaper(S, cam) {
  const { C0, right, up, front, pitch, yaw, fov, dist, W, H } = cam;
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw), F = 1 / Math.tan(fov / 2), W2 = W / 2, H2 = H / 2;
  // the camera's rows: across (x), up the picture (y) and toward the camera (d), each a dot product with a point less C0
  const rz = [0, 1, 2].map((i) => front[i] * cy - right[i] * sy);
  const RX = [0, 1, 2].map((i) => right[i] * cy + front[i] * sy), RY = [0, 1, 2].map((i) => up[i] * cp - rz[i] * sp), RD = [0, 1, 2].map((i) => up[i] * sp + rz[i] * cp);
  const [x0, x1, x2] = RX, [y0, y1, y2] = RY, [d0, d1, d2] = RD, [ri0, ri1, ri2] = right, [up0, up1, up2] = up, [fr0, fr1, fr2] = front;
  const p = [S.pivot[0] - C0[0], S.pivot[1] - C0[1], S.pivot[2] - C0[2]];
  const PX = dot(p, RX), PY = dot(p, RY), PD = dot(p, RD);
  const BOOT = outerRings(S.boot), STEM = outerRings(S.stem), CAP = outerRings(S.cap);
  const T36 = trigOf(36), T40 = trigOf(40), T32 = trigOf(32);
  const most = 36 * Math.max(BOOT.length, STEM.length, CAP.length, 2);
  const xs = new Float64Array(most), ys = new Float64Array(most);
  let Ax = 0, Ay = 0, Ad = 0, Ux = 0, Uy = 0, Ud = 0, Vx = 0, Vy = 0, Vd = 0;

  // The stick's axis (a) and its rings' two directions (u, v) for a push, through the camera: it tilts toward the push,
  // in the camera's axes (screen right = right, screen down = front, toward the player).
  const pose = (nx, ny) => {
    const m = Math.hypot(nx, ny), th = Math.min(1, m) * MAX_TILT, s = Math.sin(th), c = Math.cos(th);
    let t0 = ri0, t1 = ri1, t2 = ri2;
    if (m >= 1e-6) { const kx = nx / m, ky = ny / m; t0 = ri0 * kx + fr0 * ky; t1 = ri1 * kx + fr1 * ky; t2 = ri2 * kx + fr2 * ky; }
    const a0 = t0 * s + up0 * c, a1 = t1 * s + up1 * c, a2 = t2 * s + up2 * c;
    const u0 = t0 * c - up0 * s, u1 = t1 * c - up1 * s, u2 = t2 * c - up2 * s;
    const v0 = up1 * t2 - up2 * t1, v1 = up2 * t0 - up0 * t2, v2 = up0 * t1 - up1 * t0;
    Ax = a0 * x0 + a1 * x1 + a2 * x2; Ay = a0 * y0 + a1 * y1 + a2 * y2; Ad = a0 * d0 + a1 * d1 + a2 * d2;
    Ux = u0 * x0 + u1 * x1 + u2 * x2; Uy = u0 * y0 + u1 * y1 + u2 * y2; Ud = u0 * d0 + u1 * d1 + u2 * d2;
    Vx = v0 * x0 + v1 * x1 + v2 * x2; Vy = v0 * y0 + v1 * y1 + v2 * y2; Vd = v0 * d0 + v1 * d1 + v2 * d2;
  };
  // A ring at height h with radius r, its n points (T: their cos and sin) from xs/ys[at] on.
  const ring = (h, r, T, at) => {
    const bx = PX + h * Ax, by = PY + h * Ay, bd = dist - (PD + h * Ad);
    const ux = r * Ux, uy = r * Uy, ud = r * Ud, vx = r * Vx, vy = r * Vy, vd = r * Vd, C = T.c, Sn = T.s, n = C.length;
    for (let i = 0; i < n; i++) {
      const c = C[i], s = Sn[i], f = F / (bd - c * ud - s * vd);
      xs[at + i] = ((bx + c * ux + s * vx) * f + 1) * W2;
      ys[at + i] = (1 - (by + c * uy + s * vy) * f) * H2;
    }
    return n;
  };
  const ringPath = (n) => {
    pathAt(77, xs[0], ys[0]);
    for (let i = 1; i < n; i++) pathAt(76, xs[i], ys[i]);
    return pathDone();
  };
  const cr = (o, a, b) => (xs[a] - xs[o]) * (ys[b] - ys[o]) - (ys[a] - ys[o]) * (xs[b] - xs[o]);
  const before = (a, b) => xs[a] < xs[b] || (xs[a] === xs[b] && ys[a] < ys[b]); // (left to right, then top to bottom)
  // One side of the hull so far (`src`, `len` points, in order) and one ring's share of that side (its points from `a` on,
  // `step` at a time, to `b`), merged in order into `dst` as a monotone chain (`sgn`: 1 the lower side, -1 the upper).
  const side = (src, len, dst, at, a, b, step, sgn) => {
    let n = 0, s = 0, i = a, more = true;
    for (;;) {
      let p;
      if (s < len && (!more || before(src[s], i))) p = src[s++];
      else if (more) { p = i; if (i === b) more = false; else i = at + (i - at + step) % 36; }
      else break;
      while (n > 1 && sgn * cr(dst[n - 2], dst[n - 1], p) <= 0) n--;
      dst[n++] = p;
    }
    return n;
  };
  // The hull of a lathe's rings, with no sorting: each ring is a convex polygon with its points in order, so from its
  // leftmost point to its rightmost, one way round is its share of the lower side and the other way of the upper, each
  // in order already. Each side is built ring by ring (a point off the hull of some rings is off the hull of them all).
  let loA = new Int32Array(most), loB = new Int32Array(most), hiA = new Int32Array(most), hiB = new Int32Array(most);
  const lathe = (rings, dip) => {
    for (let r = 0; r < rings.length; r++) ring(rings[r][0] - dip, rings[r][1], T36, r * 36);
    let turn = 0; // (which way round the rings go, all alike: the first one's area, signed)
    for (let i = 0, j = 35; i < 36; j = i++) turn += xs[j] * ys[i] - xs[i] * ys[j];
    const down = turn > 0 ? 1 : 35, over = 36 - down;
    let L = 0, U = 0, t;
    for (let r = 0, at = 0; r < rings.length; r++, at += 36) {
      let a = at, b = at;
      for (let i = at + 1; i < at + 36; i++) { if (before(i, a)) a = i; if (before(b, i)) b = i; }
      L = side(loA, L, loB, at, a, b, down, 1); t = loA; loA = loB; loB = t;
      U = side(hiA, U, hiB, at, a, b, over, -1); t = hiA; hiA = hiB; hiB = t;
    }
    pathAt(77, xs[loA[0]], ys[loA[0]]);
    for (let k = 1; k < L - 1; k++) pathAt(76, xs[loA[k]], ys[loA[k]]);
    for (let k = U - 1; k > 0; k--) pathAt(76, xs[hiA[k]], ys[hiA[k]]);
    return pathDone();
  };
  const out = { boot: '', stem: '', cap: '', rim: '', dish: '' };
  const shape = (nx, ny, dip) => {
    pose(nx, ny);
    out.boot = BOOT.length ? lathe(BOOT, 0) : '';
    out.stem = STEM.length ? lathe(STEM, dip) : '';
    out.cap = lathe(CAP, dip);
    out.rim = ringPath(ring(S.rim[0] - dip, S.rim[1], T40, 0));
    out.dish = ringPath(ring(S.dish[0] - dip, S.dish[1], T32, 0));
    return out;
  };
  // How far the farthest point moves for a push of 1: it turns by at most MAX_TILT about the pivot, and a move there
  // is drawn at most this many drawing units to the model's unit (measured along each axis, with room to spare).
  const far = Math.max(...[...S.boot, ...S.stem, ...S.cap, S.rim, S.dish].map(([h, r]) => Math.hypot(h, r)));
  const pv = S.pivot, at = (q) => { const d = [q[0] - C0[0], q[1] - C0[1], q[2] - C0[2]], f = F / (dist - dot(d, RD)); return [(dot(d, RX) * f + 1) * W2, (1 - dot(d, RY) * f) * H2]; };
  const p0 = at(pv), e = far;
  const scale = Math.max(...[right, up, front].map((ax) => { const q = at([pv[0] + ax[0] * e, pv[1] + ax[1] * e, pv[2] + ax[2] * e]); return Math.hypot(q[0] - p0[0], q[1] - p0[1]) / e; }));
  shape.reach = far * MAX_TILT * scale * 1.1;
  return shape;
}

// Everything worked out from one baked model: its camera (so live parts line up
// with the baked lines), its buttons by what they send, its sticks, and the drawing.
const rigs = new Map();
function rigOf(kind) {
  if (rigs.has(kind)) return rigs.get(kind);
  const MODEL = MODELS[kind];
  const { C0, right, up, front, pitch, yaw, fov, dist, W, H } = MODEL.cam;
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw), F = 1 / Math.tan(fov / 2);
  const project = (p) => {
    const d = [p[0] - C0[0], p[1] - C0[1], p[2] - C0[2]];
    let x = dot(d, right), y = dot(d, up), z = dot(d, front);
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    const depth = dist - (y * sp + z * cp);
    return [(x * F / depth + 1) * W / 2, (-(y * cp - z * sp) * F / depth + 1) * H / 2];
  };

  // sticks: measured from the model by the bake (pivot + [height, radius] rings)
  const SK = MODEL.sticks;
  const sticks = { l: stickShaper(SK.l, MODEL.cam), r: stickShaper(SK.r, MODEL.cam) };

  // buttons, named by what they send
  const parts = {};
  for (const [k, p] of Object.entries(MODEL.parts)) parts[ALIAS[k] || k] = p;
  if (parts.dpad) Object.assign(parts, arms(parts.dpad));

  // face symbols: drawn on the button tops, where the bake measured them; one path each, so a pressed one can change
  const Y = MODEL.symbols;
  const symbols = !Y || !Y.size ? '' : Object.entries(Y.at).map(([k, at]) => `<path class="pm-sym" data-s="${ALIAS[k] || k}" d="${(GLYPH[k] || []).map((s) => {
    const pts = s.map(([x, y]) => project(add(at, mul(right, x * Y.size), mul(front, -y * Y.size))));
    return s[0][0] === s[s.length - 1][0] && s[0][1] === s[s.length - 1][1] ? poly(pts.slice(0, -1)) : line(pts);
  }).join('')}"/>`).join('');

  // the PS / Xbox button is the model's own logo; the touchpad is the model's too
  const PSP = parts.ps, PS = PSP ? PSP.c : [0, 0];
  const PS_R = PSP ? Math.max(...PSP.hull.map((q) => Math.hypot(q[0] - PS[0], q[1] - PS[1]))) : 0;
  const VB = { x: MODEL.viewBox[0], y: MODEL.viewBox[1], w: MODEL.viewBox[2], h: MODEL.viewBox[3] };
  const TP = parts.touchpad;
  const STATIC = Object.keys(parts).filter((k) => !ORDER.includes(k) && k !== 'touchpad' && k !== 'ps'); // e.g. the mic button, a d-pad's outline

  // Triggers fill from their outer end as far as they are squeezed (a gauge clips the fill). Seen from this
  // camera a DualSense's triggers hide behind the bumpers (slivers about 1 px tall in the vehicle): a band
  // along the bumper's top edge stands in for one while it is pressed; its sliver stays in the resting lines.
  const trig = {};
  for (const [t, bump] of [['l2', 'l1'], ['r2', 'r1']]) {
    const p = parts[t]; if (!p) continue;
    const b0 = bbox(p.hull);
    if (b0.y1 - b0.y0 >= 40 || !parts[bump]) { trig[t] = { hull: p.hull, band: false }; continue; }
    // the bumper's top edge, at even steps (in from its ends), lifted clear of it
    const H2 = parts[bump].hull, bb = bbox(H2), N = 24, GAP = 12, T = 34;
    const topAt = (x) => { let y = Infinity; for (let i = 0; i < H2.length; i++) { const a = H2[i], b = H2[(i + 1) % H2.length]; if ((a[0] - x) * (b[0] - x) <= 0 && a[0] !== b[0]) y = Math.min(y, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])); } return y; };
    const edge = Array.from({ length: N + 1 }, (_, i) => { const x = bb.x0 + (bb.x1 - bb.x0) * (0.08 + 0.84 * i / N); return [x, topAt(x) - GAP]; });
    trig[t] = { hull: [...edge, ...edge.slice().reverse().map(([x, y]) => [x, y - T])], band: true };
  }
  const gauge = {};
  for (const [t, g] of Object.entries(trig)) gauge[t] = { ...bbox(g.hull), left: t === 'l2' };
  const defs = Object.entries(gauge).map(([t, b]) => `<clipPath id="pmg-${kind}-${t}" clipPathUnits="userSpaceOnUse"><rect data-g="${t}" x="${(b.x0 - 4).toFixed(1)}" y="${(b.y0 - 4).toFixed(1)}" width="0" height="${(b.y1 - b.y0 + 8).toFixed(1)}"/></clipPath>`).join('');

  const fills = ORDER.map((b) => parts[b] ? `<path class="pm-fill" data-f="${b}" d="${poly(trig[b] ? trig[b].hull : parts[b].hull)}"${gauge[b] ? ` clip-path="url(#pmg-${kind}-${b})"` : ''}/>` : '').join('')
    + (PSP ? `<path class="pm-fill" data-f="ps" d="${poly(PSP.hull)}"/>` : '');
  const lines = ORDER.map((b) => parts[b] && parts[b].d ? `<path class="pm-part" ${trig[b] && trig[b].band ? 'data-rest' : 'data-b'}="${b}" d="${parts[b].d}"/>` : '').join('');
  // outlines drawn only while pressed: an arm of a d-pad drawn in one piece, a trigger's band
  const pressLines = ORDER.map((b) => parts[b] && !parts[b].d ? `<path class="pm-part pm-arm" data-b="${b}" d="${poly(parts[b].hull)}"/>` : '').join('')
    + Object.entries(trig).filter(([, g]) => g.band).map(([t, g]) => `<path class="pm-part pm-arm pm-band" data-b="${t}" d="${poly(g.hull)}"/>`).join('');
  const svg = `<svg viewBox="${VB.x} ${VB.y} ${VB.w} ${VB.h}" preserveAspectRatio="xMidYMax meet" role="img" aria-label="Touch controller" data-dip="${(VB.h * 0.006).toFixed(1)}px" shape-rendering="geometricPrecision">
  <defs>${defs}</defs>
  <path class="pm-shell" d="${MODEL.body}${Object.values(parts).map((p) => p.d).join('')}"/>
  <g class="pm-fills">${TP ? `<path class="pm-fill" data-f="touchpad" d="${poly(TP.hull)}"/>` : ''}${fills}</g>
  <path class="pm-line" d="${MODEL.body}${STATIC.map((k) => parts[k].d).join('')}"/>
  <g class="pm-parts">${TP ? `<path class="pm-part" data-b="touchpad" d="${TP.d}"/>` : ''}${lines}${pressLines}</g>
  <g class="pm-syms">${symbols}</g>
  <path class="pm-ps" data-b="ps" d="${PSP ? PSP.d : ''}"/>
  ${['l', 'r'].map((k) => `<g class="pm-stick" data-stick="${k}"><path class="pm-boot"/><path class="pm-stem"/><path class="pm-cap"/><path class="pm-rim"/><path class="pm-dish"/></g>`).join('')}
</svg>`;
  const rig = { project, right, up, SK, sticks, parts, trig, PSP, PS, PS_R, VB, TP, gauge, svg };
  rigs.set(kind, rig);
  return rig;
}

/** The drawing's markup for `kind` (for tests). */
export const drawingOf = (kind) => rigOf(MODELS[kind] ? kind : 'ps').svg;
/** A drawing's two sticks' shapes, {l, r}: shape(nx, ny, dip) (for tests). */
export const sticksOf = (kind) => rigOf(MODELS[kind] ? kind : 'ps').sticks;

/**
 * Put a touch controller in `host`: the drawing for `kind` ('ps' or 'xbox').
 * onChange({buttons, l2, r2, lx, ly, rx, ry}) gets the whole state on every
 * change (sticks -1…1, y down; triggers 0/255).
 * readPad(into): the paired controller, read once a frame while one is there (game.js readShownPad).
 */
export function touchController(host, onChange, kind = 'ps', readPad = readShownPad) {
  const { project, right, up, SK, sticks, parts, trig, PSP, PS, PS_R, VB, TP, gauge, svg: drawing } = rigOf(MODELS[kind] ? kind : 'ps');
  const el = document.createElement('div');
  el.className = 'tpad pm';
  el.innerHTML = drawing;
  host.appendChild(el);
  const svg = el.querySelector('svg');
  svg.style.setProperty('--u', (VB.w / 760).toFixed(3)); // drawing units to a pixel at the vehicle's size (the keyline under a pressed part)
  const state = { buttons: 0, l2: 0, r2: 0, lx: 0, ly: 0, rx: 0, ry: 0 };
  const fingers = new Map();
  let idle = 0;

  // What is drawn: the parts of each lightable button, the gauges, the sticks; and what they show now.
  const lights = LIGHTS.map((b) => [bitOf(b), [...svg.querySelectorAll(`[data-b="${b}"],[data-f="${b}"],[data-s="${b}"]`)]]).filter(([, n]) => n.length);
  const gaugeEl = { l2: svg.querySelector('[data-g="l2"]'), r2: svg.querySelector('[data-g="r2"]') };
  const stickEl = {};
  for (const k of ['l', 'r']) {
    const g = svg.querySelector(`[data-stick="${k}"]`), E = stickEl[k] = { g, on: null, press: null, d: {} };
    for (const p of STICK_PARTS) { E[p] = g.querySelector(`.pm-${p}`); E.d[p] = ''; }
  }
  const pad = { buttons: 0, l2: 0, r2: 0, lx: 0, ly: 0, rx: 0, ry: 0 }; // the paired controller
  const shown = { buttons: 0, l2: 0, r2: 0, lx: 0, ly: 0, rx: 0, ry: 0 }; // both together
  const posed = { bits: 0, l: null, r: null };
  const now = { bits: 0, l2: 0, r2: 0, l: [NaN, NaN, false], r: [NaN, NaN, false] };

  // Screen pixels to a drawing unit, as it is drawn: the vehicle's size until measured, then again whenever it changes.
  let pxPerUnit = 760 / VB.w;
  const sized = (cssWidth) => { if (cssWidth > 0) pxPerUnit = cssWidth / VB.w * (globalThis.devicePixelRatio || 1); };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver((es) => sized(es[es.length - 1].contentRect.width)) : null;
  if (ro) ro.observe(el);
  // A stick is drawn again once it has moved a visible amount (half a screen pixel at the drawn size), pressed or let go,
  // or come back to rest; only the outlines that changed are touched.
  const drawStick = (k, nx, ny, pressed) => {
    const E = stickEl[k], was = now[k], on = Math.hypot(nx, ny) > 0.02 || pressed;
    if (E.on !== on) { E.on = on; E.g.classList.toggle('on', on); }
    if (E.press !== pressed) { E.press = pressed; E.g.classList.toggle('press', pressed); }
    if (was[2] === pressed && (nx || ny ? Math.hypot(nx - was[0], ny - was[1]) * sticks[k].reach * pxPerUnit < 0.5 : was[0] === 0 && was[1] === 0)) return;
    was[0] = nx; was[1] = ny; was[2] = pressed;
    const d = sticks[k](nx, ny, pressed ? SK[k].reach * 0.06 : 0);
    for (const p of STICK_PARTS) if (E.d[p] !== d[p]) { E.d[p] = d[p]; E[p].setAttribute('d', d[p]); }
  };
  // One place decides what is lit, from the fingers and the controller together; only what changed is touched.
  const paintLights = () => {
    combine(state, pad, shown);
    const bits = litBits(shown) | posed.bits, diff = bits ^ now.bits;
    if (diff) {
      now.bits = bits;
      for (const [bit, nodes] of lights) if (diff & bit) for (const n of nodes) n.classList.toggle('on', !!(bits & bit));
    }
    for (const t of TRIGGERS) {
      const v = gaugeOf(shown[t]), g = gauge[t], r = gaugeEl[t];
      if (v === now[t] || !g || !r) continue;
      now[t] = v;
      const w = (g.x1 - g.x0 + 8) * v;
      r.setAttribute('width', w.toFixed(1));
      r.setAttribute('x', (g.left ? g.x0 - 4 : g.x1 + 4 - w).toFixed(1));
    }
    return bits;
  };
  const paint = () => {
    const bits = paintLights();
    drawStick('l', posed.l ? posed.l[0] : shown.lx, posed.l ? posed.l[1] : shown.ly, !!(bits & BIT.l3));
    drawStick('r', posed.r ? posed.r[0] : shown.rx, posed.r ? posed.r[1] : shown.ry, !!(bits & BIT.r3));
  };
  // Each frame while a controller is there: read it and show it. (Touches draw the sticks on the next frame too.)
  let raf = 0, padLive = false;
  const tick = () => {
    raf = 0;
    if (padLive && !readPad(pad)) padLive = false; // (none now: `pad` is at rest)
    paint();
    if (padLive) raf = requestAnimationFrame(tick);
  };
  const want = () => { if (!raf && el.isConnected) raf = requestAnimationFrame(tick); };
  const padOn = () => { padLive = true; want(); };
  addEventListener('gamepadconnected', padOn);
  paint();
  padOn();

  const capMid = (k) => SK[k].cap[Math.floor(SK[k].cap.length / 2)][0];
  const STICK_C = { l: project(add(SK.l.pivot, mul(up, capMid('l')))), r: project(add(SK.r.pivot, mul(up, capMid('r')))) };
  const STICK_HIT = Math.hypot(...[0, 1].map((i) => project(add(SK.l.pivot, mul(up, capMid('l')), mul(right, SK.l.reach * 1.15)))[i] - STICK_C.l[i]));

  const toSvg = (e) => { const r = svg.getBoundingClientRect(); sized(r.width); return { x: VB.x + (e.clientX - r.left) * VB.w / r.width, y: VB.y + (e.clientY - r.top) * VB.h / r.height, s: VB.w / r.width }; };
  const inPoly = (pt, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > pt.y) !== (P[j][1] > pt.y) && pt.x < (P[j][0] - P[i][0]) * (pt.y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
  const hit = (pt) => {
    for (const k of ['l', 'r']) if (Math.hypot(pt.x - STICK_C[k][0], pt.y - STICK_C[k][1]) <= STICK_HIT) return { stick: k };
    if (PSP && Math.hypot(pt.x - PS[0], pt.y - PS[1]) <= Math.max(PS_R * 1.4, 20 * pt.s)) return { b: 'ps' };
    for (const t in trig) if (trig[t].band && inPoly(pt, trig[t].hull)) return { b: t }; // (a trigger hidden behind its bumper is touched on its band)
    for (const b of ORDER) if (parts[b] && inPoly(pt, parts[b].hull)) return { b };
    // near misses: the closest button within ~22px of its outline centre
    let best = null, bd = 1e9;
    for (const b of ORDER) {
      const p = parts[b]; if (!p) continue;
      const rad = Math.max(...p.hull.map((q) => Math.hypot(q[0] - p.c[0], q[1] - p.c[1])));
      const d = Math.hypot(pt.x - p.c[0], pt.y - p.c[1]) - rad;
      if (d < 22 * pt.s && d < bd) { bd = d; best = b; }
    }
    if (best) return { b: best };
    if (TP && inPoly(pt, TP.hull)) return { b: 'touchpad' };
    return null;
  };
  const recompute = () => {
    let buttons = 0, l2 = 0, r2 = 0;
    for (const f of fingers.values()) {
      if (!f.b) continue;
      if (f.b === 'l2') { l2 = 255; buttons |= 1 << 16; } else if (f.b === 'r2') { r2 = 255; buttons |= 1 << 17; } else buttons |= BIT[f.b];
    }
    buttons |= state.tap || 0;
    Object.assign(state, { buttons, l2, r2 });
    paintLights();
    want();
    onChange({ ...state });
  };
  const wake = () => { el.classList.remove('tp-idle'); clearTimeout(idle); idle = setTimeout(() => { if (!fingers.size) el.classList.add('tp-idle'); }, 4000); };

  // sticks move relative to where the finger lands; full tilt at ~55px
  const moveStick = (k, f, pt) => {
    const R = 55 * pt.s; let dx = pt.x - f.start.x, dy = pt.y - f.start.y; const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    state[k + 'x'] = dx / R; state[k + 'y'] = dy / R;
  };

  el.addEventListener('pointerdown', (e) => {
    wake();
    const pt = toSvg(e), h = hit(pt);
    if (!h) return;
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch {}
    if (h.stick) {
      if ([...fingers.values()].some((f) => f.stick === h.stick)) return;
      fingers.set(e.pointerId, { stick: h.stick, start: pt, moved: false, at: performance.now() });
      return;
    }
    fingers.set(e.pointerId, { b: h.b });
    if (navigator.vibrate) try { navigator.vibrate(8); } catch {}
    recompute();
  });
  el.addEventListener('pointermove', (e) => {
    const f = fingers.get(e.pointerId);
    if (!f || !f.stick) return;
    const pt = toSvg(e);
    if (Math.hypot(pt.x - f.start.x, pt.y - f.start.y) > 6 * pt.s) f.moved = true;
    moveStick(f.stick, f, pt);
    recompute();
  });
  const upH = (e) => {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    fingers.delete(e.pointerId);
    if (f.stick) {
      state[f.stick + 'x'] = 0; state[f.stick + 'y'] = 0;
      if (!f.moved && performance.now() - f.at < 250) {
        state.tap = f.stick === 'l' ? BIT.l3 : BIT.r3; recompute();
        setTimeout(() => { state.tap = 0; recompute(); }, 90);
        return;
      }
    }
    recompute();
    wake();
  };
  el.addEventListener('pointerup', upH);
  el.addEventListener('pointercancel', upH);
  el.addEventListener('lostpointercapture', upH);
  wake();

  return {
    el,
    /** Debug: lean a stick (nx, ny in -1…1) or light a button, without sending anything. */
    pose(k, nx, ny) { if (k === 'l' || k === 'r') posed[k] = nx || ny ? [nx, ny] : null; else posed.bits = nx ? posed.bits | bitOf(k) : posed.bits & ~bitOf(k); paint(); },
    destroy() { clearTimeout(idle); cancelAnimationFrame(raf); if (ro) ro.disconnect(); raf = 0; padLive = false; removeEventListener('gamepadconnected', padOn); fingers.clear(); Object.assign(state, { buttons: 0, l2: 0, r2: 0, lx: 0, ly: 0, rx: 0, ry: 0, tap: 0 }); onChange({ ...state }); el.remove(); },
  };
}
