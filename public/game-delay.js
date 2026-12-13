// The delay figures every game's session log carries, measured in the vehicle's page (game.js) the same way for every
// service, so a game played through this server can be set beside one played straight from the service (GeForce NOW).
// Plain functions with no page in them, so the tests run them in Node too. lib/games/telemetry.js adds the server's own
// leg and works the route delay out of them (routeDelay).
//
// Every time here is the page's own clock (performance.now()), so no clock has to agree with another's.

/** The p-th share (0..1) of a list of numbers, by nearest rank: 0.5 the median, 0.95 the 95th. null for none. */
export function pct(list, p) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
}
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);

/**
 * One meter a stream. Fed as pictures arrive and are drawn and as round trips come back; take() gives what the period
 * just ended saw (the `delay` object of a `car` line) and starts the next.
 *   arrived(ts, at)       a picture's compressed bytes reached the page (ts: the decoder chunk's timestamp)
 *   drawn(ts, at, w, h)   that picture was drawn on the canvas
 *   ping(at) -> n         a round trip to this server set off (relayed services only: the game's own socket)
 *   pong(n, at)           ...and its answer came back
 */
export function delayMeter() {
  const arrivedAt = new Map(), pings = new Map();
  let draw = [], rtt = [], gapMax = 0, lastArrive = 0, n = 0, w = 0, h = 0;
  return {
    arrived(ts, at) {
      if (lastArrive && at - lastArrive > gapMax) gapMax = at - lastArrive;
      lastArrive = at;
      arrivedAt.set(ts, at);
      if (arrivedAt.size > 240) arrivedAt.delete(arrivedAt.keys().next().value); // (one the decoder dropped is never drawn)
    },
    drawn(ts, at, width, height) {
      const a = arrivedAt.get(ts);
      w = width; h = height;
      if (a == null) return;
      arrivedAt.delete(ts);
      draw.push(at - a);
    },
    ping(at) { n = (n % 1e6) + 1; pings.set(n, at); if (pings.size > 64) pings.delete(pings.keys().next().value); return n; },
    pong(k, at) { const s = pings.get(k); if (s == null) return; pings.delete(k); rtt.push(at - s); },
    /** The period's figures (ms unless named otherwise). A round trip still unanswered counts in pageRttMaxMs by how long it has waited. */
    take(at) {
      let waiting = 0;
      for (const s of pings.values()) if (at - s > waiting) waiting = at - s;
      const out = {
        drawMedMs: r1(pct(draw, 0.5)), drawP95Ms: r1(pct(draw, 0.95)), drawN: draw.length,
        pageRttMs: r1(pct(rtt, 0.5)), pageRttMaxMs: rtt.length || waiting > 1000 ? r1(Math.max(waiting > 1000 ? waiting : 0, ...rtt)) : null, pageRttN: rtt.length,
        arriveGapMaxMs: Math.round(gapMax), w, h,
      };
      draw = []; rtt = []; gapMax = 0;
      return out;
    },
  };
}
