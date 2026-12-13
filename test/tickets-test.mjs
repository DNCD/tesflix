// Problems grouped into tickets (lib/tickets.js), refusals and the look-around (lib/log.js).
// Usage: node test/tickets-test.mjs   (part of npm test)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-tickets-'));
process.env.CONFIG_DIR = dir;
const config = await import('../lib/config.js');
config.load();
const log = await import('../lib/log.js');
const tickets = await import('../lib/tickets.js');
log.setBuild('abc1234');
log.setOnProblem((rec) => tickets.note(rec));
let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };

const a = log.problem({ ref: log.ref(), svc: 'iptv', op: 'GET /src/:source/guide', who: 'owner', error: 'The guide answered 504 after 30 s', status: 502 });
const b = log.problem({ ref: log.ref(), svc: 'iptv', op: 'GET /src/:source/guide', who: 'friend:42', car: 'abc', error: 'The guide answered 504 after 31 s', status: 502 });
const c = log.problem({ ref: log.ref(), svc: 'spotify', op: 'song', who: 'friend:42', error: 'the recording ended with no sound sent' });
ok(a.ticket === 1001 && b.ticket === 1001 && c.ticket === 1002, 'the same failure is one ticket whatever its numbers, another failure is another');
let t = tickets.get(1001);
ok(t.count === 2 && t.people.length === 2 && t.times[0].ref === b.ref && t.firstBuild === 'abc1234' && t.state === 'open', 'a ticket has each time with its reference, the people, and the build it was first seen on');
ok(tickets.counts().open === 2 && tickets.list({ state: 'open' })[0].n === 1002, 'open ones are counted and listed, the latest to happen first');
tickets.set(1001, { state: 'fixed', notes: 'changed the guide address' });
ok(tickets.counts().fixed === 1 && tickets.get(1001).notes === 'changed the guide address', 'the owner marks one fixed and keeps a note');
log.problem({ ref: log.ref(), svc: 'iptv', op: 'GET /src/:source/guide', who: 'owner', error: 'The guide answered 504 after 29 s', status: 502 });
t = tickets.get(1001);
ok(t.state === 'open' && t.back === true && t.count === 3, 'marked fixed, it opens again by itself when it happens again');
tickets.set(1002, { state: 'ignored' });
log.problem({ ref: log.ref(), svc: 'spotify', op: 'song', who: 'owner', error: 'the recording ended with no sound sent' });
ok(tickets.get(1002).state === 'ignored' && tickets.get(1002).count === 2, 'an ignored one stays ignored and goes on being counted');
let bad = false; try { tickets.set(1001, { state: 'gone' }); } catch { bad = true; }
ok(bad && tickets.get(9999) === null, 'an unknown state is refused, an unknown number is nothing');
log.note({ svc: 'iptv', op: 'guide asked for', who: 'friend:42' });
const text = tickets.bundle(1001, { lines: ['Server: test'] });
ok(/problem #1001/.test(text) && /a friend/.test(text) && !/friend:42/.test(text) && /Server: test/.test(text) && /came back/.test(text), 'the block to pass on names nobody');
const t2 = log.timer('spotify', 'first sound', { who: 'friend:42' }); t2.fail(new Error('Spotify didn’t get ready. Try again.'));
ok(tickets.list().some(x => x.svc === 'spotify' && /get ready/.test(x.title)), 'a timed thing that fails has a ticket too');
log.refused({ who: 'friend:42', op: 'POST /card-art', code: 'FRIEND_DENIED' }); log.refused({ who: 'friend:42', op: 'POST /card-art', code: 'FRIEND_DENIED' });
const r = log.refusedList(1);
ok(r.length === 1 && r[0].n === 2 && r[0].op === 'POST /card-art' && log.read({ kind: 'refused' }).length === 1, 'a refusal is recorded the first time and counted after');
tickets.flush();
ok(JSON.parse(fs.readFileSync(path.join(dir, 'tickets.json'), 'utf8')).list.length === 3, 'tickets are kept in the config folder');

// The list Settings → Access once kept is retired once an owner is known (lib/identity.js).
{
  const identity = await import('../lib/identity.js');
  const pat = { provider: 'plex', id: 'uuid-pat', email: 'pat@example.com', username: 'pat' }, boss = { provider: 'plex', id: 'uuid-boss', email: 'boss@example.com', username: 'boss' };
  delete process.env.SERVER_OWNERS; delete process.env.ALLOWED_USERS;
  config.update({ allowedUsers: ['pat@example.com'], owner: null });
  ok(identity.isAllowed(pat) && identity.retireSaved([{ id: 's1', user: 'pat', ident: pat }]).length === 0, 'with no owner named or claimed, the old allowed list still counts and nobody is signed out');
  config.update({ owner: { provider: 'plex', id: 'uuid-boss', label: 'boss' } });
  ok(!identity.isAllowed(pat) && identity.isAllowed(boss), 'with an owner, only the owner uses the owner’s services');
  const gone = identity.retireSaved([{ id: 's1', user: 'pat', ident: pat }, { id: 's2', user: 'boss', ident: boss }, { id: 's3', user: 'boss' }, { id: 's4', user: 'pat' }, { id: 's5', user: 'Access code' }, { id: 's6', role: 'friend', user: 'pat' }]);
  ok(gone.join() === 's1,s4' && (config.get().allowedUsers || []).length === 0 && identity.retireSaved([{ id: 's1', user: 'pat', ident: pat }]).length === 0, '…the list is emptied once, and only the screens that were there by it are signed out');
}
try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
console.log(failed ? `${failed} failed` : 'tickets: all good');
process.exit(failed ? 1 : 0);
