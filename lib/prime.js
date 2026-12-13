// Amazon Prime Video: each person's own account, signed in the way its app on a TV signs in.
//
// The vehicle shows a short code, the person approves it at amazon.com/code, and Amazon pairs a
// "device" to their account. No password ever passes through TesFlix: the person types it only on
// Amazon's own page. The pairing gives back a renewing token and, more useful here, a set of
// website cookies — the same cookies a browser signed in to primevideo.com would hold. Those are
// handed to the person's hidden Chrome on the server (lib/primeplay.js), which is what actually
// plays the protected video, as Netflix's and YouTube TV's do.
//
// The pure reader accountOf() turns Amazon's register answer into what is stored, so a test can
// check it with a sample object and no network.
//
// On and listed by default on a Linux server; PRIMEVIDEO=0 takes it off (on() false, every route 404).
import crypto from 'node:crypto';
import * as config from './config.js';
import * as who from './who.js';
import * as notices from './notices.js';
import { refusedGrant } from './signins.js';
import { stage } from './stage.js';

const fail = (message, status = 502, code) => Object.assign(new Error(message), { status, code });

// The account's region, as a domain. US is amazon.com; stored per account so it can vary later.
const DEFAULT_DOMAIN = 'amazon.com';
const apiBase = (domain) => `https://api.${domain || DEFAULT_DOMAIN}`;
const authDomain = (domain) => `api.${domain || DEFAULT_DOMAIN}`;
const codeUrl = (domain) => `https://www.${domain || DEFAULT_DOMAIN}/code`;

// Amazon's device identifiers for the pairing. The code-approval flow (a short code typed at
// amazon.com/code) is accepted for this device profile; the fields must match the device type
// Amazon knows, or it answers "device information is invalid". These values describe a mobile
// app profile that pairs by code and returns the account's website cookies, which is what the
// player needs. They are fragile and known to shift: change them here together if Amazon moves
// them. (The account's own Prime Video device profile pairs a different, clunkier way — a
// browser sign-in and a pasted redirect — so the code flow uses this profile.)
const DEVICE_TYPE = 'A2CZJZGLK2JJVM';
const APP = { name: 'Audible', version: '4.60', model: 'iPhone', os: '26.2', software: '46000856' };
const DEVICE_NAME = '%FIRST_NAME%%FIRST_NAME_POSSESSIVE_STRING%%DUPE_STRATEGY_1ST%Audible for iPhone';
// The request looks like that app's: Amazon checks the agent against the device type.
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const headersFor = (domain) => ({ 'content-type': 'application/json', accept: 'application/json', 'user-agent': UA, 'x-amzn-identity-auth-domain': authDomain(domain) });

/** A stable 40-character serial, one per person, reused across sign-ins (a shorter one is throttled). */
const SERIAL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const makeSerial = () => Array.from(crypto.randomBytes(40), (b) => SERIAL_CHARS[b % SERIAL_CHARS.length]).join('');
/** Strip the quotes Amazon wraps a cookie value in. */
const unquote = (v) => String(v == null ? '' : v).replace(/^"([\s\S]*)"$/, '$1');

// ---- Whose it is (each person their own account) -------------------------------------------
const state = () => config.get().prime || {};
const saved = (key) => (state().accounts || {})[key] || null;
function setAccount(key, acc) {
  const all = { ...(state().accounts || {}) };
  if (acc) all[key] = acc; else delete all[key];
  config.update({ prime: { ...state(), accounts: all } });
}
// The serial is kept apart from the account so it survives a sign-out and the same one is paired next time.
function serialFor(key) {
  const acc = saved(key);
  if (acc && acc.serial) return acc.serial;
  const serials = { ...(state().serials || {}) };
  if (!serials[key]) { serials[key] = makeSerial(); config.update({ prime: { ...state(), serials } }); }
  return serials[key];
}

/** On this server at all? On Linux unless PRIMEVIDEO=0 (then every route answers 404). */
export const on = () => process.platform === 'linux' && stage('PRIMEVIDEO', 'listed') !== 'off';
/** Offered to everyone here? Listed by default (lib/stage.js); PRIMEVIDEO=0 is the one way to take it away. */
export const listed = () => on() && stage('PRIMEVIDEO', 'listed') === 'listed';
/** Has this person an Amazon Prime Video account paired here? */
export const signedIn = () => !!saved(who.acct());
/** On, and this person is signed in. */
export const enabled = () => on() && signedIn();
/** The person's display name for Settings, or ''. */
export const account = () => (saved(who.acct()) || {}).name || '';
/** What Prime Video plays on this server: SD only (software Widevine L3 on Linux is held to ~540p,
 *  confirmed 2026-12-07). A short word the front-end and the item metadata can show. */
export const quality = () => 'SD';

// ---- Signing in: a code approved at amazon.com/code -----------------------------------------
const pending = new Map(); // person -> {serial, domain, deviceType, publicCode, privateCode, until, every, last, state}

/** Ask Amazon for a code pair. Returns {code, url, expires}: the code to show, where to approve it, seconds left. */
export async function startSignin() {
  const key = who.acct();
  const domain = (saved(key) || {}).domain || DEFAULT_DOMAIN;
  const serial = serialFor(key);
  let r, j;
  try {
    r = await fetch(`${apiBase(domain)}/auth/create/codepair`, {
      method: 'POST',
      headers: headersFor(domain),
      body: JSON.stringify({ code_data: { device_serial: serial, device_type: DEVICE_TYPE, domain: 'Device' }, code_properties: { code_duration: '600', code_length: '5' } }),
      signal: AbortSignal.timeout(15000),
    });
    j = await r.json().catch(() => ({}));
  } catch { throw fail('Couldn’t reach Amazon to start the sign-in. Try again in a moment.'); }
  if (!r.ok || !j.public_code || !j.private_code) throw fail('Amazon didn’t give a sign-in code. Try again in a moment.');
  const every = Math.max(5, Number(j.polling_interval_in_seconds) || 5) * 1000;
  const until = Date.now() + (Number(j.expires_in) || 600) * 1000;
  pending.set(key, { serial, domain, deviceType: DEVICE_TYPE, publicCode: String(j.public_code), privateCode: String(j.private_code), until, every, last: 0, state: 'waiting' });
  return { code: String(j.public_code), url: codeUrl(domain), expires: Math.round((until - Date.now()) / 1000) };
}

/** The body Amazon's register endpoint wants for a code pairing that returns website cookies. */
function registerBody(p) {
  return {
    auth_data: { code_pair: { public_code: p.publicCode, private_code: p.privateCode }, use_global_authentication: 'true' },
    registration_data: { domain: 'Device', app_name: APP.name, app_version: APP.version, device_type: p.deviceType, device_serial: p.serial, device_name: DEVICE_NAME, device_model: APP.model, os_version: APP.os, software_version: APP.software },
    requested_token_type: ['bearer', 'mac_dms', 'website_cookies'],
    cookies: { website_cookies: [], domain: `.${p.domain}` },
    requested_extensions: ['device_info', 'customer_info'],
  };
}

/** Poll Amazon once. {done:false} while the code is still to be approved; {done:true, name} once it is;
 *  throws a readable error on a hard failure. Asks Amazon no faster than it allows. */
export async function pollSignin() {
  const key = who.acct(), p = pending.get(key);
  if (!p) return signedIn() ? { done: true, name: account() } : { done: false };
  if (p.state === 'done') { pending.delete(key); return { done: true, name: account() }; }
  if (Date.now() > p.until) { pending.delete(key); throw fail('The code expired before it was approved. Start the sign-in again.', 408, 'PRIME_CODE_EXPIRED'); }
  if (Date.now() - p.last < p.every) return { done: false };
  p.last = Date.now();
  let r, j;
  try {
    r = await fetch(`${apiBase(p.domain)}/auth/register`, {
      method: 'POST',
      headers: { ...headersFor(p.domain), 'accept-language': 'en-US' },
      body: JSON.stringify(registerBody(p)),
      signal: AbortSignal.timeout(20000),
    });
  } catch { return { done: false }; } // (a dropped connection: the next poll tries again)
  if (r.status === 401) return { done: false }; // not approved yet
  if (r.status === 429 || r.status >= 500) { p.every = Math.min(60000, p.every * 2); return { done: false }; } // busy: back off
  j = await r.json().catch(() => ({}));
  if (!r.ok) throw fail(messageOf(j) || `Amazon refused the sign-in (${r.status}). Start it again.`, 502, 'PRIME_SIGNIN_FAILED');
  const acc = accountOf(j, p.serial, p.deviceType, p.domain);
  if (!acc || !acc.cookies.length) throw fail('Amazon’s sign-in didn’t return what Prime Video needs. Start it again.', 502, 'PRIME_SIGNIN_FAILED');
  setAccount(key, acc);
  p.state = 'done';
  pending.delete(key);
  return { done: true, name: acc.name };
}

/** A readable reason out of Amazon's error answer, if it carries one. */
export function messageOf(j) {
  const e = j && (j.response || j);
  const msg = e && (e.error && (e.error.message || e.error.detail)) || (e && e.message);
  return typeof msg === 'string' ? msg.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
}

/** Turn Amazon's register answer into what is stored: {name, domain, serial, deviceType, refresh, cookies, at}.
 *  Pure, so a test can check it with a sample object and no network. null when the answer has nothing usable. */
export function accountOf(registerJson, serial, deviceType, domain) {
  const succ = (registerJson && registerJson.response && registerJson.response.success) || {};
  const tokens = succ.tokens || {};
  const bearer = tokens.bearer || {};
  const cust = (succ.extensions || {}).customer_info || {};
  const cookiesRaw = Array.isArray(tokens.website_cookies) ? tokens.website_cookies : [];
  const cookies = cookiesRaw
    .map((c) => ({ name: String((c && c.Name) || ''), value: unquote(c && c.Value) }))
    .filter((c) => c.name);
  const refresh = String(bearer.refresh_token || '');
  const at = String(bearer.access_token || '');
  if (!refresh && !cookies.length) return null;
  const name = nameOf(cust);
  return { name, domain: domain || DEFAULT_DOMAIN, serial: String(serial || ''), deviceType: String(deviceType || DEVICE_TYPE), refresh, cookies, at };
}

/** A plain display name from Amazon's customer_info, or ''. (Only the name is kept, never an id or address.) */
export function nameOf(cust) {
  const s = typeof (cust && cust.name) === 'string' ? cust.name : typeof (cust && cust.given_name) === 'string' ? cust.given_name : '';
  const out = String(s).replace(/[\u0000-\u001f<>]/g, '').trim();
  return out.length >= 1 && out.length <= 80 ? out : '';
}

/** What the player's Chrome needs to be signed in as this person: {cookies, domain}; null when they aren't. */
export function credentials() {
  const acc = saved(who.acct());
  return acc ? { cookies: acc.cookies || [], domain: acc.domain || DEFAULT_DOMAIN } : null;
}

/** Sign this person out here: forget the account (its serial too). The device stays registered on Amazon's
 *  side — deregistering it there is later work (TODO: call /auth/deregister on sign-out). */
export function signOut() {
  const key = who.acct();
  pending.delete(key);
  setAccount(key, null);
  config.dropKeys('prime', (k) => k === key);
}

/** Amazon ended this person's sign-in (its page shows its own Sign In where the account was, lib/primeplay.js): the account
 *  is forgotten here (its serial stays, so the next pairing is the same device) and the person is told (lib/notices.js). */
export function ended(key = who.acct()) {
  if (!saved(key)) return;
  setAccount(key, null);
  try { onEnded(key); } catch {}
  notices.ended(key, 'prime');
}
let onEnded = () => {};
/** fn(key): an ending found anywhere (lib/primeplay.js lets go of what it handed the person's tab, so a new sign-in is handed in afresh). */
export const setOnEnded = (fn) => { onEnded = fn; };

// ---- Is the sign-in still good? (lib/signins.js about once a day; Diagnostics) ---------------------
// Amazon's own renewal for a registered device: the kept refresh token for a new access token, as its apps do each hour.
// Nothing is registered or removed, and the access token given is not kept (nothing here uses one). Seen 2026-12-08: a
// good sign-in answers 200 with an access_token; a token Amazon doesn't take, made up or shaped like a real one alike,
// 400 {error: 'InvalidValue', error_description: 'The request has an invalid parameter : source_token'}; no token at all
// 400 'MissingValue'. (A device removed at amazon.com/mycd couldn't be tried without removing the owner's.)
/** Amazon's answer to a renewal: is it Amazon saying this device's sign-in is gone? Only its refusal of the token itself
 *  (InvalidValue naming source_token) or OAuth's invalid_grant, with a 400 or 401. Another parameter named, a missing
 *  value, a 429, a 5xx or anything else is not. */
export function refusedRenewal(status, j) {
  if (refusedGrant(status, j)) return true;
  if (status !== 400 && status !== 401) return false;
  const e = (j && j.response && j.response.error) || {};
  const code = String((j && j.error) || e.code || ''), what = String((j && j.error_description) || e.message || '');
  return code === 'InvalidValue' && /\bsource_token\b/.test(what);
}
/** 'in' (renewed), 'out' (Amazon ended it) or 'unknown' (anything else). */
export function renewalVerdict(status, j) {
  if (status === 200 && j && typeof j.access_token === 'string' && j.access_token) return 'in';
  return refusedRenewal(status, j) ? 'out' : 'unknown';
}
/** For lib/signins.js and Diagnostics: Amazon is asked to renew this person's sign-in. Resolves true when it holds, false
 *  when Amazon ended it (forgotten here and the person told, ended()); throws when Amazon couldn't be asked or said
 *  anything else (nothing changes). */
export async function proveSignin(key = who.acct()) {
  const acc = saved(key);
  if (!acc) return false;
  if (!acc.refresh) throw fail('No renewing token was kept with this sign-in');
  const domain = acc.domain || DEFAULT_DOMAIN;
  let r, j = null;
  try {
    r = await fetch(`${apiBase(domain)}/auth/token`, {
      method: 'POST',
      headers: { ...headersFor(domain), 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ app_name: APP.name, app_version: APP.version, source_token: acc.refresh, source_token_type: 'refresh_token', requested_token_type: 'access_token' }),
      signal: AbortSignal.timeout(15000),
    });
    j = await r.json().catch(() => null);
  } catch { throw fail('Couldn’t reach Amazon'); }
  const v = renewalVerdict(r.status, j);
  if (v === 'in') return true;
  if (v === 'out') { if ((saved(key) || {}).refresh === acc.refresh) ended(key); return false; } // (not a sign-in made again meanwhile)
  throw fail(`Amazon answered ${r.status} to the renewal${j && j.error ? ` (${String(j.error).slice(0, 40)})` : ''}`);
}

/** Forget a friend who is switched off: their account and serial, and any sign-in in progress. */
export function forget(uid) {
  const m = who.keyOf(uid);
  config.dropKeys('prime', m);
  for (const k of [...pending.keys()]) if (m(k)) pending.delete(k);
}

/** For Diagnostics (lib/servicecheck.js): Amazon's own renewal says whether the sign-in holds. Never prints a cookie, a
 *  token or the person's name. */
export async function check() {
  if (!signedIn()) throw new Error('No Amazon Prime Video account is signed in here.');
  if (!(await proveSignin())) throw new Error('Amazon ended the sign-in. Sign in to Prime Video again.');
  return 'signed in';
}
