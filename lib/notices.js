// A service ended someone's saved sign-in (the password changed, the account signed out everywhere, the service
// stopped trusting this server). The person is told on their own vehicle: a tip out of the settings button naming it
// with its Sign in (public/signedout.js), the service's tile saying Sign in, and its row under Settings → Sources saying
// to sign in again. The owner is the same as a friend here, and also gets the server's notification (server.js).
//
// ONE call from a service does it: notices.ended(person, 'id'), where the id is the service's in
// public/services.js and the person is whichever of the two forms the service keeps ('owner' / the friend's
// uid, or 'owner' / 'f:<uid>'). Nothing else is needed: the notice goes by itself once the person is signed
// in to that service again (server.js asks each service, `signedInTo`), and after two weeks if they never do.
// A media source (Plex, Jellyfin, a Live TV login) is told under its own source id, and its notice goes once that
// source answers again (lib/sources.js). What finds an ending ahead of time is lib/signins.js.
import * as config from './config.js';
import * as log from './log.js';

const KEEP_MS = 14 * 24 * 3600e3;
const uidOf = (person) => String(person || '').replace(/^f:/, '').split(/[:|]/)[0] || 'owner';
const all = () => config.get().notices || {};
let onEnded = () => {};
/** fn(uid, service): told once per ended sign-in (the server passes it on to the person's screens). */
export const setOnEnded = (fn) => { onEnded = fn; };

export function ended(person, service) {
  const uid = uidOf(person), mine = { ...(all()[uid] || {}) };
  if (mine[service]) return; // (said already)
  mine[service] = Date.now();
  log.note({ svc: service, op: 'sign-in ended by the service', who: uid === 'owner' ? 'owner' : `friend:${uid}` });
  config.update({ notices: { ...all(), [uid]: mine } });
  try { onEnded(uid, service); } catch {}
}
export function clear(person, service) {
  const uid = uidOf(person), mine = { ...(all()[uid] || {}) };
  if (!(service in mine)) return;
  delete mine[service];
  const next = { ...all() };
  if (Object.keys(mine).length) next[uid] = mine; else delete next[uid];
  config.update({ notices: next });
}
/** This person's notices, newest first: [{id, at}]. `signedIn(id, at)` says a service is signed in again since (its notice goes). */
export function of(person, signedIn = () => false) {
  const uid = uidOf(person), out = [];
  for (const [id, at] of Object.entries(all()[uid] || {})) {
    let back = false;
    try { back = !!signedIn(id, at); } catch {}
    if (back || Date.now() - at > KEEP_MS) clear(uid, id); else out.push({ id, at });
  }
  return out.sort((a, b) => b.at - a.at);
}
/** Everything of one person's (a friend switched off). */
export function forget(person) { const uid = uidOf(person); if (all()[uid]) { const next = { ...all() }; delete next[uid]; config.update({ notices: next }); } }

// ---- The tips that tell of them (public/signedout.js, public/info.js) ----------------------------------------------------
// Put away (dismissed, or its Sign in or Review opened), a tip stays away for what it named: kept per person (their account
// and profile, as newsSeen), so it doesn't come back on another of their screens. Something it didn't name (a service that
// signs out later, a new request to join) brings it back. Each thing is named `<id>:<when>`: the same service signing out
// again another day is new. `following` is the info (i) button's: the screens following this one that the person has
// seen (named `<id>:0`, cleared once none follows).
const TIPS = ['signedout', 'requests', 'following'];
const seenAll = () => config.get().tipsSeen || {};
/** What this person has put away, by tip: {signedout: [...], requests: [...], following: [...]}. */
export function tipsSeen(key) {
  const mine = seenAll()[String(key)] || {};
  return Object.fromEntries(TIPS.map(t => [t, Array.isArray(mine[t]) ? mine[t] : []]));
}
/** The tip `tip` was put away while it named `names`. False for a tip or names that aren't ours. */
export function tipSeen(key, tip, names) {
  if (!TIPS.includes(tip) || !Array.isArray(names) || names.length > 50 || !names.every(n => typeof n === 'string' && /^[\w.-]{1,80}:\d{1,15}$/.test(n))) return false;
  const all = { ...seenAll() };
  all[String(key)] = { ...tipsSeen(key), [tip]: [...new Set(names)] };
  config.update({ tipsSeen: all });
  return true;
}
