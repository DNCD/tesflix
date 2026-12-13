// A Chrome for each person and service (lib/browser.js): where each one's profile is, how it is made from the person's
// one profile from before (copied once, caches left out, checked file by file, renamed into place only when whole; a
// copy cut short never passes for one; the original never changed), what an older TesFlix gone back to still finds,
// signing out of one service, a friend dropped, and the sign-in looks reading each service's own profile.
//   node test/browsers-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-browsers-'));
const config = await import('../lib/config.js');
config.load();
const browser = await import('../lib/browser.js');
const signins = await import('../lib/signins.js');

let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };
const put = (f, data) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
const tree = (root) => {
  const out = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[path.relative(root, p).split(path.sep).join('/')] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } };
  walk(root);
  return out;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- Keying ---------------------------------------------------------------------------------------------------------------
const P = (uid, name) => browser.profileOf(uid, name);
ok(P('owner', 'netflix') !== P('owner', 'prime') && P('owner', 'netflix') !== P('jamie', 'netflix') && P('owner', 'netflix').startsWith(browser.dirOf('owner')),
  'each person and service has its own folder, inside the person’s own');
ok(path.basename(P('a/../b', 'x y')) === 'x_y' && !P('a/../b', 'x').includes('..'), '…names made safe for a path');
ok(browser.PER_PERSON === 4 && browser.MAX === 10 && browser.GB_EACH === 0.75 && browser.IDLE === 60 * 60e3, 'four a person at once; ten Chromes for the 8 GB taken by default (0.75 GB each); each kept an hour after it was last used');
ok(browser.skipped('Default/Cache') && browser.skipped('Default/Cache/data_1') && browser.skipped('component_crx_cache/x') && browser.skipped('SingletonLock')
  && !browser.skipped('Default/Cookies') && !browser.skipped('Default/Local Storage/leveldb/000003.log') && !browser.skipped('Default/CdmStorage.db') && !browser.skipped('Local State') && !browser.skipped('Default/Cache2'),
  'a copy leaves out the caches and what Chrome fetches again, never cookies, a site’s storage or the protected-media helper’s own');

// ---- The person's one profile from before, as an older TesFlix left it --------------------------------------------------------
const home = browser.dirOf('owner'), shared = path.join(home, 'chrome');
let sqlite = null;
try { sqlite = await import('node:sqlite'); } catch {}
fs.mkdirSync(path.join(shared, 'Default'), { recursive: true });
if (sqlite) {
  const db = new sqlite.DatabaseSync(path.join(shared, 'Default', 'Cookies'));
  db.exec('CREATE TABLE cookies (host_key TEXT, name TEXT, is_persistent INTEGER, has_expires INTEGER, expires_utc INTEGER)');
  const later = (Date.now() + 11644473600000 + 86400e3) * 1000, before = (Date.now() + 11644473600000 - 86400e3) * 1000;
  const add = db.prepare('INSERT INTO cookies VALUES (?, ?, ?, ?, ?)');
  add.run('.netflix.com', 'NetflixId', 1, 1, later); add.run('tv.apple.com', 'media-user-token', 1, 1, later);
  add.run('.netflix.com', 'session', 0, 0, 0); add.run('.old.com', 'gone', 1, 1, before);
  db.close();
} else put(path.join(shared, 'Default', 'Cookies'), 'cookies');
put(path.join(shared, 'Default', 'Preferences'), '{"profile":{}}');
put(path.join(shared, 'Default', 'Local Storage', 'leveldb', '000003.log'), crypto.randomBytes(5000));
put(path.join(shared, 'Default', 'IndexedDB', 'https_www.disneyplus.com_0.indexeddb.leveldb', 'CURRENT'), 'MANIFEST-000001');
put(path.join(shared, 'Default', 'CdmStorage.db'), crypto.randomBytes(3000));
put(path.join(shared, 'Default', 'Cache', 'Cache_Data', 'data_1'), crypto.randomBytes(20000));
put(path.join(shared, 'Default', 'Code Cache', 'js', 'index'), 'x');
put(path.join(shared, 'component_crx_cache', 'a.crx'), 'x');
put(path.join(shared, 'Local State'), '{}');
put(path.join(shared, 'SingletonLock'), 'left by a stopped container');
put(path.join(home, 'appletv'), '{"as":"Owner"}'); put(path.join(home, 'appletv-ask'), '?a=1'); put(path.join(home, 'ytv'), '');
put(path.join(home, 'forget.json'), '["spotify.com"]');
const before = tree(home);

// ---- Made once, from a copy -----------------------------------------------------------------------------------------------------
let r = await browser.seed('owner', 'netflix');
const nf = path.join(P('owner', 'netflix'), 'chrome');
ok(r.made === 'copy' && fs.existsSync(path.join(nf, 'Default', 'Cookies')) && fs.existsSync(path.join(nf, 'Default', 'Local Storage', 'leveldb', '000003.log')) && fs.existsSync(path.join(nf, 'Default', 'CdmStorage.db')) && fs.existsSync(path.join(nf, 'Default', 'IndexedDB')),
  'Netflix’s profile is made as a copy of the one from before: cookies, site storage, the protected-media helper’s own');
ok(!fs.existsSync(path.join(nf, 'Default', 'Cache')) && !fs.existsSync(path.join(nf, 'Default', 'Code Cache')) && !fs.existsSync(path.join(nf, 'component_crx_cache')) && !fs.existsSync(path.join(nf, 'SingletonLock')),
  '…without the caches, the downloaded parts or a stopped Chrome’s lock');
const copied = tree(nf), orig = tree(shared);
ok(Object.keys(copied).length === r.files && Object.entries(copied).every(([k, h]) => orig[k] === h), `…every file it has is the original’s, byte for byte (${r.files} files, ${r.bytes} bytes)`);
ok(!sqlite || r.cookies === 2, `…the cookies Chrome will read back counted from the copy (${r.cookies}: two lasting, not the session one or the one run out)`);
const sj = JSON.parse(fs.readFileSync(path.join(P('owner', 'netflix'), 'seeded.json'), 'utf8'));
ok(sj.made === 'copy' && sj.files === r.files && sj.at > 0, '…and how it was made is noted beside it (seeded.json)');
ok(same(JSON.parse(fs.readFileSync(path.join(P('owner', 'netflix'), 'forget.json'), 'utf8')), ['spotify.com']), '…a sign-out not yet taken out of the original goes with it, to be taken out as it first starts');
const outside = () => Object.fromEntries(Object.entries(tree(home)).filter(([k]) => !k.startsWith('profiles/')));
ok(same(outside(), before) && same(tree(shared), orig),
  'the one profile from before and the notes beside it are untouched, byte for byte');
r = await browser.seed('owner', 'netflix');
ok(r.made === '' && same(tree(nf), copied), 'made already: never copied again (after a restart too)');

// ---- A copy cut short --------------------------------------------------------------------------------------------------------------
put(path.join(P('owner', 'prime'), 'chrome.part-999-1', 'Default', 'Cookies'), 'half');
ok(!fs.existsSync(path.join(P('owner', 'prime'), 'chrome')), 'a copy cut short (the machine went down) is under a name of its own: no profile passes for made');
r = await browser.seed('owner', 'prime');
ok(r.made === 'copy' && !fs.readdirSync(P('owner', 'prime')).some(n => n.startsWith('chrome.part')) && same(tree(path.join(P('owner', 'prime'), 'chrome')), copied), '…the next start removes it and makes the copy whole');
const blocked = P('owner', 'hulu');
put(path.join(blocked, 'chrome.part-1-1', 'x'), 'x');
const realCp = fs.promises.cp;
fs.promises.cp = async () => { throw new Error('the disk is full'); };
const err = await browser.seed('owner', 'hulu').then(() => null, (e) => e);
fs.promises.cp = realCp;
ok(err && err.code === 'PROFILE' && /disk is full/.test(err.message) && !fs.existsSync(path.join(blocked, 'chrome')) && !fs.readdirSync(blocked).some(n => n.startsWith('chrome.part')), 'a copy that fails: said, nothing left that passes for a profile, tried again next time');
ok(same(tree(shared), orig), '…the original untouched through all of it');

// ---- Nothing from before ----------------------------------------------------------------------------------------------------------
r = await browser.seed('jamie', 'disney');
ok(r.made === 'empty' && fs.existsSync(path.join(P('jamie', 'disney'), 'chrome')) && !fs.existsSync(path.join(browser.dirOf('jamie'), 'chrome')), 'a person with no profile from before: an empty one, and none made for an older TesFlix');

// ---- Signing out of one service ----------------------------------------------------------------------------------------------------
await browser.forget('owner', ['netflix.com']);
const noted = (d) => JSON.parse(fs.readFileSync(path.join(d, 'forget.json'), 'utf8'));
ok(noted(P('owner', 'netflix')).includes('netflix.com') && noted(P('owner', 'prime')).includes('netflix.com'), 'signing out of Netflix: noted for each of the person’s profiles (each began as a copy, so each may hold it)');
ok(same(noted(home), ['spotify.com', 'netflix.com']) && same(tree(shared), orig), '…and in the person’s folder, where an older TesFlix takes it out of the one profile from before (this one never touches it)');
r = await browser.seed('owner', 'paramount');
ok(noted(P('owner', 'paramount')).includes('netflix.com'), '…a profile made later is made without it');

// ---- An older TesFlix gone back to ---------------------------------------------------------------------------------------------------
ok(fs.existsSync(path.join(shared, 'Default', 'Cookies')) && fs.readFileSync(path.join(home, 'appletv'), 'utf8') === '{"as":"Owner"}' && fs.readFileSync(path.join(home, 'appletv-ask'), 'utf8') === '?a=1' && fs.existsSync(path.join(home, 'ytv')),
  'gone back to an older TesFlix: the one profile and the notes are where it left them (it never reads profiles/)');

// ---- Disk, and a friend dropped ---------------------------------------------------------------------------------------------------
const d = browser.diskOf('owner');
ok(d.chrome > 0 && d.netflix > 0 && d.prime > 0 && d.paramount > 0 && d.netflix < d.chrome, `what each takes on disk (the copy smaller than the original: ${d.netflix} against ${d.chrome} bytes)`);
browser.drop('jamie');
ok(!fs.existsSync(browser.dirOf('jamie')), 'a friend dropped: their whole folder goes, every service’s profile with it');
browser.drop('owner');
ok(fs.existsSync(home), '…never the owner’s');

// ---- The sign-in looks read each service's own profile ------------------------------------------------------------------------------
const ended = [];
signins.cookieRule('appletv', { host: 'tv.apple.com', names: ['media-user-token'], has: () => true, ended: (u) => ended.push(u) });
const apple = [{ name: 'media-user-token', domain: 'tv.apple.com', expires: Date.now() / 1000 + 3600 }];
let out = await signins.lookCookies('owner', async () => apple, Date.now(), 'netflix', '');
ok(out === null, 'Netflix’s Chrome up: Apple TV’s cookie isn’t judged from it');
out = await signins.lookCookies('owner', async () => apple, Date.now(), 'appletv', 'copy');
ok(out && out.appletv === 'in', '…Apple TV’s own Chrome: judged from its own profile (in)');
out = await signins.lookCookies('owner', async () => [], Date.now() + 5 * 3600e3, 'appletv', 'empty');
ok(out && out.appletv === 'unknown' && !ended.length, '…a profile made empty: a cookie seen in the one before says nothing of it, nothing is ended');

fs.rmSync(process.env.CONFIG_DIR, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\na Chrome a service: all passed');
process.exit(failed ? 1 : 0);
