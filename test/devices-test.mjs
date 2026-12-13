// TesFlix's own sign-in form (public/signin-form.js) as a phone and a computer draw it: a real Chrome, with no window,
// opens the pages at a phone's size (390×844 at 3×, touch, an iPhone's Safari name) and at a computer's (1440×900), and
// what was drawn is measured in the page. Each of the form's steps, taken from real sign-ins, on the phone pages a
// vehicle's QR code opens (web.html for Apple TV, netflix.html) and in the app's own sign-in card (Apple TV's, Netflix's).
// Checked: nothing wider than the screen; every line, box and button inside its card and not under anything (the card's
// X included); boxes at 16px or more (less and an iPhone zooms in on them); on the phone, boxes and buttons 44px tall and
// the form's words 15px at least; pinch zoom allowed; each box made for its password manager and keyboard; and typing,
// a pasted code, Enter, the eye and the error lines doing what they should, with what reaches the server read back.
// The server here is a stand-in: public/ as it is, and the sign-in addresses answering made-up steps.
// No Chrome on this machine (the image's own tests run without one): one line says so and the test passes.
// Usage: node test/devices-test.mjs   (part of npm test)   DEVICES_SHOTS=<folder>: a picture of every step at both sizes.
// DEVICES_CHROME=<path>: the Chrome to use.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { DESK, PHONE, findChrome, openTab, startChrome, wait } from './headless-chrome.mjs';

const t0 = Date.now();
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SHOTS = process.env.DEVICES_SHOTS || '';

const CHROME = findChrome();
if (!CHROME) { console.log('devices: skipped, no Chrome on this machine (DEVICES_CHROME names one)'); process.exit(0); }

let failed = 0, passed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (cond) passed++; else failed++; };

// ---- The steps a service's sign-in page asks for (shapes of lib/appletv.js, lib/netflix.js, lib/webvideo.js) ------------
const L60 = (s) => (s + ' ' + 'x'.repeat(60)).slice(0, 60);
const STATES = {
  email: { next: 'password', form: { head: 'Continue with Email', notes: [{ text: 'Enter the email you use with this service.', error: false, near: 0 }], fields: [{ i: 0, label: 'Email', kind: 'email', max: 0 }], buttons: [{ i: 0, text: 'Continue', main: true }] } },
  password: { form: { head: 'Sign In', notes: [], fields: [{ i: 0, label: 'Password', kind: 'password', max: 0 }], buttons: [{ i: 0, text: 'Continue', main: true }, { i: 1, text: 'Forgot password?', main: false }] } },
  code: { form: { head: 'Two-Factor Authentication', notes: [{ text: 'Enter the verification code sent to your devices.', error: false, near: 0 }], fields: [{ i: 0, label: 'Code', kind: 'code', max: 6, num: true }], buttons: [{ i: 2, text: 'Didn’t get a verification code?', main: false }] } },
  error: { form: { head: 'Sign In', notes: [{ text: 'Your account or password was entered incorrectly.', error: true, near: 1 }], fields: [{ i: 0, label: 'Email', kind: 'email', max: 0 }, { i: 1, label: 'Password', kind: 'password', max: 0 }], buttons: [{ i: 0, text: 'Continue', main: true }] } },
  long: { form: { head: L60('Confirm the household this device belongs to before going on'), notes: [{ text: L60('A long line from the service, said before the boxes below it'), error: false, near: 0 }],
    fields: [{ i: 0, label: L60('Your first and last name exactly as they appear on the account'), kind: 'text', max: 0 }, { i: 1, label: L60('The email address or phone number the account was opened with'), kind: 'email', max: 0 }, { i: 2, label: L60('The password you chose for this account the last time you set it'), kind: 'password', max: 0 }],
    buttons: [{ i: 0, text: 'Continue', main: true }, { i: 1, text: L60('Use a different way of signing in to this account instead'), main: false }, { i: 2, text: 'Forgot password?', main: false }, { i: 3, text: L60('Create a new account with this service and come back here'), main: false }] } },
  busy: { busy: { sk: 'appletv', svc: 'Apple TV', screen: 'Living room TV', title: 'Severance', n: 3, here: false, signin: false } },
  expired: { expired: true },
};
const ORDER = Object.keys(STATES);

// ---- The stand-in server: public/ as it is, and every address these pages ask ---------------------------------------
const posts = [], gets = [];
const app = express();
app.use(express.json());
const answer = (res, name, over) => {
  const s = STATES[name];
  if (!s || s.expired) return res.status(403).json({ state: 'error', error: 'That code expired. Scan the code on the vehicle again.' });
  if (s.busy && !over) return res.json({ state: 'busy', inUse: s.busy });
  res.set('Cache-Control', 'no-store').json({ state: 'form', form: (s.form || STATES.email.form) });
};
// A code is "<who>.<step>": the step it answers, and whose it is (the phone's and the computer's run side by side).
const stepOf = (code) => String(code).split('.').pop();
for (const p of ['/api/appletv/signin/:code', '/api/netflix/signin/:code', '/api/web/:svc/signin/:code']) {
  app.get(p, (req, res) => { gets.push({ code: req.params.code, over: req.query.over || '' }); answer(res, stepOf(req.params.code), req.query.over); });
  app.post(p, async (req, res) => { await wait(250); posts.push({ path: req.path, code: req.params.code, body: req.body }); const s = STATES[stepOf(req.params.code)]; answer(res, s && s.next ? s.next : stepOf(req.params.code), req.body && req.body.over); });
}
// The app itself, enough of it to reach a service's sign-in card: signed in, nothing added, Apple TV and Netflix offered.
const SESSION = { authed: true, role: 'owner', version: 'stand-in', sources: [{ id: 'yt', kind: 'youtube', type: 'watch', name: 'YouTube', librariesChosen: true, youtube: true, signedIn: false }], pins: [], notices: [], friendRequests: 0, friendAsking: [], nameNow: [], newsSeen: '9999', tipsSeen: [], profile: { id: null, chosen: true, ask: false },
  appletvOk: true, appletvListed: true, appletv: false, netflixOk: true, netflix: false, watchAlong: false };
const cookie = (req, k) => (String(req.headers.cookie || '').match(new RegExp(`(?:^|; )${k}=([^;]*)`)) || [])[1] || '';
const pair = (req, res) => res.json({ code: decodeURIComponent(cookie(req, 'st')), pretty: '', expiresIn: 600, url: '', qr: '<svg viewBox="0 0 1 1"></svg>' });
app.get('/api/session', (req, res) => res.json(SESSION));
app.get('/api/profiles', (req, res) => res.json({ profiles: [] }));
app.get('/api/appletv/home', (req, res) => res.json({ signedIn: false }));
app.post('/api/appletv/pair', pair);
app.get('/api/netflix/status', (req, res) => res.json({ available: true, signedIn: false, kept: false }));
app.post('/api/netflix/pair', pair);
app.get('/api/car/events', (req, res) => res.status(204).end());
app.all(/^\/api\//, (req, res) => res.json({}));
app.use(express.static(PUBLIC));
const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;

// ---- Chrome, driven over its DevTools protocol (headless-chrome.mjs) ------------------------------------------------------
let browser = null;
async function cleanup() { if (browser) await browser.cleanup(); server.close(); }
const guard = setTimeout(async () => { console.log('FAIL the test took over 90 s: stopped'); await cleanup(); process.exit(1); }, 90e3);
const SIZES = [PHONE, DESK];

// ---- Measured in the page ---------------------------------------------------------------------------------------------
// What a page drew of the form, and everything wrong with it at this size. Runs in the page (no closures).
function measure(phone) {
  const root = document.querySelector('.setup-card') || document.querySelector('#ask');
  const W = innerWidth, H = innerHeight;
  const out = { overflow: [], outside: [], covered: [], underX: [], clipped: [], tight: [], narrow: [], boxFont: [], short: [], small: [], meta: '', fields: [] };
  const name = (el) => { if (!el) return 'nothing'; const t = (el.textContent || '').trim().replace(/\s+/g, ' '); return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/)[0] : ''}${t ? ` “${t.slice(0, 28)}”` : el.getAttribute('aria-label') ? ` [${el.getAttribute('aria-label')}]` : ''}`; };
  const shown = (el) => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const lines = (el) => { const res = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { if (!n.textContent.trim()) continue; const rg = document.createRange(); rg.selectNodeContents(n); res.push(...[...rg.getClientRects()].filter(x => x.width > 0.5)); } return res; };
  const meets = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const px = (el) => parseFloat(getComputedStyle(el).fontSize);
  const de = document.documentElement;
  if (de.scrollWidth > W) out.overflow.push(`the page is ${de.scrollWidth}px wide on a ${W}px screen`);
  const meta = document.querySelector('meta[name="viewport"]');
  out.meta = meta ? meta.content : '';
  const close = root.querySelector('.sc-close');
  const TEXT = 'h1, .nfp-step, #step, .nfp-note, .nfp-field > label, .nfp-err, p.err, .ph-cap, .nf-note';
  const items = [...root.querySelectorAll(`${TEXT}, input, button`)].filter(shown);
  for (const el of items) {
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect(), c = root.getBoundingClientRect(), x = close && close.getBoundingClientRect();
    if (r.left < -0.5 || r.right > W + 0.5) out.overflow.push(`${name(el)} reaches ${Math.round(r.left)}–${Math.round(r.right)}px on a ${W}px screen`);
    if (r.left < c.left - 0.5 || r.right > c.right + 0.5 || r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5) out.outside.push(`${name(el)} sticks out of its card`);
    const text = el.matches('input') ? [] : lines(el);
    if (el !== close && x) for (const t of text) if (meets(t, x)) { out.underX.push(`${name(el)} is under the card’s X`); break; }
    // Under anything: the middle, and both ends of every line of its words, find it (or what is in it) on top.
    const pts = [[r.left + r.width / 2, r.top + r.height / 2], ...text.flatMap(t => [[t.left + 1, t.top + t.height / 2], [t.right - 1, t.top + t.height / 2]])];
    for (const [px_, py] of pts) {
      if (px_ < 0 || px_ >= W || py < 0 || py >= H) continue;
      const hit = document.elementFromPoint(px_, py);
      if (!hit || !(hit === el || el.contains(hit))) { out.covered.push(`${name(el)} is under ${name(hit)}`); break; }
    }
    if (!el.matches('input') && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') out.clipped.push(`${name(el)} is cut off (${el.scrollWidth}px in ${el.clientWidth}px)`);
    for (const t of text) if (t.right > c.right + 0.5 || t.left < c.left - 0.5) { out.clipped.push(`${name(el)}: its words run out of the card`); break; }
    // A button's words (two lines of a long one too) clear of its rounded edges.
    if (el.matches('button') && text.length && (Math.min(...text.map(t => t.top)) < r.top + 6 || Math.max(...text.map(t => t.bottom)) > r.bottom - 6)) out.tight.push(`${name(el)}: its words touch its edges`);
    // A box wide enough for an ordinary email address (320px), or as wide as its card lets it be.
    if (el.matches('.nfp-field input') && r.width < Math.min(320, root.clientWidth - 48)) out.narrow.push(`${name(el)} ${Math.round(r.width)}px wide`);
    if (el.matches('input') && px(el) < 16) out.boxFont.push(`${name(el)} ${px(el)}px`);
    if (phone && el.matches('input, button') && r.height < 44 - 0.5) out.short.push(`${name(el)} ${Math.round(r.height)}px tall`);
    if (phone && el.matches(TEXT) && text.length && px(el) < 15) out.small.push(`${name(el)} ${px(el)}px`);
    if (phone && el.matches('button') && text.length && px(el) < 15) out.small.push(`${name(el)} ${px(el)}px`);
  }
  out.fields = [...root.querySelectorAll('.nfp-field input')].map(b => ({ i: b.dataset.i, type: b.type, autocomplete: b.getAttribute('autocomplete'), inputmode: b.getAttribute('inputmode'), enterkeyhint: b.getAttribute('enterkeyhint'), font: px(b) }));
  scrollTo(0, 0);
  return out;
}
// The parts of the form wherever it is drawn: a phone page's (#ask) or the app's card's (.setup-card).
const PARTS = `(() => { const root = document.querySelector('.setup-card') || document.querySelector('#ask'); return { root, form: root && root.querySelector('form.nfp-form'), step: root && root.querySelector('.nfp-step, #step'), err: root && root.querySelector('p.err[role=alert]') }; })()`;

// ---- Where the form is drawn ------------------------------------------------------------------------------------------
const SURFACES = [
  { id: 'web-appletv', url: (c) => `web.html#s=appletv&c=${c}`, title: 'Sign in to Apple TV', svc: 'appletv' },
  { id: 'netflix-phone', url: (c) => `netflix.html#c=${c}`, title: 'Sign in to Netflix', svc: 'netflix' },
  { id: 'card-appletv', url: () => 'index.html#/appletv', title: 'Sign in to Apple TV', svc: 'appletv', card: true },
  { id: 'card-netflix', url: () => 'index.html#/netflix', title: 'Sign in to Netflix', svc: 'netflix', card: true },
];
const READY = {
  form: (n) => `(() => { const p = ${PARTS}; return !!(p.form && p.form.querySelector('.nfp-btns') && p.form.querySelectorAll('.nfp-field').length === ${n}); })()`,
  error: `(() => { const p = ${PARTS}; return !!(p.form && p.form.querySelector('.nfp-field .nfp-err')); })()`,
  busy: `(() => { const p = ${PARTS}; return !!(p.form && p.form.querySelector('[data-go]')); })()`,
  expired: `(() => { const p = ${PARTS}; return !!(p.err && p.err.textContent.trim()); })()`,
};
const postsFor = (code) => posts.filter(p => p.code === code);
const waitPosts = async (code, n, ms = 4000) => { const end = Date.now() + ms; while (postsFor(code).length < n && Date.now() < end) await wait(30); await wait(150); return postsFor(code); }; // (and a moment more: a second one would show)

async function runSize(tab) {
  const z = tab.size.id, phone = tab.size.mobile;
  const metaSeen = new Map();
  for (const sf of SURFACES) {
    for (const st of ORDER) {
      const code = `${z}-${sf.id}.${st}`, where = `${sf.id} ${z} ${st}:`;
      await tab.go(sf.url(code), { st: code });
      const S = STATES[st];
      const ready = S.expired ? READY.expired : S.busy ? READY.busy : st === 'error' ? READY.error : READY.form(S.form.fields.length);
      const drawn = await tab.until(ready);
      ok(drawn, `${where} the step is drawn`);
      if (!drawn) { await tab.shot(`${sf.id}-${z}-${st}`); console.log(`     page errors: ${tab.errors.slice(-3).join(' | ') || 'none'}`); continue; }
      await tab.call(() => document.fonts.ready.then(() => true));
      const m = await tab.call(measure, phone);
      await tab.shot(`${sf.id}-${z}-${st}`);
      const none = (list, what) => ok(!list.length, `${where} ${what}${list.length ? ` (${list.slice(0, 4).join('; ')})` : ''}`);
      none(m.overflow, 'nothing wider than the screen');
      none(m.outside, 'every line, box and button inside its card');
      none(m.underX, 'no words under the card’s X');
      none(m.covered, 'nothing under anything else');
      none(m.clipped, 'no words cut off');
      none(m.tight, 'every button’s words clear of its edges');
      none(m.narrow, 'boxes wide enough for an email address');
      none(m.boxFont, 'boxes at 16px or more (no zoom on an iPhone)');
      if (phone) { none(m.short, 'boxes and buttons 44px tall or more'); none(m.small, 'the form’s words 15px or more'); }
      if (!metaSeen.has(sf.url(''))) { metaSeen.set(sf.url(''), 1); ok(m.meta.includes('width=device-width') && !/user-scalable\s*=\s*(no|0)/i.test(m.meta) && !/maximum-scale\s*=\s*1(\.0*)?(\D|$)/.test(m.meta), `${sf.id} ${z}: pinch zoom allowed (${m.meta})`); }
      // What each box is made as, for its password manager and keyboard.
      if (S.form) {
        const want = { email: (f) => ['username', 'email'].includes(f.autocomplete) && f.inputmode === 'email' && f.type === 'email', password: (f) => f.autocomplete === 'current-password' && f.type === 'password', code: (f) => f.autocomplete === 'one-time-code' && f.inputmode === 'numeric', text: () => true };
        const bad = S.form.fields.filter((d, k) => !m.fields[k] || !want[d.kind](m.fields[k])).map(d => `${d.kind}: ${JSON.stringify(m.fields[S.form.fields.indexOf(d)])}`);
        ok(!bad.length, `${where} each box made for its kind (password manager, keyboard)${bad.length ? ` (${bad.join('; ')})` : ''}`);
      }
      await behave(tab, sf, st, code, where);
    }
  }
}

// What the form does with a finger or keys, read back from what reached the stand-in.
async function behave(tab, sf, st, code, where) {
  const P = (expr) => tab.ev(`(() => { const p = ${PARTS}; return ${expr}; })()`);
  if (st === 'email') {
    ok(await P(`p.step.textContent === 'Continue with Email' && getComputedStyle(p.step).display !== 'none'`), `${where} the service’s step is the line under the heading`);
    await tab.call(() => document.querySelector('.nfp-field input').focus());
    await tab.type('ann@example.com');
    await tab.press('.nfp-btns button[type=submit]');
    const got = await waitPosts(code, 1);
    ok(got.length === 1 && JSON.stringify(got[0].body) === JSON.stringify({ fields: { 0: 'ann@example.com' }, press: 0 }), `${where} Continue sends what was typed, once (${JSON.stringify(got.map(g => g.body))})`);
    ok(await tab.until(`(() => { const p = ${PARTS}; return !!p.form.querySelector('input[type=password]'); })()`, 4000), `${where} the next step (the password) comes up`);
  }
  if (st === 'password') {
    ok(await P(`getComputedStyle(p.step).display === 'none'`), `${where} a heading that only says “Sign In” is left out`);
    const eye = '.nfp-field button[data-eye]';
    ok(await P(`!!p.form.querySelector('${eye}')`), `${where} the password box has its eye`);
    await tab.call(() => document.querySelector('.nfp-field input').focus());
    await tab.type('hunter2 x');
    await tab.press(eye);
    const shownNow = await P(`[p.form.querySelector('.nfp-field input').type, p.form.querySelector('${eye}').getAttribute('aria-pressed'), document.activeElement === p.form.querySelector('.nfp-field input')]`);
    await tab.press(eye);
    const hidden = await P(`[p.form.querySelector('.nfp-field input').type, p.form.querySelector('${eye}').getAttribute('aria-pressed'), p.form.querySelector('.nfp-field input').getAttribute('autocomplete')]`);
    ok(shownNow[0] === 'text' && shownNow[1] === 'true' && hidden[0] === 'password' && hidden[1] === 'false' && hidden[2] === 'current-password', `${where} the eye shows the password and hides it again (${JSON.stringify([shownNow, hidden])})`);
    ok(shownNow[2] === true, `${where} the eye leaves the box with the keyboard`);
    await tab.call(() => document.querySelector('.nfp-field input').focus());
    await tab.enter();
    const got = await waitPosts(code, 1);
    ok(got.length === 1 && JSON.stringify(got[0].body) === JSON.stringify({ fields: { 0: 'hunter2 x' }, press: 0 }), `${where} Enter in the last box sends the step, once (${JSON.stringify(got.map(g => g.body))})`);
  }
  if (st === 'code') {
    ok(await P(`p.step.textContent === 'Two-Factor Authentication'`), `${where} the code step’s own heading is the line under the heading`);
    await tab.call(() => document.querySelector('.nfp-field input').focus());
    await tab.type('123 456');
    const v = await P(`p.form.querySelector('.nfp-field input').value`); // (before the answer: the stand-in takes a quarter second)
    const got = await waitPosts(code, 1);
    ok(v === '123456' && got.length === 1 && JSON.stringify(got[0].body) === JSON.stringify({ fields: { 0: '123456' }, press: 0 }), `${where} a pasted “123 456” becomes 123456 and goes by itself, once (${v}; ${JSON.stringify(got.map(g => g.body))})`);
  }
  if (st === 'error') {
    const e = await P(`(() => { const f = p.form.querySelector('.nfp-field[data-f="1"]'), e = f && f.querySelector('.nfp-err'), b = f && f.querySelector('input'); return e ? [e.getAttribute('role'), b.getAttribute('aria-invalid'), (b.getAttribute('aria-describedby') || '').split(' ').includes(e.id), e.textContent] : null; })()`);
    ok(e && e[0] === 'alert' && e[1] === 'true' && e[2], `${where} the error is under the box it is about, said out loud, and tied to the box (${JSON.stringify(e)})`);
  }
  if (st === 'long') {
    await tab.call(() => document.querySelector('.nfp-field input').focus());
    await tab.type('Ann Example');
    await tab.enter();
    await wait(200);
    const at = await P(`document.activeElement && document.activeElement.dataset.i`);
    ok(at === '1' && !postsFor(code).length, `${where} Enter in the first of three boxes goes on to the next and sends nothing (in box ${at}; ${postsFor(code).length} sent)`);
  }
  if (st === 'busy') {
    const b = await P(`[p.step.textContent, [...p.form.querySelectorAll('button')].map(x => x.textContent)]`);
    ok(/is playing on Living room TV/.test(b[0]) && JSON.stringify(b[1]) === JSON.stringify(['Sign in now', 'Not now']), `${where} another screen playing it is asked about first (${JSON.stringify(b)})`);
    await tab.press('[data-go="3"]');
    ok(await tab.until(READY.form(1), 4000) && gets.some(g => g.code === code && g.over === '3'), `${where} “Sign in now” asks again over it and the form comes up`);
  }
  if (st === 'expired') {
    const e = await P(`[p.err.textContent, p.err.getAttribute('role'), [...p.form.querySelectorAll('button')].map(x => x.textContent)]`);
    ok(sf.card ? e[0] === 'That sign-in ended.' && e[2][0] === 'Start again' : /That code expired/.test(e[0]) && !e[2].length, `${where} an ended code is said${sf.card ? ', with Start again' : ''} (${JSON.stringify(e)})`);
    ok(e[1] === 'alert', `${where} the error line is said out loud (role=alert)`);
    const line = await P(`[p.step.textContent, getComputedStyle(p.step).display]`);
    ok(line[1] === 'none', `${where} nothing above it still says it is starting (${JSON.stringify(line[0])})`);
  }
}

let crashed = null;
try {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  browser = await startChrome(CHROME);
  const tabs = [];
  for (const z of SIZES) tabs.push(await openTab(browser, z, { base: BASE, shots: SHOTS }));
  await Promise.all(tabs.map(runSize));
  for (const t of tabs) ok(!t.errors.length, `${t.size.id}: no script errors in the pages${t.errors.length ? ` (${[...new Set(t.errors)].slice(0, 3).join(' | ')})` : ''}`);
} catch (err) { crashed = err; }
clearTimeout(guard);
await cleanup();
if (crashed) { console.log(`FAIL ${crashed.stack || crashed}`); failed++; }
console.log(`\ndevices: ${passed} passed, ${failed} failed, ${((Date.now() - t0) / 1000).toFixed(1)} s${SHOTS ? ` (pictures in ${SHOTS})` : ''}`);
process.exit(failed ? 1 : 0);
