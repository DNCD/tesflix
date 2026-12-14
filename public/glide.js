// The guides' scrolling sums (public/cards.js), apart from the page so the test can run them: how fast a mouse drag was
// going when it was let go, how a glide slows, and when the guide's button back to the top shows.

/** A glide keeps this much of its speed each sixtieth of a second, and stops below STOP (px/ms). */
export const FRICTION = 0.965, STOP = 0.02, FRAME = 1000 / 60;
/** The fastest a glide goes (px/ms), however many flicks are added up: about 125 rows of a guide in one glide. */
export const MAX_SPEED = 30;

/** How fast the pointer was moving when let go (px/ms, x and y), from its last `span` ms: samples [{t, x, y}] oldest
 *  first. A pointer held still before it is let go (`now` more than 50 ms after its last move) has no speed. */
export function flingVelocity(samples, now = samples.length ? samples[samples.length - 1].t : 0, span = 100) {
  const recent = (samples || []).filter(s => now - s.t <= span);
  if (recent.length < 2) return { x: 0, y: 0 };
  const a = recent[0], b = recent[recent.length - 1], dt = b.t - a.t;
  if (!(dt > 0) || now - b.t > 50) return { x: 0, y: 0 };
  return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt };
}

/** A new flick's speed, with what is left of a glide still going the same way added to it (flicks add up), within MAX_SPEED. */
export function boost(v, left) {
  const one = (a, b) => Math.max(-MAX_SPEED, Math.min(MAX_SPEED, a + (b && Math.sign(b) === Math.sign(a) ? b : 0)));
  return { x: one(v.x, left && left.x), y: one(v.y, left && left.y) };
}

/** One step of a glide `dt` ms long: how far it moves (px, x and y) and its speed after. The speed falls by FRICTION a
 *  frame, so a glide from speed v goes v × FRAME / −ln(FRICTION) in all (about 470 ms' worth of v). */
export function glideStep(v, dt) {
  const k = Math.pow(FRICTION, dt / FRAME), f = (k - 1) / Math.log(FRICTION) * FRAME; // (the distance, summed exactly over dt)
  return { dx: v.x * f, dy: v.y * f, v: { x: v.x * k, y: v.y * k } };
}
export const glideDone = (v) => Math.abs(v.x) < STOP && Math.abs(v.y) < STOP;
/** How far a glide from speed v goes before it stops (px, per axis). */
export const glideReach = (v) => ({ x: v.x * FRAME / -Math.log(FRICTION), y: v.y * FRAME / -Math.log(FRICTION) });

/** The middle button's scrolling (the browser's own autoscroll, done by the guide): px/ms toward the pointer, nothing
 *  within 12 px of where it was pressed, faster the further it is. */
export const autoSpeed = (d) => (Math.abs(d) <= 12 ? 0 : Math.sign(d) * Math.min(6, (Math.abs(d) - 12) * 0.015));

/** Is the guide's button back to the top shown? Once it is three screens down. */
export const topShown = (scrollTop, height) => height > 0 && scrollTop > 3 * height;
