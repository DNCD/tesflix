// A service ended someone's sign-in (lib/notices.js), and sign-ins once kept per Plex Home profile (config.foldProfiles).
// Usage: node test/notices-test.mjs   (part of npm test)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-notices-'));
process.env.CONFIG_DIR = dir;
fs.writeFileSync(path.join(dir, 'tesflix.json'), JSON.stringify({
  twitch: { accounts: { 'owner:kid1': { name: 'kid' }, 'f:42:prof': { name: 'a' }, 'f:42': { name: 'kept' }, 'f:7:p|x': { name: 'b' } }, ons: { 'owner:kid1': true } },
  xbox: { accounts: { owner: { name: 'me' }, 'owner:kid1': { name: 'other' } } },
}));
const config = await import('../lib/config.js');
const notices = await import('../lib/notices.js');
config.load();
let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };

const moved = config.foldProfiles(['twitch', 'stremio', 'xbox', 'gfn']);
const tw = config.get().twitch.accounts, xb = config.get().xbox.accounts;
ok(moved === 5 && tw.owner.name === 'kid' && tw['f:42'].name === 'kept' && tw['f:7|x'].name === 'b' && Object.keys(tw).length === 3 && config.get().twitch.ons.owner === true,
  'a profile’s sign-in moves to its account, and an account that has one keeps its own');
ok(xb.owner.name === 'me' && Object.keys(xb).length === 1 && config.foldProfiles(['twitch', 'xbox']) === 0, '…and a second run moves nothing');

const told = [];
notices.setOnEnded((uid, id) => told.push(`${uid}/${id}`));
notices.ended('f:42', 'spotify'); notices.ended('42', 'spotify'); notices.ended('owner', 'xbox'); notices.ended('f:42:prof', 'twitch');
ok(told.join() === '42/spotify,owner/xbox,42/twitch', 'an ended sign-in is told once, to the person whichever way they are named');
ok(notices.of('42').map(n => n.id).sort().join() === 'spotify,twitch' && notices.of('owner').length === 1 && notices.of('9').length === 0, 'each person has their own');
ok(notices.of('42', (id) => id === 'spotify').map(n => n.id).join() === 'twitch' && notices.of('42').length === 1, 'signed in again, the notice goes');
config.get().notices['42'].twitch = Date.now() - 15 * 24 * 3600e3;
ok(notices.of('42').length === 0, '…and after two weeks');
notices.forget('owner');
ok(notices.of('owner').length === 0, 'a person’s notices can all be dropped');

// The settings button's tips (public/signedout.js): put away for what they named, per person.
ok(notices.tipsSeen('owner').signedout.length === 0 && notices.tipsSeen('owner').requests.length === 0, 'tips: nothing put away at first');
ok(notices.tipSeen('owner', 'signedout', ['netflix:1765000000000', 'a1b2c3d4:1765000000001']) && notices.tipsSeen('owner').signedout.join() === 'netflix:1765000000000,a1b2c3d4:1765000000001'
  && notices.tipsSeen('f:42').signedout.length === 0 && notices.tipsSeen('owner').requests.length === 0, 'tips: one put away is kept for that person and that tip only');
ok(notices.tipSeen('owner', 'signedout', ['prime:1765000000002']) && notices.tipsSeen('owner').signedout.join() === 'prime:1765000000002', 'tips: put away again, what it names now replaces what it named');
ok(notices.tipSeen('owner', 'following', ['a1b2c3:0', 'w_9f:0']) && notices.tipsSeen('owner').following.join() === 'a1b2c3:0,w_9f:0' && notices.tipsSeen('f:42').following.length === 0
  && notices.tipSeen('owner', 'following', []) && notices.tipsSeen('owner').following.length === 0, 'tips: the screens following that a person has seen are kept for them, and cleared once none follows');
ok(!notices.tipSeen('owner', 'news', ['x:1']) && !notices.tipSeen('owner', 'requests', 'x:1') && !notices.tipSeen('owner', 'requests', ['<b>:1']) && !notices.tipSeen('owner', 'requests', ['x'])
  && notices.tipsSeen('owner').requests.length === 0, 'tips: another tip, or names not shaped as ours, are refused');
notices.ended('9', 'netflix');
const key = (n) => `${n.id}:${n.at}`;
const first = notices.of('9').map(key);
notices.tipSeen('f:9', 'signedout', first);
notices.ended('9', 'disney');
ok(notices.of('9').map(key).some(k => !notices.tipsSeen('f:9').signedout.includes(k)), 'tips: a service that signs out later is something the put-away tip didn’t name');

try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
console.log(failed ? `${failed} failed` : 'notices: all good');
process.exit(failed ? 1 : 0);
