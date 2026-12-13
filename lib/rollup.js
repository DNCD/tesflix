// The log files summed up a day at a time, so the admin page never reads 30 days of records to answer.
//
// lib/log.js writes a file a day (<config>/logs/tesflix-YYYY-MM-DD.jsonl, by the UTC date, up to 5 MB). Speed, the
// refusals and a person's requests used to read every one of them, line by line and all at once, on each view: up to
// 150 MB with the whole server waiting, streams included. Here each finished day is read once, a piece at a time
// (the server goes on answering between pieces), and what the admin needs from it is kept in <config>/stats/<date>.json
// (tens of KB). Today's file is read as it grows: each view reads only what was written since the last. A restart
// reads the kept summaries and today's file again; a day with no summary yet (the first run, or a day the server was
// off as it ended) is summed up in the background, one file at a time, or when a view asks first.
//
// What a day keeps (each by the UTC hour it happened in where a chart needs days, so they can be told in the owner's
// own time zone):
//   t  timed things ('time' records, not the slow requests kept alone): each one's ms and hour, its steps' ms, by
//      service, what and how it started
//   q  requests counted ('stat' records): by person, service and what was asked: n, slow, failed, longest, sum, bands
//   qh requests a hour: n, slow, failed
//   r  refusals counted: by person and what was asked: n, code, the last
//   p  problems a hour, by service and the build they happened on
//   full  the file reached its 5 MB and took no more lines that day
// Summaries are kept 62 days (the logs 30), so a 30-day figure can be put beside the 30 days before.
import fs from 'node:fs';
import path from 'node:path';
import { settings } from './config.js';
import * as log from './log.js';

const KEEP_DAYS = 62, CHUNK = 256 * 1024, VERSION = 1;
const NAME = /^tes(?:cast|flix)-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const BANDS = 7;
const logDir = () => path.join(settings.configDir, 'logs');
const statDir = () => path.join(settings.configDir, 'stats');
const utcDate = (at) => new Date(at).toISOString().slice(0, 10);
const dayStart = (date) => Date.parse(`${date}T00:00:00Z`);
const addDays = (date, n) => utcDate(dayStart(date) + n * 864e5);

const done = new Map(); // date -> a finished day's summary (from its kept file, or summed up here)
const live = new Map(); // date -> { S, offset, name } for a file still being written
let busy = null, started = false;
const counters = { bytes: 0, rolled: 0, loaded: 0 };

const blank = (date, name) => ({ v: VERSION, date, name, t0: dayStart(date), size: 0, lines: 0, bad: 0, full: false, t: {}, q: {}, qh: Array.from({ length: 24 }, () => [0, 0, 0]), r: {}, p: {} });
const hourOf = (S, at) => Math.max(0, Math.min(23, Math.floor(((Number(at) || S.t0) - S.t0) / 36e5)));

/** One record into a day's summary. */
function take(S, r) {
  if (!r || typeof r !== 'object') return;
  if (r.kind === 'time') {
    if (r.slow || !(r.ms >= 0)) return; // (a slow request kept by itself is counted with the requests)
    const k = `${r.svc || ''}|${r.op || ''}|${r.start || ''}`;
    const g = S.t[k] || (S.t[k] = { ms: [], h: [], st: {}, last: 0 });
    g.ms.push(r.ms); g.h.push(hourOf(S, r.at)); g.last = Math.max(g.last, r.at || 0);
    for (const s of r.steps || []) { const m = /^(.*) (\d+)$/.exec(String(s)); if (m) (g.st[m[1]] || (g.st[m[1]] = [])).push(Number(m[2])); }
  } else if (r.kind === 'stat') {
    if (!r.op || !(r.n > 0)) return;
    const k = `${r.who || ''}|${r.svc || ''}|${r.op}`, c = S.q[k] || (S.q[k] = [0, 0, 0, 0, 0, ...Array(BANDS).fill(0)]);
    c[0] += r.n; c[1] += r.slow || 0; c[2] += r.failed || 0; c[3] = Math.max(c[3], r.max || 0); c[4] += r.sum || 0;
    (r.bands || []).forEach((v, i) => { if (i < BANDS) c[5 + i] += Number(v) || 0; });
    const h = S.qh[hourOf(S, r.at)]; h[0] += r.n; h[1] += r.slow || 0; h[2] += r.failed || 0;
  } else if (r.kind === 'refused') {
    if (!r.op || !r.n) return; // (the first of a kind is written alone, uncounted: its count comes with the others)
    const k = `${r.who || ''}|${r.op}`, c = S.r[k] || (S.r[k] = [0, r.code || '', 0]);
    c[0] += r.n; c[2] = Math.max(c[2], r.at || 0);
  } else if (r.kind === 'problem') {
    const k = `${r.svc || ''}|${r.build || ''}`, a = S.p[k] || (S.p[k] = Array(24).fill(0));
    a[hourOf(S, r.at)]++;
  }
}
const WANT = ['"kind":"time"', '"kind":"stat"', '"kind":"refused"', '"kind":"problem"'];
function line(S, text) {
  if (!text) return;
  S.lines++;
  if (!WANT.some(w => text.includes(w))) { if (text.charCodeAt(0) !== 123) S.bad++; return; }
  let r; try { r = JSON.parse(text); } catch { S.bad++; return; }
  take(S, r);
}

const pause = () => new Promise(r => setImmediate(r));
/** Read `file` from byte `from`, a piece at a time, each whole line into S. Returns the byte after the last whole line
 *  (a line still being written is left for next time), or with `last`, takes a final line without its end as well. */
async function readFrom(S, file, from, last) {
  const fh = await fs.promises.open(file, 'r');
  const buf = Buffer.alloc(CHUNK);
  let pos = from, carry = Buffer.alloc(0);
  try {
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, CHUNK, pos);
      if (!bytesRead) break;
      pos += bytesRead; counters.bytes += bytesRead;
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
      const nl = data.lastIndexOf(10);
      if (nl < 0) { carry = Buffer.from(data); continue; }
      for (const t of data.toString('utf8', 0, nl).split('\n')) line(S, t);
      carry = Buffer.from(data.subarray(nl + 1));
      await pause(); // (between pieces the server answers everyone else)
    }
  } finally { await fh.close(); }
  if (last && carry.length) { line(S, carry.toString('utf8')); carry = Buffer.alloc(0); }
  return pos - carry.length;
}

const statFile = (date) => path.join(statDir(), `${date}.json`);
async function loadKept(date) {
  try { const S = JSON.parse(await fs.promises.readFile(statFile(date), 'utf8')); if (S && S.v === VERSION && S.date === date) { counters.loaded++; return S; } } catch {}
  return null;
}
async function keep(S) {
  try {
    await fs.promises.mkdir(statDir(), { recursive: true });
    const tmp = `${statFile(S.date)}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(S));
    await fs.promises.rename(tmp, statFile(S.date));
  } catch {}
}
const FULL = log.DAY_BYTES - 2048; // (a file this big took no more lines: lib/log.js stops at 5 MB a day)
/** A finished day summed up: from what was read of it while it was today, or from the start. */
async function roll(date, name) {
  const file = path.join(logDir(), name), was = live.get(date);
  const S = was ? was.S : blank(date, name);
  try { S.size = await readFrom(S, file, was ? was.offset : 0, true); } catch { if (!was) return null; }
  S.full = S.size >= FULL;
  live.delete(date);
  await keep(S);
  counters.rolled++;
  return S;
}

/** Bring everything up to date: each finished day summed up once (kept, or now), today's file read since last time. */
async function ensure({ gentle = false } = {}, now = Date.now()) {
  if (busy) return busy;
  busy = (async () => {
    const today = utcDate(now), oldest = addDays(today, -KEEP_DAYS);
    let names = [];
    try { names = (await fs.promises.readdir(logDir())).filter(f => NAME.test(f)); } catch {}
    // One file a day: where an older version's file and today's name are both there for a day, the later name.
    const byDate = new Map();
    for (const f of names.sort()) byDate.set(NAME.exec(f)[1], f);
    for (const [date, name] of [...byDate].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (date < oldest) continue;
      if (date >= today) {
        // Still being written: what is new since the last read.
        const file = path.join(logDir(), name);
        let w = live.get(date);
        if (!w || w.name !== name) live.set(date, w = { S: blank(date, name), offset: 0, name });
        let size = 0; try { size = (await fs.promises.stat(file)).size; } catch { continue; }
        if (size < w.offset) { w.S = blank(date, name); w.offset = 0; } // (the file was replaced)
        if (size > w.offset) { try { w.offset = await readFrom(w.S, file, w.offset, false); w.S.size = w.offset; } catch {} }
        continue;
      }
      if (done.has(date)) continue;
      let S = await loadKept(date);
      if (!S || S.name !== name) S = await roll(date, name);
      if (S) { done.set(date, S); live.delete(date); }
      if (gentle) await new Promise(r => setTimeout(r, 150));
    }
    // Days whose log is gone (kept 30 days) still have their summary (kept 62): read once, for "the 30 days before".
    let kept = [];
    try { kept = (await fs.promises.readdir(statDir())).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)); } catch {}
    for (const f of kept) {
      const date = f.slice(0, 10);
      if (date < oldest) { try { await fs.promises.unlink(path.join(statDir(), f)); } catch {} done.delete(date); continue; }
      if (date < today && !done.has(date) && !byDate.has(date)) { const S = await loadKept(date); if (S) done.set(date, S); }
    }
    for (const d of [...done.keys()]) if (d < oldest) done.delete(d);
    for (const d of [...live.keys()]) if (d < today && !byDate.has(d)) live.delete(d);
  })().finally(() => { busy = null; });
  return busy;
}

/** Begun once, as the admin page is mounted: days without a summary are summed up in the background a minute after the
 *  server starts, then each new day soon after it ends. */
export function start() {
  if (started) return; started = true;
  setTimeout(() => ensure({ gentle: true }).catch(() => {}), 60e3).unref();
  setInterval(() => { if (!done.has(addDays(utcDate(Date.now()), -1))) ensure({ gentle: true }).catch(() => {}); }, 15 * 60e3).unref();
}

// ---- Reading -----------------------------------------------------------------------------------------------------
// The days a figure covers: the last `days` UTC days, today's included (today's as far as it has been written, with the
// requests and refusals counted since the last write).
async function days(n, now) {
  await ensure({}, now);
  const today = utcDate(now), from = addDays(today, -(n - 1));
  const out = [...done.values()].filter(S => S.date >= from && S.date < today);
  for (const w of live.values()) if (w.S.date >= from && w.S.date <= today) out.push(w.S);
  const p = log.pending(), S = blank(today, '');
  for (const c of p.counts) take(S, { kind: 'stat', at: now, ...c });
  for (const c of p.refusals) take(S, { kind: 'refused', at: now, ...c });
  out.push(S);
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
/** The summaries from `from` to `to` (UTC dates, both kept): for "the days before". */
const between = (from, to) => [...done.values()].filter(S => S.date >= from && S.date <= to);

const q = (a, x) => { if (!a.length) return 0; const s = [...a].sort((m, n) => m - n); return s[Math.min(s.length - 1, Math.floor(x * s.length))]; };
export const quantile = q;

/** As lib/log.js summary(): each thing timed and each way it started, over the last `days` days, with how many times,
 *  the middle time, nine in ten under, the slowest and each step's middle time; and `week`, the last 7 days' middle
 *  time and count. */
export async function summary(n = 30, now = Date.now()) {
  const files = await days(n, now), weekFrom = addDays(utcDate(now), -6), groups = new Map();
  for (const S of files) {
    for (const [k, g] of Object.entries(S.t)) {
      let G = groups.get(k);
      if (!G) { const [svc, op, start] = k.split('|'); groups.set(k, G = { svc, op, start, ms: [], week: [], steps: new Map(), last: 0 }); }
      G.ms.push(...g.ms); if (S.date >= weekFrom) G.week.push(...g.ms); G.last = Math.max(G.last, g.last);
      for (const [name, a] of Object.entries(g.st)) { if (!G.steps.has(name)) G.steps.set(name, []); G.steps.get(name).push(...a); }
    }
  }
  return [...groups.values()].map(g => ({ svc: g.svc, op: g.op, start: g.start, times: g.ms.length, typical: q(g.ms, 0.5), most: q(g.ms, 0.9), slowest: Math.max(...g.ms), last: g.last,
    steps: [...g.steps].map(([name, a]) => ({ name, typical: q(a, 0.5) })), week: g.week.length ? { typical: q(g.week, 0.5), n: g.week.length } : null }))
    .sort((a, b) => `${a.svc}${a.op}${a.start}`.localeCompare(`${b.svc}${b.op}${b.start}`));
}

const LIMITS = [200, 500, 1000, 2000, 5000, 10000];
/** As lib/log.js requests(): the requests over the last `days` days by service and what was asked; {who} narrows to one
 *  person. With each, its counts in the seven bands of time (under 200 ms … 10 s or more). */
export async function requests(n = 30, { who: only } = {}, now = Date.now()) {
  const groups = new Map();
  for (const S of await days(n, now)) {
    for (const [k, c] of Object.entries(S.q)) {
      const i = k.indexOf('|'), j = k.indexOf('|', i + 1), who = k.slice(0, i), svc = k.slice(i + 1, j), op = k.slice(j + 1);
      if (only && who !== only) continue;
      const gk = `${svc}|${op}`;
      let g = groups.get(gk);
      if (!g) groups.set(gk, g = { svc, op, n: 0, slow: 0, failed: 0, max: 0, sum: 0, bands: Array(BANDS).fill(0), people: new Set() });
      g.n += c[0]; g.slow += c[1]; g.failed += c[2]; g.max = Math.max(g.max, c[3]); g.sum += c[4]; if (who) g.people.add(who);
      for (let b = 0; b < BANDS; b++) g.bands[b] += c[5 + b];
    }
  }
  const usual = (g) => { let seen = 0; for (let i = 0; i < g.bands.length; i++) { seen += g.bands[i]; if (seen * 2 >= g.n) return i < LIMITS.length ? LIMITS[i] : g.max; } return g.max; };
  return [...groups.values()].map(g => ({ svc: g.svc, op: g.op, n: g.n, usualUnder: usual(g), average: Math.round(g.sum / g.n), slow: g.slow, failed: g.failed, max: g.max, people: g.people.size, bands: g.bands }))
    .sort((a, b) => b.slow - a.slow || b.max - a.max);
}

/** As lib/log.js refusedList(): refusals over the last `days` days by person and what was asked, the most first. */
export async function refusedList(n = 30, now = Date.now()) {
  const groups = new Map();
  for (const S of await days(n, now)) {
    for (const [k, c] of Object.entries(S.r)) {
      const i = k.indexOf('|'), who = k.slice(0, i), op = k.slice(i + 1);
      const g = groups.get(k) || { who, op, code: c[1] || '', n: 0, last: 0 };
      g.n += c[0]; g.last = Math.max(g.last, c[2]); groups.set(k, g);
    }
  }
  return [...groups.values()].sort((a, b) => b.n - a.n);
}

/** A date in a time zone (the owner's browser's, `tz`; the server's own when none or unknown): 'YYYY-MM-DD'. */
export function dayKey(tz) {
  let f;
  try { f = new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }); f.format(0); }
  catch { f = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }); }
  const key = (at) => f.format(at);
  return key;
}
/** The last `n` dates in that zone, today's last. */
export function dayList(n, key, now = Date.now()) { const today = key(now); return Array.from({ length: n }, (_, i) => addDays(today, i - (n - 1))); }

/** Day by day over the last `days` days, in the owner's time zone: problems (by service and by build), requests (how
 *  many, how many 3 s or more, how many failed), the middle time of a video's first picture and of a service opening
 *  with its browser starting, and whether that day's log was full. */
export async function daily(n = 30, { tz } = {}, now = Date.now()) {
  const key = dayKey(tz), list = dayList(n, key, now), at = new Map(list.map((d, i) => [d, i]));
  // (a day in the owner's zone touches two UTC files: one more is read so its first hours are there)
  const files = await days(n + 1, now);
  const out = { days: list, fails: list.map(() => ({})), builds: list.map(() => ({})), n: list.map(() => 0), slow: list.map(() => 0), failed: list.map(() => 0), first: list.map(() => []), cold: list.map(() => []), full: list.map(() => false) };
  const hourDay = (S) => Array.from({ length: 24 }, (_, h) => at.get(key(S.t0 + h * 36e5)));
  for (const S of files) {
    const hd = hourDay(S);
    if (S.full) for (const i of new Set(hd)) if (i != null) out.full[i] = true;
    S.qh.forEach((c, h) => { const i = hd[h]; if (i == null) return; out.n[i] += c[0]; out.slow[i] += c[1]; out.failed[i] += c[2]; });
    for (const [k, a] of Object.entries(S.p)) {
      const j = k.indexOf('|'), svc = k.slice(0, j) || 'server', build = k.slice(j + 1);
      a.forEach((c, h) => { const i = hd[h]; if (i == null || !c) return; out.fails[i][svc] = (out.fails[i][svc] || 0) + c; if (build) out.builds[i][build] = (out.builds[i][build] || 0) + c; });
    }
    for (const [k, g] of Object.entries(S.t)) {
      const [, op, start] = k.split('|'), into = FIRST.test(op) ? out.first : op === 'open' && start === 'cold' ? out.cold : null;
      if (into) g.ms.forEach((ms, x) => { const i = hd[g.h[x]]; if (i != null) into[i].push(ms); });
    }
  }
  const mid = (a) => a.length ? q(a, 0.5) : null;
  return { ...out, first: out.first.map(mid), cold: out.cold.map(mid), firstRaw: out.first, coldRaw: out.cold };
}

/** For each build's stretch ({build, from, to}: ms), from what is kept (62 days): the problems recorded on that build and
 *  a video's first picture, usually; `known`, whether any kept day reaches into it. To the hour. */
export async function windows(list, now = Date.now()) {
  const files = await days(KEEP_DAYS, now);
  return list.map(w => {
    let fails = 0, known = false;
    const first = [], inside = (t) => t + 36e5 > w.from && t < w.to;
    for (const S of files) {
      if (S.t0 + 864e5 <= w.from || S.t0 >= w.to || !S.name) continue;
      known = true;
      for (const [k, a] of Object.entries(S.p)) { if (k.slice(k.indexOf('|') + 1) !== w.build) continue; a.forEach((c, h) => { if (c && inside(S.t0 + h * 36e5)) fails += c; }); }
      for (const [k, g] of Object.entries(S.t)) { if (!FIRST.test(k.split('|')[1])) continue; g.h.forEach((h, x) => { if (inside(S.t0 + h * 36e5)) first.push(g.ms[x]); }); }
    }
    return { fails, known, first: first.length ? q(first, 0.5) : null };
  });
}
/** What counts as a video's first picture: a service's first picture (not music's first sound) or a video from a source starting. */
export const FIRST = /first picture|^video start$/;

/** Requests over 3 s as a share, over the `days` days and over the same number of days before them (null where fewer
 *  than half of those days were kept). */
export async function slowShare(n = 30, now = Date.now()) {
  const sum = (list) => list.reduce((a, S) => { for (const c of Object.values(S.q)) { a.n += c[0]; a.slow += c[1]; } return a; }, { n: 0, slow: 0 });
  const these = sum(await days(n, now)), today = utcDate(now), before = between(addDays(today, -(2 * n - 1)), addDays(today, -n));
  const prev = before.length * 2 >= n ? sum(before) : null;
  return { n: these.n, slow: these.slow, share: these.n ? these.slow / these.n : 0, before: prev && prev.n ? prev.slow / prev.n : null };
}

/** For tests: what has been read from the log files, summed up and loaded; and forgetting all of it (a restart). */
export const _stats = () => ({ ...counters, done: done.size, live: live.size });
export function _reset() { done.clear(); live.clear(); busy = null; counters.bytes = 0; counters.rolled = 0; counters.loaded = 0; }
export const _ensure = (now) => ensure({}, now);
