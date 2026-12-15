// The services a multi-view's tile can be that play in a hidden Chrome (lib/multiview/screen.js): each as a tile asks it,
// by its own module's open, hold and leave, so a tile does with the service exactly what a film of it played on a screen
// does (open it, then what its recording does first), and leaves it the same way.
//
// Each answers {sk, name, check(), open(id) -> ref, hold(ref, {at, lost}) -> grip, describe(ref) -> {title, art}, leave(),
// canPause(live)}. check() is the service switched on here and signed in for the person, else its own words for why not,
// the same as a film of it would hear. A grip (each module's hold) is what the tile records and steers it by: {display,
// sink, size, at: {t, dur}, live, title, art, where(), play(on), seek(t), toLive(), release({quiet})}.
// Spotify is music and is never a tile (lib/multiview.js).
import * as netflix from '../netflix.js';
import * as appletv from '../appletv.js';
import * as primeplay from '../primeplay.js';
import * as prime from '../prime.js';
import * as ytvplay from '../ytvplay.js';
import * as ytv from '../youtubetv.js';
import * as relayed from '../relayed.js';
import { WEB } from '../webservices.js';

const fail = (message, status, code) => Object.assign(new Error(message), { status, code });
const notHere = (why) => fail(why, 404, 'NOT_READY');
const always = () => true;

/** The tile's way to service `sk` (one of lib/players.js isOne's but Spotify), or null. */
export function serviceOf(sk) {
  if (sk === 'netflix') return {
    sk, name: 'Netflix', canPause: always,
    check() { if (!netflix.available()) throw notHere(netflix.whyNot()); if (!netflix.kept()) throw fail('Sign in to Netflix first.', 401, 'NF_SIGNED_OUT'); },
    open: async (id) => { await netflix.open(id); return String(id); },
    hold: (ref, o) => netflix.hold(o),
    describe: () => ({ art: relayed.picUrl('netflix', netflix.openedArt()) }),
    leave: () => netflix.leave(),
  };
  if (sk === 'appletv') return {
    sk, name: 'Apple TV', canPause: always,
    check() { if (!appletv.available()) throw notHere(appletv.whyNot()); if (!appletv.kept()) throw fail('Sign in to Apple TV first.', 401, 'APPLETV_SIGNED_OUT'); },
    open: async (id) => (await appletv.open(id)).id, // (Apple's own id for it, as the tab holds it)
    hold: (ref, o) => appletv.hold({ ...o, id: ref }),
    describe: (ref) => { const i = appletv.info(ref); return { title: i.title || i.grandparent || '', art: i.art || '' }; },
    leave: () => appletv.leave(),
  };
  if (sk === 'prime') return {
    sk, name: 'Prime Video', canPause: (live) => !live, // (a live channel or event: its own player moves it, never pauses it here)
    check() { if (!primeplay.available()) throw notHere(primeplay.whyNot()); if (!prime.signedIn()) throw fail('Sign in to Prime Video first.', 401, 'PRIME_SIGNED_OUT'); },
    open: async (id) => { await primeplay.open(id); return String(id); },
    hold: (ref, o) => primeplay.hold({ ...o, id: ref }),
    describe: (ref) => { const i = primeplay.info(ref); return { title: i.title || i.station || '', art: i.art || '' }; },
    leave: () => primeplay.leave(),
  };
  if (sk === 'ytv') return {
    sk, name: 'YouTube TV', canPause: () => false, // (always live, and its app plays on by itself)
    check() { if (!ytvplay.available()) throw notHere(ytvplay.whyNot()); if (!ytv.enabled()) throw fail(ytv.signedIn() ? 'This Google account has no YouTube TV plan.' : 'Sign in to YouTube TV first.', 401, 'YTV_SIGNED_OUT'); },
    open: async (id) => { await ytvplay.open(id); return String(id); },
    hold: (ref, o) => ytvplay.hold({ ...o, id: ref }),
    describe: (ref) => { const t = ytv.titleOf(String(ref), 0) || {}; return { title: t.channel || t.title || '', art: t.pic || '' }; },
    leave: () => ytvplay.leave(),
  };
  const s = WEB.get(sk);
  if (s) return {
    sk, name: s.name, canPause: always,
    check() { if (!s.available()) throw notHere(s.whyNot()); if (!s.kept()) throw fail(`Sign in to ${s.name} first.`, 401, 'WEB_SIGNED_OUT'); },
    open: async (id) => {
      const r = await s.open(id);
      if (r && r.own) throw fail(`${s.name} didn’t start this. Play it from its own page.`, 409, 'WEB_OWN'); // (it came to its own page and nothing was pressed: lib/webvideo.js opening)
      return String(id);
    },
    hold: (ref, o) => s.hold(o),
    describe: () => ({ art: relayed.picUrl(s.id, s.openedArt()) || '' }),
    leave: () => s.leave(),
  };
  return null;
}
