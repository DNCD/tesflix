// A server set up as TesCast keeps everything as TesFlix (lib/config.js): its settings file is copied to tesflix.json,
// tescast.json is written beside it at every save (so going back to an older image loses nothing), a tesflix.json
// that is missing, empty or cut short is taken from tescast.json before any backup, and backups count by their day.
// Also the vehicle's own storage (public/rename.js): tescast.* keys are copied to tesflix.*, once, and kept.
// Usage: node test/rename-test.mjs   (part of npm test)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-rename-'));
process.env.CONFIG_DIR = dir;
let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };
const F = (f) => path.join(dir, f), B = (f) => path.join(dir, 'backups', f);
const read = (f) => JSON.parse(fs.readFileSync(F(f), 'utf8'));
const age = (f, ms) => { const t = new Date(Date.now() + ms); fs.utimesSync(F(f), t, t); };
const quiet = (fn) => { const e = console.error, l = console.log; const said = []; console.error = console.log = (...a) => said.push(a.join(' ')); try { return [fn(), said.join('\n')]; } finally { console.error = e; console.log = l; } };

fs.writeFileSync(F('tescast.json'), JSON.stringify({ clientId: 'kept-id', secret: 'kept-secret', plex: { user: 'someone' } }));
fs.mkdirSync(path.join(dir, 'backups'));
fs.writeFileSync(B('tescast-2026-12-01.json'), JSON.stringify({ clientId: 'from-backup', secret: 's' }));

const config = await import('../lib/config.js');
const state = config.load();
ok(fs.existsSync(F('tesflix.json')) && fs.readFileSync(F('tescast.json'), 'utf8').includes('kept-id'), 'tescast.json is copied to tesflix.json, and kept for an older version');
ok(state.clientId === 'kept-id' && state.secret === 'kept-secret' && state.plex && state.plex.user === 'someone', 'every setting and sign-in in it is kept');

config.update({ plex: { user: 'changed-under-tesflix' } });
ok(read('tesflix.json').plex.user === 'changed-under-tesflix' && read('tescast.json').plex.user === 'changed-under-tesflix', 'saving writes tescast.json too: an older version gone back to has today’s settings');
ok(fs.statSync(F('tescast.json')).mtimeMs <= fs.statSync(F('tesflix.json')).mtimeMs && !fs.readdirSync(dir).some(f => f.endsWith('.tmp')), '…tesflix.json is the newer of the two, and no half-written file is left');
const saved = fs.readdirSync(path.join(dir, 'backups')).sort();
ok(saved.includes('tescast-2026-12-01.json') && saved.some(f => /^tesflix-\d{4}-\d{2}-\d{2}\.json$/.test(f)), `the old backup stays and today's is a tesflix one (${saved.join(', ')})`);

// An older version run since (it writes tescast.json alone): its settings are taken again. Otherwise tesflix.json stays.
config.load();
ok(read('tesflix.json').plex.user === 'changed-under-tesflix', 'starting again leaves tesflix.json as it is');
fs.writeFileSync(F('tescast.json'), JSON.stringify({ clientId: 'kept-id', secret: 'kept-secret', plex: { user: 'changed-while-older' } }));
age('tescast.json', 5000);
ok(config.load().plex.user === 'changed-while-older', 'after going back to an older version and forward again, its newer settings are kept');

// A copy cut short, an empty file, a missing one: tescast.json is taken, not a backup (seen: a two-day-old backup restored
// while an intact tescast.json sat beside it).
fs.writeFileSync(B('tesflix-2026-12-06.json'), JSON.stringify({ clientId: 'kept-id', secret: 'kept-secret', plex: { user: 'two-days-old' } }));
for (const [what, cut] of [['cut short', '{"clientId":"kept-id","secr'], ['empty', ''], ['missing', null]]) {
  fs.writeFileSync(F('tescast.json'), JSON.stringify({ clientId: 'kept-id', secret: 'kept-secret', plex: { user: `today-${what}` } }));
  age('tescast.json', -60e3);
  for (const f of fs.readdirSync(dir)) if (f.includes('.damaged-')) fs.unlinkSync(F(f));
  if (cut === null) fs.rmSync(F('tesflix.json'), { force: true }); else fs.writeFileSync(F('tesflix.json'), cut); // (newer than tescast.json)
  const [st] = quiet(() => config.load());
  ok(st.plex.user === `today-${what}` && read('tesflix.json').plex.user === `today-${what}`, `tesflix.json ${what}: tescast.json is taken, not the backup`);
  if (cut !== null) ok(fs.readdirSync(dir).some(f => f.startsWith('tesflix.json.damaged-')), `…and the ${what} file is kept aside`);
}

// Both damaged: the newest backup BY ITS DAY, whatever its name (tesflix- sorts after tescast-).
fs.writeFileSync(B('tescast-2026-12-07.json'), JSON.stringify({ clientId: 'from-backup', secret: 's', plex: { user: 'newest-backup' } }));
fs.writeFileSync(F('tesflix.json'), '{ cut off');
fs.writeFileSync(F('tescast.json'), '{ cut off too');
for (const f of fs.readdirSync(path.join(dir, 'backups'))) if (f.startsWith('tesflix-') && f !== 'tesflix-2026-12-06.json') fs.unlinkSync(B(f));
let [back, said] = quiet(() => config.load());
ok(back.plex && back.plex.user === 'newest-backup', `both damaged: the newest backup by its day is restored, a tescast- one over an older tesflix- one (${said.split('\n')[0]})`);

// Only a damaged tescast.json (no tesflix.json yet): a backup, never a fresh start, and the damaged file kept.
fs.rmSync(F('tesflix.json'));
fs.writeFileSync(F('tescast.json'), '{ cut');
[back] = quiet(() => config.load());
ok(back.plex && back.plex.user === 'newest-backup' && fs.readdirSync(dir).some(f => f.startsWith('tescast.json.damaged-')), 'a damaged tescast.json and no tesflix.json: restored from a backup, the damaged file kept aside');

// Seven backups are kept, the oldest BY DAY go (a fresh copy of the module: backups are made once a day).
for (const f of fs.readdirSync(path.join(dir, 'backups'))) fs.unlinkSync(B(f));
const days = ['tescast-2026-12-01', 'tescast-2026-12-02', 'tescast-2026-12-03', 'tescast-2026-12-04', 'tescast-2026-12-05', 'tescast-2026-12-06', 'tesflix-2026-11-20', 'tesflix-2026-11-21'];
for (const d of days) fs.writeFileSync(B(`${d}.json`), '{}');
const fresh = await import('../lib/config.js?prune');
fresh.load(); fresh.save();
const kept = fs.readdirSync(path.join(dir, 'backups'));
ok(kept.length === 7 && !kept.includes('tesflix-2026-11-20.json') && !kept.includes('tesflix-2026-11-21.json') && kept.includes('tescast-2026-12-01.json'), `the oldest backups by day go, whatever their name (${kept.sort().join(', ')})`);

// The vehicle's storage: copied once, never over a value already there, the old keys left for an older page.
const { copyOldKeys } = await import('../public/rename.js');
const fake = (init) => { const m = new Map(Object.entries(init)); return { m, get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const s = fake({ 'tescast.car': 'car-1', 'tescast.quality': '"720"', 'tesflix.captions': 'true', 'tescast.captions': 'false', other: 'x' });
copyOldKeys(s);
ok(s.getItem('tesflix.car') === 'car-1' && s.getItem('tesflix.quality') === '"720"', 'storage: tescast.* keys are copied to tesflix.*');
ok(s.getItem('tesflix.captions') === 'true', 'storage: a tesflix.* key that has a value is never overwritten');
ok(s.getItem('tescast.car') === 'car-1' && s.getItem('tescast.quality') === '"720"', 'storage: the old keys stay, for a page from an older version');
s.setItem('tesflix.car', 'car-2'); s.setItem('tescast.later', '1'); s.removeItem('tesflix.quality');
copyOldKeys(s);
ok(s.getItem('tesflix.car') === 'car-2' && s.getItem('tesflix.later') === null && s.getItem('tesflix.quality') === null, 'storage: it runs once (a key taken away since is not put back)');
const two = fake({ 'tescast.screen': 's-1' });
copyOldKeys(two); copyOldKeys(two); // (two tabs, one after the other)
ok(two.getItem('tesflix.screen') === 's-1' && two.getItem('tescast.screen') === 's-1', 'storage: two tabs running it give the same');
ok(copyOldKeys(null) === undefined && copyOldKeys({ get length() { throw new Error('blocked'); } }) === undefined, 'storage: no storage, or storage that refuses, is no error');

fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
