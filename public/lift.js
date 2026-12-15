// The main screen's volume slider with its boost, the parts that are only arithmetic: where a level sits on the slider, the
// level at a place on it, what is heard at a level, when the boost is in the sound's path, and the level each source keeps. Nothing here touches the
// page or the sound, so the tests run it as it is (test/follow-sound-test.mjs); public/playback.js and public/player.js use it.

// Films are mixed far quieter than music: the boost lifts them up to this many times (+12 dB).
export const BOOST_MAX = 4;
// The slider: muted at the bottom, the sound as sent (100 %) at the middle mark, boosted above it up to BOOST_MAX times.
export const LIFT_TOP = BOOST_MAX * 100;
export const LIFT_SNAP = 0.03; // (near the mark counts as on it, so normal is easy to find again: this much of the slider either side)
/** A level (%) kept on the slider: whole, 0 to LIFT_TOP. */
export const liftLevel = (pct) => Math.max(0, Math.min(LIFT_TOP, Math.round(Number(pct) || 0)));
/** Where level `pct` sits on the slider, 0 (the foot) to 1 (the top). */
export const liftAt = (pct) => pct <= 100 ? pct / 200 : 0.5 + (pct - 100) / (LIFT_TOP - 100) / 2;
/** The level at place `at` on the slider (0 to 1). */
export const liftOf = (at) => Math.abs(at - 0.5) < LIFT_SNAP ? 100 : at < 0.5 ? at * 200 : 100 + (at - 0.5) * 2 * (LIFT_TOP - 100);
/** What is heard at level `pct`: this screen's volume (0 to 1) and the boost (1 to BOOST_MAX). A phone has keys of its own for
 *  how loud and no slider: there it is the sound as sent, whatever level was kept. */
export const liftHeard = (pct, phone) => phone ? { vol: 1, boost: 1 } : { vol: Math.min(1, liftLevel(pct) / 100), boost: Math.max(1, liftLevel(pct) / 100) };
/** Whether the boost is in the sound's path, with `boost` set and player `p` the one being heard (null when none is): it is for
 *  what is watched (a film, a channel, a service's own page, a multi-view); music, mixed loud already, is heard as sent. */
export const boostIn = (boost, p) => boost > 1 && !(p && p.audioOnly);
/** The page's volume (0 to 1) with player `p` heard: `vol`, this screen's own (a following screen's slider: for everything
 *  it plays, music too), times `cut`, the main screen's slider under 100 % (muted at 0), which is for what is watched as the
 *  boost is: music is heard as sent, and a video heard again has the slider's level again. */
export const gainOf = (vol, cut, p) => Math.max(0, Math.min(1, vol)) * (p && p.audioOnly ? 1 : Math.max(0, Math.min(1, cut)));

// One level a source: a Plex server, YouTube, Netflix, a Live TV provider… each has the level last set while it was heard, kept
// on this screen as a list of [source, level], the latest first, LIFTS_KEPT at most (the ones longest unheard go first).
// Each source starts at 100 %, the sound as sent.
export const LIFTS_KEPT = 40;
const isKey = (sk) => typeof sk === 'string' && sk.length > 0 && sk.length <= 80;
const pairs = (list) => (Array.isArray(list) ? list.filter(e => Array.isArray(e) && isKey(e[0])) : []);
/** The level kept for source `sk` in `list` (100 when none is, or there is no source). */
export function liftFor(list, sk) { const e = isKey(sk) && pairs(list).find(x => x[0] === sk); return e ? liftLevel(e[1]) || 100 : 100; }
/** `list` with `pct` kept for source `sk`, first. Muted is never kept (the next title of it isn't silent): the list as it was. */
export function keepLift(list, sk, pct) {
  const was = pairs(list), lv = liftLevel(pct);
  if (!isKey(sk) || !lv) return was;
  return [[sk, lv], ...was.filter(x => x[0] !== sk)].slice(0, LIFTS_KEPT);
}
/** The source whose level is heard: what plays (`sk`), or in a multi-view ('multi') the source of the tile heard (`heardSk`;
 *  none yet: null, and the slider keeps the level it has). */
export const liftSource = (sk, heardSk) => (sk === 'multi' ? (isKey(heardSk) ? heardSk : null) : isKey(sk) ? sk : null);
