// Problems as tickets. lib/log.js records each failure under the reference the person was shown; this groups them:
// one ticket is one thing that goes wrong (the same service, the same thing asked, the same failure), however many
// times and for however many people. A ticket has a number (#1001 on), a state the owner sets (open, fixed, ignored),
// when and on which build it was first seen, and each time it happened with its reference.
//
// A ticket marked fixed opens again by itself the next time it happens ("came back"): fixed means "I believe this is
// dealt with", and the server says so if it isn't. An ignored one stays ignored and goes on being counted.
//
// Kept in <config>/tickets.json (the newest 500 tickets, the last 50 times of each). People are kept as lib/log.js
// keeps them: 'owner' or 'friend:<id>', never a name.
import fs from 'node:fs';
import path from 'node:path';
import { settings } from './config.js';
import * as log from './log.js';

const MAX = 500, TIMES = 50, STATES = ['open', 'fixed', 'ignored'];
const file = () => path.join(settings.configDir, 'tickets.json');
let data = null, timer = null;

function load() {
  if (data) return data;
  try { data = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { data = null; }
  if (!data || !Array.isArray(data.list)) data = { next: 1001, list: [] };
  return data;
}
function save() {
  clearTimeout(timer);
  timer = setTimeout(flush, 2000);
  if (timer.unref) timer.unref();
}
/** Written out now (the server is stopping). */
export function flush() {
  clearTimeout(timer); timer = null;
  if (!data) return;
  try { const tmp = `${file()}.tmp`; fs.writeFileSync(tmp, JSON.stringify(data)); fs.renameSync(tmp, file()); } catch {}
}

// What makes two failures the same problem: the service, what was asked (ids out), the code, and what was said with its
// numbers taken out ("answered 504 after 30 s" and "answered 504 after 31 s" are one).
const flat = (s) => String(s || '').replace(/[0-9]+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 140);
const sigOf = (r) => [r.svc || '', flat(r.op), r.code || '', flat(r.error)].join('|');

/** A failure was recorded (lib/log.js calls this for every problem): its ticket is found or made. Returns the ticket's number. */
export function note(rec) {
  if (!rec || !rec.error) return 0;
  const d = load(), sig = sigOf(rec);
  let t = d.list.find(x => x.sig === sig);
  if (!t) {
    t = { n: d.next++, sig, svc: rec.svc || '', op: rec.op || '', title: String(rec.error).slice(0, 200), code: rec.code || '', status: rec.status || 0,
      state: 'open', first: rec.at, last: rec.at, count: 0, firstBuild: rec.build || '', builds: [], people: [], times: [], notes: '' };
    d.list.push(t);
    if (d.list.length > MAX) d.list.splice(0, d.list.length - MAX);
  }
  t.count++; t.last = rec.at;
  if (rec.build && !t.builds.includes(rec.build)) t.builds = [...t.builds, rec.build].slice(-12);
  if (rec.who && !t.people.includes(rec.who)) t.people = [...t.people, rec.who].slice(-40);
  t.times.unshift({ at: rec.at, ref: rec.ref || '', who: rec.who || '', car: rec.car || '', build: rec.build || '', detail: rec.detail || '' });
  if (t.times.length > TIMES) t.times.length = TIMES;
  if (t.state === 'fixed') { t.state = 'open'; t.back = true; t.reopened = rec.at; } // (it was thought dealt with, and it has happened again)
  save();
  return t.n;
}

const brief = (t) => ({ n: t.n, svc: t.svc, op: t.op, title: t.title, code: t.code, state: t.state, back: !!t.back, first: t.first, last: t.last, count: t.count, people: t.people.length, firstBuild: t.firstBuild });
/** Tickets, the latest to happen first; {state} narrows. */
export function list({ state } = {}) {
  return load().list.filter(t => !state || t.state === state).sort((a, b) => b.last - a.last || b.n - a.n).map(brief);
}
/** Every ticket as kept (lib/admin.js reads them whole). */
export const raw = () => load().list;
/** How many are in each state: what the front page says. */
export function counts() { const c = { open: 0, fixed: 0, ignored: 0 }; for (const t of load().list) c[t.state] = (c[t.state] || 0) + 1; return c; }
/** One ticket whole, with what else was recorded for the same person around its latest time. */
export function get(n) {
  const t = load().list.find(x => x.n === Number(n));
  if (!t) return null;
  const at = t.times[0] || {};
  return { ...t, around: at.at ? log.around(at.who, at.at) : [] };
}
/** The owner's own part of a ticket: its state and their notes. */
export function set(n, { state, notes } = {}) {
  const t = load().list.find(x => x.n === Number(n));
  if (!t) return null;
  if (state !== undefined) { if (!STATES.includes(state)) throw Object.assign(new Error('Unknown state'), { status: 400 }); t.state = state; if (state !== 'open') t.back = false; t.stateAt = Date.now(); }
  if (notes !== undefined) t.notes = String(notes).slice(0, 4000);
  save();
  return get(n);
}
/** Everything about a ticket in one block of text to pass on (to whoever is helping, or into an issue): no names, no
 *  addresses, no ids of people. The friends in it are "a friend" and "another friend". */
export function bundle(n, extra = {}) {
  const t = get(n);
  if (!t) return null;
  const names = new Map();
  const person = (w) => { if (!w) return 'someone'; if (w === 'owner') return 'the owner'; if (!names.has(w)) names.set(w, names.size ? `friend ${names.size + 1}` : 'a friend'); return names.get(w); };
  const when = (at) => new Date(at).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const lines = [
    `TesFlix problem #${t.n}: ${t.title}`,
    `Service: ${t.svc || '-'}   Asked: ${t.op || '-'}   Code: ${t.code || '-'}   Status: ${t.status || '-'}`,
    `State: ${t.state}${t.back ? ' (came back after being marked fixed)' : ''}   Happened ${t.count} time${t.count === 1 ? '' : 's'}, ${t.people.length} ${t.people.length === 1 ? 'person' : 'people'}`,
    `First seen: ${when(t.first)} on build ${t.firstBuild || '?'}   Last: ${when(t.last)}   Builds: ${t.builds.join(', ') || '?'}`,
    ...(extra.lines || []),
    '',
    'Each time (latest first):',
    ...t.times.slice(0, 10).map(x => `  ${when(x.at)}  ref ${x.ref || '-'}  ${person(x.who)}  screen ${log.screenId(x.car) || '-'}  build ${x.build || '?'}${x.detail ? `  ${log.clean(x.detail)}` : ''}`),
    '',
    'Around the latest time, for the same person:',
    ...t.around.map(r => `  ${when(r.at)}  ${r.kind}  ${[r.svc, r.op].filter(Boolean).join(': ')}${r.ms != null ? `  ${r.ms} ms` : ''}${r.steps ? `  [${r.steps.join(', ')}]` : ''}${r.error ? `  ${r.error}` : ''}${r.text ? `  ${r.text}` : ''}${r.ref ? `  ref ${r.ref}` : ''}`),
    ...(t.notes ? ['', 'Owner’s notes:', t.notes] : []),
  ];
  return lines.join('\n');
}
