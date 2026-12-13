// The server's own record of what went wrong and how long things took, kept so it can be looked up.
//
// When something fails for a person they are shown a short reference (K7Q-3FM); the same reference is on the
// record here, with what was being done, for whom (owner or a friend's id: never a name or an address), from
// which service, what the other side answered and how long it took. Settings → Diagnostics looks a reference
// up; GET /api/diag/log gives the records.
//
//   log.ref()                         a new reference
//   log.problem({ref, svc, op, …})    something failed (server.js does this for every route that fails)
//   log.note({svc, op, …})            something worth knowing that isn't a failure
//   const t = log.timer(svc, op, {…}) a slow thing, step by step:  t.step('browser up') … t.end() / t.fail(err)
//
// Records are kept in memory (the last 2,000) and in a file a day under <config>/logs (30 days of them, 5 MB a
// day at most), so a restart doesn't lose what led up to it. The admin page reads them summed up a day at a time
// (lib/rollup.js), not file by file. Nothing here can hold a link's path or query (they
// carry tokens and passwords): every string is cut to the host by `clean`.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { settings } from './config.js';
import * as who from './who.js';

const KEEP = 2000, DAYS = 30, TEXT = 600;
export const DAY_BYTES = 5 * 1024 * 1024;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // (no 0/O, 1/I: it is read aloud and typed by hand)
const ring = [];
let day = '', out = '', written = 0;
const perMinute = new Map(); // who -> [minute, count]: nobody can fill the log (a friend's page can make requests fail at will)
const PER_MINUTE = 240;

export const clean = (s) => String(s == null ? '' : s).replace(/(https?:\/\/)[^\/\s@]*@/g, '$1').replace(/(https?:\/\/[^\/\s'"|]+)\/[^\s'"|]*/g, '$1/…').slice(0, TEXT);
/** A reference to show a person: six characters, in two threes. */
export function ref() { const b = crypto.randomBytes(6); let s = ''; for (let i = 0; i < 6; i++) s += ALPHA[b[i] % ALPHA.length]; return `${s.slice(0, 3)}-${s.slice(3)}`; }

const dir = () => path.join(settings.configDir, 'logs');
function file() {
  const today = new Date().toISOString().slice(0, 10);
  if (today === day) return out;
  day = today; written = 0; out = '';
  try {
    fs.mkdirSync(dir(), { recursive: true });
    const name = path.join(dir(), `tesflix-${today}.jsonl`);
    try { written = fs.statSync(name).size; } catch {}
    out = name;
    const old = fs.readdirSync(dir()).filter(f => /^tes(cast|flix)-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort((a, b) => a.slice(8).localeCompare(b.slice(8))); // (by day: a tescast- log from an older version run since is no older than a tesflix- one)
    for (const f of old.slice(0, Math.max(0, old.length - DAYS))) { try { fs.unlinkSync(path.join(dir(), f)); } catch {} }
  } catch { out = ''; }
  return out;
}

// Who it was for, from the request in hand: the role and the account's id. Not a name.
const person = () => { try { const c = who.ctx(); return c.role === 'friend' ? `friend:${c.uid}` : 'owner'; } catch { return ''; } };

function add(kind, fields) {
  const rec = { at: Date.now(), kind };
  for (const [k, v] of Object.entries(fields || {})) {
    if (v === undefined || v === null || v === '' || k === 'at' || k === 'kind') continue; // (when and what kind are this record's own)
    rec[k] = typeof v === 'string' ? clean(v) : typeof v === 'number' || typeof v === 'boolean' ? v : Array.isArray(v) ? v.slice(0, 40) : clean(JSON.stringify(v));
  }
  if (!rec.who) rec.who = person();
  const minute = Math.floor(rec.at / 60000), seen = perMinute.get(rec.who);
  if (seen && seen[0] === minute) { if (++seen[1] > PER_MINUTE) return rec; } else perMinute.set(rec.who, [minute, 1]);
  if (perMinute.size > 500) perMinute.clear();
  if (kind !== 'stat' && !(kind === 'refused' && rec.n)) { ring.push(rec); if (ring.length > KEEP) ring.shift(); } // (the counts go to the file only: they would push everything else out of memory)
  try {
    const line = JSON.stringify(rec) + '\n';
    const o = file();
    if (o && written + line.length <= DAY_BYTES) { fs.appendFileSync(o, line); written += line.length; } // (at once: a line just before a stop is the one wanted)
  } catch {}
  return rec;
}

// Every problem carries the build it happened on, and is handed on (to lib/tickets.js, which groups them): set by server.js.
let build = '', onProblem = () => {};
export const setBuild = (b) => { build = String(b || ''); };
export const setOnProblem = (fn) => { onProblem = fn; };
export function problem(fields) {
  const rec = add('problem', { build, ...fields });
  try { const n = onProblem(rec); if (n) rec.ticket = n; } catch {}
  return rec;
}
// A refusal: the server told a person's page "not for you" (a friend asking for what is the owner's, a phone asking for
// what only the vehicle may). Most are right. One that a page of ours makes by itself is a bug of ours: a friend's
// vehicle had no Now Playing artwork for weeks because the call that makes it was refused, and nothing said so. Each
// kind is recorded the first time it happens for a person, then counted, and the counts written out with the others.
let refusals = new Map();
const refusedOnce = new Set();
/** A screen's short id, as people see it (Settings → People, the admin page, what is passed on): made from the id its
 *  browser keeps, which is never shown itself. */
export const screenId = (car) => car ? crypto.createHash('sha256').update(String(car).slice(0, 12)).digest('hex').slice(0, 6).toUpperCase() : '';
export function refused({ who: w, op, code, car }) {
  const k = `${w || ''}|${op}`;
  if (!refusedOnce.has(k)) { if (refusedOnce.size > 5000) refusedOnce.clear(); refusedOnce.add(k); add('refused', { who: w, op, code, car, first: true }); }
  const c = refusals.get(k); if (c) c.n++; else refusals.set(k, { who: w || '', op, code: code || '', n: 1 });
}
/** What was recorded for one person within a minute and a half either side of a moment: what led up to a failure, and what followed. */
export function around(w, at, span = 90000) { return ring.filter(r => r.who === w && Math.abs(r.at - at) <= span && typeof r.at === 'number').slice(-40); }
/** Refusals over the last `days`, by person and by what was asked, the most refused first. */
export function refusedList(days = 30) {
  const since = Date.now() - Math.max(1, Math.min(DAYS, days)) * 864e5, groups = new Map();
  const take = (r) => { if (!r || !r.op) return; const k = `${r.who}|${r.op}`; const g = groups.get(k) || { who: r.who || '', op: r.op, code: r.code || '', n: 0, last: 0 }; g.n += r.n || 0; g.last = Math.max(g.last, r.at || Date.now()); groups.set(k, g); };
  try {
    for (const f of fs.readdirSync(dir()).filter(x => /^tes(cast|flix)-[0-9]{4}-[0-9]{2}-[0-9]{2}[.]jsonl$/.test(x) && Date.parse(x.slice(8, 18)) >= since - 864e5).sort()) {
      for (const line of fs.readFileSync(path.join(dir(), f), 'utf8').split(String.fromCharCode(10))) { if (line.includes('"kind":"refused"') && line.includes('"n":')) { try { const r = JSON.parse(line); if (r.at >= since) take(r); } catch {} } }
    }
  } catch {}
  refusals.forEach(take);
  return [...groups.values()].sort((a, b) => b.n - a.n);
}
export const note = (fields) => add('note', fields);
/** Something failed outside a route's own answer (a stream, a socket): recorded, and the reference to show comes back. */
export function fail(fields) { const r = ref(); problem({ ref: r, ...fields }); return r; }
/** `said`, with its reference after it, as the pages show a failed request's. */
export const withRef = (said, fields) => `${said} (ref ${fail({ error: said, ...fields })})`;

/** Time a slow thing step by step. One record when it ends: {svc, op, ms, steps: ['browser up 1200', …]}. */
export function timer(svc, op, fields = {}) {
  // (A read made ahead of the person by lib/warm.js is a start of its own on the Speed page: the person's opens stay theirs.)
  if (svc !== 'warm' && who.store().warming) fields = { ...fields, start: 'warm-up' };
  const t0 = Date.now(), steps = [];
  let last = t0, over = false;
  const done = (kind, extra) => { if (over) return null; over = true; const rec = { svc, op, ...fields, ...extra, ms: Date.now() - t0, steps }; return kind === 'problem' ? problem(rec) : add(kind, rec); };
  return {
    step(name) { const now = Date.now(); steps.push(`${name} ${now - last}`); last = now; },
    end(extra) { return done('time', extra); },
    fail(err, extra) { return done('problem', { error: err && err.message, code: err && err.code, status: err && err.status, ...extra }); },
  };
}

/** Records, newest first. {ref} finds one reference (in memory, then in the kept files); {kind}, {svc} and {n} narrow the rest. */
export function read({ ref: want, kind, svc, n = 200 } = {}) {
  const match = (r) => (!want || r.ref === want) && (!kind || r.kind === kind) && (!svc || r.svc === svc);
  let hit = ring.filter(match);
  if (want && !hit.length) {
    try {
      for (const f of fs.readdirSync(dir()).filter(x => x.endsWith('.jsonl')).sort().reverse()) {
        for (const line of fs.readFileSync(path.join(dir(), f), 'utf8').split('\n')) {
          if (!line.includes(want)) continue;
          try { const r = JSON.parse(line); if (match(r)) hit.push(r); } catch {}
        }
        if (hit.length) break;
      }
    } catch {}
  }
  return hit.slice(-Math.max(1, Math.min(1000, n))).reverse();
}
/** What was timed over the last `days`, for telling a cold start from a warm one: one line for each thing and each way it
 *  started, with how many times, the middle time, the time nine in ten came in under, the slowest, and each step's middle time. */
export function summary(days = 30) {
  const since = Date.now() - Math.max(1, Math.min(DAYS, days)) * 864e5, groups = new Map();
  const take = (r) => {
    if (!r || r.kind !== 'time' || r.slow || !(r.at >= since) || !(r.ms >= 0)) return; // (a slow request kept by itself is counted with the requests)
    const k = `${r.svc}|${r.op}|${r.start || ''}`;
    let g = groups.get(k);
    if (!g) groups.set(k, g = { svc: r.svc, op: r.op, start: r.start || '', ms: [], steps: new Map(), last: 0 });
    g.ms.push(r.ms); g.last = Math.max(g.last, r.at);
    for (const s of r.steps || []) { const m = /^(.*) (\d+)$/.exec(String(s)); if (m) { if (!g.steps.has(m[1])) g.steps.set(m[1], []); g.steps.get(m[1]).push(Number(m[2])); } }
  };
  let files = [];
  try { files = fs.readdirSync(dir()).filter(f => /^tes(cast|flix)-[0-9]{4}-[0-9]{2}-[0-9]{2}[.]jsonl$/.test(f) && Date.parse(f.slice(8, 18)) >= since - 864e5).sort(); } catch {}
  let read = false;
  for (const f of files) { try { for (const line of fs.readFileSync(path.join(dir(), f), 'utf8').split('\n')) { if (line.includes('"kind":"time"')) { try { take(JSON.parse(line)); } catch {} } } read = true; } catch {} }
  if (!read) ring.forEach(take); // (nothing could be read from the folder: what is in memory)
  const at = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
  return [...groups.values()].map(g => ({ svc: g.svc, op: g.op, start: g.start, times: g.ms.length, typical: at(g.ms, 0.5), most: at(g.ms, 0.9), slowest: Math.max(...g.ms), last: g.last,
    steps: [...g.steps].map(([name, a]) => ({ name, typical: at(a, 0.5) })) })).sort((a, b) => `${a.svc}${a.op}${a.start}`.localeCompare(`${b.svc}${b.op}${b.start}`));
}
/** The 'time' records in the kept files since `since` (ms), a file at a time without holding the server up: what an older
 *  session's wait to start is found in, once (lib/sessions.js fillWaits). */
export async function timesSince(since) {
  const out = [];
  let files = [];
  try { files = (await fs.promises.readdir(dir())).filter(f => /^tes(cast|flix)-[0-9]{4}-[0-9]{2}-[0-9]{2}[.]jsonl$/.test(f) && Date.parse(f.slice(8, 18)) >= since - 864e5).sort(); } catch {}
  for (const f of files) {
    let text = '';
    try { text = await fs.promises.readFile(path.join(dir(), f), 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) { if (line.includes('"kind":"time"')) { try { const r = JSON.parse(line); if (r.at >= since) out.push(r); } catch {} } }
  }
  return out;
}
// Every request the server answers, counted: how long until it began to answer, by service and by what was asked, for
// each person. So every service is watched, a new one included, without a line of its own. Kept as counts (how many, how
// many slow, how many failed, the longest, and how many fell in each band of time), written out every ten minutes as a
// 'stat' record; one that took three seconds or more is also kept by itself, with whose it was.
const BANDS = [200, 500, 1000, 2000, 5000, 10000]; // ms: under each, and one more for anything over
const SLOW = 3000;
let counts = new Map();
export function took({ svc, op, who: w, car, ms, status }) {
  if (!(ms >= 0) || !op) return;
  const k = `${w || ''}|${svc || ''}|${op}`;
  let c = counts.get(k);
  if (!c) { if (counts.size > 4000) flush(); counts.set(k, c = { who: w || '', svc: svc || '', op, n: 0, slow: 0, failed: 0, max: 0, sum: 0, bands: BANDS.map(() => 0).concat(0) }); }
  c.n++; c.sum += ms; if (ms > c.max) c.max = ms; if (ms >= SLOW) c.slow++; if (status >= 500) c.failed++;
  let i = BANDS.findIndex(b => ms < b); if (i < 0) i = BANDS.length; c.bands[i]++;
  if (ms >= SLOW) add('time', { svc, op, who: w, car, ms, status, slow: true });
}
/** What has been counted since the last time goes into the record (every ten minutes, and as the server stops). */
export function flush() {
  const was = counts; counts = new Map();
  for (const c of was.values()) add('stat', { svc: c.svc, op: c.op, who: c.who, n: c.n, slow: c.slow, failed: c.failed, max: c.max, sum: c.sum, bands: c.bands });
  const ref = refusals; refusals = new Map();
  for (const c of ref.values()) add('refused', { who: c.who, op: c.op, code: c.code, n: c.n });
}
setInterval(flush, 10 * 60e3).unref();
/** The requests and refusals counted since the last write (lib/rollup.js adds them to today's). */
export const pending = () => ({ counts: [...counts.values()].map(c => ({ ...c, bands: [...c.bands] })), refusals: [...refusals.values()].map(c => ({ ...c })) });
/** The requests counted over the last `days` (and not yet written out), summed by service and by what was asked; {who} narrows to one person. */
export function requests(days = 30, { who: only } = {}) {
  const since = Date.now() - Math.max(1, Math.min(DAYS, days)) * 864e5, groups = new Map();
  const take = (r) => {
    if (!r || !r.op || !(r.n > 0) || (only && r.who !== only)) return;
    const k = `${r.svc}|${r.op}`;
    let g = groups.get(k);
    if (!g) groups.set(k, g = { svc: r.svc, op: r.op, n: 0, slow: 0, failed: 0, max: 0, sum: 0, bands: BANDS.map(() => 0).concat(0), people: new Set() });
    g.n += r.n; g.slow += r.slow || 0; g.failed += r.failed || 0; g.max = Math.max(g.max, r.max || 0); g.sum += r.sum || 0; if (r.who) g.people.add(r.who);
    (r.bands || []).forEach((v, i) => { if (i < g.bands.length) g.bands[i] += Number(v) || 0; });
  };
  try {
    for (const f of fs.readdirSync(dir()).filter(x => /^tes(cast|flix)-[0-9]{4}-[0-9]{2}-[0-9]{2}[.]jsonl$/.test(x) && Date.parse(x.slice(8, 18)) >= since - 864e5).sort()) {
      for (const line of fs.readFileSync(path.join(dir(), f), 'utf8').split('\n')) { if (line.includes('"kind":"stat"')) { try { const r = JSON.parse(line); if (r.at >= since) take(r); } catch {} } }
    }
  } catch {}
  counts.forEach(take);
  // The usual time is the top of the band the middle one fell in ("under 500 ms").
  const usual = (g) => { let seen = 0; for (let i = 0; i < g.bands.length; i++) { seen += g.bands[i]; if (seen * 2 >= g.n) return i < BANDS.length ? BANDS[i] : g.max; } return g.max; };
  return [...groups.values()].map(g => ({ svc: g.svc, op: g.op, n: g.n, usualUnder: usual(g), average: Math.round(g.sum / g.n), slow: g.slow, failed: g.failed, max: g.max, people: g.people.size }))
    .sort((a, b) => b.slow - a.slow || b.max - a.max);
}
export const isRef = (s) => /^[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(String(s || ''));
