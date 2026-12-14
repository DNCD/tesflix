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
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function hull(pts) {
  pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of pts) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (hi.length > 1 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
const poly = (pts) => 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L') + 'Z';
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
  const frame = (nx, ny) => {
    // tilt toward the push, in the camera's axes: screen right = right, screen down = front (toward the player)
    const m = Math.hypot(nx, ny), th = Math.min(1, m) * MAX_TILT;
    const t = m < 1e-6 ? right : add(mul(right, nx / m), mul(front, ny / m));
    const a = add(mul(t, Math.sin(th)), mul(up, Math.cos(th))), u = add(mul(t, Math.cos(th)), mul(up, -Math.sin(th))), v = cross3(up, t);
    return { a, u, v };
  };
  const ring = (k, f, h, r, n = 40) => {
    const P = SK[k].pivot, pts = [];
    for (let i = 0; i < n; i++) { const g = i / n * Math.PI * 2; pts.push(project(add(P, mul(f.a, h), mul(f.u, Math.cos(g) * r), mul(f.v, Math.sin(g) * r)))); }
    return pts;
  };
  const lathe = (k, f, rings) => poly(hull(rings.flatMap(([h, r]) => ring(k, f, h, r, 36))));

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
  const rig = { project, right, up, SK, frame, ring, lathe, parts, trig, PSP, PS, PS_R, VB, TP, gauge, svg };
  rigs.set(kind, rig);
  return rig;
}

/** The drawing's markup for `kind` (for tests). */
export const drawingOf = (kind) => rigOf(MODELS[kind] ? kind : 'ps').svg;

/**
 * Put a touch controller in `host`: the drawing for `kind` ('ps' or 'xbox').
 * onChange({buttons, l2, r2, lx, ly, rx, ry}) gets the whole state on every
 * change (sticks -1…1, y down; triggers 0/255).
 * readPad(into): the paired controller, read once a frame while one is there (game.js readShownPad).
 */
export function touchController(host, onChange, kind = 'ps', readPad = readShownPad) {
  const { project, right, up, SK, frame, ring, lathe, parts, trig, PSP, PS, PS_R, VB, TP, gauge, svg: drawing } = rigOf(MODELS[kind] ? kind : 'ps');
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
  for (const k of ['l', 'r']) { const g = svg.querySelector(`[data-stick="${k}"]`); stickEl[k] = { g, boot: g.querySelector('.pm-boot'), stem: g.querySelector('.pm-stem'), cap: g.querySelector('.pm-cap'), rim: g.querySelector('.pm-rim'), dish: g.querySelector('.pm-dish') }; }
  const pad = { buttons: 0, l2: 0, r2: 0, lx: 0, ly: 0, rx: 0, ry: 0 }; // the paired controller
  const shown = { buttons: 0, l2: 0, r2: 0, lx: 0, ly: 0, rx: 0, ry: 0 }; // both together
  const posed = { bits: 0, l: null, r: null };
  const now = { bits: 0, l2: 0, r2: 0, l: [NaN, NaN, false], r: [NaN, NaN, false] };

  const drawStick = (k, nx, ny, pressed) => {
    nx = Math.round(nx * 200) / 200; ny = Math.round(ny * 200) / 200;
    const was = now[k];
    if (was[0] === nx && was[1] === ny && was[2] === pressed) return;
    was[0] = nx; was[1] = ny; was[2] = pressed;
    const E = stickEl[k], f = frame(nx, ny);
    const S = SK[k], dip = pressed ? S.reach * 0.06 : 0, sh = (rings) => rings.map(([h, r]) => [h - dip, r]);
    E.boot.setAttribute('d', S.boot.length ? lathe(k, f, S.boot) : '');
    E.stem.setAttribute('d', S.stem.length ? lathe(k, f, sh(S.stem)) : '');
    E.cap.setAttribute('d', lathe(k, f, sh(S.cap)));
    E.rim.setAttribute('d', poly(ring(k, f, S.rim[0] - dip, S.rim[1])));
    E.dish.setAttribute('d', poly(ring(k, f, S.dish[0] - dip, S.dish[1], 32)));
    E.g.classList.toggle('on', Math.hypot(nx, ny) > 0.02 || pressed);
    E.g.classList.toggle('press', pressed);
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

  const toSvg = (e) => { const r = svg.getBoundingClientRect(); return { x: VB.x + (e.clientX - r.left) * VB.w / r.width, y: VB.y + (e.clientY - r.top) * VB.h / r.height, s: VB.w / r.width }; };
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
    destroy() { clearTimeout(idle); cancelAnimationFrame(raf); raf = 0; padLive = false; removeEventListener('gamepadconnected', padOn); fingers.clear(); Object.assign(state, { buttons: 0, l2: 0, r2: 0, lx: 0, ly: 0, rx: 0, ry: 0, tap: 0 }); onChange({ ...state }); el.remove(); },
  };
}
