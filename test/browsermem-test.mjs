// The hidden browsers' memory (lib/browsermem.js): a minute's sample folded into the day's summary, days put together into
// the usual and the high, the file a day kept 30 days, and nothing thrown where there is nothing to read (off Linux).
// Usage: node test/browsermem-test.mjs   (part of npm test)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-bmem-'));
process.env.CONFIG_DIR = dir;
const config = await import('../lib/config.js');
config.load();
const mem = await import('../lib/browsermem.js');
let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };

// ---- A day's summary ----
const S = mem.blank('2026-12-12');
for (let i = 0; i < 20; i++) {
  mem.fold(S, [
    { name: 'netflix', state: 'using', idleMs: 0, mb: 700 + i * 10 },
    { name: 'netflix', state: 'away', idleMs: i < 10 ? 60e3 : 20 * 60e3, mb: i < 10 ? 650 : 500 },
    { name: 'hulu', state: 'idle', idleMs: 5e3, mb: null },
  ], 4600 + i, 16384);
}
ok(S.n === 20 && S.most === 3 && S.limitMb === 16384, 'each minute counted, the most Chromes at once, the container’s limit');
ok(S.b['netflix|using'].n === 20 && S.b['netflix|away'].n === 20 && !S.b['hulu|idle'], 'kept by service and what it was doing; one that couldn’t be read isn’t counted');
ok(S.b['netflix|away'].long.n === 10 && !S.b['netflix|using'].long, 'idle ones unused 10 minutes or more are also counted on their own');
ok(S.cn[3].n === 20 && S.c.n === 20, 'the container’s memory, overall and by how many Chromes ran');
ok(!/owner|friend|uid/.test(JSON.stringify(S)), 'nobody’s name or id is in it');

const T = mem.together([S, null]);
const nf = T.services.find(x => x.svc === 'netflix');
ok(T.days === 1 && T.minutes === 20 && T.most === 3, 'days put together: a day with nothing kept is left out');
ok(nf.states.using.typical === 800 && nf.states.using.high === 875 && nf.states.using.max === 890, `the usual (half under) and the high (19 in 20 under), to 25 MB (${nf.states.using.typical}, ${nf.states.using.high})`);
ok(nf.states.away.typical === 500 && nf.long.typical === 500 && nf.states.starting === null, 'a state never seen is null; the long-idle ones apart');
ok(T.container.typical === 4600 && T.container.max === 4619, `the container’s usual and most (${T.container.typical}, ${T.container.max})`);
const T2 = mem.together([S, S]);
ok(T2.minutes === 40 && T2.services[0].states.using.typical === 800, 'two days together count both');

// ---- Kept a file a day, 30 days ----
const stats = path.join(dir, 'stats');
fs.mkdirSync(stats, { recursive: true });
fs.writeFileSync(path.join(stats, 'browsers-2026-10-01.json'), '{}');
fs.writeFileSync(path.join(stats, '2026-10-01.json'), '{}'); // (lib/rollup.js's own: not ours to remove)
const day1 = Date.parse('2026-12-11T23:58:00Z'), day2 = Date.parse('2026-12-12T00:01:00Z');
const one = { chromes: [{ name: 'disney', state: 'idle', idleMs: 1e3, mb: 600 }], used: 3000, limit: 8192 };
await mem.sample(day1, one);
ok(fs.existsSync(path.join(stats, 'browsers-2026-12-11.json')), 'the first sample writes the day’s file at once');
await mem.sample(day1 + 30e3, one);
await mem.sample(day2, one);
const kept = JSON.parse(fs.readFileSync(path.join(stats, 'browsers-2026-12-11.json'), 'utf8'));
ok(kept.n === 2 && kept.date === '2026-12-11', 'a day ended is written whole');
ok(!fs.existsSync(path.join(stats, 'browsers-2026-10-01.json')) && fs.existsSync(path.join(stats, '2026-10-01.json')), 'one older than 30 days is removed, and only ours');
await mem.flush();
mem._reset(); // (a restart)
await mem.sample(day2 + 60e3, one);
const week = await mem.summary(7, day2 + 61e3);
ok(week.minutes === 4 && week.services[0].svc === 'disney' && week.services[0].states.idle.n === 4, `after a restart the day goes on, and the week reads every day kept (${week.minutes} minutes)`);

// ---- Nothing to read ----
ok(mem.of({ uid: 'owner', name: 'netflix' }) === null, 'a Chrome not read: nothing');
let threw = false;
try { mem.now(); await new Promise(r => setTimeout(r, 100)); } catch { threw = true; }
ok(!threw && (process.platform === 'linux' || mem.now().each.size === 0), 'reading where there is nothing to read throws nothing and answers nothing');

fs.rmSync(dir, { recursive: true, force: true });
if (failed) { console.error(`browsermem: ${failed} failed`); process.exit(1); }
console.log('browsermem: all good');
