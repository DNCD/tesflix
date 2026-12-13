// Keeping the screen on while a picture plays.
//
// The picture is drawn on a canvas, not played by a <video>, so the browser doesn't know a video is on: a computer or a
// tablet following along dimmed its display and went to sleep part-way through. The Screen Wake Lock is the browser's
// own way to say so (https only; the browser lets go of it when the page is hidden, so it is asked for again when the
// page is back). No <video> stands in for it: a playing <video> is what the vehicle's browser stops in Drive.
//
// Each player with a picture holds it while it plays or loads (public/player.js), and lets go when it pauses, ends,
// fails or is closed. Music holds nothing: a screen may sleep with a song on.

const holders = new Set();
let lock = null, asking = false;

async function sync() {
  const want = holders.size > 0 && document.visibilityState === 'visible';
  if (!want) { if (lock) { const l = lock; lock = null; try { await l.release(); } catch {} } return; }
  if (lock || asking || !('wakeLock' in navigator)) return;
  asking = true;
  try {
    const l = await navigator.wakeLock.request('screen');
    l.addEventListener('release', () => { if (lock === l) lock = null; });
    lock = l;
  } catch {} // (refused: the battery is low, or the page went away meanwhile. Asked again at the next change.)
  asking = false;
  if (!(holders.size > 0 && document.visibilityState === 'visible')) sync(); // (it stopped while this was asked for)
}

const here = typeof document !== 'undefined'; // (not in the tests, which load the player without a page)
if (here) document.addEventListener('visibilitychange', sync);

/** `who` (a player) needs the screen kept on, or no longer does. */
export function keepAwake(who, on) {
  if (on) holders.add(who); else holders.delete(who);
  if (here) sync();
}
