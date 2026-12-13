// What the admin's Live view counts (lib/live.js): bytes a second for the last two minutes, and the processes' share.
// Usage: node test/live-test.mjs   (part of npm test)
const live = await import('../lib/live.js');
let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };

// A meter: one slot a second, the last 120 kept; a rate is over whole seconds, the one under way left out.
const t0 = Date.UTC(2026, 11, 10, 12, 0, 0);
const m = new live.Meter();
for (let s = 0; s < 10; s++) m.add(1e6 / 8, t0 + s * 1000 + 100); // (1 Mb each second)
ok(Math.abs(m.rate(5, t0 + 10_000) - 1) < 1e-9, `a steady 1 Mb a second reads 1 Mb/s (${m.rate(5, t0 + 10_000)})`);
ok(m.rate(5, t0 + 9_500) < 1 + 1e-9 && m.total === 1.25e6, 'the second under way is not counted; the total is kept');
ok(m.rate(5, t0 + 20_000) === 0, 'ten quiet seconds later it reads nothing');
const ser = m.series(24, 5, t0 + 10_000);
ok(ser.length === 24 && ser[23] === 1 && ser[22] === 1 && ser[0] === 0, `two minutes in 24 points of 5 s, the newest last (${ser.slice(-3)})`);
m.add(1e6, t0 + 400_000);
ok(m.rate(120, t0 + 401_000) === 8 / 120 && m.series(24, 5, t0 + 401_000).filter(Boolean).length === 1, 'after a long quiet, only the newest second is there (the old ones were cleared, not wrapped round)');

// People and copies, and everything together.
live._reset();
live.sent('owner', 1e6, t0); live.sent('42', 5e5, t0); live.copied('c:screen', 2e5, t0);
ok(live.personMeter('owner').total === 1e6 && live.personMeter('42').total === 5e5 && live.total().total === 1.5e6 && live.copyMeter('c:screen').total === 2e5 && live.personMeter('7') === null, 'each person, each copy, and everything together');

// A process and everything under it (a hidden browser's Chrome and its pages), from the last look at /proc.
live._look({ at: Date.now(), memory: null, procs: new Map([[10, { ppid: 1, cpu: 5, rss: 100 }], [11, { ppid: 10, cpu: 20, rss: 300 }], [12, { ppid: 11, cpu: 1, rss: 50 }], [20, { ppid: 1, cpu: 50, rss: 999 }]]) });
const u = live.usage(10, { tree: true }), one = live.usage(10);
ok(u.cpu === 26 && u.rss === 450 && one.cpu === 5 && one.rss === 100 && live.usage(99) === null, `a process alone, or with everything it started (${u.cpu}% ${u.rss} B)`);
ok(JSON.stringify(live.tree(10).sort()) === '[10,11,12]' && live.tree(20).length === 1 && live.tree(99).length === 0, 'a process’s tree: itself and everything under it (lib/browsermem.js reads each one’s share)');
ok(typeof live.system().at === 'number', 'the last look is there to read at once (a new one is begun behind)');

if (failed) { console.error(`live: ${failed} failed`); process.exit(1); }
console.log('live: all good');
