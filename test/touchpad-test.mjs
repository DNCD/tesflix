// The on-screen controller showing a paired one (public/touchpad.js, public/game.js), in its parts that need no page:
// a controller read as the drawing shows it (the same pad and bits as it sends; a missing button 16; Create + Options
// held), fingers and the controller together (a part lit while either holds it; a trigger the greater of the two;
// each stick axis the controller's once past 0.12, else the finger's), which parts light, how far a trigger's gauge
// fills, and the drawings (one symbol path per face button, drawing the same strokes; the outlines shown only while
// pressed; a DualSense trigger's band above its bumper).
// Usage: node test/touchpad-test.mjs   (part of npm test)
import { combine, litBits, partsOf, gaugeOf, drawingOf, DEAD } from '../public/touchpad.js';
import { padShown, pickPad } from '../public/game.js';

let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };
const rest = () => ({ buttons: 0, l2: 0, r2: 0, lx: 0, ly: 0, rx: 0, ry: 0 });
// A standard-mapping controller: `held` button indexes, `values` {index: 0…1}, `axes`; `n` buttons (Chrome on Windows may give 16).
const fake = ({ held = [], values = {}, axes = [0, 0, 0, 0], n = 17, mapping = 'standard', connected = true } = {}) => ({
  connected, mapping, axes,
  buttons: Array.from({ length: n }, (_, i) => ({ pressed: held.includes(i) || (values[i] || 0) > 0.1, value: values[i] != null ? values[i] : held.includes(i) ? 1 : 0 })),
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- a controller, as the drawing reads it ----
{
  const out = rest();
  ok(padShown(null, out) === false && same(out, rest()), 'no controller: false, and all at rest');
  ok(padShown(fake({ held: [0, 3, 5, 12, 16] }), out) && same(partsOf(litBits(out)), ['r1', 'up', 'triangle', 'cross', 'ps']), `held buttons are the parts they send (${partsOf(litBits(out))})`);
  padShown(fake({ held: [8, 9] }), out);
  ok(same(partsOf(out.buttons), ['create', 'options']), 'Create + Options held (the menu gesture, which is not sent): both show');
  padShown(fake({ held: [10, 11, 17], n: 18 }), out);
  ok(same(partsOf(out.buttons), ['touchpad', 'l3', 'r3']), 'stick clicks and the touchpad click');
  ok(padShown(fake({ held: [0, 14], n: 16 }), out) && same(partsOf(out.buttons), ['left', 'cross']), 'a controller with no button 16 (Chrome on Windows) reads the rest');
  padShown(fake({ values: { 6: 0.5, 7: 1 }, axes: [-0.6, 0.3, 0.05, -1] }), out);
  ok(out.l2 === 0.5 && out.r2 === 1 && out.lx === -0.6 && out.ly === 0.3 && out.rx === 0.05 && out.ry === -1 && out.buttons === 0, 'triggers as their amount (not as buttons), sticks as they are');
  const a = fake({ mapping: '' }), b = fake({ held: [1] });
  ok(pickPad([null, a, b]) === b, 'the controller shown is the one that plays (pickPad: the standard one first)');
}

// ---- fingers and the controller together ----
{
  const touch = { ...rest(), buttons: (1 << 0) | (1 << 8), l2: 255 }; // a finger on cross, L1 and L2
  const pad = { ...rest(), buttons: (1 << 0) | (1 << 3), r2: 0.4 };
  const s = combine(touch, pad, rest());
  ok(same(partsOf(litBits(s)), ['l2', 'r2', 'l1', 'triangle', 'cross']), `a part is lit while a finger or the controller holds it (${partsOf(litBits(s))})`);
  ok(s.l2 === 1 && s.r2 === 0.4, 'a trigger is the greater of the two (a finger is all or nothing)');
  const lifted = combine({ ...touch, buttons: 1 << 8, l2: 0 }, pad, rest());
  ok(partsOf(litBits(lifted)).includes('cross'), 'a finger lifting from cross leaves it lit while the controller holds it');
  ok(!partsOf(litBits(combine(rest(), { ...pad, buttons: 0 }, rest()))).includes('cross'), 'and it goes out when both let go');
  ok(!partsOf(litBits(combine(rest(), { ...rest(), l2: 0.02 }, rest()))).includes('l2') && partsOf(litBits(combine(rest(), { ...rest(), l2: 0.03 }, rest()))).includes('l2'), 'a trigger lights once squeezed past 2 %');
  ok(combine({ ...rest(), buttons: 1 << 16 }, rest(), rest()).buttons === 0, 'the triggers\' bits from a finger go by their amount, not as buttons');
  // sticks: per axis, the controller's once past 0.12, else the finger's
  const fingerStick = { ...rest(), lx: 0.8, ly: -0.5, rx: -1, ry: 0.2 };
  const k = combine(fingerStick, { ...rest(), lx: 0.11, ly: 0.5, rx: -DEAD, ry: -0.13 }, rest());
  ok(k.lx === 0.8 && k.ly === 0.5 && k.rx === -1 && k.ry === -0.13, `each axis: the controller's past ${DEAD}, else the finger's (${k.lx}, ${k.ly}, ${k.rx}, ${k.ry})`);
  ok(same(combine(fingerStick, rest(), rest()), { ...rest(), lx: 0.8, ly: -0.5, rx: -1, ry: 0.2 }), 'no controller: the finger\'s state as it is');
}

// ---- a trigger's gauge ----
ok(gaugeOf(0) === 0 && gaugeOf(0.504) === 0.5 && gaugeOf(1) === 1 && gaugeOf(1.2) === 1 && gaugeOf(-0.1) === 0 && gaugeOf(undefined) === 0, 'a trigger\'s gauge: its amount to the hundredth, 0…1');

// ---- the drawings ----
for (const kind of ['ps', 'xbox']) {
  const svg = drawingOf(kind);
  const syms = [...svg.matchAll(/<path class="pm-sym" data-s="(\w+)" d="([^"]*)"\/>/g)];
  ok(same(syms.map((m) => m[1]).sort(), ['circle', 'cross', 'square', 'triangle']) && syms.every((m) => m[2].length > 20), `${kind}: one symbol path for each face button, by what it sends`);
  ok(!/<path class="pm-sym" d=/.test(svg), `${kind}: no combined symbol path`);
  const gauges = [...svg.matchAll(/<rect data-g="(l2|r2)"[^>]* width="0"/g)].map((m) => m[1]);
  ok(same(gauges, ['l2', 'r2']) && /data-f="l2"[^>]*clip-path="url\(#pmg-/.test(svg) && /data-f="r2"[^>]*clip-path="url\(#pmg-/.test(svg), `${kind}: each trigger's fill is clipped by a gauge, empty at rest`);
  ok(/class="pm-fill" data-f="ps"/.test(svg), `${kind}: the PS / Xbox button has a fill to light`);
  ok(!/\sstyle="/.test(svg), `${kind}: no style attributes (the page's policy allows none)`);
}
{
  const ps = drawingOf('ps'), xb = drawingOf('xbox');
  ok(/class="pm-part pm-arm pm-band" data-b="l2"/.test(ps) && /class="pm-part pm-arm pm-band" data-b="r2"/.test(ps) && /data-rest="l2"/.test(ps) && !/class="pm-part" data-b="l2"/.test(ps), 'DualSense: each trigger has a band to light, its sliver stays in the resting lines');
  const pts = (d) => [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const band = pts(/pm-band" data-b="l2" d="([^"]*)"/.exec(ps)[1]), l1 = pts(/class="pm-fill" data-f="l1" d="([^"]*)"/.exec(ps)[1]);
  const topAt = (P, x) => { let y = Infinity; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if ((a[0] - x) * (b[0] - x) <= 0 && a[0] !== b[0]) y = Math.min(y, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])); } return y; };
  ok(band.length > 20 && band.every(([x, y]) => y < topAt(l1, x)), 'DualSense: the L2 band runs along its bumper\'s top edge, clear of it');
  ok(['up', 'down', 'left', 'right'].every((d) => new RegExp(`class="pm-part pm-arm" data-b="${d}"`).test(xb)), 'Xbox: each d-pad arm has an outline to light');
  ok(!/pm-band/.test(xb) && /class="pm-part" data-b="l2"/.test(xb), 'Xbox: its triggers light as they are drawn (no band)');
}

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
