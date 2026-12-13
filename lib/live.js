// What is happening now, for the admin page's Live view (lib/admin.js, GET /api/admin/live): how much the server sends,
// each second, kept for the last two minutes, and what its own processes use. Nothing here is written anywhere, and
// nothing is read from a log file: the counts are kept in memory as the bytes go out, and the processes are looked at
// (/proc, the container's memory) at most every 12 s, in the background, and only while someone has Live open.
import fsp from 'node:fs/promises';
import os from 'node:os';

const SLOTS = 120; // seconds kept

/** Bytes a second for the last two minutes, in a ring of 120 one-second slots. */
export class Meter {
  constructor() { this.ring = new Float64Array(SLOTS); this.sec = 0; this.total = 0; this.last = 0; }
  _to(s) {
    if (s <= this.sec) return;
    const gap = Math.min(SLOTS, s - this.sec);
    for (let i = 1; i <= gap; i++) this.ring[(this.sec + i) % SLOTS] = 0;
    this.sec = s;
  }
  add(n, now = Date.now()) {
    if (!(n > 0)) return;
    const s = Math.floor(now / 1000);
    this._to(s);
    this.ring[s % SLOTS] += n; this.total += n; this.last = now;
  }
  /** Megabits a second over the last `secs` whole seconds (the second under way is left out: it is still filling). */
  rate(secs = 5, now = Date.now()) {
    const s = Math.floor(now / 1000);
    this._to(s);
    let b = 0;
    for (let i = 1; i <= secs; i++) b += this.ring[(s - i + SLOTS) % SLOTS];
    return b * 8 / secs / 1e6;
  }
  /** `points` rates in megabits a second, each over `step` seconds, the oldest first, ending with the last whole second. */
  series(points = 24, step = 5, now = Date.now()) {
    const s = Math.floor(now / 1000);
    this._to(s);
    const out = [];
    for (let p = points - 1; p >= 0; p--) {
      let b = 0;
      for (let i = 1; i <= step; i++) b += this.ring[(s - p * step - i + SLOTS * 4) % SLOTS];
      out.push(Math.round(b * 8 / step / 1e4) / 100);
    }
    return out;
  }
}

// ---- Who is sent how much ---------------------------------------------------------------------------------------------
// Each person ('owner' or a friend's uid, as lib/friends.js counts data use), everything together, and each copy of a
// main screen's stream that a following screen or watch-along device reads (by the reader: 'c:<screen id>', 'w:<device id>').
const people = new Map(), copies = new Map(), all = new Meter();
const meterOf = (map, key) => { let m = map.get(key); if (!m) { m = new Meter(); map.set(key, m); } return m; };
/** Bytes sent to person `uid` (lib/friends.js addUsage: every answer, stream and socket message, counted where it leaves). */
export function sent(uid, n, now = Date.now()) { if (!uid || !(n > 0)) return; meterOf(people, String(uid)).add(n, now); all.add(n, now); }
/** Bytes of a main screen's stream sent to a follower or a watch-along device (lib/mirror.js serve). */
export function copied(key, n, now = Date.now()) { if (key && n > 0) meterOf(copies, String(key)).add(n, now); }
export const personMeter = (uid) => people.get(String(uid)) || null;
export const copyMeter = (key) => copies.get(String(key)) || null;
export const total = () => all;
// A meter nobody has added to for ten minutes is let go (a screen gone, a device removed).
setInterval(() => { const old = Date.now() - 10 * 60e3; for (const map of [people, copies]) for (const [k, m] of map) if (m.last < old) map.delete(k); }, 5 * 60e3).unref();

// ---- The server's own processes ----------------------------------------------------------------------------------------
// From /proc (Linux, the container): each process's parent, CPU time and memory, so a stream's ffmpeg and a hidden
// browser's Chrome (with everything it started) can be given their share. Looked at in the background, at most every
// 12 s, when asked (system()); the answer is the last look. Elsewhere (Windows, a test) there is nothing to look at.
const LOOK_MS = 12e3, TICK = 100; // (Linux counts CPU time in hundredths of a second)
let look = { at: 0, procs: new Map(), memory: null }, prev = new Map(), looking = null;
async function memoryNow() {
  const read = async (f) => { try { const v = (await fsp.readFile(f, 'utf8')).trim(); return v === 'max' ? 0 : Number(v) || 0; } catch { return null; } };
  let used = await read('/sys/fs/cgroup/memory.current'), limit = await read('/sys/fs/cgroup/memory.max');
  if (used == null) { used = await read('/sys/fs/cgroup/memory/memory.usage_in_bytes'); limit = await read('/sys/fs/cgroup/memory/memory.limit_in_bytes'); }
  if (used == null) return { used: os.totalmem() - os.freemem(), limit: os.totalmem(), of: 'machine' };
  return { used, limit: limit && limit < 2 ** 60 ? limit : os.totalmem(), of: 'container' };
}
async function lookNow() {
  const at = Date.now(), procs = new Map();
  let ids = [];
  try { ids = (await fsp.readdir('/proc')).filter(x => /^\d+$/.test(x)); } catch {}
  await Promise.all(ids.map(async (id) => {
    try {
      const st = await fsp.readFile(`/proc/${id}/stat`, 'utf8'), r = st.lastIndexOf(')'), f = st.slice(r + 2).split(' ');
      procs.set(Number(id), { comm: st.slice(st.indexOf('(') + 1, r), ppid: Number(f[1]), ticks: Number(f[11]) + Number(f[12]), rss: Number(f[21]) * 4096 });
    } catch {} // (gone meanwhile)
  }));
  const secs = look.at ? (at - look.at) / 1000 : 0;
  for (const [pid, p] of procs) { const was = prev.get(pid); p.cpu = was && secs > 0 ? Math.max(0, (p.ticks - was) / TICK / secs * 100) : null; }
  prev = new Map([...procs].map(([pid, p]) => [pid, p.ticks]));
  look = { at, procs, memory: await memoryNow() };
}
/** The last look at the server's processes and memory ({at, procs, memory}); a new one is begun if this one is old. */
export function system() {
  if (!looking && Date.now() - look.at >= LOOK_MS) looking = lookNow().catch(() => {}).finally(() => { looking = null; });
  return look;
}
/** A look no older than `ms` (lib/browsermem.js, once a minute, whether or not Live is open): waited for if one is needed. */
export async function fresh(ms = LOOK_MS) {
  if (Date.now() - look.at >= ms) { system(); if (looking) await looking; }
  return look;
}
/** Process `pid` and everything under it, as of look `l` (the last one by default): their ids, `pid` first. */
export function tree(pid, l = look) {
  const procs = l.procs;
  if (!procs.has(Number(pid))) return [];
  const kids = new Map();
  for (const [id, x] of procs) { if (!kids.has(x.ppid)) kids.set(x.ppid, []); kids.get(x.ppid).push(id); }
  const out = [Number(pid)], stack = [...(kids.get(Number(pid)) || [])];
  while (stack.length) { const id = stack.pop(); if (!procs.has(id) || out.includes(id)) continue; out.push(id); stack.push(...(kids.get(id) || [])); }
  return out;
}
/** CPU (% of one core, null until two looks) and memory (bytes) of process `pid`, and with `tree`, of everything under it too. */
export function usage(pid, { tree: all = false } = {}) {
  const procs = look.procs, p = procs.get(Number(pid));
  if (!p) return null;
  let cpu = p.cpu, rss = p.rss;
  if (all) for (const id of tree(pid).slice(1)) { const x = procs.get(id); rss += x.rss; if (x.cpu != null && cpu != null) cpu += x.cpu; }
  return { cpu: cpu == null ? null : Math.round(cpu), rss };
}
// For the tests.
export const _reset = () => { people.clear(); copies.clear(); all.ring.fill(0); all.total = 0; };
export const _look = (l) => { look = l; };
