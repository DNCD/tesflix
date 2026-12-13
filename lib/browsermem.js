// What each hidden Chrome really takes in memory (lib/browser.js), and a history of it.
//
// Until 2026-12-12 the admin page added up each process's resident memory (RSS) over a Chrome's processes. Memory they
// share (Chrome's own code, what its pages share) was counted once for each process, so five Chromes read 9.0 GB while the
// container used 4.6 GB. Here each process is counted by its proportional share (Pss, /proc/<pid>/smaps_rollup: a page
// three processes share counts a third to each), so the figures add up to what is really used. Where that can't be read
// (an older kernel), the process's own pages are counted (resident less shared, /proc/<pid>/statm), and where neither can,
// its RSS; each figure says which (`how`). Off Linux there is nothing to read, and nothing is answered.
//
// Read in the background at most every 12 s while the Live view asks (every 5 s), and once a minute for the history.
//
// The history: once a minute, each Chrome (its service, what it was doing, how long since it was last used, its MB) and
// the container's memory, folded into the day's summary in <config>/stats/browsers-<date>.json (UTC dates, beside
// lib/rollup.js's own). Per service and state: how many samples, and their MB counted in 25 MB steps, so the usual and
// the high can be read over any days together; idle ones unused for 10 minutes or more are also counted on their own
// (`long`: does an idle Chrome shrink?). The container's used MB the same way, overall and by how many Chromes ran (`cn`),
// and the most Chromes at once. Nobody's name is in it. Kept 30 days. Today's is written every 10 minutes, so a restart
// loses at most those.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { settings } from './config.js';
import * as live from './live.js';
import * as browser from './browser.js';

const FRESH_MS = 12e3, EVERY = 60e3, WRITE_EVERY = 10 * 60e3, KEEP_DAYS = 30, STEP = 25, LONG = 10 * 60e3, VERSION = 1, PAGE = 4096;
export const STATES = ['starting', 'using', 'away', 'idle'];
const RANK = { pss: 0, private: 1, rss: 2 };

// ---- Reading it ---------------------------------------------------------------------------------------------------------
/** One process's memory, the best way it can be read: {bytes, how: 'pss' | 'private'}, or null. */
async function procMem(pid) {
  try {
    const m = /^Pss:\s+(\d+) kB/m.exec(await fsp.readFile(`/proc/${pid}/smaps_rollup`, 'utf8'));
    if (m) return { bytes: Number(m[1]) * 1024, how: 'pss' };
  } catch {}
  try {
    const f = (await fsp.readFile(`/proc/${pid}/statm`, 'utf8')).trim().split(/\s+/).map(Number);
    if (f.length >= 3 && f[1] >= f[2]) return { bytes: (f[1] - f[2]) * PAGE, how: 'private' };
  } catch {}
  return null;
}
const keyOf = (b) => `${b.uid}|${b.name}`;
let last = { at: 0, each: new Map(), memory: null }, measuring = null;
async function measureNow() {
  const at = Date.now(), list = browser.list(), each = new Map(), look = await live.fresh(FRESH_MS);
  await Promise.all(list.map(async (b) => {
    const pids = [...new Set((b.pids || []).flatMap(p => live.tree(p, look)))];
    if (!pids.length) return;
    let bytes = 0, how = 'pss';
    for (const g of await Promise.all(pids.map(async (pid) => (await procMem(pid)) || { bytes: (look.procs.get(pid) || {}).rss || 0, how: 'rss' }))) {
      bytes += g.bytes;
      if (RANK[g.how] > RANK[how]) how = g.how;
    }
    each.set(keyOf(b), { mb: Math.round(bytes / 1048576), how });
  }));
  last = { at, each, memory: look.memory };
  return last;
}
/** The last reading ({at, each: Map 'uid|service' -> {mb, how}, memory}); a new one is begun behind once it is 12 s old. */
export function now() {
  if (!measuring && Date.now() - last.at >= FRESH_MS) measuring = measureNow().catch(() => {}).finally(() => { measuring = null; });
  return last;
}
/** A Chrome's memory ({mb, how}) by the last reading, for a Chrome as browser.list() gives it; null when not read. */
export const of = (b) => last.each.get(keyOf(b)) || null;

// ---- A day's summary ----------------------------------------------------------------------------------------------------
const utcDate = (at) => new Date(at).toISOString().slice(0, 10);
const group = () => ({ n: 0, h: {}, max: 0 });
const put = (g, mb) => { g.n++; const k = Math.round(mb / STEP); g.h[k] = (g.h[k] || 0) + 1; g.max = Math.max(g.max, mb); };
const merge = (into, g) => { if (!g) return into; into.n += g.n || 0; into.max = Math.max(into.max, g.max || 0); for (const [k, c] of Object.entries(g.h || {})) into.h[k] = (into.h[k] || 0) + c; return into; };
/** The MB under which share `x` of a group's samples are (to the nearest 25 MB). */
function quantile(g, x) {
  let seen = 0;
  for (const k of Object.keys(g.h).map(Number).sort((a, b) => a - b)) { seen += g.h[k]; if (seen >= x * g.n) return Math.min(g.max, k * STEP); }
  return g.max;
}
const figures = (g) => (g && g.n ? { n: g.n, typical: quantile(g, 0.5), high: quantile(g, 0.95), max: g.max } : null);
export const blank = (date) => ({ v: VERSION, date, n: 0, most: 0, limitMb: 0, b: {}, c: group(), cn: {} });

/**
 * One minute into day summary `S`. `chromes`: [{name, state, idleMs, mb}] (mb null when it couldn't be read: not counted);
 * `used`, `limit`: the container's memory in MB (null when not known).
 */
export function fold(S, chromes, used, limit) {
  S.n++;
  S.most = Math.max(S.most, chromes.length);
  for (const x of chromes) {
    if (x.mb == null || !STATES.includes(x.state)) continue;
    const k = `${x.name}|${x.state}`, g = S.b[k] || (S.b[k] = group());
    put(g, x.mb);
    if ((x.state === 'idle' || x.state === 'away') && x.idleMs >= LONG) put(g.long || (g.long = group()), x.mb);
  }
  if (used != null) { put(S.c, used); put(S.cn[chromes.length] || (S.cn[chromes.length] = group()), used); }
  if (limit) S.limitMb = limit;
  return S;
}

/**
 * Days of summaries (`list`, as fold() makes them) together: {days, minutes, most, limitMb, container, byCount, services}.
 * `container`, each of `byCount` (by how many Chromes ran) and each state: {n, typical, high, max} in MB (high: 19 in 20
 * under), or null with none. `services`: [{svc, states: {starting, using, away, idle}, long}], the busiest first.
 */
export function together(list) {
  const c = group(), cn = {}, svcs = new Map();
  let minutes = 0, most = 0, limitMb = 0;
  for (const S of list) {
    if (!S) continue;
    minutes += S.n || 0; most = Math.max(most, S.most || 0); limitMb = S.limitMb || limitMb;
    merge(c, S.c);
    for (const [k, g] of Object.entries(S.cn || {})) merge(cn[k] || (cn[k] = group()), g);
    for (const [k, g] of Object.entries(S.b || {})) {
      const i = k.lastIndexOf('|'), svc = k.slice(0, i), st = k.slice(i + 1);
      let s = svcs.get(svc);
      if (!s) svcs.set(svc, s = { svc, states: Object.fromEntries(STATES.map(x => [x, group()])), long: group() });
      if (s.states[st]) merge(s.states[st], g);
      if (g.long) merge(s.long, g.long);
    }
  }
  const services = [...svcs.values()].map(s => ({ svc: s.svc, n: STATES.reduce((a, x) => a + s.states[x].n, 0), states: Object.fromEntries(STATES.map(x => [x, figures(s.states[x])])), long: figures(s.long) }))
    .sort((a, b) => b.n - a.n || a.svc.localeCompare(b.svc));
  return { days: list.filter(Boolean).length, minutes, most, limitMb, container: figures(c), byCount: Object.fromEntries(Object.entries(cn).map(([k, g]) => [k, figures(g)])), services };
}

// ---- Kept, a file a day -------------------------------------------------------------------------------------------------
const dir = () => path.join(settings.configDir, 'stats');
const NAME = /^browsers-(\d{4}-\d{2}-\d{2})\.json$/;
const fileOf = (date) => path.join(dir(), `browsers-${date}.json`);
let today = null, wroteAt = 0, timer = null;
async function readDay(date) {
  try { const S = JSON.parse(await fsp.readFile(fileOf(date), 'utf8')); return S && S.v === VERSION && S.date === date ? S : null; } catch { return null; }
}
async function write(S) {
  try { await fsp.mkdir(dir(), { recursive: true }); const t = `${fileOf(S.date)}.tmp`; await fsp.writeFile(t, JSON.stringify(S)); await fsp.rename(t, fileOf(S.date)); } catch {}
}
async function prune(at) {
  const oldest = utcDate(at - (KEEP_DAYS - 1) * 864e5);
  let names = [];
  try { names = await fsp.readdir(dir()); } catch {}
  for (const f of names) { const m = NAME.exec(f); if (m && m[1] < oldest) { try { await fsp.unlink(path.join(dir(), f)); } catch {} } }
}

/** Take one minute's sample now (the timer's own; the tests call it with what to fold). */
export async function sample(at = Date.now(), given) {
  const date = utcDate(at);
  if (!today || today.date !== date) {
    if (today) { await write(today); await prune(at); }
    today = (await readDay(date)) || blank(date);
  }
  let chromes, used = null, limit = null;
  if (given) ({ chromes, used = null, limit = null } = given);
  else {
    if (measuring) await measuring;
    if (Date.now() - last.at >= FRESH_MS) await measureNow().catch(() => {});
    const r = last, list = browser.list();
    chromes = list.map(b => ({ name: b.name, state: b.state, idleMs: Math.max(0, at - (b.usedAt || at)), mb: (r.each.get(keyOf(b)) || {}).mb ?? null }));
    if (r.memory && r.memory.of === 'container') { used = Math.round(r.memory.used / 1048576); limit = Math.round(r.memory.limit / 1048576); }
  }
  fold(today, chromes, used, limit);
  if (at - wroteAt >= WRITE_EVERY) { wroteAt = at; await write(today); }
  return today;
}
/** Write today's summary now (the server is closing; the tests). */
export const flush = () => (today ? write(today) : Promise.resolve());

/** The last `days` days together (today's as far as it has gone), as together() answers. */
export async function summary(days = 7, at = Date.now()) {
  const list = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = utcDate(at - i * 864e5);
    list.push(today && today.date === date ? today : await readDay(date));
  }
  return together(list);
}

/** Begun once (lib/admin.js mount), on Linux only: a sample a minute. */
export function start() {
  if (timer || process.platform !== 'linux') return;
  prune(Date.now()).catch(() => {});
  timer = setInterval(() => { sample().catch(() => {}); }, EVERY);
  timer.unref();
}
/** For the tests: forget today's (a restart). */
export const _reset = () => { today = null; wroteAt = 0; };
