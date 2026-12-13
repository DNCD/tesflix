// Warm on presence. When a person's page opens, or they come back after ten minutes or more away, the hidden Chromes of
// the services they are likeliest to open are started behind, and each one's Home read, so the service is there when it
// is tapped. Starting a Chrome takes about a second and reading a catalogue several more (Apple TV's about 9.5 s), and
// after an update the first opens are slower still: that is the wait this takes away.
//
// Only services on this server that the person is signed in to (each module's own note of it: nothing here ever opens a
// sign-in page), the most recently used first, one at a time, as many as the person's places (browser.PER_PERSON, 4) less
// those of theirs already running (the owner's choice of 2026-12-12: two at most, with a place kept free, before). As the
// server fills, fewer: at most half the places left beyond the two always kept for what people open by hand, rounded up
// (pick()), so the next person to arrive still gets some. Nothing is ever let go to make room, and a service already
// running (so one playing, recording, signing in or being looked at) is left alone.
// Each warmed Chrome is let go by its service's own idle time (browser.IDLE, an hour), as one the person opened; until the
// person opens it, it is the first let go when room is needed (browser.room()).
//
// "Last used" is when the person last opened the service (its Home, or one of its titles: server.js), kept in
// <config>/warm.json, and the last time they played it (lib/sessions.js), whichever is later. A service with neither is
// not warmed: nothing says the person is likely to open it. WARM=0 turns all of this off.
import fs from 'node:fs';
import path from 'node:path';
import { settings } from './config.js';
import * as who from './who.js';
import * as browser from './browser.js';
import * as log from './log.js';
import * as sessions from './sessions.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms).unref());
const AWAY = 10 * 60e3; // (seen again after this long is "back"; and one warm-up a person in this long at most)
export const MOST = browser.PER_PERSON;
export const on = () => process.env.WARM !== '0';

/**
 * Which of a person's services to warm, and in what order. Pure, for the tests.
 *   services  [{id, signedIn, usedAt}]: theirs that are on this server (usedAt: ms, 0 when never)
 *   running   the ids of theirs whose Chrome is running or starting
 *   held      the ids of theirs playing or signing in on one of their screens (lib/players.js)
 *   mine      how many Chromes of theirs run (any service); total: how many run on the server
 *   max, each the server's ceiling and a person's (browser.MAX, browser.PER_PERSON); most: at most this many
 * Answers the ids, the most recently used first: [] when there is no room to spare.
 * The server's share (2026-12-12): two places are always kept free; of the rest, a person gets at most half, rounded up.
 * With the default 10: 9 or more places left gives 4 (all of a person's), 7 or 8 gives 3, 5 or 6 gives 2, 3 or 4 gives 1,
 * 2 or fewer none. (Before, every place but the last two: the third person to arrive got nothing.)
 */
export function pick({ services = [], running = [], held = [], mine = running.length, total = 0, max = browser.MAX, each = browser.PER_PERSON, most = each }) {
  const spare = max - 2 - total, room = Math.min(most, each - mine, spare > 0 ? Math.ceil(spare / 2) : 0);
  if (!(room > 0)) return [];
  return services.filter(s => s && s.signedIn && s.usedAt > 0 && !running.includes(s.id) && !held.includes(s.id))
    .sort((a, b) => b.usedAt - a.usedAt).slice(0, room).map(s => s.id);
}

// ---- When each person last opened each service ------------------------------------------------
// Kept in memory as it happens and written at most once a minute: the order only has to be about right.
const file = () => path.join(settings.configDir, 'warm.json');
let opened = null, writing = null;
const load = () => { if (!opened) { try { opened = JSON.parse(fs.readFileSync(file(), 'utf8')) || {}; } catch { opened = {}; } } return opened; };
/** Write what is pending now (the tests; a pending write is otherwise made a minute after the first change). */
export function flush() {
  clearTimeout(writing); writing = null;
  if (!opened) return;
  try { const t = `${file()}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(opened)); fs.renameSync(t, file()); } catch {}
}
/** Person `w` really opened service `id` (its Home or a title of it, from one of their screens). */
export function used(w, id) {
  if (!w || !table.some(s => s.id === id)) return; // (only the services that can be warmed: an address made up can't add to the file)
  const all = load(), uid = String(w.uid);
  all[uid] = { ...(all[uid] || {}), [id]: Date.now() };
  browser.opened(uid, id); // (a Chrome warmed for it was wanted after all: no longer the first let go)
  if (!writing) { writing = setTimeout(flush, 60e3); writing.unref(); }
}
/** A friend switched off: what was kept of them goes. */
export function forget(uid) {
  uid = String(uid);
  seen.delete(uid); warmed.delete(uid);
  if (load()[uid]) { delete opened[uid]; flush(); }
}
/** When person `uid` last opened or played service `id`, whichever is later (ms; 0 when never). */
export function lastUsed(uid, id) {
  uid = String(uid);
  let at = Number((load()[uid] || {})[id]) || 0;
  const as = uid === 'owner' ? 'owner' : `friend:${uid}`;
  try { for (const s of sessions.recent(Date.now() - 30 * 864e5)) if (s.who === as && s.svc === id) at = Math.max(at, s.end || s.start || 0); } catch {}
  return at;
}

// ---- The services that can be warmed -----------------------------------------------------------
// Set by server.js: [{id, name, signedIn(), read()}], each asked inside the person's context; `held(uid, id)`: playing or
// signing in on one of their screens (lib/players.js). read() is the same Home read the service's own route makes.
let table = [], heldFn = () => false;
export function setup({ services, held }) { table = services || []; if (held) heldFn = held; }

// What is known now, for pick(): inside the person's context (each module's signed-in note is the person's own).
function choose(uid, tried, most) {
  const all = browser.list(), mine = all.filter(b => String(b.uid) === uid);
  const services = table.filter(s => !tried.has(s.id)).map(s => { let signedIn = false; try { signedIn = !!s.signedIn(); } catch {} return { id: s.id, signedIn, usedAt: signedIn ? lastUsed(uid, s.id) : 0 }; });
  return pick({ services, running: mine.map(b => b.name), held: table.map(s => s.id).filter(id => { try { return heldFn(uid, id); } catch { return true; } }),
    mine: mine.length, total: all.length, most });
}

// ---- Presence ----------------------------------------------------------------------------------
const seen = new Map();   // person -> when their page was last seen (GET /api/session)
const warmed = new Map(); // person -> when they were last warmed for
const busy = new Set();   // people being warmed for now
/** Person `w`'s page asked who they are (server.js, after answering). Their first time since the server started, or the
 *  first after ten minutes or more away, the services they are likeliest to open are warmed, behind. */
export function present(w) {
  if (!on() || !w || !table.length) return;
  const uid = String(w.uid), now = Date.now(), last = seen.get(uid) || 0;
  seen.set(uid, now);
  if (now - last < AWAY || now - (warmed.get(uid) || 0) < AWAY || busy.has(uid)) return; // (still here: the owner's page asks every minute while it is shown)
  warmed.set(uid, now);
  setImmediate(() => { run(who.make(w.role, w.uid, w.profile)).catch(() => {}); });
}
async function run(w) {
  const uid = String(w.uid);
  busy.add(uid);
  try {
    // Just after an update Chrome may still be on its way (lib/browser.js settling, chromeComing): that is when warming
    // matters most, so it is waited for, five minutes at most. With no Chrome in this build there is nothing to warm.
    for (let i = 0; !browser.available(); i++) {
      if (i >= 30 || !(browser.settling() || browser.chromeComing())) return;
      await sleep(10e3);
    }
    // (In the person's context, marked as a warm-up: the services' own timings of it are kept apart from the person's on
    // the Speed page, lib/log.js timer.) One at a time, and chosen again before each: what changed meanwhile counts. How
    // many is settled as the person arrives (the first choice): asked again after each start, the share (pick()) shrinks
    // more slowly than this warm-up uses it, and it would end up taking more than its share.
    await who.run(w, () => who.withValues({ warming: true }, async () => {
      const tried = new Set();
      let most = MOST;
      while (tried.size < most) {
        const ids = choose(uid, tried, most - tried.size);
        if (!tried.size) most = ids.length;
        const id = ids[0];
        if (!id) return;
        tried.add(id);
        const r = browser.roomFor(uid, id);
        if (!r.ok || r.evict) return; // (never by letting another Chrome go)
        const s = table.find(x => x.id === id), timed = log.timer('warm', id);
        try { await s.read(); timed.end(); } // (a "signed out" answer has been handled by the service itself, as from its route)
        catch (err) { console.warn(`Warm-up: ${s.name} for ${uid === 'owner' ? 'the owner' : `friend:${uid}`} didn’t open (${String(err && err.message || err).slice(0, 120)})`); }
      }
    }));
  } finally { busy.delete(uid); }
}
/** For the tests: forget who has been seen. */
export const _reset = () => { seen.clear(); warmed.clear(); busy.clear(); };
