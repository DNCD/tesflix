// The on-screen touch controller for game streams: a controller drawn in thin
// white lines, seen from slightly above like the PS5's own controller screens:
// a DualSense for a PlayStation, an Xbox controller for everything else. Each
// drawing is baked from a 3D model (touchpad-model*.js, made by
// tools/touchpad/bake.mjs); the sticks are drawn live through the same camera,
// so they lean the way you push them. Press its buttons, drag its sticks; several
// fingers at once. It fades after a few seconds without a touch.

import PS_MODEL from './touchpad-model.js';
import XBOX_MODEL from './touchpad-model-xbox.js';

const MODELS = { ps: PS_MODEL, xbox: XBOX_MODEL };

// PlayStation button bits (chiaki's), as in game.js.
const BIT = {
  cross: 1 << 0, circle: 1 << 1, square: 1 << 2, triangle: 1 << 3,
  left: 1 << 4, right: 1 << 5, up: 1 << 6, down: 1 << 7,
  l1: 1 << 8, r1: 1 << 9, l3: 1 << 10, r3: 1 << 11,
  options: 1 << 12, create: 1 << 13, touchpad: 1 << 14, ps: 1 << 15,
};
// An Xbox drawing's own part names, as the buttons they send.
const ALIAS = { a: 'cross', b: 'circle', x: 'square', y: 'triangle', lb: 'l1', rb: 'r1', lt: 'l2', rt: 'r2', view: 'create', menu: 'options', guide: 'ps' };
const ORDER = ['l2', 'r2', 'l1', 'r1', 'create', 'options', 'up', 'down', 'left', 'right', 'triangle', 'circle', 'square', 'cross'];
const MAX_TILT = 26 * Math.PI / 180;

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

  // face symbols: drawn on the button tops, where the bake measured them
  const Y = MODEL.symbols;
  const symbols = !Y || !Y.size ? '' : Object.entries(Y.at).map(([k, at]) => (GLYPH[k] || []).map((s) => {
    const pts = s.map(([x, y]) => project(add(at, mul(right, x * Y.size), mul(front, -y * Y.size))));
    return s[0][0] === s[s.length - 1][0] && s[0][1] === s[s.length - 1][1] ? poly(pts.slice(0, -1)) : line(pts);
  }).join('')).join('');

  // the PS / Xbox button is the model's own logo; the touchpad is the model's too
  const PSP = parts.ps, PS = PSP ? PSP.c : [0, 0];
  const PS_R = PSP ? Math.max(...PSP.hull.map((q) => Math.hypot(q[0] - PS[0], q[1] - PS[1]))) : 0;
  const VB = { x: MODEL.viewBox[0], y: MODEL.viewBox[1], w: MODEL.viewBox[2], h: MODEL.viewBox[3] };
  const TP = parts.touchpad;
  const STATIC = Object.keys(parts).filter((k) => !ORDER.includes(k) && k !== 'touchpad' && k !== 'ps'); // e.g. the mic button, a d-pad's outline

  const fills = ORDER.map((b) => parts[b] ? `<path class="pm-fill" data-f="${b}" d="${poly(parts[b].hull)}"/>` : '').join('');
  const lines = ORDER.map((b) => parts[b] && parts[b].d ? `<path class="pm-part" data-b="${b}" d="${parts[b].d}"/>` : '').join('');
  const svg = `<svg viewBox="${VB.x} ${VB.y} ${VB.w} ${VB.h}" preserveAspectRatio="xMidYMax meet" role="img" aria-label="Touch controller" data-dip="${(VB.h * 0.006).toFixed(1)}px" shape-rendering="geometricPrecision">
  <path class="pm-shell" d="${MODEL.body}${Object.values(parts).map((p) => p.d).join('')}"/>
  <g class="pm-fills">${TP ? `<path class="pm-fill" data-f="touchpad" d="${poly(TP.hull)}"/>` : ''}${fills}</g>
  <path class="pm-line" d="${MODEL.body}${STATIC.map((k) => parts[k].d).join('')}"/>
  <g class="pm-parts">${TP ? `<path class="pm-part" data-b="touchpad" d="${TP.d}"/>` : ''}${lines}</g>
  <path class="pm-sym" d="${symbols}"/>
  <path class="pm-ps" data-b="ps" d="${PSP ? PSP.d : ''}"/>
  ${['l', 'r'].map((k) => `<g class="pm-stick" data-stick="${k}"><path class="pm-boot"/><path class="pm-stem"/><path class="pm-cap"/><path class="pm-rim"/><path class="pm-dish"/></g>`).join('')}
</svg>`;
  const rig = { project, right, up, SK, frame, ring, lathe, parts, PSP, PS, PS_R, VB, TP, svg };
  rigs.set(kind, rig);
  return rig;
}

/**
 * Put a touch controller in `host`: the drawing for `kind` ('ps' or 'xbox').
 * onChange({buttons, l2, r2, lx, ly, rx, ry}) gets the whole state on every
 * change (sticks -1…1, y down; triggers 0/255).
 */
export function touchController(host, onChange, kind = 'ps') {
  const { project, right, up, SK, frame, ring, lathe, parts, PSP, PS, PS_R, VB, TP, svg: drawing } = rigOf(MODELS[kind] ? kind : 'ps');
  const el = document.createElement('div');
  el.className = 'tpad pm';
  el.innerHTML = drawing;
  host.appendChild(el);
  const svg = el.querySelector('svg');
  const state = { buttons: 0, l2: 0, r2: 0, lx: 0, ly: 0, rx: 0, ry: 0 };
  const fingers = new Map();
  let idle = 0;

  const drawStick = (k, nx, ny, pressed) => {
    const g = svg.querySelector(`[data-stick="${k}"]`), f = frame(nx, ny);
    const S = SK[k], dip = pressed ? S.reach * 0.06 : 0, sh = (rings) => rings.map(([h, r]) => [h - dip, r]);
    g.querySelector('.pm-boot').setAttribute('d', S.boot.length ? lathe(k, f, S.boot) : '');
    g.querySelector('.pm-stem').setAttribute('d', S.stem.length ? lathe(k, f, sh(S.stem)) : '');
    g.querySelector('.pm-cap').setAttribute('d', lathe(k, f, sh(S.cap)));
    g.querySelector('.pm-rim').setAttribute('d', poly(ring(k, f, S.rim[0] - dip, S.rim[1])));
    g.querySelector('.pm-dish').setAttribute('d', poly(ring(k, f, S.dish[0] - dip, S.dish[1], 32)));
    g.classList.toggle('on', Math.hypot(nx, ny) > 0.02 || pressed);
  };
  drawStick('l', 0, 0); drawStick('r', 0, 0);
  const capMid = (k) => SK[k].cap[Math.floor(SK[k].cap.length / 2)][0];
  const STICK_C = { l: project(add(SK.l.pivot, mul(up, capMid('l')))), r: project(add(SK.r.pivot, mul(up, capMid('r')))) };
  const STICK_HIT = Math.hypot(...[0, 1].map((i) => project(add(SK.l.pivot, mul(up, capMid('l')), mul(right, SK.l.reach * 1.15)))[i] - STICK_C.l[i]));

  const toSvg = (e) => { const r = svg.getBoundingClientRect(); return { x: VB.x + (e.clientX - r.left) * VB.w / r.width, y: VB.y + (e.clientY - r.top) * VB.h / r.height, s: VB.w / r.width }; };
  const inPoly = (pt, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > pt.y) !== (P[j][1] > pt.y) && pt.x < (P[j][0] - P[i][0]) * (pt.y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
  const hit = (pt) => {
    for (const k of ['l', 'r']) if (Math.hypot(pt.x - STICK_C[k][0], pt.y - STICK_C[k][1]) <= STICK_HIT) return { stick: k };
    if (PSP && Math.hypot(pt.x - PS[0], pt.y - PS[1]) <= Math.max(PS_R * 1.4, 20 * pt.s)) return { b: 'ps' };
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
  const lit = (b, on) => {
    svg.querySelectorAll(`[data-b="${b}"],[data-f="${b}"]`).forEach((n) => n.classList.toggle('on', on));
  };
  const recompute = () => {
    let buttons = 0, l2 = 0, r2 = 0;
    for (const f of fingers.values()) {
      if (!f.b) continue;
      if (f.b === 'l2') { l2 = 255; buttons |= 1 << 16; } else if (f.b === 'r2') { r2 = 255; buttons |= 1 << 17; } else buttons |= BIT[f.b];
    }
    buttons |= state.tap || 0;
    Object.assign(state, { buttons, l2, r2 });
    onChange({ ...state });
  };
  const wake = () => { el.classList.remove('tp-idle'); clearTimeout(idle); idle = setTimeout(() => { if (!fingers.size) el.classList.add('tp-idle'); }, 4000); };

  // sticks move relative to where the finger lands; full tilt at ~55px
  let raf = 0;
  const pending = new Set();
  const flush = () => { raf = 0; for (const k of pending) drawStick(k, state[k + 'x'], state[k + 'y'], false); pending.clear(); };
  const moveStick = (k, f, pt) => {
    const R = 55 * pt.s; let dx = pt.x - f.start.x, dy = pt.y - f.start.y; const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    state[k + 'x'] = dx / R; state[k + 'y'] = dy / R;
    pending.add(k); if (!raf) raf = requestAnimationFrame(flush);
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
    lit(h.b, true);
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
        drawStick(f.stick, 0, 0, true);
        state.tap = f.stick === 'l' ? BIT.l3 : BIT.r3; recompute();
        setTimeout(() => { state.tap = 0; drawStick(f.stick, 0, 0, false); recompute(); }, 90);
        return;
      }
      drawStick(f.stick, 0, 0, false);
    } else if (![...fingers.values()].some((g) => g.b === f.b)) lit(f.b, false);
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
    pose(k, nx, ny) { if (k === 'l' || k === 'r') drawStick(k, nx, ny, false); else lit(k, !!nx); },
    destroy() { clearTimeout(idle); cancelAnimationFrame(raf); fingers.clear(); Object.assign(state, { buttons: 0, l2: 0, r2: 0, lx: 0, ly: 0, rx: 0, ry: 0, tap: 0 }); onChange({ ...state }); el.remove(); },
  };
}
