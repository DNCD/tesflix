// The log summed up a day at a time (lib/rollup.js): the same answers as reading every file, each finished day read once,
// a restart reading the kept summaries, today read as it grows, a broken line skipped.
// Usage: node test/rollup-test.mjs   (part of npm test)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-rollup-'));
process.env.CONFIG_DIR = dir;
const config = await import('../lib/config.js');
config.load();
const log = await import('../lib/log.js');
const rollup = await import('../lib/rollup.js');
let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };

// Five finished days and today, each a file as lib/log.js writes them (by the UTC date).
const now = Date.now(), today = new Date(now).toISOString().slice(0, 10), t0 = (k) => Date.parse(`${today}T00:00:00Z`) - k * 864e5;
const logs = path.join(dir, 'logs'); fs.mkdirSync(logs);
const file = (k) => path.join(logs, `tesflix-${new Date(t0(k)).toISOString().slice(0, 10)}.jsonl`);
const lines = (recs) => recs.map(r => JSON.stringify(r) + '\n').join('');
const dayRecs = (k) => {
  const at = (h) => t0(k) + h * 36e5, out = [{ at: at(1), kind: 'note', svc: 'server', op: 'started', who: 'owner' }];
  for (let i = 0; i < 6; i++) out.push({ at: at(2 + i), kind: 'time', svc: 'netflix', op: 'open', start: i % 2 ? 'warm' : 'cold', ms: 1000 + k * 100 + i * 37, who: 'owner', steps: [`browser up ${400 + i}`, `page ${300 + k}`] });
  out.push({ at: at(9), kind: 'time', svc: 'plex', op: 'video start', ms: 300 + k * 10, who: 'friend:7' });
  out.push({ at: at(9), kind: 'time', svc: 'netflix', op: 'GET /netflix/home', ms: 4000, slow: true, who: 'owner' }); // (a slow request kept alone: not a timing)
  out.push({ at: at(10), kind: 'stat', svc: 'netflix', op: 'GET /netflix/home', who: 'owner', n: 10 + k, slow: k % 2, failed: k === 3 ? 1 : 0, max: 3000 + k, sum: 5000, bands: [5, 2, 1, 1, k % 2, 0, 1] });
  out.push({ at: at(11), kind: 'stat', svc: 'plex', op: 'GET /src/:source/subs/:id/:id', who: 'friend:7', n: 4, slow: 0, failed: 0, max: 900, sum: 1200, bands: [1, 2, 1, 0, 0, 0, 0] });
  out.push({ at: at(12), kind: 'refused', who: 'friend:7', op: 'GET /settings', code: 'FRIEND_DENIED', first: true });
  out.push({ at: at(12), kind: 'refused', who: 'friend:7', op: 'GET /settings', code: 'FRIEND_DENIED', n: k + 1 });
  out.push({ at: at(13), kind: 'problem', svc: 'netflix', op: 'open', error: 'answered 502', who: 'owner', build: k > 2 ? 'aaa1111' : 'bbb2222' });
  return out;
};
for (let k = 5; k >= 1; k--) fs.writeFileSync(file(k), lines(dayRecs(k)));
// Day 3 has a broken line in it (a write cut short).
fs.appendFileSync(file(3), '{"at":1,"kind":"time","svc":"net\n');
// Today: one whole record so far.
const todayRec = { at: Math.min(now, t0(0) + 1000), kind: 'time', svc: 'plex', op: 'video start', ms: 777, who: 'owner' };
fs.writeFileSync(file(0), lines([todayRec]));

const strip = (l) => l.map(({ week, bands, ...x }) => x);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 1. The same answers as reading each file whole (lib/log.js).
const sum = await rollup.summary(30, now), req = await rollup.requests(30, {}, now), ref = await rollup.refusedList(30, now);
ok(same(strip(sum), log.summary(30)), `timings: the same as a direct read (${sum.length} groups)`);
ok(same(strip(req), log.requests(30)), `requests: the same as a direct read (${req.length} groups)`);
ok(same(strip(await rollup.requests(30, { who: 'friend:7' }, now)), log.requests(30, { who: 'friend:7' })), 'one person’s requests: the same');
ok(same(ref, log.refusedList(30)) && ref[0].n === 2 + 3 + 4 + 5 + 6, `refusals: the same, counted once each (${ref[0] && ref[0].n})`);
const cold = sum.find(g => g.svc === 'netflix' && g.start === 'cold');
ok(cold && cold.times === 15 && cold.week && cold.week.n === 15 && cold.steps.some(s => s.name === 'browser up'), 'a timing has its count, this week’s middle time and its steps');
ok(!sum.some(g => g.op === 'GET /netflix/home'), 'a slow request kept alone is not counted as a timing');
const nf = req.find(r => r.op === 'GET /netflix/home');
ok(nf && same(nf.bands, [25, 10, 5, 5, 3, 0, 5]) && nf.people === 1, `a request's bands are summed (${nf && nf.bands})`);

// 2. Each finished day read once and kept; the next view reads nothing old.
let st = rollup._stats();
ok(st.rolled === 5 && st.done === 5 && fs.readdirSync(path.join(dir, 'stats')).length === 5, `five finished days summed up and kept (${JSON.stringify(st)})`);
const kept3 = JSON.parse(fs.readFileSync(path.join(dir, 'stats', `${new Date(t0(3)).toISOString().slice(0, 10)}.json`), 'utf8'));
ok(kept3.bad === 1 && kept3.lines === dayRecs(3).length + 1, `a broken line is skipped and counted as such (${kept3.bad} of ${kept3.lines})`);
const before = st.bytes;
await rollup.summary(30, now); await rollup.requests(30, {}, now); await rollup.refusedList(30, now); await rollup.daily(30, {}, now);
st = rollup._stats();
ok(st.bytes === before && st.rolled === 5, `views after the first read no log again (${st.bytes - before} bytes)`);
// A finished day's file changed underneath (it never is): the kept summary is what is read.
fs.writeFileSync(file(4), 'garbage\n'.repeat(1000));
ok(same(strip(await rollup.summary(30, now)), strip(sum)), 'an old day is never read again: its summary answers');

// 3. Today as it grows: a line still being written waits; only what is new is read.
const half = JSON.stringify({ at: Math.min(now, t0(0) + 2000), kind: 'time', svc: 'plex', op: 'video start', ms: 555, who: 'owner' });
fs.appendFileSync(file(0), half.slice(0, 30));
const mid = await rollup.summary(30, now);
ok(mid.find(g => g.svc === 'plex' && g.op === 'video start').times === 6, 'a line without its end yet is not counted');
const b0 = rollup._stats().bytes;
fs.appendFileSync(file(0), half.slice(30) + '\n');
const end = await rollup.summary(30, now), b1 = rollup._stats().bytes;
ok(end.find(g => g.svc === 'plex' && g.op === 'video start').times === 7, 'once it is whole, it is');
ok(b1 - b0 === Buffer.byteLength(half) + 1, `only the line that was unfinished is read, from its start (${b1 - b0} bytes)`);

// Requests and refusals counted since the last write are in today's figures.
log.took({ svc: 'plex', op: 'GET /src/:source/subs/:id/:id', who: 'friend:7', ms: 4200, status: 200 });
const withPending = (await rollup.requests(30, {}, now)).find(r => r.svc === 'plex');
ok(withPending.n === 21 && withPending.slow === 1, `requests not yet written out are counted (${withPending.n}, ${withPending.slow} slow)`);

// 4. A restart: the kept summaries are read, the finished days' logs are not; today's file is read again, once.
const after = await rollup.summary(30, now);
rollup._reset();
const again = await rollup.summary(30, now);
st = rollup._stats();
ok(same(again, after), 'after a restart the answers are the same');
ok(st.loaded === 5 && st.rolled === 0 && st.bytes === fs.statSync(file(0)).size, `…from the kept summaries, reading only today's log (${JSON.stringify(st)})`);

// 5. Day by day, in a time zone: problems by service and by build; the build windows.
const d = await rollup.daily(7, { tz: 'UTC' }, now);
ok(d.days.length === 7 && d.days[6] === today && same(d.fails.slice(1, 6).map(x => x.netflix || 0), [1, 1, 1, 1, 1]) && d.fails[6].netflix === undefined, `failures a day, today last (${d.days[0]}…${d.days[6]})`);
ok(d.builds[2].aaa1111 === 1 && d.builds[5].bbb2222 === 1 && d.slow.slice(1, 6).join() === '1,0,1,0,1', 'by build, and requests over 3 s a day');
ok(d.first[1] === 350 && d.cold[5] != null, `a video's first picture and a cold opening, the middle time each day (${d.first[1]})`);
const w = await rollup.windows([{ build: 'aaa1111', from: t0(5), to: t0(2) }, { build: 'bbb2222', from: t0(2), to: now }, { build: 'old', from: t0(60), to: t0(59) }], now);
ok(w[0].fails === 3 && w[1].fails === 2 && w[0].known && !w[2].known && w[2].fails === 0, `problems on each build, to the hour (${w.map(x => x.fails)})`);
const ny = await rollup.daily(7, { tz: 'America/New_York' }, now);
ok(ny.days.length === 7 && ny.fails.reduce((n, x) => n + (x.netflix || 0), 0) >= 4, 'in another time zone a day takes its own hours');

// Summaries older than 62 days go.
fs.mkdirSync(path.join(dir, 'stats'), { recursive: true });
fs.writeFileSync(path.join(dir, 'stats', '2001-01-01.json'), '{}');
rollup._reset(); await rollup.summary(30, now);
ok(!fs.existsSync(path.join(dir, 'stats', '2001-01-01.json')), 'a summary older than 62 days is removed');

try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
if (failed) { console.error(`rollup: ${failed} failed`); process.exit(1); }
console.log('rollup: all good');
