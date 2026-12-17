// A YouTube playlist being played through: its videos in the order they play, the one it is at, and Repeat. Pure (no page):
// public/playback.js opens what this says comes next. Up Next goes first: what it holds plays between two of the list's
// videos, and the list then carries on from its own place. Kept for the tab, so a reload carries on too.
const KEY = 'tc-playlist', FRESH = 120e3;
const store = () => { try { return globalThis.sessionStorage || null; } catch { return null; } };
let list = null;   // {id, title, items: [{id, title}], i, repeat}
let handed = null; // the list a video is about to be opened from, and when
let aside = 0;     // when Up Next's video was about to open: the list stays for it
let parked = null, parking = 0; // a list waiting for Up Next's music to end (the player closes for it)

function keep() {
  const s = store(); if (!s) return;
  try { if (list) s.setItem(KEY, JSON.stringify(list)); else s.removeItem(KEY); } catch {}
}
try { const l = JSON.parse((store() && store().getItem(KEY)) || 'null'); if (l && Array.isArray(l.items) && l.items[l.i]) list = l; } catch {}

const shuffled = (a) => { const q = [...a]; for (let k = q.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [q[k], q[j]] = [q[j], q[k]]; } return q; };

/** A video of a playlist is about to be opened: the playlist's id and title, its videos as shown, and which one (shuffled:
 *  all of them, in a new order, from the first of that). `all`: Play or Shuffle was pressed, not that video. Returns the one to open, null with nothing in it. A
 *  live one never ends, so the list goes without it; tapped, it plays on its own (null). */
export function handPlaylist({ id, title = '', items, i = 0, shuffle = false, all: whole = shuffle }) {
  const has = (items || []).filter(v => v && v.id), tapped = has[Math.max(0, Math.min(has.length - 1, i | 0))];
  handed = null;
  if (!whole && tapped && tapped.live) return null;
  const all = has.filter(v => !v.live).map(v => ({ id: String(v.id), title: String(v.title || '') }));
  if (!all.length) return null;
  const at = shuffle ? 0 : Math.max(0, all.findIndex(v => v.id === String(tapped.id)));
  handed = { list: { id: String(id), title, items: shuffle ? shuffled(all) : all, i: at, repeat: false }, whole, shuffle, at: Date.now() };
  return handed.list.items[at];
}
/** The playlist `id` is about to be opened from, for a following screen's "Play for everyone": its id, or ''. */
export const handedFrom = (id) => (handed && Date.now() - handed.at < FRESH && handed.list.items[handed.list.i].id === String(id) ? handed.list.id : '');

export const handedShuffled = (id) => !!handedFrom(id) && handed.shuffle;
/** The player opens `sk`/`id`: the list it belongs to from here on goes with it. Anything opened from elsewhere ends the
 *  list. True when it opens for Play or Shuffle, so the list chose it and not the person. */
export function openedInList(sk, id) {
  const h = handed && Date.now() - handed.at < FRESH ? handed.list : null, from = list && Date.now() - aside < FRESH, whole = !!(h && handed.whole);
  handed = null; aside = 0; parked = null; parking = 0;
  const at = (l) => !!l && sk === 'youtube' && l.items[l.i].id === String(id);
  if (at(h)) list = h;
  else if (!from && !at(list)) list = null;
  keep();
  return whole && list === h;
}
/** What opens next comes from Up Next: the list waits for it. */
export function listAside() { if (!list && parked) { list = parked; keep(); } parked = null; aside = list ? Date.now() : 0; }
/** Up Next's music is about to play: the player closes, and the list waits for the music's end (listUnparked). */
export function parkList() { parked = list || parked; parking = parked ? Date.now() : 0; }
/** Music starts: a list waiting stays only for the music it was parked for. */
export function musicStarts() { const its = Date.now() - parking < FRESH; parking = 0; if (!its) parked = null; }
/** The music ran out: the list it stood in for is the one playing again (true), or there is none. */
export function listUnparked() { if (!parked) return false; list = parked; parked = null; parking = 0; keep(); return true; }
export function dropList() { list = null; handed = null; aside = 0; keep(); }
export const inList = () => !!list;

const place = (d) => {
  if (!list) return -1;
  const n = list.items.length, k = list.i + d;
  return k >= 0 && k < n ? k : list.repeat ? (k + n) % n : -1;
};
/** The video after this one (with Repeat, the first again after the last), or null. */
export const listNext = () => (place(1) < 0 ? null : list.items[place(1)]);
/** Go along the list by `d`: the video to open there, null past its ends. 0 is the list's own place again (after Up Next's video). */
export function listStep(d) {
  const k = place(d); if (k < 0) return null;
  list = { ...list, i: k }; keep();
  return list.items[k];
}
/** From the first again (Play, pressed once the list has ended): the video to open, or null when it hasn't ended. */
export function listAgain() {
  if (!list || list.items.length < 2 || place(1) >= 0) return null;
  list = { ...list, i: 0 }; keep();
  return list.items[0];
}
export const listRepeat = () => !!list && list.repeat;
export function setListRepeat(on) { if (list) { list = { ...list, repeat: !!on }; keep(); } }
