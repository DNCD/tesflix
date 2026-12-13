// The admin page's charts (public/admin.js): small SVGs, no library. Each has a tooltip on hover and on arrow keys, and a
// table of its numbers. Colours checked with the dataviz validator on the admin's dark surface (#0b0b0c, and the pane
// #131315): the three kinds video, music, games; one blue ramp for amounts (lighter is more); the status colours for
// verdicts, always with a shape and words; grey for what is set back. Text stays in the page's text colours.
// No inline style attributes (the page's content policy allows none): positions are set on the elements from here.
const NS = 'http://www.w3.org/2000/svg';
export const S = (tag, a = {}, p) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (p) p.appendChild(e); return e; };
export const H = (tag, a = {}, p, text) => { const e = document.createElement(tag); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; if (p) p.appendChild(e); return e; };
const T = (p, x, y, text, a = {}) => { const t = S('text', { x, y, ...a }, p); t.textContent = text; return t; };

export const COLORS = { video: '#338ced', music: '#e76624', game: '#00a888', past: '#5b5b63', good: '#2fbf4a', warn: '#fbb315', bad: '#ef5a5b', surface: '#0b0b0c', pane: '#131315', ink: '#F5F5F7' };
export const RAMP = ['#1757ac', '#2370cd', '#338ced', '#6aabf1', '#b6d5f8']; // (one hue: darker is less, lighter is more)

/** A 'YYYY-MM-DD' as a date at local midnight. */
export const dayDate = (k) => { const [y, m, d] = String(k).split('-').map(Number); return new Date(y, m - 1, d); };
export const md = (d) => d.toLocaleDateString([], { month: 'short', day: 'numeric' });
export const wmd = (d) => d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
export const secs = (ms) => ms == null ? '' : ms >= 60000 ? `${(ms / 60000).toFixed(1).replace(/\.0$/, '')} min` : ms >= 10000 ? `${Math.round(ms / 1000)} s` : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
export const hm = (min) => { min = Math.round(min); return min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`; };
export const hrs = (min) => min >= 600 ? `${Math.round(min / 60)} h` : min >= 60 ? `${(min / 60).toFixed(1).replace(/\.0$/, '')} h` : `${Math.round(min)} min`;

function nice(v) { const p = Math.pow(10, Math.floor(Math.log10(v))); for (const m of [1, 2, 2.5, 4, 5, 10]) if (m * p >= v) return m * p; return 10 * p; }
// A column with a 4 px rounded data end, square at the baseline.
function col(x, yTop, yBot, w, r = 4) { const h = yBot - yTop; if (h <= 0) return ''; r = Math.min(r, w / 2, h); return `M${x},${yBot}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + w - r}Q${x + w},${yTop} ${x + w},${yTop + r}V${yBot}Z`; }
const fresh = (host) => { host.replaceChildren(); host.classList.add('viz'); };
const widthOf = (host, min) => Math.max(min, Math.floor(host.getBoundingClientRect().width));

// ---- the tooltip: the value first, then what it is ----------------------------------------------------------------
let tip = null;
export function showTip(cx, cy, title, rows, note) {
  if (!tip) tip = H('div', { class: 'ctip', role: 'status', 'aria-live': 'polite' }, document.body);
  tip.replaceChildren();
  H('div', { class: 'tt' }, tip, title);
  for (const r of rows) {
    const row = H('div', { class: 'tr' }, tip);
    const k = H('i', { class: `tk${r.color ? '' : ' none'}` }, row); if (r.color) k.style.background = r.color;
    H('b', {}, row, r.value); H('span', {}, row, r.label || '');
  }
  if (note) H('div', { class: 'tn' }, tip, note);
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let L = cx + 14, Tp = cy - h - 12;
  if (L + w > innerWidth - 8) L = cx - w - 14;
  if (Tp < 8) Tp = cy + 18;
  tip.style.left = `${Math.max(8, L)}px`; tip.style.top = `${Tp}px`;
}
export const hideTip = () => { if (tip) tip.hidden = true; };
addEventListener('scroll', hideTip, true);

// Pointer and arrow keys pick the nearest position: the same readout either way.
function track(svg, n, xAt, show, clear) {
  svg.setAttribute('tabindex', '0');
  let cur = -1;
  const pick = (clientX) => { const x = clientX - svg.getBoundingClientRect().left; let b = 0, bd = Infinity; for (let i = 0; i < n; i++) { const d = Math.abs(xAt(i) - x); if (d < bd) { bd = d; b = i; } } return b; };
  const at = (i, cx, cy) => { cur = i; show(i, cx, cy); };
  const off = () => { cur = -1; clear(); hideTip(); };
  svg.addEventListener('pointermove', (e) => at(pick(e.clientX), e.clientX, e.clientY));
  svg.addEventListener('pointerleave', off);
  svg.addEventListener('blur', off);
  svg.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = cur < 0 ? n - 1 : Math.max(0, Math.min(n - 1, cur + (e.key === 'ArrowRight' ? 1 : -1)));
    const r = svg.getBoundingClientRect(); at(i, r.left + xAt(i), r.top + 12);
  });
}

// ---- a chart's numbers as a table: the link beside its heading shows and hides it ---------------------------------
export function tableView(button, after, head, rows) {
  let t = null;
  button.textContent = 'Numbers';
  button.onclick = () => {
    if (t) { t.remove(); t = null; button.textContent = 'Numbers'; return; }
    t = H('table', { class: 'tv' });
    const hr = H('tr', {}, H('thead', {}, t)); head.forEach((h, i) => H('th', i ? { class: 'r' } : {}, hr, h));
    const tb = H('tbody', {}, t); for (const r of rows) { const tr = H('tr', {}, tb); r.forEach((c, i) => H('td', i ? { class: 'r' } : {}, tr, c)); }
    after.after(t); button.textContent = 'Hide numbers';
  };
}

// ---- builds on a time axis: a hairline at the day each began, its short name above (left out where it would touch the one before)
function builds(svg, list, xOf, top, bottom, W) {
  let lastEnd = -Infinity;
  for (const b of list || []) {
    const x = Math.round(xOf(b.at)) + 0.5;
    S('line', { class: 'bld', x1: x, x2: x, y1: top - 2, y2: bottom }, svg);
    const w = b.label.length * 6.6, right = x + 3 + w > W - 2;
    if (x - (right ? w + 3 : 2) > lastEnd + 6) { T(svg, right ? x - 3 : x + 3, top - 4, b.label, { class: 'b', 'text-anchor': right ? 'end' : 'start' }); lastEnd = right ? x : x + 3 + w; }
  }
}

// ---- columns over days, stacked when there are several series ------------------------------------------------------
// o: {days: Date[], series: [{name, color, values}], height, fmt(v, axis), builds: [{at: index, label}], label, total, min, scale, note(i)}
export function columns(host, o) {
  fresh(host);
  const W = widthOf(host, 240), Ht = o.height || 120, padL = 40, padR = 6, padT = o.builds && o.builds.length ? 18 : 6, padB = 20;
  const n = o.days.length, tot = (i) => o.series.reduce((s, se) => s + (se.values[i] || 0), 0);
  const sc = o.scale || 1, max = nice(Math.max(o.min || 1, ...o.days.map((_, i) => tot(i))) / sc) * sc;
  const svg = S('svg', { width: W, height: Ht, viewBox: `0 0 ${W} ${Ht}`, role: 'img', 'aria-label': o.label || '' }, host);
  const pw = W - padL - padR, ph = Ht - padT - padB, band = pw / n, bw = Math.max(2, Math.min(24, band - Math.max(2, band * 0.38)));
  const y = (v) => padT + ph - v / max * ph, xOf = (i) => padL + i * band;
  for (const v of [0, max / 2, max]) { const yy = Math.round(y(v)) + 0.5; S('line', { class: v ? 'grid' : 'base', x1: padL, x2: W - padR, y1: yy, y2: yy }, svg); T(svg, padL - 8, yy + 4, o.fmt(v, true), { 'text-anchor': 'end' }); }
  const hov = S('rect', { class: 'hov', y: padT, height: ph, width: band }, svg);
  const marks = [];
  o.days.forEach((d, i) => {
    let base = 0; const g = S('g', {}, svg); marks.push(g);
    o.series.forEach((se, k) => {
      const v = se.values[i] || 0; if (!v) return;
      const yb = y(base) - (base ? 2 : 0), yt = y(base + v), top = o.series.slice(k + 1).every(s2 => !s2.values[i]);
      if (yb - yt >= 1) S('path', { d: col(xOf(i) + (band - bw) / 2, yt, yb, bw, top ? 4 : 0), fill: se.color }, g);
      else S('rect', { x: xOf(i) + (band - bw) / 2, y: yb - 1, width: bw, height: 1, fill: se.color }, g); // (a small count still shows)
      base += v;
    });
  });
  for (let i = n - 1; i >= 0; i -= 7) T(svg, xOf(i) + band / 2, Ht - 4, i === n - 1 ? 'Today' : md(o.days[i]), { 'text-anchor': 'middle' });
  builds(svg, o.builds, (i) => xOf(i), padT, padT + ph, W);
  const bAt = new Map(); for (const b of o.builds || []) bAt.set(b.at, [...(bAt.get(b.at) || []), b.label]);
  track(svg, n, (i) => xOf(i) + band / 2, (i, cx, cy) => {
    hov.setAttribute('x', xOf(i)); hov.classList.add('on'); marks.forEach((m, j) => m.classList.toggle('lift', j === i));
    const rows = o.series.length > 1 ? [...o.series.slice().reverse().map(se => ({ color: se.color, value: o.fmt(se.values[i] || 0), label: se.name })), { value: o.fmt(tot(i)), label: o.total || 'in all' }]
      : [{ color: o.series[0].color, value: o.fmt(tot(i)), label: o.series[0].name }];
    const b = bAt.get(i);
    showTip(cx, cy, wmd(o.days[i]), rows, [o.note ? o.note(i) : '', b ? `Build ${b.join(', ')} began this day` : ''].filter(Boolean).join('. '));
  }, () => { hov.classList.remove('on'); marks.forEach(m => m.classList.remove('lift')); });
  return svg;
}

// ---- a line of daily values: the earlier days grey (from `from`), the latest in the colour; a day with nothing is a gap
export function spark(host, o) {
  fresh(host);
  const W = widthOf(host, 80), Ht = o.height || 30, pad = 5, n = o.values.length, have = o.values.filter(v => v != null);
  const max = Math.max(...have, 0) || 1, min = o.zero === false && have.length ? Math.min(...have) : 0;
  const svg = S('svg', { width: W, height: Ht, viewBox: `0 0 ${W} ${Ht}`, role: 'img', 'aria-label': o.label || '' }, host);
  const x = (i) => pad + i * (W - pad * 2) / Math.max(1, n - 1), y = (v) => pad + (Ht - pad * 2) * (1 - (v - min) / (max - min || 1));
  const from = o.from || 0, color = o.color || COLORS.video;
  // Each run of days with a value is one stroke; the stroke turns from grey to the colour at `from`.
  const line = (a, b, c) => { let d = '', pen = false; for (let i = a; i <= b; i++) { const v = o.values[i]; if (v == null) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; } if (d) S('path', { d, fill: 'none', stroke: c, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg); };
  if (from > 0) line(0, from, COLORS.past);
  line(from, n - 1, color);
  let lastI = -1; for (let i = n - 1; i >= 0; i--) if (o.values[i] != null) { lastI = i; break; }
  if (lastI >= 0) S('circle', { cx: x(lastI), cy: y(o.values[lastI]), r: 4, fill: color, stroke: COLORS.pane, 'stroke-width': 2 }, svg);
  const cross = S('line', { class: 'cross', y1: 0, y2: Ht, opacity: 0 }, svg);
  const dot = S('circle', { r: 4, fill: COLORS.ink, stroke: COLORS.pane, 'stroke-width': 2, opacity: 0 }, svg);
  track(svg, n, x, (i, cx, cy) => {
    const v = o.values[i];
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('opacity', 1);
    if (v != null) { dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(v)); dot.setAttribute('opacity', 1); } else dot.setAttribute('opacity', 0);
    showTip(cx, cy, o.title(i), [{ color: v == null ? '' : i >= from ? color : COLORS.past, value: v == null ? 'none' : o.fmt(v), label: v == null ? '' : o.name }], o.note ? o.note(i) : '');
  }, () => { cross.setAttribute('opacity', 0); dot.setAttribute('opacity', 0); });
  return svg;
}

// ---- the hours of the week: 7 rows of 24 hours, five steps of one hue ---------------------------------------------
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], LONG = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
export const hourName = (h) => `${h % 12 || 12} ${h < 12 || h === 24 ? 'am' : 'pm'}`;
/** The four cuts between the five steps (by fifths of the hours that had anything). */
export function heatCuts(grid) {
  const all = grid.flat().filter(v => v > 0).sort((a, b) => a - b), q = (p) => all[Math.min(all.length - 1, Math.floor(p * all.length))] || 0;
  return [q(0.2), q(0.4), q(0.6), q(0.8)];
}
export function heat(host, o) {
  fresh(host);
  const W = widthOf(host, 320), padL = 40, padB = 18, gap = 2, cw = (W - padL) / 24, ch = o.cell || 18, Ht = 7 * ch + padB;
  const svg = S('svg', { width: W, height: Ht, viewBox: `0 0 ${W} ${Ht}`, role: 'img', 'aria-label': o.label || '' }, host);
  const cuts = heatCuts(o.grid), bin = (v) => v <= 0 ? -1 : cuts.filter(c => v > c).length;
  const cells = [];
  o.grid.forEach((row, d) => {
    T(svg, padL - 8, d * ch + ch / 2 + 4, DAYS[d], { 'text-anchor': 'end' });
    row.forEach((v, h) => { const b = bin(v); cells.push([S('rect', { x: padL + h * cw, y: d * ch, width: cw - gap, height: ch - gap, rx: 2, fill: b < 0 ? '#161619' : RAMP[b] }, svg), d, h, v]); });
  });
  for (let h = 0; h < 24; h += 3) T(svg, padL + h * cw, Ht - 4, hourName(h));
  svg.setAttribute('tabindex', '0');
  let sel = null, k = 7 * 24 - 4;
  const show = (c, cx, cy) => { if (sel) { sel.removeAttribute('stroke'); sel.classList.remove('lift'); } sel = c[0]; sel.setAttribute('stroke', COLORS.ink); sel.classList.add('lift');
    showTip(cx, cy, `${LONG[c[1]]}, ${hourName(c[2])} to ${hourName(c[2] + 1)}`, [{ color: c[3] > 0 ? RAMP[bin(c[3])] : '', value: c[3] > 0 ? hm(c[3]) : 'nothing', label: o.name }], o.note); };
  const clear = () => { if (sel) { sel.removeAttribute('stroke'); sel.classList.remove('lift'); } sel = null; hideTip(); };
  svg.addEventListener('pointermove', (e) => { const r = svg.getBoundingClientRect(), h = Math.floor((e.clientX - r.left - padL) / cw), d = Math.floor((e.clientY - r.top) / ch); if (h < 0 || h > 23 || d < 0 || d > 6) { clear(); return; } k = d * 24 + h; show(cells[k], e.clientX, e.clientY); });
  svg.addEventListener('pointerleave', clear); svg.addEventListener('blur', clear);
  svg.addEventListener('keydown', (e) => { const mv = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 24, ArrowUp: -24 }[e.key]; if (!mv) return; e.preventDefault(); k = Math.max(0, Math.min(167, k + mv)); const r = svg.getBoundingClientRect(); show(cells[k], r.left + padL + (k % 24) * cw + cw / 2, r.top + Math.floor(k / 24) * ch); });
  return cuts;
}

// ---- Speed: one range mark a row on a shared log scale, 10 ms to a minute ------------------------------------------
export const LOG = { lo: 10, hi: 60000, ticks: [[10, '10 ms'], [100, '100 ms'], [1000, '1 s'], [10000, '10 s'], [60000, '1 min']] };
const lx = (ms, W) => { const a = Math.log10(LOG.lo), b = Math.log10(LOG.hi); return 6 + (W - 12) * (Math.log10(Math.max(LOG.lo, Math.min(LOG.hi, ms || 0))) - a) / (b - a); };
export function rangeAxis(host) {
  fresh(host);
  const W = widthOf(host, 160), svg = S('svg', { width: W, height: 16, viewBox: `0 0 ${W} 16`, 'aria-hidden': 'true' }, host);
  LOG.ticks.forEach(([v, l], k) => T(svg, lx(v, W), 12, l, { 'text-anchor': k === 0 ? 'start' : k === LOG.ticks.length - 1 ? 'end' : 'middle' }));
}
/** r: {typical, most, slowest, expect, week (ms or null), few} */
export function rangeMark(host, r) {
  fresh(host);
  const W = widthOf(host, 160), Ht = 22, m = Ht / 2;
  const svg = S('svg', { width: W, height: Ht, viewBox: `0 0 ${W} ${Ht}`, role: 'img', 'aria-label': `usually ${secs(r.typical)}, nine in ten under ${secs(r.most)}, slowest ${secs(r.slowest)}` }, host);
  S('rect', { x: lx(LOG.lo, W) - 6, y: 2, width: lx(r.expect, W) - lx(LOG.lo, W) + 6, height: Ht - 4, rx: 3, fill: '#18181c' }, svg);
  S('line', { x1: Math.round(lx(r.expect, W)) + 0.5, x2: Math.round(lx(r.expect, W)) + 0.5, y1: 1, y2: Ht - 1, stroke: '#3a3a40', 'stroke-width': 1 }, svg);
  for (const [v] of LOG.ticks) S('line', { class: 'grid', x1: Math.round(lx(v, W)) + 0.5, x2: Math.round(lx(v, W)) + 0.5, y1: 0, y2: Ht }, svg);
  S('line', { x1: lx(r.typical, W), x2: lx(r.slowest, W), y1: m + 0.5, y2: m + 0.5, stroke: '#6f6f76', 'stroke-width': 1 }, svg);
  S('line', { x1: Math.round(lx(r.slowest, W)) + 0.5, x2: Math.round(lx(r.slowest, W)) + 0.5, y1: m - 4, y2: m + 5, stroke: '#a3a3aa', 'stroke-width': 1.5 }, svg);
  const x1 = lx(r.typical, W), x2 = Math.max(x1 + 2, lx(r.most, W));
  S('rect', { x: x1, y: m - 3, width: x2 - x1, height: 6, rx: 3, fill: r.few ? '#3b4a5e' : '#2370cd' }, svg);
  S('circle', { cx: x1, cy: m, r: 4.5, fill: r.few ? '#8f9bb0' : '#6aabf1', stroke: COLORS.surface, 'stroke-width': 2 }, svg);
  if (r.week != null) S('path', { d: `M${lx(r.week, W) - 4},${m - 10}h8l-4,6z`, fill: COLORS.ink }, svg);
}

// ---- a request's times: a thin bar in five ordered bands, one hue -------------------------------------------------
export const BANDS = ['under 0.5 s', '0.5 to 2 s', '2 to 5 s', '5 to 10 s', '10 s or more'];
/** The server's seven bands (under 200 ms, 500, 1 s, 2 s, 5 s, 10 s, more) as these five. */
export const fiveBands = (b) => [b[0] + b[1], b[2] + b[3], b[4], b[5], b[6]];
export function bandBar(host, counts, name, note) {
  fresh(host);
  const W = widthOf(host, 100), Ht = 12, total = counts.reduce((a, b) => a + b, 0) || 1;
  const svg = S('svg', { width: W, height: Ht, viewBox: `0 0 ${W} ${Ht}`, role: 'img', 'aria-label': `${name}: ${counts.map((c, i) => `${c} ${BANDS[i]}`).join(', ')}` }, host);
  const parts = counts.map((c, i) => [c, i]).filter(p => p[0] > 0), gaps = Math.max(0, parts.length - 1) * 2;
  // Rounded at the two outside ends, square where two parts meet (2 px of surface between them).
  const seg = (x, w, l, r) => { const a = l ? Math.min(4, w / 2) : 0, b = r ? Math.min(4, w / 2) : 0; return `M${x + a},2H${x + w - b}${b ? `A4,4 0 0 1 ${x + w},6A4,4 0 0 1 ${x + w - b},10` : 'V10'}H${x + a}${a ? `A4,4 0 0 1 ${x},6A4,4 0 0 1 ${x + a},2` : 'V2'}Z`; };
  let x = 0;
  const segs = parts.map(([c, i], k) => { const w = Math.max(2, (W - gaps) * c / total); const p = S('path', { d: seg(x, w, k === 0, k === parts.length - 1), fill: RAMP[i] }, svg); const s = [p, c, i, x, w]; x += w + 2; return s; });
  const show = (s, cx, cy) => { segs.forEach(z => z[0].classList.toggle('lift', z === s)); showTip(cx, cy, name, segs.map(([, c, i]) => ({ color: RAMP[i], value: c.toLocaleString(), label: BANDS[i] })), note); };
  svg.setAttribute('tabindex', '0');
  svg.addEventListener('pointermove', (e) => { const px = e.clientX - svg.getBoundingClientRect().left; show(segs.find(z => px >= z[3] - 2 && px <= z[3] + z[4] + 2) || segs[segs.length - 1], e.clientX, e.clientY); });
  svg.addEventListener('focus', () => { const r = svg.getBoundingClientRect(); show(null, r.left + r.width / 2, r.top); });
  const off = () => { segs.forEach(z => z[0].classList.remove('lift')); hideTip(); };
  svg.addEventListener('pointerleave', off); svg.addEventListener('blur', off);
}
