// Warm on presence (lib/warm.js): which of a person's services are warmed, in what order, within which limits; when each
// was last used; and the services' own timings of a warm-up kept apart.
// Usage: node test/warm-test.mjs   (part of npm test)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-warm-'));
process.env.CONFIG_DIR = dir;
const config = await import('../lib/config.js');
config.load();
const warm = await import('../lib/warm.js');
const who = await import('../lib/who.js');
const log = await import('../lib/log.js');
const sessions = await import('../lib/sessions.js');
let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const now = Date.now();

// ---- pick(): which, and in what order ----
const svc = (id, usedAt, signedIn = true) => ({ id, signedIn, usedAt });
const base = { max: 10, each: 4, total: 0 };
ok(same(warm.pick({ ...base, services: [svc('hulu', now - 3e6), svc('netflix', now - 1e6), svc('disney', now - 2e6)] }), ['netflix', 'disney', 'hulu']), 'each one used is warmed, the latest first');
ok(same(warm.pick({ ...base, services: [svc('a', now - 5), svc('b', now - 1), svc('c', now - 3), svc('d', now - 2), svc('e', now - 4)] }), ['b', 'd', 'c', 'e']), 'four at most, the four used most recently');
ok(same(warm.pick({ ...base, services: [svc('netflix', now - 1e6, false), svc('hulu', now - 3e6)] }), ['hulu']), 'a service the person isn’t signed in to is never warmed');
ok(same(warm.pick({ ...base, services: [svc('netflix', 0), svc('hulu', now - 3e6)] }), ['hulu']), 'a service never opened or played isn’t warmed');
ok(same(warm.pick({ ...base, services: [svc('netflix', now - 1e6), svc('hulu', now - 3e6)], running: ['netflix'] }), ['hulu']), 'one already running is left alone, and counts as one of theirs');
ok(same(warm.pick({ ...base, services: [svc('netflix', now - 1e6), svc('hulu', now - 3e6), svc('disney', now - 4e6)], held: ['netflix'] }), ['hulu', 'disney']), 'one playing or signing in on a screen is left alone');
ok(warm.pick({ ...base, services: [svc('netflix', now)] }).length === 1 && warm.pick({ ...base, services: [] }).length === 0, 'nothing signed in, nothing warmed');

// ---- pick(): the limits ----
const six = [svc('a', now - 1), svc('b', now - 2), svc('c', now - 3), svc('d', now - 4), svc('e', now - 5), svc('f', now - 6)];
ok(warm.pick({ ...base, max: 20, each: 6, services: six }).length === 6 && warm.pick({ ...base, each: 2, services: six }).length === 2, 'as many as the person’s places (BROWSERS_PER_PERSON), whatever it is set to, room allowing');
ok(same(warm.pick({ ...base, services: six, running: ['x'], mine: 1 }), ['a', 'b', 'c']), 'only the places of theirs not already taken (four places, one running: three more)');
ok(warm.pick({ ...base, services: six, running: ['x', 'y', 'z', 'w'], mine: 4 }).length === 0, 'with all their places taken, none: nothing of theirs is let go for a warm-up');
ok(same(warm.pick({ ...base, services: six, mine: 2, running: [] }), ['a', 'b']), 'their Chromes of services that can’t be warmed (music) count against their places too');
ok(warm.pick({ ...base, services: six, total: 8 }).length === 0 && warm.pick({ ...base, services: six, total: 9 }).length === 0, 'none when the server is at or above two short of its ceiling');
// The server's share: two places always kept, and of the rest a person gets at most half, rounded up.
const byTotal = Array.from({ length: 11 }, (_, total) => warm.pick({ ...base, services: six, total }).length);
ok(same(byTotal, [4, 4, 3, 3, 2, 2, 1, 1, 0, 0, 0]), `fewer as the server fills: 4, 4, 3, 3, 2, 2, 1, 1, then none with 2 places left (${byTotal})`);
ok(byTotal.every((n, total) => total + n <= base.max - 2 || n === 0), 'two places are always left for what people open by hand');
ok(byTotal[6] === 1 && byTotal[7] === 1, 'with 3 or 4 places left, the person arriving still gets one warmed, not none');
ok(warm.pick({ ...base, max: 21, services: six, total: 10 }).length === 4 && warm.pick({ ...base, max: 21, services: six, total: 14 }).length === 3, 'on a bigger server the taper starts later (21 places: four each until 9 are left)');
const arrivals = [];
for (let total = 0, p = 0; p < 6; p++) { const n = warm.pick({ ...base, services: six, total }).length; arrivals.push(n); total += n; }
ok(same(arrivals, [4, 2, 1, 1, 0, 0]), `people arriving one after another on the default 10: four people get some warmed, not two (${arrivals}; before, 4, 4, 0)`);
ok(warm.pick({ ...base, max: 2, services: six }).length === 0 && warm.pick({ ...base, max: 1, services: six }).length === 0, 'a server with room for two Chromes or fewer warms nothing');
ok(warm.pick({ ...base, services: six, most: 1 }).length === 1 && warm.pick({ ...base, services: six, most: 0 }).length === 0, 'asked for fewer, fewer');
ok(warm.MOST === 4 && warm.pick({ services: six, total: 0, max: 10 }).length === 4, 'by default, four (the default BROWSERS_PER_PERSON)');

// ---- When each was last used ----
warm.setup({ services: [{ id: 'netflix', name: 'Netflix', signedIn: () => true, read: async () => ({}) }, { id: 'hulu', name: 'Hulu', signedIn: () => true, read: async () => ({}) }] });
ok(warm.lastUsed('owner', 'netflix') === 0, 'nothing kept: never used');
warm.used({ role: 'owner', uid: 'owner' }, 'netflix');
ok(Math.abs(warm.lastUsed('owner', 'netflix') - Date.now()) < 2000, 'opening a service notes when');
warm.used({ role: 'owner', uid: 'owner' }, 'madeup');
warm.flush();
const kept = JSON.parse(fs.readFileSync(path.join(dir, 'warm.json'), 'utf8'));
ok(kept.owner && kept.owner.netflix > 0 && !('madeup' in kept.owner), 'it is written to the config folder, and only for a service that can be warmed');
sessions.note({ sid: 'w1', who: 'friend:42', kind: 'video', svc: 'hulu', title: 'A film', secs: 600, done: true, tl: [[0, 'p']] }, now - 60e3);
ok(warm.lastUsed('42', 'hulu') >= now - 61e3 && warm.lastUsed('42', 'netflix') === 0, 'a service the person played (lib/sessions.js) counts as used, for them alone');
warm.used({ role: 'friend', uid: '42' }, 'netflix');
warm.forget('42');
ok(!(JSON.parse(fs.readFileSync(path.join(dir, 'warm.json'), 'utf8'))['42']) && warm.lastUsed('42', 'netflix') === 0, 'a friend switched off: what was kept of them goes');

// ---- The switch ----
process.env.WARM = '0';
ok(!warm.on(), 'WARM=0 turns it off');
delete process.env.WARM;
ok(warm.on(), 'on by default');

// ---- The services' own timings of a warm-up are kept apart ----
const inWarm = who.run(who.make('owner', 'owner'), () => who.withValues({ warming: true }, () => log.timer('netflix', 'open', { tab: 'home', start: 'cold' }).end()));
const mine = who.run(who.make('owner', 'owner'), () => log.timer('netflix', 'open', { tab: 'home', start: 'cold' }).end());
const own = who.run(who.make('owner', 'owner'), () => who.withValues({ warming: true }, () => log.timer('warm', 'netflix').end()));
ok(inWarm.start === 'warm-up' && mine.start === 'cold', 'a service’s timing made by a warm-up says so; the person’s own opens are as they were');
ok(own.svc === 'warm' && own.op === 'netflix' && !own.start && own.who === 'owner', 'each warm-up is timed as itself, for the person');

// ---- Off Linux (no Chrome): seen, and nothing is started ----
let read = 0;
warm.setup({ services: [{ id: 'netflix', name: 'Netflix', signedIn: () => true, read: async () => { read++; return {}; } }] });
warm.present({ role: 'owner', uid: 'owner' });
await new Promise(r => setTimeout(r, 50));
ok(read === 0 || process.platform === 'linux', 'with no Chrome in this build nothing is read');

fs.rmSync(dir, { recursive: true, force: true });
if (failed) { console.error(`warm: ${failed} failed`); process.exit(1); }
console.log('warm: all good');
