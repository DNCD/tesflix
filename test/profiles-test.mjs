// Who is watching, from TesFlix's own sheet (lib/webvideo.js profilesJs, pickOn, pinOn), against a stand-in shaped like
// Disney+'s "Who's Watching?" (seen 2026-12-15): round tiles with names under them ("Profile", "Locked user" with a lock
// mark under it, "User 2", "Link Profile", "Add Profile"), "Edit Profiles" at the top right; a locked one's PIN step at
// /profiles/select/enter-pin/<id> with four boxes that accepts one PIN and says another is wrong (leaving its digits in the
// boxes); a pick going to /home. Driven in a real Chrome with no window, pressed and typed as the server's own steps do
// (real mouse and key events through its DevTools protocol). Skipped where there is no Chrome.
//   node test/profiles-test.mjs
import http from 'node:http';
import { DESK, findChrome, openTab, startChrome, wait } from './headless-chrome.mjs';
import { PIN_PAGES, PROFILE_PAGES, chooserAt, chooserOpenJs, pickOn, pinOn, profilesJs, profilesOf } from '../lib/webvideo.js';

let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };
const chromePath = findChrome();
if (!chromePath) { console.log('skipped: no Chrome found (DEVICES_CHROME names one)'); process.exit(0); }

const RIGHT = '4321';
const pic = (n) => `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="40" fill="#${['3a7', 'a37', '37a'][n % 3]}"/></svg>`;
const page = (title, body, script = '') => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
  body { margin: 0; font: 18px sans-serif; background: #111; color: #eee; } header { display: flex; justify-content: flex-end; padding: 20px; }
  .row { display: flex; gap: 40px; justify-content: center; margin-top: 80px; } .tile { display: flex; flex-direction: column; align-items: center; gap: 8px; }
  .tile button { background: none; border: 0; color: inherit; display: flex; flex-direction: column; align-items: center; gap: 10px; cursor: pointer; font: inherit; }
  .tile img, .plus { width: 140px; height: 140px; border-radius: 50%; display: block; } .plus { border: 2px solid #888; }
  .boxes { display: flex; gap: 12px; justify-content: center; } .boxes input { width: 56px; height: 64px; font-size: 32px; text-align: center; }
</style></head><body>${body}<script>${script}</script></body></html>`;
const LOCK = '<svg class="lock-icon" aria-label="Locked" width="20" height="20" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9"/></svg>';
const tile = (n, name, href, locked) => `<div class="tile"><button type="button" data-go="${href}"><img class="avatar" src="/avatar/${n}.svg" alt=""><span>${name}</span></button>${locked ? LOCK : ''}</div>`;
const SELECT = page('Who\'s Watching?', `<header><a href="/home" aria-label="Disney+ Home"><img src="/avatar/0.svg" width="90" height="40" alt=""></a><button type="button">Edit Profiles</button></header><h1>Who's watching?</h1><div class="row">
  ${tile(0, 'Profile', '/home')}${tile(1, 'Locked user', '/profiles/select/enter-pin/2', true)}${tile(2, 'User 2', '/home')}
  <div class="tile"><button type="button" data-go="/link"><span class="plus"></span><span>Link Profile</span></button></div>
  <div class="tile"><button type="button" data-go="/add"><span class="plus"></span><span>Add Profile</span></button></div></div>`,
`document.addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) setTimeout(() => { location.href = b.dataset.go; }, 150); });`);
const PIN = page('Who\'s Watching?', `<img src="/avatar/1.svg" alt="" width="80"><h2>Locked user</h2>${LOCK}<p>Enter your Profile PIN</p>
  <div class="boxes">${'<input type="password" maxlength="1" inputmode="numeric" autocomplete="off">'.repeat(4)}</div><p id="say"></p>
  <a href="/forgot">Forgot your PIN?</a> <button type="button" id="cancel">Cancel</button>`,
`const boxes = [...document.querySelectorAll('.boxes input')], slow = /\\/9$/.test(location.pathname); // (/9: a page slow to go on, that never says a PIN is wrong)
  boxes.forEach((b, i) => {
    b.addEventListener('input', () => { if (b.value && boxes[i + 1]) boxes[i + 1].focus(); const pin = boxes.map(x => x.value).join('');
      if (pin.length === 4) setTimeout(() => { if (pin === ${JSON.stringify(RIGHT)}) location.href = '/home'; else if (!slow) { const s = document.getElementById('say'); s.setAttribute('role', 'alert'); s.textContent = 'Incorrect PIN. Please try again.'; } }, slow ? 5000 : 300); });
    b.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !b.value && boxes[i - 1]) { boxes[i - 1].focus(); boxes[i - 1].value = ''; e.preventDefault(); } });
  });
  document.getElementById('cancel').onclick = () => { location.href = '/profiles/select'; };`);
const HOME = page('Home', '<h1>Home</h1>');
// Crunchyroll's shape (seen 2026-12-16): "Who's going on an adventure?" over the page, with no address of its own, brought up
// by "Switch Profile" in the footer; a pick takes it away in place.
const OVER = page('Discover', `<h1>Discover</h1><div id="at"></div><div style="height:3000px"></div><footer><button type="button" data-t="switch-profile-link">Switch Profile</button></footer>`,
`const tile = (n, name) => '<div class="erc-profile-item-wrapper"><button data-t="profile-button" aria-label="' + name + ' Profile"><img src="/avatar/' + n + '.svg" width="80" height="80" alt=""><span>' + name + '</span></button></div>';
  document.querySelector('footer button').onclick = () => { document.getElementById('at').innerHTML = '<div class="erc-multiple-profiles-layout" style="position:fixed;inset:0;background:#420"><h1>Who is going on an adventure?</h1>' + tile(0, 'Ann') + tile(1, 'Test2') + '<a href="/profiles/manage/create"><span>Add New</span></a><a href="/profiles/manage">MANAGE PROFILES</a><a href="/out">Log Out</a></div>';
    document.querySelectorAll('[data-t="profile-button"]').forEach(b => { b.onclick = () => { document.title = b.innerText.trim(); document.getElementById('at').innerHTML = ''; }; }); };`);
const typed = []; // (what reached the stand-in's PIN boxes as key events, to check each digit went as a key)
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const send = (type, body) => { res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  const av = /^\/avatar\/(\d)\.svg$/.exec(p);
  if (av) return send('image/svg+xml', pic(Number(av[1])));
  if (p === '/profiles/select') return send('text/html', SELECT);
  if (/^\/profiles\/select\/enter-pin\/\d+$/.test(p)) return send('text/html', PIN);
  if (p === '/discover') return send('text/html', OVER);
  if (p === '/home') return send('text/html', HOME);
  res.writeHead(404); res.end();
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await startChrome(chromePath);
try {
  const tab = await openTab(browser, DESK, { base });
  const { s } = tab;
  // The service's tab as the server's steps use it (lib/webvideo.js tabOf): its page's script, a real tap, a real key, where it is.
  const steps = {
    run: async (js, w) => { try { return (await s('Runtime.evaluate', { expression: js, returnByValue: true, awaitPromise: !!w })).result.value; } catch { return null; } },
    tap: async (x, y) => { await s('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }); await s('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }); },
    key: async (k) => {
      typed.push(k === 'Backspace' ? '⌫' : '•');
      const d = /^[0-9]$/.test(k), key = d ? { key: k, code: `Digit${k}`, windowsVirtualKeyCode: 48 + Number(k), text: k, unmodifiedText: k } : { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 };
      await s('Input.dispatchKeyEvent', { type: d ? 'keyDown' : 'rawKeyDown', ...key }); await s('Input.dispatchKeyEvent', { type: 'keyUp', key: key.key, code: key.code, windowsVirtualKeyCode: key.windowsVirtualKeyCode }); await wait(30);
    },
    at: async () => String((await steps.run('location.hostname + location.pathname')) || ''),
  };
  const gate = { profiles: PROFILE_PAGES, pin: PIN_PAGES }, sel = { profileSel: '', pinSel: '' };
  const values = () => steps.run("[...document.querySelectorAll('.boxes input')].map(x => x.value).join('')");

  await tab.go('profiles/select');
  const list = profilesOf(await steps.run(profilesJs()));
  ok(list.map(p => `${p.name}${p.locked ? '*' : ''}`).join('|') === 'Profile|Locked user*|User 2' && list.every(p => p.pic.startsWith(`${base}/avatar/`)),
    `the stand-in's tiles read as its three profiles with their pictures, the one with a lock mark beside it locked; Link, Add, Edit and the logo in its header left out (${list.map(p => p.name).join(', ')})`);

  const t0 = Date.now(), toPin = await pickOn(steps, gate, sel, 'Locked user', 5000);
  ok(toPin.pin === 4 && /\/profiles\/select\/enter-pin\/2$/.test(await steps.at()), `pressing “Locked user” brings its PIN step up, four digits (${JSON.stringify(toPin)} in ${Date.now() - t0} ms)`);

  const t1 = Date.now(), no = await pinOn(steps, gate, sel, '1111', 2500);
  ok(no.wrong === 'Incorrect PIN. Please try again.' && /enter-pin/.test(await steps.at()) && (await values()) === '1111' && typed.join('') === '••••',
    `a wrong PIN, typed a key at a time, is refused in the page’s own words and the step stays up (${JSON.stringify(no)} in ${Date.now() - t1} ms)`);

  typed.length = 0;
  const t2 = Date.now(), yes = await pinOn(steps, gate, sel, RIGHT, 2500);
  ok(yes.ok === true && /\/home$/.test(await steps.at()) && typed.slice(0, 5).join('') === '⌫⌫⌫⌫⌫' && typed.slice(5).join('') === '••••',
    `the right PIN, after the wrong one's digits are taken out, goes on to Home (${JSON.stringify(yes)} in ${Date.now() - t2} ms; keys ${typed.join('')})`);

  // A page slow to go on (5 s) that never says a PIN is wrong: nothing said is no refusal. Still asking, it is said to be
  // stuck, not wrong; the right PIN is waited for past the old 4.5 s (2026-12-15 review: a slow first try was reported wrong).
  await tab.go('profiles/select/enter-pin/9');
  const t3 = Date.now(), quiet = await pinOn(steps, gate, sel, '1111', 1500), t4 = Date.now(), slowRight = await pinOn(steps, gate, sel, RIGHT);
  ok(quiet.stuck === true && !('wrong' in quiet) && slowRight.ok === true && /\/home$/.test(await steps.at()) && Date.now() - t4 > 4500,
    `a page that says nothing is never taken for a wrong PIN (${JSON.stringify(quiet)} in ${t4 - t3} ms); a right PIN slow to go on is waited for (${JSON.stringify(slowRight)} in ${Date.now() - t4} ms)`);

  await tab.go('profiles/select');
  const plainPick = await pickOn(steps, gate, sel, 'User 2', 5000), wentHome = /\/home$/.test(await steps.at());
  await tab.go('profiles/select');
  const gone = await pickOn(steps, gate, sel, 'Nobody', 1000);
  ok(plainPick.ok === true && wentHome && gone.gone === true && /\/profiles\/select$/.test(await steps.at()), `a profile with no PIN goes straight on to Home; a name not on the page is said to be gone (${JSON.stringify(plainPick)}, ${JSON.stringify(gone)})`);

  await tab.go('home');
  ok((await pinOn(steps, gate, sel, RIGHT, 500)).gone === true && profilesOf(await steps.run(profilesJs())).length <= 1, 'away from a PIN step, a PIN is typed nowhere (said to be gone)');
  // A chooser with no address (spec.chooser, Crunchyroll's).
  const cr = { open: '[data-t="switch-profile-link"]', up: '.erc-multiple-profiles-layout, [data-t="profile-button"]' }, crSel = { profileSel: '[data-t="profile-button"]', pinSel: '' };
  await tab.go('discover');
  const over = { ...steps, at: () => chooserAt(cr, steps.run, steps.at) }, before = await over.at();
  const pressed = await steps.run(chooserOpenJs(cr)), shown = await over.at(), both = profilesOf(await steps.run(profilesJs(crSel.profileSel)));
  const crPick = await pickOn(over, gate, crSel, 'Test2', 3000);
  ok(/\/discover$/.test(before) && pressed === true && /\/profiles\/select$/.test(shown) && both.map(p => p.name).join() === 'Ann,Test2' && crPick.ok === true && /\/discover$/.test(await over.at()) && await steps.run('document.title') === 'Test2',
    `a chooser drawn over the page is brought up, read and picked from, its address never changing (${both.map(p => p.name).join(', ')}; ${JSON.stringify(crPick)})`);
  const generic = (await steps.run(chooserOpenJs(cr)), profilesOf(await steps.run(profilesJs())));
  ok(!generic.some(p => /add new|manage|log out/i.test(p.name)), `…and “Add New” is never a profile (${generic.map(p => p.name).join(', ')})`);

  ok(!tab.errors.length, `no script errors on the stand-in (${tab.errors.join('; ')})`);
} finally {
  await browser.cleanup();
  server.close();
}
console.log(failed ? `\n${failed} failed` : '\nprofiles: all passed');
process.exit(failed ? 1 : 0);
