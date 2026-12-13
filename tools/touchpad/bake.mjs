// Bake a glTF/GLB model of a controller into the touch controller's line drawing.
//
//   node bake.mjs --config dualsense.json --pitch 94 --yaw 0 --fov 5.5 --js ../../public/touchpad-model.js
//
// The config names the model file, its axes, which pieces are which buttons,
// the body regions to outline, the sticks, and the credit line. The drawing is
// made from a rendered label image (which part each pixel shows): every line is
// the border of a named region (outline, buttons, touchpad, seams), traced,
// smoothed and written as curves. Sticks are measured (axis + profile) so the
// app can draw them live, tilting, through the same camera.
//
// Other flags: --info (list meshes; with --split, their parts), --patchpng f.png
// (color map of the body's surface patches, to choose regions), --probe "x,y,z;..."
// (which patch is under a point), --dump f.json (mesh for a live 3D preview),
// --out f.svg (the drawing on its own), --json f.json, --size, --sigma.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
// --config model/bake.json: per-model axes, part names, regions, sticks, credit.
const cfgPath = (() => { const i = args.indexOf('--config'); return i < 0 ? null : args[i + 1]; })();
const CFG = cfgPath ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};
const opt = (k, d) => { const i = args.indexOf('--' + k); if (i >= 0) return args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true; const c = CFG[k]; if (c == null || typeof c === 'object' && !Array.isArray(c)) return d; return Array.isArray(c) ? c.join(',') : c; };
const file = args.find((a) => !a.startsWith('--') && /\.(gltf|glb)$/i.test(a)) || (CFG.model && path.join(path.dirname(cfgPath), CFG.model));
if (!file) { console.error('usage: node bake.mjs model.gltf [--info] ...'); process.exit(1); }

// ---------- glTF loading (positions + indices only) ----------
function loadGltf(f) {
  let json, bins = [];
  const buf = fs.readFileSync(f);
  if (buf.readUInt32LE(0) === 0x46546c67) { // 'glTF' binary
    let o = 12;
    while (o < buf.length) {
      const len = buf.readUInt32LE(o), type = buf.readUInt32LE(o + 4);
      const chunk = buf.subarray(o + 8, o + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8')); else bins.push(chunk);
      o += 8 + len;
    }
  } else json = JSON.parse(buf.toString('utf8'));
  const buffers = (json.buffers || []).map((b, i) => b.uri ? (b.uri.startsWith('data:') ? Buffer.from(b.uri.split(',')[1], 'base64') : fs.readFileSync(path.join(path.dirname(f), decodeURIComponent(b.uri)))) : bins[i] || bins[0]);
  const N = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  const C = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const accessor = (i) => {
    const a = json.accessors[i], bv = json.bufferViews[a.bufferView], T = N[a.componentType], n = C[a.type];
    const b = buffers[bv.buffer], off = (bv.byteOffset || 0) + (a.byteOffset || 0), stride = bv.byteStride || n * T.BYTES_PER_ELEMENT;
    const out = new (T === Float32Array ? Float32Array : Uint32Array)(a.count * n);
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = dv[get](off + k * stride + c * T.BYTES_PER_ELEMENT, true);
    return out;
  };
  const meshes = [];
  const mul = (a, b) => { const o = new Array(16); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
  const trs = (n) => {
    if (n.matrix) return n.matrix;
    const [tx, ty, tz] = n.translation || [0, 0, 0], [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1];
    return [(1 - 2 * (y * y + z * z)) * sx, (2 * (x * y + z * w)) * sx, (2 * (x * z - y * w)) * sx, 0,
      (2 * (x * y - z * w)) * sy, (1 - 2 * (x * x + z * z)) * sy, (2 * (y * z + x * w)) * sy, 0,
      (2 * (x * z + y * w)) * sz, (2 * (y * z - x * w)) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
  };
  const walk = (ni, parent, names) => {
    const n = json.nodes[ni], m = mul(parent, trs(n)), nm = [...names, n.name || ('node' + ni)];
    if (n.mesh != null) {
      const mesh = json.meshes[n.mesh];
      mesh.primitives.forEach((p, pi) => {
        if (p.mode != null && p.mode !== 4) return;
        const pos = accessor(p.attributes.POSITION);
        const idx = p.indices != null ? accessor(p.indices) : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
        const w = new Float32Array(pos.length);
        for (let i = 0; i < pos.length; i += 3) { const x = pos[i], y = pos[i + 1], z = pos[i + 2]; for (let r = 0; r < 3; r++) w[i + r] = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]; }
        const mat = p.material != null ? (json.materials[p.material].name || 'mat' + p.material) : '';
        const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
        meshes.push({ det, name: (mesh.name || 'mesh' + n.mesh) + (mesh.primitives.length > 1 ? '#' + pi : ''), path: nm.join('/'), material: mat, pos: w, idx });
      });
    }
    (n.children || []).forEach((c) => walk(c, m, nm));
  };
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  (json.scenes[json.scene || 0].nodes).forEach((n) => walk(n, I, []));
  return meshes;
}

const raw = loadGltf(file);
{ const n = new Map(); for (const m of raw) n.set(m.name, (n.get(m.name) || 0) + 1); for (const m of raw) if (n.get(m.name) > 1) m.name += '@' + m.material; }
function splitParts(m) {
  const n = m.pos.length / 3, q = 1e-5, key = new Map(), weld = new Uint32Array(n);
  for (let i = 0; i < n; i++) { const k = Math.round(m.pos[i*3]/q)+','+Math.round(m.pos[i*3+1]/q)+','+Math.round(m.pos[i*3+2]/q); if (!key.has(k)) key.set(k, i); weld[i] = key.get(k); }
  const par = new Int32Array(n).map((_, i) => i); const f = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < m.idx.length; t += 3) { const a = f(weld[m.idx[t]]), b = f(weld[m.idx[t+1]]), c = f(weld[m.idx[t+2]]); par[b] = a; par[f(c)] = a; }
  const groups = new Map();
  for (let t = 0; t < m.idx.length; t += 3) { const r = f(weld[m.idx[t]]); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(m.idx[t], m.idx[t+1], m.idx[t+2]); }
  const list = [...groups.values()].sort((a, b) => b.length - a.length);
  return list.map((ix, k) => ({ ...m, name: m.name + '~' + k, path: m.path + '~' + k, idx: Uint32Array.from(ix) }));
}
const meshes = opt('split') ? raw.flatMap(splitParts) : raw;
const bbox = (list) => { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const m of list) for (const v of m.idx) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], m.pos[v * 3 + a]); hi[a] = Math.max(hi[a], m.pos[v * 3 + a]); } return { lo, hi }; };

if (opt('profile')) {
  const m = meshes.find((x) => x.name.endsWith(String(opt('profile'))));
  const b = bbox([m]), cx = (b.lo[0] + b.hi[0]) / 2, cy = (b.lo[1] + b.hi[1]) / 2;
  const bands = new Map();
  for (const v of m.idx) { const z = m.pos[v * 3 + 2], r = Math.hypot(m.pos[v * 3] - cx, m.pos[v * 3 + 1] - cy), k = Math.round(z * 100); bands.set(k, Math.max(bands.get(k) || 0, r)); }
  console.log('axis', cx.toFixed(3), cy.toFixed(3));
  for (const k of [...bands.keys()].sort((a, b) => a - b)) console.log((k / 100).toFixed(2), bands.get(k).toFixed(3));
  process.exit(0);
}
if (opt('info')) {
  const b = bbox(meshes);
  console.log('size x/y/z:', b.hi.map((h, i) => (h - b.lo[i]).toFixed(3)).join(' / '), ' min', b.lo.map((v) => v.toFixed(3)).join(','));
  for (const m of meshes) { const mb = bbox([m]); console.log(`${(m.idx.length / 3 | 0).toString().padStart(7)} tris  ${m.path}  [${m.material}]  lo ${mb.lo.map(v=>v.toFixed(3))} hi ${mb.hi.map(v=>v.toFixed(3))}`); }
  process.exit(0);
}

// ---------- choose parts ----------
const only = opt('only') ? String(opt('only')).toLowerCase().split(',') : null;
const STICKS = CFG.sticks || {};
const stickNames = Object.values(STICKS).flat().map((x) => x.toLowerCase()); // (a stick is one piece, or a list of them)
const skip = (opt('skip') ? String(opt('skip')).toLowerCase().split(',') : []).concat(stickNames);
const matches = (list, m) => list.some((k) => k.includes('~') ? m.name.toLowerCase() === k : (m.path + ' ' + m.material).toLowerCase().includes(k));
const want = (m) => (!only || only.some((k) => (m.path + ' ' + m.material).toLowerCase().includes(k))) && !matches(skip, m);
const noOcc = (opt('noocc') ? String(opt('noocc')).toLowerCase().split(',') : []).concat(stickNames);
const all = meshes.filter((m) => !matches(noOcc, m)); // what hides lines
const drawn = meshes.filter(want);

// ---------- camera ----------
// Model axes → camera space. up = model axis pointing out of the controller's
// face; front = axis pointing from the triggers toward the grips (the player).
const AX = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], '-x': [-1, 0, 0], '-y': [0, -1, 0], '-z': [0, 0, -1] };
// (an axis is a name, or "x,y,z" for a model that sits at an angle)
const axis = (v) => { if (AX[v]) return AX[v]; const a = String(v).split(',').map(Number), l = Math.hypot(...a); return a.map((x) => x / l); };
const up = axis(opt('up', 'y')), front = axis(opt('front', 'z'));
const right = [up[1] * front[2] - up[2] * front[1], up[2] * front[0] - up[0] * front[2], up[0] * front[1] - up[1] * front[0]];
const B = bbox(all), C0 = B.lo.map((l, i) => (l + B.hi[i]) / 2);
const R = Math.max(...B.hi.map((h, i) => h - B.lo[i])) / 2;
const pitch = +opt('pitch', 40) * Math.PI / 180, yaw = +opt('yaw', 0) * Math.PI / 180, fov = +opt('fov', 22) * Math.PI / 180;
const dist = R / Math.sin(fov / 2) * 1.05;
// --dump file.json: the welded mesh plus its feature-edge candidates, for the
// live orbit viewer (it finds silhouettes per frame with the same test).
if (opt('dump')) {
  const verts = [], tris = [], fixed = [], cand = [];
  const creaseD = Math.cos(+opt('crease', 35) * Math.PI / 180);
  for (const m of raw) {
    const pos = m.pos, ix = m.idx, q = R * 1e-5, key = new Map(), base = verts.length / 3, map = new Uint32Array(pos.length / 3);
    for (let i = 0; i < pos.length / 3; i++) { const k = `${Math.round(pos[i * 3] / q)},${Math.round(pos[i * 3 + 1] / q)},${Math.round(pos[i * 3 + 2] / q)}`; if (!key.has(k)) { key.set(k, base + key.size); verts.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); } map[i] = key.get(k); }
    const seenT = new Set(), T = [];
    for (let t = 0; t < ix.length; t += 3) { const a = map[ix[t]], b = map[ix[t + 1]], c = map[ix[t + 2]]; if (a === b || b === c || a === c) continue; const k = [a, b, c].sort((x, y) => x - y).join(','); if (seenT.has(k)) continue; seenT.add(k); T.push([a, b, c]); tris.push(a, b, c); }
    const V = (i) => [verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]];
    const nrm = T.map(([a, b, c]) => { const A = V(a), B2 = V(b), Cc = V(c), u = [B2[0] - A[0], B2[1] - A[1], B2[2] - A[2]], v = [Cc[0] - A[0], Cc[1] - A[1], Cc[2] - A[2]]; const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1; return n.map((x) => x / l); });
    const edges = new Map();
    T.forEach((tr, t) => { for (let e = 0; e < 3; e++) { const i = tr[e], j = tr[(e + 1) % 3], k = i < j ? i * 4294967296 + j : j * 4294967296 + i; const third = tr[(e + 2) % 3]; const ent = edges.get(k); if (ent) ent.push([t, third]); else edges.set(k, [i, j, [t, third]]); } });
    for (const [i, j, ...ts] of edges.values()) {
      if (ts.length === 1) { fixed.push(i, j); continue; }
      let sharp = false;
      for (let p = 0; p < ts.length; p++) for (let r = p + 1; r < ts.length; r++) {
        const n1 = nrm[ts[p][0]], n2 = nrm[ts[r][0]];
        if (Math.abs(n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]) < creaseD) sharp = true; else cand.push(i, j, ts[p][1], ts[r][1]);
      }
      if (sharp) fixed.push(i, j);
    }
  }
  const b64 = (A) => Buffer.from(A.buffer).toString('base64');
  fs.writeFileSync(String(opt('dump')), JSON.stringify({ C0, R, right, up, front, verts: b64(Float32Array.from(verts)), tris: b64(Uint32Array.from(tris)), fixed: b64(Uint32Array.from(fixed)), cand: b64(Uint32Array.from(cand)) }));
  console.log('dump', verts.length / 3, 'verts', tris.length / 3, 'tris', fixed.length / 2, 'fixed edges', cand.length / 4, 'candidates');
  process.exit(0);
}
// Camera sits on the player's side, above, looking down at the face.
const dot =(a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const toLocal = (p) => { const d = [p[0] - C0[0], p[1] - C0[1], p[2] - C0[2]]; return [dot(d, right), dot(d, up), dot(d, front)]; };
const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
// local: x right, y up (out of face), z toward player. Camera direction from
// the model toward the camera: tilt from straight above (y) toward the player (z).
const project = (p) => {
  let [x, y, z] = toLocal(p);
  [x, z] = [x * cy + z * sy, -x * sy + z * cy];
  // rotate so the camera looks along -Y' : view axis v = (0, sin p, cos p)... pitch measured from the face plane
  const vy = sp, vz = cp; // direction to camera
  const depth = dist - (y * vy + z * vz); // distance along view axis
  const sxp = x, syp = -(y * vz - z * vy); // screen up = component perpendicular
  const f = 1 / Math.tan(fov / 2);
  return [sxp * f / depth, syp * f / depth, depth];
};

// ---------- depth buffer ----------
const SIZE = +opt('size', 3200), W = SIZE, H = SIZE, KS = SIZE / 1600; // lengths below are in 1600-px units
const toPx = (q) => [(q[0] + 1) * W / 2, (q[1] + 1) * H / 2, q[2]];
const zbuf = new Float32Array(W * H).fill(Infinity);
const idb = new Uint8Array(W * H); // which part each pixel shows: 0 none, 1 body, 2.. buttons
const LABELS = ['', 'body'];
const labelOf = (m) => { const p = PART(m.name); let i = LABELS.indexOf(p); if (i < 0) { LABELS.push(p); i = LABELS.length - 1; } return i; };
// ---- body surface patches: faces joined across soft edges only ----
const patchCos = Math.cos(+opt('patchangle', 30) * Math.PI / 180);
let nPatch = 0;
function patchesOf(m) {
  const pos = m.pos, ix = m.idx, q = R * 1e-5, key = new Map(), weld = new Map();
  const W_ = (v) => { let w = weld.get(v); if (w == null) { const k = `${Math.round(pos[v * 3] / q)},${Math.round(pos[v * 3 + 1] / q)},${Math.round(pos[v * 3 + 2] / q)}`; if (!key.has(k)) key.set(k, key.size); w = key.get(k); weld.set(v, w); } return w; };
  const nT = ix.length / 3, N = new Float32Array(nT * 3), edges = new Map();
  for (let t = 0; t < nT; t++) {
    const a = ix[t * 3] * 3, b = ix[t * 3 + 1] * 3, c = ix[t * 3 + 2] * 3;
    const u = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]], v = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1;
    N[t * 3] = n[0] / l; N[t * 3 + 1] = n[1] / l; N[t * 3 + 2] = n[2] / l;
    for (let e = 0; e < 3; e++) { const i = W_(ix[t * 3 + e]), j = W_(ix[t * 3 + (e + 1) % 3]), k = i < j ? i * 1e7 + j : j * 1e7 + i; const L = edges.get(k); if (L) L.push(t); else edges.set(k, [t]); }
  }
  const par = new Int32Array(nT).map((_, i) => i), f = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (const ts of edges.values()) if (ts.length === 2) { const [s, t] = ts; if (Math.abs(N[s * 3] * N[t * 3] + N[s * 3 + 1] * N[t * 3 + 1] + N[s * 3 + 2] * N[t * 3 + 2]) > patchCos) par[f(s)] = f(t); }
  const id = new Map(), out = new Int32Array(nT);
  for (let t = 0; t < nT; t++) { const r = f(t); if (!id.has(r)) id.set(r, nPatch++); out[t] = id.get(r); }
  return out;
}
for (const m of all) if (PART(m.name) === 'body') m.patch = patchesOf(m);
// the body patch under a model-space point, seen from above (largest z)
// the body patch under a model-space point, looking down the up axis (x,y,z; the up part is ignored)
function patchAt(pt) {
  const s = dot(pt, right), u0 = dot(pt, front);
  let best = -1, bz = -Infinity;
  for (const m of all) { if (!m.patch) continue; const P = m.pos, ix = m.idx;
    const Q = (i) => { const v = [P[i], P[i + 1], P[i + 2]]; return [dot(v, right), dot(v, front), dot(v, up)]; };
    for (let t = 0; t < ix.length; t += 3) {
      const A = Q(ix[t] * 3), Bq = Q(ix[t + 1] * 3), Cq = Q(ix[t + 2] * 3);
      const d = (Bq[1] - Cq[1]) * (A[0] - Cq[0]) + (Cq[0] - Bq[0]) * (A[1] - Cq[1]); if (Math.abs(d) < 1e-14) continue;
      const l1 = ((Bq[1] - Cq[1]) * (s - Cq[0]) + (Cq[0] - Bq[0]) * (u0 - Cq[1])) / d, l2 = ((Cq[1] - A[1]) * (s - Cq[0]) + (A[0] - Cq[0]) * (u0 - Cq[1])) / d, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const h = l1 * A[2] + l2 * Bq[2] + l3 * Cq[2]; if (h > bz) { bz = h; best = m.patch[t / 3]; }
    } }
  return best;
}
if (opt('probe')) { for (const xy of String(opt('probe')).split(';')) { const p = xy.split(',').map(Number); console.log('probe', p.join(','), '-> patch', patchAt(p)); } process.exit(0); }
// named body regions (the only lines the body gets): probe points, or whole meshes.
// Regions listed in "featureParts" act as buttons (e.g. a touchpad that is part of the shell).
const FEATURES = CFG.features || {}, FPARTS = CFG.featureParts || [];
const featOf = new Map(), featMesh = new Map();
for (const [name, spec] of Object.entries(FEATURES)) {
  if (String(opt('nofeat', '')).split(',').includes(name)) continue;
  LABELS.push(FPARTS.includes(name) ? name : 'f:' + name); const L = LABELS.length - 1;
  if (Array.isArray(spec)) { for (const p of spec) { const id = patchAt(p); if (id >= 0) featOf.set(id, L); } }
  else for (const n of spec.meshes || []) for (const m of all) if (m.name === n) featMesh.set(m, L);
}
const pbuf = new Int32Array(W * H).fill(-1);
const projAll = new Map();
for (const m of all) {
  const LB = labelOf(m);
  const P = new Float32Array(m.pos.length);
  for (let i = 0; i < m.pos.length; i += 3) { const q = toPx(project([m.pos[i], m.pos[i + 1], m.pos[i + 2]])); P[i] = q[0]; P[i + 1] = q[1]; P[i + 2] = q[2]; }
  projAll.set(m, P);
  const ix = m.idx;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    const x0 = P[a], y0 = P[a + 1], z0 = P[a + 2], x1 = P[b], y1 = P[b + 1], z1 = P[b + 2], x2 = P[c], y2 = P[c + 1], z2 = P[c + 2];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-9) continue;
    const minx = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxx = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
    const miny = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxy = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
    for (let py = miny; py <= maxy; py++) for (let px = minx; px <= maxx; px++) {
      const sx = px + .5, sy2 = py + .5;
      const w0 = ((x1 - sx) * (y2 - sy2) - (x2 - sx) * (y1 - sy2)) / area;
      const w1 = ((x2 - sx) * (y0 - sy2) - (x0 - sx) * (y2 - sy2)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
      const z = w0 * z0 + w1 * z1 + w2 * z2, k = py * W + px;
      if (z < zbuf[k]) { zbuf[k] = z; pbuf[k] = m.patch ? m.patch[t / 3] : -1; idb[k] = featMesh.get(m) || (m.patch ? (featOf.get(pbuf[k]) || LB) : LB); }
    }
  }
}

if (opt('patchpng')) {
  const zlib = await import('node:zlib');
  const cnt = new Map(), sum = new Map();
  for (let k = 0; k < W * H; k++) { const p = pbuf[k]; if (p < 0) continue; cnt.set(p, (cnt.get(p) || 0) + 1); const s0 = sum.get(p) || [0, 0]; s0[0] += k % W; s0[1] += (k / W) | 0; sum.set(p, s0); }
  const big = [...cnt].filter(([, c]) => c > 150).sort((a, b) => b[1] - a[1]);
  const col = (p) => { const h = (p * 2654435761) >>> 0; return [60 + (h & 0x9f), 60 + ((h >> 8) & 0x9f), 60 + ((h >> 16) & 0x9f)]; };
  let lo = [W, H], hi = [0, 0]; for (let k = 0; k < W * H; k++) if (idb[k]) { const x = k % W, y = (k / W) | 0; lo = [Math.min(lo[0], x), Math.min(lo[1], y)]; hi = [Math.max(hi[0], x), Math.max(hi[1], y)]; }
  const w = hi[0] - lo[0] + 1, h = hi[1] - lo[1] + 1, raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = (y + lo[1]) * W + x + lo[0], o = y * (w * 3 + 1) + 1 + x * 3; const p = pbuf[k]; const c = idb[k] === 0 ? [20, 20, 24] : p < 0 ? [255, 255, 255] : (cnt.get(p) > 150 ? col(p) : [90, 90, 90]); raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; }
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), L = Buffer.alloc(4), C = Buffer.alloc(4); L.writeUInt32BE(d.length); C.writeUInt32BE(crc(b)); return Buffer.concat([L, b, C]); };
  const hd = Buffer.alloc(13); hd.writeUInt32BE(w, 0); hd.writeUInt32BE(h, 4); hd[8] = 8; hd[9] = 2;
  fs.writeFileSync(String(opt('patchpng')), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hd), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  for (const [p, c] of big) { const s0 = sum.get(p); console.log('patch', p, 'px', c, 'at', Math.round(s0[0] / c - lo[0]), Math.round(s0[1] / c - lo[1]), 'rgb', col(p).join(',')); }
  process.exit(0);
}
// ---------- feature curves ----------
// Smooth silhouettes (zero set of n·(p - eye) with per-corner normals, traced
// through triangle interiors), plus sharp creases and open borders. Curves are
// chained by mesh connectivity, hidden parts removed with the depth buffer
// (small gaps closed, specks dropped), then smoothed.
const crease = Math.cos(+opt('crease', 35) * Math.PI / 180);
const camPos = (() => { const v = [0, sp * dist, cp * dist]; let [x, y, z] = v; [x, z] = [x * cy - z * sy, x * sy + z * cy]; return [C0[0] + right[0] * x + up[0] * y + front[0] * z, C0[1] + right[1] * x + up[1] * y + front[1] * z, C0[2] + right[2] * x + up[2] * y + front[2] * z]; })();
const chains = []; // { pts: [[x,y,z] model], m }
for (const m of drawn) {
  if (PART(m.name) !== 'body' || !opt('geo')) continue;
  const pos = m.pos, ix = m.idx, q = R * 1e-5, key = new Map(), V = [], map = new Map();
  for (const v of ix) if (!map.has(v)) { const k = `${Math.round(pos[v * 3] / q)},${Math.round(pos[v * 3 + 1] / q)},${Math.round(pos[v * 3 + 2] / q)}`; if (!key.has(k)) { key.set(k, V.length / 3); V.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); } map.set(v, key.get(k)); }
  const nV = V.length / 3, T = [], seenT = new Set();
  for (let t = 0; t < ix.length; t += 3) { const a = map.get(ix[t]), b = map.get(ix[t + 1]), c = map.get(ix[t + 2]); if (a === b || b === c || a === c) continue; const k = [a, b, c].sort((x, y) => x - y).join(','); if (seenT.has(k)) continue; seenT.add(k); T.push([a, b, c]); }
  const ek = (i, j) => i < j ? i * nV + j : j * nV + i;
  const E = new Map();
  T.forEach((tr, t) => { for (let e = 0; e < 3; e++) { const k = ek(tr[e], tr[(e + 1) % 3]); const ent = E.get(k); if (ent) ent.ts.push(t); else E.set(k, { i: tr[e], j: tr[(e + 1) % 3], ts: [t] }); } });
  // consistent winding per connected patch (the sign of g only needs to agree locally)
  const done = new Uint8Array(T.length);
  const directed = (tr, i, j) => (tr[0] === i && tr[1] === j) || (tr[1] === i && tr[2] === j) || (tr[2] === i && tr[0] === j);
  for (let s = 0; s < T.length; s++) {
    if (done[s]) continue; done[s] = 1; const st = [s];
    while (st.length) {
      const t = st.pop(), tr = T[t];
      for (let e = 0; e < 3; e++) {
        const i = tr[e], j = tr[(e + 1) % 3], ent = E.get(ek(i, j)); if (ent.ts.length !== 2) continue;
        const u = ent.ts[0] === t ? ent.ts[1] : ent.ts[0]; if (done[u]) continue;
        if (directed(T[u], i, j)) T[u] = [T[u][0], T[u][2], T[u][1]];
        done[u] = 1; st.push(u);
      }
    }
  }
  const P = (i) => [V[i * 3], V[i * 3 + 1], V[i * 3 + 2]];
  const FN = T.map(([a, b, c]) => { const A = P(a), B2 = P(b), Cc = P(c); const u = [B2[0] - A[0], B2[1] - A[1], B2[2] - A[2]], w = [Cc[0] - A[0], Cc[1] - A[1], Cc[2] - A[2]]; return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; }); // area-weighted
  const unit = (n) => { const l = Math.hypot(...n) || 1; return n.map((x) => x / l); };
  const FU = FN.map(unit);
  const vt = Array.from({ length: nV }, () => []); T.forEach((tr, t) => tr.forEach((v) => vt[v].push(t)));
  // per-corner normal: smooth across soft edges only (auto-smooth at the crease angle)
  const g = T.map((tr, t) => tr.map((v) => {
    const n = [0, 0, 0]; for (const s of vt[v]) { const d = FU[s][0] * FU[t][0] + FU[s][1] * FU[t][1] + FU[s][2] * FU[t][2]; if (d > crease) { n[0] += FN[s][0]; n[1] += FN[s][1]; n[2] += FN[s][2]; } }
    const p = P(v), val = n[0] * (p[0] - camPos[0]) + n[1] * (p[1] - camPos[1]) + n[2] * (p[2] - camPos[2]);
    return val === 0 ? 1e-12 : val;
  }));
  const segs2 = []; // [keyA, keyB]
  const pt = new Map(); // key -> model point
  T.forEach((tr, t) => {
    const hits = [];
    for (let e = 0; e < 3; e++) {
      const ga = g[t][e], gb = g[t][(e + 1) % 3]; if ((ga > 0) === (gb > 0)) continue;
      const i = tr[e], j = tr[(e + 1) % 3], s = ga / (ga - gb), k = 'e' + ek(i, j);
      if (!pt.has(k)) { const A = P(i), B2 = P(j); pt.set(k, [A[0] + (B2[0] - A[0]) * s, A[1] + (B2[1] - A[1]) * s, A[2] + (B2[2] - A[2]) * s]); }
      hits.push(k);
    }
    if (hits.length === 2) segs2.push(hits);
  });
  for (const ent of E.values()) {
    let keep = ent.ts.length === 1;
    for (let p = 0; p < ent.ts.length && !keep; p++) for (let r = p + 1; r < ent.ts.length && !keep; r++) {
      const a = FU[ent.ts[p]], b = FU[ent.ts[r]]; if (Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) < crease) keep = true;
    }
    if (!keep) continue;
    const ka = 'v' + ent.i, kb = 'v' + ent.j; pt.set(ka, P(ent.i)); pt.set(kb, P(ent.j)); segs2.push([ka, kb]);
  }
  // chain through degree-2 nodes
  const adj = new Map(); segs2.forEach(([a, b], s) => { for (const k of [a, b]) { if (!adj.has(k)) adj.set(k, []); adj.get(k).push(s); } });
  const used = new Uint8Array(segs2.length);
  for (let s = 0; s < segs2.length; s++) {
    if (used[s]) continue; used[s] = 1;
    const keys = [segs2[s][0], segs2[s][1]];
    for (const dir of [1, 0]) for (;;) {
      const end = dir ? keys[keys.length - 1] : keys[0], list = adj.get(end);
      if (list.length !== 2) break;
      const n = list.find((x) => !used[x]); if (n == null) break;
      used[n] = 1; const nx = segs2[n][0] === end ? segs2[n][1] : segs2[n][0];
      if (dir) keys.push(nx); else keys.unshift(nx);
    }
    chains.push({ pts: keys.map((k) => pt.get(k)), m });
  }
}

// ---------- hidden lines, per chain ----------
const zAt = (x, y) => { const px = Math.floor(x), py = Math.floor(y); if (px < 0 || py < 0 || px >= W || py >= H) return Infinity; return zbuf[py * W + px]; };
const zEps = R * +opt('eps', 0.006);
const seen = (x, y, z) => { const zmin = Math.max(zAt(x, y), Math.min(zAt(x + 1, y), zAt(x - 1, y), zAt(x, y + 1), zAt(x, y - 1))); return z <= zmin + zEps || z <= zAt(x, y) + zEps; };
const STEP = 0.75, GAP = Math.round(+opt('gap', 3) / STEP), SPECK = Math.round(+opt('speck', 2) / STEP);
const edgePx = new Uint8Array(W * H);
for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const k = y * W + x, l = idb[k]; if (idb[k - 1] !== l || idb[k + 1] !== l || idb[k - W] !== l || idb[k + W] !== l) edgePx[k] = 1; }
const COV = Math.round(+opt('cover', 2.5) * KS), cover = new Uint8Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (edgePx[y * W + x]) for (let dy = -COV; dy <= COV; dy++) for (let dx = -COV; dx <= COV; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H) cover[yy * W + xx] = 1; }
const covered = (p) => { const x = Math.floor(p[0]), y = Math.floor(p[1]); return x >= 0 && y >= 0 && x < W && y < H && cover[y * W + x] === 1; };
const runs = []; // { pts: [[x,y]...], m }
for (const c of chains) {
  const S = c.pts.map((p) => toPx(project(p)));
  const smp = [];
  for (let k = 0; k < S.length; k++) {
    if (k === 0) { smp.push(S[0]); continue; }
    const a = S[k - 1], b = S[k], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP));
    for (let s = 1; s <= n; s++) { const t = s / n; smp.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
  }
  const ok = smp.map((p) => seen(p[0], p[1], p[2]));
  // close short hidden gaps between visible stretches, then drop specks
  for (let i = 0; i < ok.length;) { if (ok[i]) { i++; continue; } let j = i; while (j < ok.length && !ok[j]) j++; if (i > 0 && j < ok.length && j - i <= GAP) ok.fill(true, i, j); i = j; }
  for (let i = 0; i < ok.length; i++) if (ok[i] && covered(smp[i])) ok[i] = false;
  for (let i = 0; i < ok.length;) { if (!ok[i]) { i++; continue; } let j = i; while (j < ok.length && ok[j]) j++; if (j - i <= SPECK) ok.fill(false, i, j); i = j; }
  for (let i = 0; i < ok.length;) { if (!ok[i]) { i++; continue; } let j = i; while (j < ok.length && ok[j]) j++; runs.push({ pts: smp.slice(i, j).map((p) => [p[0], p[1]]), m: c.m }); i = j; }
}

// ---------- smooth + simplify + group ----------
// part names from the config; "x+" = extra lines that belong to part x (its symbol); "name*" = prefix
function PART(name) { const map = CFG.parts || {}; if (map[name]) return map[name]; for (const k in map) if (k.endsWith('*') && name.startsWith(k.slice(0, -1))) return map[k]; return 'body'; }
const rdp = (pts, e) => {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1];
  let best = 0, bi = 0; const L = Math.hypot(bx - ax, by - ay) || 1;
  for (let i = 1; i < pts.length - 1; i++) { const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > best) { best = d; bi = i; } }
  return best > e ? [...rdp(pts.slice(0, bi + 1), e).slice(0, -1), ...rdp(pts.slice(bi), e)] : [pts[0], pts[pts.length - 1]];
};
const smooth = (pts, n) => { for (let it = 0; it < n; it++) pts = pts.map((p, i) => i === 0 || i === pts.length - 1 ? p : [(pts[i - 1][0] + 2 * p[0] + pts[i + 1][0]) / 4, (pts[i - 1][1] + 2 * p[1] + pts[i + 1][1]) / 4]); return pts; };
const f1 = (v) => v.toFixed(1);
// quadratic curves through the midpoints, so simplified polylines stay round
const curve = (p) => {
  if (p.length < 3) return 'M' + p.map((q) => f1(q[0]) + ' ' + f1(q[1])).join('L');
  let d = `M${f1(p[0][0])} ${f1(p[0][1])}`;
  for (let i = 1; i < p.length - 1; i++) d += `Q${f1(p[i][0])} ${f1(p[i][1])} ${f1((p[i][0] + p[i + 1][0]) / 2)} ${f1((p[i][1] + p[i + 1][1]) / 2)}`;
  return d + `L${f1(p[p.length - 1][0])} ${f1(p[p.length - 1][1])}`;
};
const minLen = +opt('minlen', 6), simp = +opt('simplify', 0.35);
const vis = []; // [x0,y0,x1,y1,m] of what is drawn, for crop + part hulls
const groups = new Map();
for (const r of runs) {
  const g = PART(r.m.name);
  let L = 0; for (let k = 1; k < r.pts.length; k++) L += Math.hypot(r.pts[k][0] - r.pts[k - 1][0], r.pts[k][1] - r.pts[k - 1][1]);
  if (L < (g === 'body' ? minLen : 1.5)) continue;
  const p = rdp(smooth(r.pts, 3), simp);
  for (let k = 1; k < p.length; k++) vis.push([p[k - 1][0], p[k - 1][1], p[k][0], p[k][1], r.m]);
  if (!groups.has(g)) groups.set(g, []); groups.get(g).push(curve(p));
}
// boundary loops of a pixel region (crack following), smoothed into curves
function loops(inside, bb) {
  const W1 = W + 1, out = new Map(), add = (a, b) => { if (!out.has(a)) out.set(a, []); out.get(a).push(b); };
  for (let y = bb[1]; y <= bb[3]; y++) for (let x = bb[0]; x <= bb[2]; x++) {
    if (!inside(y * W + x)) continue;
    const c00 = y * W1 + x, c10 = c00 + 1, c11 = c00 + W1 + 1, c01 = c00 + W1;
    if (y === 0 || !inside((y - 1) * W + x)) add(c00, c10);
    if (x === W - 1 || !inside(y * W + x + 1)) add(c10, c11);
    if (y === H - 1 || !inside((y + 1) * W + x)) add(c11, c01);
    if (x === 0 || !inside(y * W + x - 1)) add(c01, c00);
  }
  const res = [];
  for (const [start, list] of out) while (list.length) {
    const L = [start]; let cur = list.pop();
    while (cur !== start) { L.push(cur); const nx = out.get(cur); if (!nx || !nx.length) break; cur = nx.pop(); }
    if (L.length >= 12 * KS) { const P = L.map((c) => [c % W1, Math.floor(c / W1)]); res.push(P.map((p, i) => { const q = P[(i + 1) % P.length]; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; })); }
  }
  return res;
}
// resample the loop evenly, then Gaussian-smooth it (sigma in 1600-px units)
function smoothLoop(pts) {
  const N0 = pts.length, step = KS; let per = 0; const seg = [];
  for (let i = 0; i < N0; i++) { const a = pts[i], b = pts[(i + 1) % N0], l = Math.hypot(b[0] - a[0], b[1] - a[1]); seg.push(l); per += l; }
  const n = Math.max(8, Math.round(per / step)), out = []; let i = 0, acc = 0;
  for (let k = 0; k < n; k++) { const t = k * per / n; while (acc + seg[i] < t && i < N0 - 1) { acc += seg[i]; i++; } const a = pts[i], b = pts[(i + 1) % N0], f = seg[i] ? (t - acc) / seg[i] : 0; out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); }
  const sg = SIGMA, R = Math.ceil(sg * 3), w = []; let ws = 0; for (let j = -R; j <= R; j++) { const v = Math.exp(-j * j / (2 * sg * sg)); w.push(v); ws += v; }
  if (n < 2 * R + 1) return out;
  return out.map((_, k) => { let x = 0, y = 0; for (let j = -R; j <= R; j++) { const q = out[(k + j + n) % n], v = w[j + R]; x += q[0] * v; y += q[1] * v; } return [x / ws, y / ws]; });
}
const simplifyLoop = (pts, e) => { let far = 0, fd = -1; for (let i = 0; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } } return [...rdp(pts.slice(0, far + 1), e).slice(0, -1), ...rdp([...pts.slice(far), pts[0]], e).slice(0, -1)]; };
const f2 = (v) => v.toFixed(1);
const cubicClosed = (p) => { const N = p.length, P = (i) => p[(i + N) % N]; let d = `M${f2(p[0][0])} ${f2(p[0][1])}`; for (let i = 0; i < N; i++) { const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2); d += `C${f2(p1[0] + (p2[0] - p0[0]) / 6)} ${f2(p1[1] + (p2[1] - p0[1]) / 6)} ${f2(p2[0] - (p3[0] - p1[0]) / 6)} ${f2(p2[1] - (p3[1] - p1[1]) / 6)} ${f2(p2[0])} ${f2(p2[1])}`; } return d + 'Z'; };
const cubicOpen = (p) => { const N = p.length, P = (i) => p[Math.max(0, Math.min(N - 1, i))]; let d = `M${f2(p[0][0])} ${f2(p[0][1])}`; for (let i = 0; i < N - 1; i++) { const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2); d += `C${f2(p1[0] + (p2[0] - p0[0]) / 6)} ${f2(p1[1] + (p2[1] - p0[1]) / 6)} ${f2(p2[0] - (p3[0] - p1[0]) / 6)} ${f2(p2[1] - (p3[1] - p1[1]) / 6)} ${f2(p2[0])} ${f2(p2[1])}`; } return d; };
const closed = (p) => { const N = p.length, mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], s0 = mid(p[N - 1], p[0]); let d = `M${f1(s0[0])} ${f1(s0[1])}`; for (let i = 0; i < N; i++) { const m2 = mid(p[i], p[(i + 1) % N]); d += `Q${f1(p[i][0])} ${f1(p[i][1])} ${f1(m2[0])} ${f1(m2[1])}`; } return d + 'Z'; };
const bbOf = new Map(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const l = idb[y * W + x]; if (!l) continue; let b = bbOf.get(l); if (!b) bbOf.set(l, b = [x, y, x, y]); if (x < b[0]) b[0] = x; if (x > b[2]) b[2] = x; if (y < b[1]) b[1] = y; if (y > b[3]) b[3] = y; }
const allBB = [...bbOf.values()].reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
const SMOOTH = 0, SIGMA = +opt('sigma', 3.5), LSIMP = +opt('loopsimplify', 0.25) * KS;
const regionLoops = (inside, bb, g, m) => {
  const ls = loops(inside, bb).map((L) => simplifyLoop(smoothLoop(L, SMOOTH), LSIMP)).filter((L) => L.length >= 3);
  for (const p of ls) { for (let k = 0; k < p.length; k++) { const q = p[(k + 1) % p.length]; vis.push([p[k][0], p[k][1], q[0], q[1], m]); } if (!groups.has(g)) groups.set(g, []); groups.get(g).push(cubicClosed(p)); }
  return ls;
};
const OUTLINE = { name: '(outline)' };
// outline spans to iron flat (config "outlineSmooth"): between two model points, below them on screen,
// a much wider Gaussian, faded in from the ends so the rest of the outline is untouched
function ironOutline(pts) {
  for (const z of CFG.outlineSmooth || []) {
    const A = toPx(project(z.from)), B = toPx(project(z.to)), x0 = Math.min(A[0], B[0]), x1 = Math.max(A[0], B[0]), yTop = Math.min(A[1], B[1]);
    const fade = (x1 - x0) * (z.fade || 0.25), sg = (z.sigma || 30), n = pts.length, R2 = Math.ceil(sg * 3);
    const wAt = (p) => { if (p[1] < yTop || p[0] < x0 || p[0] > x1) return 0; const e = Math.min(p[0] - x0, x1 - p[0]); const t = Math.min(1, e / fade); return t * t * (3 - 2 * t); };
    const ws = pts.map(wAt); if (!ws.some((w) => w > 0)) continue;
    const kern = []; let ks = 0; for (let j = -R2; j <= R2; j++) { const v = Math.exp(-j * j / (2 * sg * sg)); kern.push(v); ks += v; }
    // pull bumps back to a smooth baseline (screen y only); repeat so the bumps stop dragging the baseline out
    const out = z.side === 'top' ? -1 : 1; let ys = pts.map((p) => p[1]);
    for (let it = 0; it < 5; it++) {
      const base = ys.map((_, k) => { let y = 0; for (let j = -R2; j <= R2; j++) y += ys[(k + j + n) % n] * kern[j + R2]; return y / ks; });
      ys = ys.map((y, k) => ws[k] ? (out > 0 ? Math.min(y, base[k]) : Math.max(y, base[k])) : y);
    }
    pts = pts.map((p, k) => [p[0], p[1] + ws[k] * (ys[k] - p[1])]);
    // then a light two-sided pass to melt the small kinks left at the ends
    const s2 = z.finish || 8, R3 = Math.ceil(s2 * 3), k2 = []; let k2s = 0; for (let j = -R3; j <= R3; j++) { const v = Math.exp(-j * j / (2 * s2 * s2)); k2.push(v); k2s += v; }
    const src = pts; pts = src.map((p, k) => { const w = ws[k]; if (!w) return p; let x = 0, y = 0; for (let j = -R3; j <= R3; j++) { const q = src[(k + j + n) % n], v = k2[j + R3]; x += q[0] * v; y += q[1] * v; } return [p[0] + w * (x / k2s - p[0]), p[1] + w * (y / k2s - p[1])]; });
  }
  return pts;
}
{ const ls = loops((k) => idb[k] !== 0, allBB).map((L) => simplifyLoop(ironOutline(smoothLoop(L)), LSIMP)).filter((L) => L.length >= 3);
  if (!groups.has('body')) groups.set('body', []);
  for (const p of ls) { for (let k = 0; k < p.length; k++) { const q = p[(k + 1) % p.length]; vis.push([p[k][0], p[k][1], q[0], q[1], OUTLINE]); } groups.get('body').push(cubicClosed(p)); } }
const isFeat = (l) => l >= 2 && LABELS[l].startsWith('f:');
const isExtra = (l) => l >= 2 && /\+\d*$/.test(LABELS[l]);
const nearBg = new Uint8Array(W * H);
{ const D = Math.round(+opt('partgap', 3) * KS); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (idb[y * W + x] !== 0) continue; let edge = false; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H && idb[yy * W + xx] !== 0) edge = true; } if (edge) for (let dy = -D; dy <= D; dy++) for (let dx = -D; dx <= D; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H) nearBg[yy * W + xx] = 1; } } }
const FD = Math.round(+opt('featgap', 8) * KS), near = new Uint8Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const l = idb[y * W + x]; if (l !== 0 && !(l >= 2 && !isFeat(l) && !isExtra(l))) continue;
  let edge = false; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H && idb[yy * W + xx] !== l) edge = true; }
  if (edge) for (let dy = -FD; dy <= FD; dy++) for (let dx = -FD; dx <= FD; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H) near[yy * W + xx] = 1; } }
const isNear = (p, mask) => { const x = Math.round(p[0]), y = Math.round(p[1]); return x < 0 || y < 0 || x >= W || y >= H || mask[y * W + x] === 1; };
// draw a region's border, leaving out stretches that hug something already drawn
function drawLoops(L0, mask, g, minPiece) {
  if (!groups.has(g)) groups.set(g, []);
  for (const L of L0) {
    const sm = smoothLoop(L, SMOOTH), N = sm.length, ok = sm.map((p) => !isNear(p, mask));
    if (ok.every(Boolean)) { const p = simplifyLoop(sm, LSIMP); if (p.length >= 3) { for (let k = 0; k < p.length; k++) { const q = p[(k + 1) % p.length]; vis.push([p[k][0], p[k][1], q[0], q[1], OUTLINE]); } groups.get(g).push(cubicClosed(p)); } continue; }
    const s0 = ok.indexOf(false); // walk from a hidden point so pieces don't wrap
    let cur = [];
    const flush = () => { if (cur.length > minPiece * KS) { const p = rdp(cur, LSIMP); for (let k = 1; k < p.length; k++) vis.push([p[k - 1][0], p[k - 1][1], p[k][0], p[k][1], OUTLINE]); groups.get(g).push(cubicOpen(p)); } cur = []; };
    for (let i = 1; i <= N; i++) { const j = (s0 + i) % N; if (ok[j]) cur.push(sm[j]); else flush(); }
    flush();
  }
}
const area = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return Math.abs(a / 2); };
globalThis.SHAPES = {};
for (const [l, bb] of bbOf) {
  if (l < 2) continue;
  const name = LABELS[l], L0 = loops((k) => idb[k] === l, bb);
  if (isFeat(l)) { drawLoops(L0, near, 'body', 24); continue; }
  const g = name.replace(/\+\d*$/, '');
  drawLoops(L0, isExtra(l) ? new Uint8Array(0) : nearBg, g, 6);
  if (!isExtra(l) && L0.length) { const ls = L0.map((L) => simplifyLoop(smoothLoop(L, SMOOTH), LSIMP)).filter((L) => L.length >= 3); if (ls.length) globalThis.SHAPES[g] = ls.reduce((a, b) => area(b) > area(a) ? b : a); }
}
let svgBody = '', total = 0;
for (const [g, paths] of groups) {
  total += paths.length; (globalThis.OUT ||= {})[g] = paths.join('');
  svgBody += `<g data-part="${g}">\n<path d="${paths.join('')}"/>\n</g>\n`;
}
const segs = chains;

// crop to content
let lo = [1e9, 1e9], hi = [-1e9, -1e9];
for (const s of vis) { lo = [Math.min(lo[0], s[0], s[2]), Math.min(lo[1], s[1], s[3])]; hi = [Math.max(hi[0], s[0], s[2]), Math.max(hi[1], s[1], s[3])]; }
const pad = 10 * KS, vb = [lo[0] - pad, lo[1] - pad, hi[0] - lo[0] + 2 * pad, hi[1] - lo[1] + 2 * pad].map((v) => Math.round(v));
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(' ')}" fill="none" stroke="#fff" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">\n${svgBody}</svg>\n`;
const out = opt('out');
if (out) fs.writeFileSync(out, svg);
console.log(`${drawn.length} meshes, ${segs.length} feature edges, ${vis.length} visible runs, ${total} paths${out ? `, ${(svg.length / 1024).toFixed(0)} KB -> ${out}` : ""}`);

if (opt('json') || opt('js')) {
  const hull = (pts) => { pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); const lo2 = [], up2 = []; for (const p of pts) { while (lo2.length > 1 && cr(lo2[lo2.length - 2], lo2[lo2.length - 1], p) <= 0) lo2.pop(); lo2.push(p); } for (const p of pts.reverse()) { while (up2.length > 1 && cr(up2[up2.length - 2], up2[up2.length - 1], p) <= 0) up2.pop(); up2.push(p); } return lo2.slice(0, -1).concat(up2.slice(0, -1)); };
  const parts = {};
  for (const [id, shape] of Object.entries(globalThis.SHAPES)) {
    let cx = 0, cy = 0; for (const p of shape) { cx += p[0]; cy += p[1]; }
    parts[id] = { d: (globalThis.OUT || {})[id] || '', hull: shape.map((p) => [+p[0].toFixed(1), +p[1].toFixed(1)]), c: [+(cx / shape.length).toFixed(1), +(cy / shape.length).toFixed(1)] };
  }
  const cam = { C0, right, up, front, pitch, yaw, fov, dist, W, H };
  // sticks: axis + radius profile along the up axis, split into boot / stem / cap
  const sticks = {};
  for (const [k, name] of Object.entries(STICKS)) {
    const ms = meshes.filter((x) => [name].flat().includes(x.name)); if (!ms.length) continue;
    const vs = ms.flatMap((m) => [...new Set(m.idx)].map((v) => [m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]]));
    const S = vs.map((p) => [dot(p, right), dot(p, front), dot(p, up)]);
    const lo3 = [0, 1].map((i) => Math.min(...S.map((q) => q[i]))), hi3 = [0, 1].map((i) => Math.max(...S.map((q) => q[i])));
    const ax = [(lo3[0] + hi3[0]) / 2, (lo3[1] + hi3[1]) / 2], h0 = Math.min(...S.map((q) => q[2])), h1 = Math.max(...S.map((q) => q[2]));
    const NB = 24, band = new Array(NB).fill(0);
    for (const q of S) { const b = Math.min(NB - 1, Math.floor((q[2] - h0) / (h1 - h0) * NB)); band[b] = Math.max(band[b], Math.hypot(q[0] - ax[0], q[1] - ax[1])); }
    const prof = band.map((r, i) => [h0 + (i + 0.5) / NB * (h1 - h0), r]).filter(([, r]) => r > 0);
    const rMax = Math.max(...prof.map((p) => p[1]));
    let si = -1, sr = Infinity; prof.forEach(([, r], i) => { if (i > prof.length * 0.15 && i < prof.length * 0.85 && r < sr) { sr = r; si = i; } });
    const pivotH = h0 - 0.33 * rMax, rel = ([h, r]) => [+(h - pivotH).toFixed(5), +r.toFixed(5)];
    const stemOk = si > 0 && sr < rMax * 0.7;
    const boot = stemOk ? prof.slice(0, si).filter(([, r]) => r > sr * 1.15) : [];
    const cap = stemOk ? prof.slice(si + 1).filter(([, r]) => r > sr * 1.15) : prof;
    const top = prof[prof.length - 1];
    const toModel = (a, b, h) => [0, 1, 2].map((i) => right[i] * a + front[i] * b + up[i] * h);
    sticks[k] = { pivot: toModel(ax[0], ax[1], pivotH), boot: boot.map(rel), stem: stemOk ? [rel([prof[Math.max(0, si - 1)][0], sr]), rel([prof[Math.min(prof.length - 1, si + 1)][0], sr])] : [], cap: cap.map(rel), rim: rel(top), dish: rel([top[0] - (h1 - h0) * 0.03, top[1] * 0.72]), reach: +rMax.toFixed(5) };
  }
  // face symbols: fixed points from the config, or measured on each button's top
  let symbols = null;
  if (CFG.symbols && CFG.symbols.at) symbols = CFG.symbols;
  else if (CFG.symbols && CFG.symbols.auto) {
    symbols = { size: 0, at: {} }; let rs = 0, n = 0;
    for (const k of CFG.symbols.keys || ['triangle', 'circle', 'square', 'cross']) {
      const ms = meshes.filter((m) => PART(m.name) === k); if (!ms.length) continue;
      const S = ms.flatMap((m) => [...new Set(m.idx)].map((v) => { const q = [m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]]; return [dot(q, right), dot(q, front), dot(q, up)]; }));
      const lo3 = [0, 1, 2].map((i) => Math.min(...S.map((q) => q[i]))), hi3 = [0, 1, 2].map((i) => Math.max(...S.map((q) => q[i])));
      const a = (lo3[0] + hi3[0]) / 2, b = (lo3[1] + hi3[1]) / 2, h = hi3[2];
      symbols.at[k] = [0, 1, 2].map((i) => right[i] * a + front[i] * b + up[i] * h); rs += (hi3[0] - lo3[0]) / 2; n++;
    }
    symbols.size = +(rs / n * (CFG.symbols.scale || 0.42)).toFixed(5);
  }
  const json = { viewBox: vb, body: (globalThis.OUT || {}).body || '', parts, cam, sticks, symbols, credit: CFG.credit || '' };
  if (opt('json') && opt('json') !== true) fs.writeFileSync(String(opt('json')), JSON.stringify(json));
  if (opt('js')) fs.writeFileSync(String(opt('js')), `// Generated by tools/touchpad/bake.mjs (see its README); do not edit by hand.
// ${json.credit}
// Camera: tilt ${(pitch * 180 / Math.PI).toFixed(1)}°, spin ${(yaw * 180 / Math.PI).toFixed(1)}°, lens ${(fov * 180 / Math.PI).toFixed(1)}°.
export default ${JSON.stringify(json)};
`);
  console.log('json', Object.keys(parts).join(' '), (JSON.stringify(json).length / 1024).toFixed(0) + ' KB');
}
