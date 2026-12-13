// Sign-ins a service has ended, found before the person finds out by tapping. Whatever finds one goes through the
// service's own "ended" path: its stored sign-in and name cleared, and notices.ended() (lib/notices.js) telling them.
//
// What counts as an ending is only the service's own refusal:
//   - an OAuth service answering a renewal with "invalid_grant" (refusedGrant). Never no answer, a timeout or a 5xx, and
//     never "invalid_client" or "unauthorized_client": the client id is ours, and can be read wrong (YouTube's is read
//     off YouTube's own page). Amazon has its own word for it (refusedRenewal, lib/prime.js).
//   - a service's sign-in cookie gone from the person's Chrome after it was seen there in this sign-in (cookieVerdict).
//     Only a cookie's name, site and expiry are ever looked at here, never its value.
//   - a service's own page sending its tab's question on to its sign-in page (pageRule; Netflix).
//
// Two kinds of looking ahead of time:
//   - start(): for the services whose sign-in is a token TesFlix keeps (no Chrome), the service's own renewal or "who am
//     I", one check at a time, at most about once a day for each person and service (each its own moment, so they don't
//     come due together), and only for the people who used TesFlix in the last 14 days. After a start, whatever wasn't
//     looked at in the last 6 hours goes first.
//   - lookCookies(): when a service's Chrome is up for something else (lib/browser.js asks; it is never started for this),
//     at most every few hours a person and service, that service's cookie (cookieRule) is judged from its own profile, or
//     its own service is asked from its tab (pageRule), if it is already up and quiet.
import * as config from './config.js';
import * as log from './log.js';
import * as who from './who.js';

const DAY = 24 * 3600e3, AFTER_START = 6 * 3600e3, START_WINDOW = 2 * 3600e3, FORGET = 30 * DAY;
/** People who haven't used TesFlix for this long aren't checked: a dormant account costs nothing. */
export const ACTIVE_MS = 14 * DAY;
/** A person's Chrome cookies are judged at most this often. */
export const COOKIE_EVERY = 4 * 3600e3;
const whoOf = (uid) => (uid === 'owner' ? 'owner' : `friend:${uid}`);

/** A renewal's answer: is it the service saying this sign-in is over? Only "invalid_grant" (and what `also` names, for a
 *  service that has its own word for it), and only with a 400 or 401. */
export function refusedGrant(status, body, also = []) {
  if (status !== 400 && status !== 401) return false;
  const e = String((body && body.error) || '');
  return e === 'invalid_grant' || also.includes(e);
}

/** What a person's Chrome cookies say of one service's sign-in: 'in', 'out' or 'unknown'. `rule` {host, names}: the
 *  cookie that is there only while signed in, on that exact site. `seen`: it was seen there before in this sign-in.
 *  'out' only when it was seen before and is now gone or has run out; nothing read (an empty list) is 'unknown'. */
export function cookieVerdict(cookies, rule, now = Date.now(), seen = false) {
  if (!Array.isArray(cookies) || !cookies.length || !rule || !Array.isArray(rule.names)) return 'unknown';
  const host = (d) => String(d || '').replace(/^\./, '').toLowerCase();
  const mine = cookies.filter(c => c && rule.names.includes(c.name) && host(c.domain) === rule.host);
  if (mine.some(c => !(Number(c.expires) > 0) || Number(c.expires) * 1000 > now)) return 'in'; // (a cookie with no end, or one not yet run out)
  return seen ? 'out' : 'unknown';
}

// Each person and service its own share of a day (0.9 to 1.1 of one), so checks spread out rather than coming due together.
const spread = (key) => { let h = 0; for (const ch of String(key)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return 0.9 + (h % 1000) / 5000; };
/** Which of `keys` ('uid|service') are due a check, the longest waiting first. `last`: key → when it was last checked. */
export function due(keys, last, now, startedAt) {
  const soon = now - startedAt < START_WINDOW;
  const every = (k) => (soon ? Math.min(AFTER_START, DAY * spread(k)) : DAY * spread(k));
  return keys.filter(k => now - ((last || {})[k] || 0) >= every(k)).sort((a, b) => ((last || {})[a] || 0) - ((last || {})[b] || 0));
}

// Kept in the config: when each was last checked ({at}), and which sign-in cookies have been seen ({seen}).
const state = () => config.get().signins || {};
const keep = (patch) => config.update({ signins: { ...state(), ...patch } });
let timer = null, startedAt = Date.now(), busy = false;

/** One check, the one most due: run in the person's own context. Returns its key, or null when none is due.
 *  `people()`: [{role, uid}]; `checks`: {id: {has(), run()}}. has(): is this person signed in to it here. run(): asks the
 *  service; it resolves when the sign-in holds or the service ended it (the module has then cleared it and told them), and
 *  throws when the service couldn't be asked (nothing changes then). */
export async function one(people, checks, now = Date.now()) {
  const found = new Map();
  for (const p of people()) {
    const c = who.make(p.role, p.uid, null);
    for (const [id, ch] of Object.entries(checks)) {
      let has = false;
      try { has = who.run(c, () => !!ch.has()); } catch {}
      if (has) found.set(`${c.uid}|${id}`, { c, id, ch });
    }
  }
  const last = state().at || {};
  const next = due([...found.keys()], last, now, startedAt)[0];
  if (!next) return null;
  const at = Object.fromEntries(Object.entries(last).filter(([, t]) => now - t < FORGET)); // (what nobody has any more is let go after a month)
  keep({ at: { ...at, [next]: now } });
  const { c, id, ch } = found.get(next);
  try { await who.run(c, () => ch.run()); }
  catch (err) { log.note({ svc: id, op: 'sign-in check', who: whoOf(c.uid), error: `couldn’t ask: ${String((err && err.message) || err).slice(0, 160)}` }); } // (no answer is never an ending: asked again tomorrow)
  return next;
}
/** Begin the checks: the first `first` ms after the start, then one every `gap` ms at most. */
export function start({ people, checks, gap = 60e3, first = 3 * 60e3 }) {
  stop();
  startedAt = Date.now();
  const go = async () => {
    if (!busy) { busy = true; try { await one(people, checks); } catch (err) { console.warn(`Sign-in checks: ${err.message}`); } finally { busy = false; } }
    timer = setTimeout(go, gap); timer.unref();
  };
  timer = setTimeout(go, first); timer.unref();
}
export function stop() { clearTimeout(timer); timer = null; }

// ---- A person's Chrome, up for something else ----------------------------------------------------
const rules = {}; // service -> {host, names, has(uid), ended(uid)} or {ask(uid), has(uid), ended(uid)}
/** A service whose sign-in shows as a cookie in the person's Chrome: {host, names}, has(uid) is a sign-in of theirs kept
 *  here, ended(uid) clears it and tells them (the service's own ended path). */
export function cookieRule(id, rule) { rules[id] = rule; }
/** A service whose cookie says nothing (kept for a visitor too), asked from its own tab instead: ask(uid) resolves 'in',
 *  'out' or 'unknown' from the service's own answer, or null when it had no quiet tab to ask from (asked again at the next
 *  look, not counted). Only 'out' ends it, through ended(uid). Never a tab started or opened for this. */
export function pageRule(id, rule) { rules[id] = rule; }
/** A sign-in began or ended (signed in again, signed out here): a cookie seen in the one before says nothing of it. */
export function forgetSeen(uid, id) { const seen = { ...(state().seen || {}) }, k = `${uid}|${id}`; if (seen[k]) { delete seen[k]; keep({ seen }); } }
const looked = new Map(); // person -> when their cookies were last read
const asked = new Map(); // 'uid|service' -> when a page rule last got an answer
const ending = (uid, id, r, op) => { log.note({ svc: id, op, who: whoOf(uid) }); try { r.ended(uid); } catch (err) { console.warn(`Sign-in checks: ending ${id} failed (${err.message})`); } };
/** The person's Chrome is up. At most every COOKIE_EVERY a person, and only when they have a sign-in a cookie can
 *  speak for: `read()` gives the cookies ({name, domain, expires} each) and each such service is judged by them. A page
 *  rule is asked each look until its service answers, then not again for COOKIE_EVERY. null when nothing was due.
 *  `only`: the service whose own Chrome this is (each has one since 2026-12-10, lib/browser.js): only its sign-in is
 *  judged, from its own profile. `made`: that profile was made as it started; made empty, a cookie seen in the profile
 *  from before says nothing of it (its sign-in is looked for afresh, never ended for it). */
export async function lookCookies(uid, read, now = Date.now(), only = '', made = '') {
  uid = String(uid);
  if (only && made === 'empty') forgetSeen(uid, only);
  const mine = Object.entries(rules).filter(([id, r]) => { if (only && id !== only) return false; try { return !!r.has(uid); } catch { return false; } });
  const byCookie = mine.filter(([, r]) => !r.ask), byPage = mine.filter(([id, r]) => r.ask && now - (asked.get(`${uid}|${id}`) || 0) >= COOKIE_EVERY);
  const lookKey = only ? `${uid}|${only}` : uid;
  const cookiesDue = byCookie.length > 0 && now - (looked.get(lookKey) || 0) >= COOKIE_EVERY;
  if (!cookiesDue && !byPage.length) return null;
  const out = {};
  if (cookiesDue) {
    looked.set(lookKey, now);
    let cookies = null;
    try { cookies = await read(); } catch {}
    const seen = { ...(state().seen || {}) };
    let changed = false;
    for (const [id, r] of byCookie) {
      const k = `${uid}|${id}`, v = cookieVerdict(cookies, r, now, !!seen[k]);
      out[id] = v;
      if (v === 'in' && !seen[k]) { seen[k] = now; changed = true; }
      if (v === 'out') { delete seen[k]; changed = true; ending(uid, id, r, 'sign-in cookie gone from the browser'); }
    }
    if (changed) keep({ seen });
  }
  for (const [id, r] of byPage) {
    let v = null;
    try { v = await r.ask(uid); } catch { v = 'unknown'; }
    if (v == null) continue; // (no quiet tab to ask from: the next look tries again)
    asked.set(`${uid}|${id}`, now);
    out[id] = v === 'in' || v === 'out' ? v : 'unknown';
    if (v === 'out') ending(uid, id, r, 'sign-in refused when asked from its tab');
  }
  return out;
}
