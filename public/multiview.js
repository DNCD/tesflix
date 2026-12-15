// A multi-view on this screen (lib/multiview.js): up to four tiles from any sources at once, in one picture, the sound of
// one of them heard. It plays in the ordinary player's place (public/playback.js openPlayer, as sk 'multi'), so what is
// reported of a playback, closing it and the screen's state work as for any video; its own player is public/multiplayer.js.
//
// In the player: three layouts (a grid; one large with the others beside it; one large filling the screen with the small
// ones over it, each where it was dropped, clear of the player's own buttons), chosen in a pill at the right edge, with "+"
// for more tiles (public/mvadd.js). A tap on a tile hears it and shows its own controls (play or pause, back and on 10 for a
// film, Live, make it the large one, remove it; over them a film's time bar); its speaker hears it too. A tile dragged onto
// another changes places with it (this screen's own order, kept; or, with the large one, the server's packing); dragged to
// the Remove target at the foot, it is removed, with a moment to undo that (as for its own remove button). What moves is
// drawn at once and eased (public/mvview.js arrange, multiplayer.js setShown); the server's sheet follows. Closing tiles
// down to one plays that one the ordinary way.
// The view's state comes as it changes (Server-Sent Events), and is asked for every 2 s while those can't be had.
import { $, enc, esc, goTo, routeNow } from './util.js';
import { api, pref, toast } from './core.js';
import { ICONS } from './icons.js';
import { markOf } from './mark.js';
import { carId, publishState } from './phones.js';
import { closePlayer, current, hideControls, liftFollow, openPlayer, player, showControls } from './playback.js';
import { unlockAudio } from './player.js';
import { leavePlayer } from './app.js';
import { AIR, CORNER, EASE_MS, KEEP, W, H, applyTiles, arrange, clockOf, contain, dropOf, fracAt, hitTile, isTap, largeOf, mergeEpochs, normState, overBin, ownOrder, pausable, seekable, seekTime, swapOrder, tileSay, tileTime, toSheet } from './mvview.js';
import { addingSaw, startAdding } from './mvadd.js';
import { isOne } from './takeover.js';
import { scoresSync, toggleScores } from './scores.js';

const POLL_MS = 2000;    // the state asked for this often while its event stream is away
const QUIET_MS = 12000;  // an event stream that has said nothing for this long (it says the state every 10 s) is taken as away
const THAW_MS = 10000;   // a tile held still after a press of its own is let go after this long, whatever the server said
const UNDO_MS = 6000;    // a removed tile can be brought back this long
const LOOK_MS = 200;     // a dragged tile shrinking over the Remove target, the dark at the foot coming and going
const GONE_MS = 220;     // a tile let go over the Remove target falling away
const ARM_PX = 60;       // CSS px a drag that begins over the Remove target goes before that target counts
const TIME_MS = 250;     // a time bar's place and time are brought up to date this often
let V = null, wired = false;
const motion = matchMedia('(prefers-reduced-motion: reduce)'), reduced = () => motion.matches; // (one query, asked on every move of a drag)
const carQ = () => `car=${enc(carId)}`;

/** `#/multi/<id>`: open view `id` (this screen's own). `#/multi/new?tiles=sk:id,sk:id[&shape=side]`: start one first.
 * (`new` is a way in for testing; the app starts one from the player's Multi-view button, public/mvadd.js.) */
export async function showMulti(id) {
  if (id && id.startsWith('new')) {
    const q = new URLSearchParams(routeNow().split('?')[1] || '');
    const tiles = String(q.get('tiles') || '').split(',').filter(Boolean).map(x => { const i = x.indexOf(':'); return { sk: x.slice(0, i), id: x.slice(i + 1) }; });
    try { const v = await api('/api/multi', { body: { car: carId, ...(q.get('shape') ? { shape: q.get('shape') } : {}), tiles, mix: pref.get('mixdown', 'new') } }); goTo(`#/multi/${v.id}`, true); } // (mix-down A/B: a test aid, to come out before a release)
    catch (err) { toast(err.message); goTo('#/', true); }
    return;
  }
  return openPlayer('multi', id);
}

// ---- The server -----------------------------------------------------------------------------------------------------
// (Nothing waits forever, as core.js api: a shape that hangs would hold the layout as this screen drew it for good.)
async function call(path, method = 'POST', body = {}) {
  let r;
  try { r = await fetch(`/api/multi/${path}${path.includes('?') ? '&' : '?'}${carQ()}`, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-TC-Car': carId }, body: JSON.stringify({ car: carId, ...body }), signal: AbortSignal.timeout(20000) }); }
  catch (err) { throw err && err.name === 'TimeoutError' ? new Error('TesFlix took too long to answer. Try again.') : err; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Request failed (${r.status})`), { status: r.status, code: j.code });
  return j;
}
/** The view's own calls, for adding tiles from the app's pages too (public/mvadd.js). */
export const mvServer = {
  create: (tiles) => api('/api/multi', { body: { car: carId, tiles, mix: pref.get('mixdown', 'new') } }), // (mix-down A/B: a test aid, to come out before a release)
  add: (id, tile) => call(`${enc(id)}/tiles`, 'POST', tile),
  remove: (id, slot) => call(`${enc(id)}/tiles/${slot}`, 'DELETE').catch((err) => { if (err.status === 404) return null; throw err; }),
};

/** openPlayer's part for a view: its state for `p` (a MultiPlayer), and where its stream starts. {error} when it is gone. */
export async function startMulti(p, id) {
  wire();
  let st;
  try { st = normState(await api(`/api/multi/${enc(id)}?${carQ()}`)); } catch (err) { return { error: err.message }; }
  if (player !== p) return { error: 'That multi-view was closed.' }; // (another opened meanwhile: that one has the view's place, its feed and its look)
  if (!st) return { error: 'That multi-view has ended.' };
  stopFeed();
  const kept = pref.get('mvOwn', null), mine = !!kept && kept.id === id;
  V = { id, p, st: null, shape: st.shape, large: st.large, arr: ownOrder(mine ? kept.arr : null), floats: (mine && kept.floats) || {},
    sel: null, anchors: new Map(), who: new Map(), gone: new Set(), hold: 0, frozen: new Map(), es: null, poll: null, heardAt: 0, oneLeft: false,
    undo: null, scrub: null, aim: null, timeAt: 0 }; // (undo: the tile just removed, {tile, title, heard, removed}; scrub: a time bar held; aim: where a time bar sent a tile)
  p.onTick = tick;
  if (st.tiles.some(t => t.slot === st.heard)) p.hear(st.heard); // (the tile heard before: a reload hears it still. Only now: after, this screen's choice is the view's)
  apply(st, true);
  feed(id);
  // (A view opened again a while after it began, a reload say: from a moment ago, not from its beginning.)
  return { start: st.s > 4 ? st.s - 2 : 0, title: heardTitle() };
}

// The state as it changes: an event stream, and while that is away (not offered, or dropped), a look every 2 s.
function feed(id) {
  const v = V;
  try {
    const es = new EventSource(`/api/multi/${enc(id)}/events?${carQ()}`);
    v.es = es;
    es.addEventListener('state', (e) => { v.heardAt = Date.now(); try { apply(normState(JSON.parse(e.data))); } catch {} });
    es.onerror = () => { if (es.readyState === 2 && v.es === es) v.es = null; }; // (closed for good: refused, or not there)
  } catch { v.es = null; }
  v.poll = setInterval(() => {
    if (V !== v || player !== v.p || !current || current.sk !== 'multi') return stopFeed(v);
    if (v.es && v.es.readyState === 1 && Date.now() - v.heardAt < QUIET_MS) return;
    api(`/api/multi/${enc(id)}?${carQ()}`).then(s => apply(normState(s))).catch((err) => { if (err.status === 404 && V === v) gone(); });
  }, POLL_MS);
}
function stopFeed(v = V) {
  if (!v) return;
  clearInterval(v.poll); v.poll = null;
  if (v.es) { try { v.es.close(); } catch {} v.es = null; }
}

/** The player is closing on view `id`: the server ends it (every tile of it stops). */
export function endMulti(id) {
  leftMulti();
  fetch(`/api/multi/${enc(id)}?${carQ()}`, { method: 'DELETE', credentials: 'same-origin', headers: { 'X-TC-Car': carId } }).catch(() => {});
}
/** The player let go of the view (ended, or about to be opened again in its place). */
export function leftMulti() {
  stopFeed();
  if (V) for (const s of [...V.frozen.keys()]) V.frozen.delete(s);
  if (V && G && G.on) V.p.setShade(false, 0);
  V = null; G = null;
  hideUndo();
  const l = $('mv-layer'); if (l) { l.innerHTML = ''; l.classList.remove('dragging'); } // (left mid-drag: nothing of it stays)
  if ($('mv-bin')) $('mv-bin').classList.remove('hot');
}

// ---- The state ------------------------------------------------------------------------------------------------------
const tilesNow = () => (V && V.st ? V.st.tiles.filter(t => !V.gone.has(t.slot)) : []);
const tileOf = (slot) => tilesNow().find(t => t.slot === slot) || null;
const slotsNow = () => tilesNow().map(t => t.slot);
const largeNow = () => largeOf(V.shape, V.large, slotsNow());
function apply(st, first = false) {
  if (!V || !st || (st.id && st.id !== V.id)) return;
  applyTiles(V, st); // (its anchors, the tiles taken away here, the shape: mvview.js)
  const p = V.p;
  p.setEpochs(mergeEpochs(p.epochs, st.epochs));
  p.setTiles(tilesNow());
  // A tile held still by a press of its own is let go once the server has acted on it (its anchor moved on) and the sheet has reached that moment (tick).
  for (const [slot, f] of V.frozen) {
    const t = st.tiles.find(x => x.slot === slot);
    if (!t) { thaw(slot); continue; }
    if (t.anchor && t.anchor.s > f.was) f.until = t.anchor.s;
  }
  addingSaw(st);
  const slots = slotsNow();
  if (!slots.length) return gone();
  if (!slots.includes(p.heard)) hearSlot(slots[0], false);
  if (V.sel != null && !slots.includes(V.sel)) V.sel = null;
  layout(first ? 0 : EASE_MS);
  titles();
  liftFollow(); // (the volume slider: the level of the heard tile's source, once its state says what that is)
}
// The view ended on the server (its last tile removed, or ended elsewhere): its player closes.
function gone() {
  if (!V) return;
  const id = V.id;
  if (current && current.sk === 'multi' && String(current.id) === String(id)) {
    current.keep = true; // (nothing left to end)
    if (current.mini) closePlayer(); else leavePlayer();
  }
}
function heardTitle() { const t = V && tileOf(V.p.heard); return t ? t.title : ''; }
// The player's own line, the small player's and what the vehicle reports: the tile heard.
function titles() {
  if (!current || current.sk !== 'multi' || !V) return;
  const t = heardTitle(), h = heardTile();
  current.title = t; current.subtitle = ''; current.thumb = (h && h.art) || null;
  if ($('p-title').textContent !== t) $('p-title').textContent = t;
  const mini = document.querySelector('#mini .mini-txt b'); if (mini && mini.textContent !== t) mini.textContent = t;
}
function saveOwn() { pref.set('mvOwn', { id: V.id, arr: V.arr, floats: V.floats }); }

// Where each tile is drawn (eased from where it is now), and the controls over it.
function layout(ms = EASE_MS, force = false) {
  if (G && G.on) { renderLayer(); return; } // (a tile under the finger stays there: the layout is drawn as the drag ends)
  const rects = arrange(V.shape, V.large, slotsNow(), V.arr, V.floats, V.shape === 'over' ? keepNow() : []);
  const p = V.p;
  if (force || p.drag || JSON.stringify(rects) !== JSON.stringify(p.shown)) p.setShown(rects, reduced() ? 0 : ms);
  renderLayer();
}

// ---- Sound, and holding a tile still --------------------------------------------------------------------------------
// The tile heard: at once here, and told to the server (not waited for: its following screens and watch-along devices hear
// it from the view's state). The server's own choice (the one heard taken away: the lowest left) is this screen's already.
function hearSlot(slot, show = true) {
  if (!V || slot == null) return;
  V.p.hear(slot);
  V.sel = slot;
  if (V.st && V.st.heard !== slot) { V.st.heard = slot; call(`${enc(V.id)}/heard`, 'POST', { slot }).catch(() => {}); }
  titles();
  renderLayer();
  liftFollow(); // (the volume slider takes the level of this tile's source)
  if (show) showControls();
  publishState();
}
// A press that changes a tile (pause, a skip, live): it stops at once on this screen, silent, until the sheet shows the change.
function freeze(slot) {
  const list = V.anchors.get(slot) || [];
  V.frozen.set(slot, { was: list.length ? list[list.length - 1].s : -Infinity, until: null, at: Date.now() });
  V.p.freeze(slot);
}
function thaw(slot) { if (!V) return; V.frozen.delete(slot); V.p.thaw(slot); }
function tick() {
  if (!V) return;
  if (V.frozen.size) {
    const S = V.p.currentTime;
    for (const [slot, f] of V.frozen) if ((f.until != null && S >= f.until) || Date.now() - f.at > THAW_MS) thaw(slot);
  }
  const now = performance.now();
  if (now - V.timeAt >= TIME_MS) { V.timeAt = now; renderTime(); }
}
/** A tile's own second now, by the sheet's clock (the anchor in force at the second being shown). */
const timeOf = (slot) => tileTime(V.anchors.get(slot), V.p.currentTime);
function playingOf(t) {
  if (t.held != null) return t.held; // (pressed just now: as pressed, until the server's answer)
  const a = anchorNow(t.slot);
  return t.status === 'playing' && (!a || !!a.playing);
}
function anchorNow(slot) { const l = V.anchors.get(slot); return l && l.length ? l[l.length - 1] : null; }
const heardTile = () => (V ? tileOf(V.p.heard) : null);
/** The source of the tile heard (the volume slider keeps a level for each: public/playback.js liftFollow), or null. */
export const heardSk = () => { const t = heardTile(); return t ? t.sk : null; };

// ---- What a tile's controls do ----------------------------------------------------------------------------------------
async function tileCall(slot, body) {
  const v = V;
  try { const st = normState(await call(`${enc(v.id)}/tiles/${slot}`, 'POST', body)); if (V === v) apply(st); }
  catch (err) { if (V === v) { thaw(slot); const t = tileOf(slot); if (t) delete t.held; renderLayer(); } toast(err.message); }
}
function playPause(slot) {
  const t = tileOf(slot);
  if (!t) return;
  const on = !playingOf(t);
  if (!on && !pausable(t)) return; // (live at its service's own player: played, never paused)
  if (!on) freeze(slot); // (paused: still at once)
  t.held = on;
  renderLayer();
  publishState();
  tileCall(slot, { play: on });
}
function skip(slot, d) { if (!d) return; freeze(slot); tileCall(slot, { skip: d }); }
function goLive(slot) { freeze(slot); tileCall(slot, { live: true }); }
async function shapeCall(body) {
  const v = V;
  v.hold++;
  try { const st = normState(await call(`${enc(v.id)}/shape`, 'POST', body)); if (V === v) apply(st); }
  catch (err) { toast(err.message); }
  finally {
    v.hold--;
    if (V === v && !v.hold && v.st) { v.shape = v.st.shape; v.large = v.st.large; layout(); }
  }
}
/** This screen's layout `shape` (and large tile): drawn at once, and asked of the server. */
function setShape(shape, large = null) {
  if (!V) return;
  // (From the grid, the tile heard is made large; between the other two, the large one stays.)
  const L = large ?? (V.shape === 'grid' || !slotsNow().includes(V.large) ? V.p.heard : V.large);
  V.shape = shape;
  if (shape !== 'grid') V.large = L;
  layout();
  shapeCall(shape === 'grid' ? { shape } : { shape, large: L });
}
function makeLarge(slot) { setShape(V.shape === 'grid' ? 'side' : V.shape, slot); }
async function closeTile(slot) {
  const left = slotsNow().filter(s => s !== slot);
  if (!left.length) return leavePlayer(); // (the last one: the view ends with the player)
  const v = V, t = tileOf(slot), heard = v.p.heard === slot;
  // (What brings it back: the same title, a film from the second it had reached, a live one at live.)
  const at = t && t.duration > 0 && !t.live ? timeOf(slot) : null;
  const back = t && t.sk ? { sk: t.sk, id: t.id, ...(at != null ? { t: Math.round(at * 10) / 10 } : {}) } : null;
  v.gone.add(slot);
  if (heard) hearSlot(left[0], false);
  v.p.setTiles(tilesNow());
  layout();
  if (left.length === 1) return toOrdinary(tileOf(left[0])); // (one left: it plays the ordinary way; the view ends as the player moves to it)
  const req = mvServer.remove(v.id, slot);
  if (back) offerUndo(v, { tile: back, title: t.title, heard, removed: req.then(() => true, () => false) });
  try { const st = await req; if (V === v && st) apply(normState(st)); }
  catch (err) { if (V === v) { v.gone.delete(slot); layout(); if (v.undo && v.undo.tile === back) { v.undo = null; hideUndo(); } } toast(err.message); }
}
// "<title> removed · Undo", for a moment at the foot of the screen; Undo adds the same title back.
function offerUndo(v, u) {
  v.undo = u;
  const box = $('mv-undo');
  if (!box) return;
  $('mv-undo-t').textContent = `${u.title || 'Tile'} removed`;
  box.classList.add('on');
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => { if (V === v && v.undo === u) v.undo = null; hideUndo(); }, UNDO_MS);
}
let undoTimer = 0;
function hideUndo() { clearTimeout(undoTimer); const b = $('mv-undo'); if (b) b.classList.remove('on'); }
async function undo() {
  const v = V, u = v && v.undo;
  hideUndo();
  if (!u) return;
  v.undo = null;
  try {
    if (!(await u.removed) || V !== v) return; // (its removal answered first: its place is free again; refused, it never went)
    const before = new Set(slotsNow());
    const st = normState(await mvServer.add(v.id, u.tile));
    if (V !== v) return;
    apply(st);
    const t = u.heard && tilesNow().find(x => !before.has(x.slot) && x.sk === u.tile.sk && x.id === String(u.tile.id));
    if (t) hearSlot(t.slot, false); // (it was the one heard: heard again)
  } catch (err) { toast(err.message); }
}
/** One tile left: it plays on its own, the ordinary way, from where it is (a film: its own second now). A service played in
 *  a hidden Chrome is the tile's until the view lets it go: the view is ended first (its answer waits for its tiles to put
 *  their pages back and leave them), then the title is opened as any title of it is, and its film taken from that second. */
export async function toOrdinary(t) {
  if (!t || !t.sk) return;
  const at = V && t.duration > 0 ? timeOf(t.slot) : null;
  const chrome = isOne(t.sk) && t.sk !== 'test' && t.status !== 'error';
  if (at != null) { try { sessionStorage.setItem('tc-resume', JSON.stringify({ sk: t.sk, id: String(t.id), t: at, at: Date.now(), ...(chrome ? { film: true } : {}) })); } catch {} }
  const from = routeNow();
  if (chrome && V) {
    const v = V;
    stopFeed(v); // (its end isn't news here: what plays next is this tile's title)
    if (current && current.sk === 'multi' && String(current.id) === String(v.id)) current.keep = true; // (ended here, not again as its player closes)
    await fetch(`/api/multi/${enc(v.id)}?${carQ()}`, { method: 'DELETE', credentials: 'same-origin', headers: { 'X-TC-Car': carId } }).catch(() => {});
  }
  goTo(`#/play/${t.sk}/${enc(t.id)}`, /^#\/multi\//.test(from));
}
/** Another screen took the service a tile plays ('moved', public/phones.js): that tile alone says so at once; the server's
 *  state says the same a moment later. */
export function multiMoved(d) {
  if (!V || !d || !d.sk) return false;
  const t = tilesNow().find(x => x.sk === d.sk);
  if (!t) return false;
  Object.assign(t, { status: 'error', message: `${d.svc} moved to ${d.to || 'another screen'}` });
  V.p.setTiles(tilesNow());
  renderLayer();
  return true;
}

// ---- The tiles' layer (their controls, and what one that isn't playing says) and the layout pill ----------------------
function ensureDom() {
  if ($('mv-layer')) return;
  const layer = document.createElement('div');
  layer.id = 'mv-layer'; layer.className = 'mv-layer';
  $('controls').after(layer);
  layer.addEventListener('click', (e) => {
    if (e.target.closest('.mv-time')) { e.stopPropagation(); return; } // (the time bar's press was its own: below)
    const b = e.target.closest('[data-mv]');
    if (!b || !V) return;
    e.stopPropagation();
    const slot = Number(b.closest('[data-slot]').dataset.slot), k = b.dataset.mv;
    if (k === 'hear') hearSlot(slot);
    else if (k === 'play') playPause(slot);
    else if (k === 'back') skip(slot, -10);
    else if (k === 'fwd') skip(slot, 10);
    else if (k === 'live') goLive(slot);
    else if (k === 'large') makeLarge(slot);
    else if (k === 'close') closeTile(slot);
    if (V) showControls();
  });
  // A film's time bar: pressed or dragged, it shows the time under the finger; let go, the film goes there (asked once). The
  // press is the bar's own: not a drag of the tile, not a tap that hears it (wire's OWN), not the player's swipe down.
  layer.addEventListener('pointerdown', (e) => {
    const bar = e.target.closest('.mv-seek');
    if (!bar || !V || !e.isPrimary || e.button > 0) return;
    e.stopPropagation(); e.preventDefault();
    const slot = Number(bar.closest('[data-slot]').dataset.slot), t = tileOf(slot);
    if (!t || !seekable(t)) return;
    try { bar.setPointerCapture(e.pointerId); } catch {}
    const r = bar.getBoundingClientRect(); // (measured once, at the press)
    V.scrub = { id: e.pointerId, slot, bar, r, f: barAt(r, e) };
    bar.classList.add('held');
    showControls(true); // (they stay while it is held)
    renderTime();
  });
  layer.addEventListener('pointermove', (e) => { const s = V && V.scrub; if (s && e.pointerId === s.id) { s.f = barAt(s.r, e); renderTime(); } });
  layer.addEventListener('pointerup', (e) => scrubEnd(e, true));
  layer.addEventListener('pointercancel', (e) => scrubEnd(e, false));
  layer.addEventListener('keydown', (e) => {
    const bar = e.target.closest && e.target.closest('.mv-seek'), d = e.key === 'ArrowRight' ? 10 : e.key === 'ArrowLeft' ? -10 : 0;
    if (!bar || !V || !d) return;
    e.preventDefault(); e.stopPropagation();
    skip(Number(bar.closest('[data-slot]').dataset.slot), d);
    showControls();
  });
  const pill = document.createElement('div');
  pill.id = 'mv-pill'; pill.className = 'mv-pill glass'; pill.setAttribute('role', 'group'); pill.setAttribute('aria-label', 'Layout');
  pill.innerHTML = `<button class="cap icon" type="button" data-shape="grid" aria-label="Grid">${ICONS.mvGrid}</button>`
    + `<button class="cap icon" type="button" data-shape="side" aria-label="One large">${ICONS.mvSide}</button>`
    + `<button class="cap icon" type="button" data-shape="over" aria-label="Picture in picture">${ICONS.mvOver}</button>`
    + `<span class="mv-rule" aria-hidden="true"></span><button class="cap icon" type="button" id="mv-add" aria-label="Add tiles">${ICONS.plus}</button>`
    + `<span class="mv-rule" aria-hidden="true"></span><button class="cap icon" type="button" id="mv-sc" aria-label="Scores" aria-pressed="false" hidden>${ICONS.scores}</button>`; // (Scores: the tools aren't shown in a multi-view, public/scores.js)
  layer.after(pill); // (over the tiles' own buttons, and shown and hidden with the player's controls: style.css)
  scoresSync(); // (its Scores button shows for a person who has Scores on)
  pill.addEventListener('click', (e) => {
    e.stopPropagation();
    const b = e.target.closest('button');
    if (!b || !V || b.disabled) return;
    if (b.id === 'mv-add') return startAdding();
    if (b.id === 'mv-sc') { toggleScores(); showControls(); return; }
    if (b.dataset.shape && b.dataset.shape !== V.shape) setShape(b.dataset.shape);
    showControls();
  });
  // While a tile is dragged, the Remove target at the foot (shown by the layer's `dragging`: style.css); after a removal, Undo.
  const bin = document.createElement('div');
  bin.id = 'mv-bin'; bin.className = 'mv-bin glass'; bin.setAttribute('aria-hidden', 'true');
  bin.innerHTML = `${ICONS.trash}<span>Remove</span>`;
  const un = document.createElement('div');
  un.id = 'mv-undo'; un.className = 'mv-undo glass'; un.setAttribute('role', 'status');
  un.innerHTML = '<span id="mv-undo-t"></span><button type="button" id="mv-undo-b">Undo</button>';
  pill.after(bin, un);
  $('mv-undo-b').addEventListener('click', (e) => { e.stopPropagation(); undo(); });
  addEventListener('resize', () => renderLayer());
}
const barAt = (r, e) => fracAt(e.clientX, r.left, r.width);
function scrubEnd(e, go) {
  const s = V && V.scrub;
  if (!s || e.pointerId !== s.id) return;
  V.scrub = null;
  s.bar.classList.remove('held');
  const t = tileOf(s.slot);
  if (go && t && seekable(t)) seekTile(s.slot, seekTime(s.f, t.duration));
  showControls();
  renderLayer(); // (what changed while it was held is drawn now)
}
// A time bar let go at second `s`: the film goes there, held still meanwhile (as for a skip); the bar shows that second
// until the picture does.
function seekTile(slot, s) { freeze(slot); V.aim = { slot, t: s }; tileCall(slot, { seek: s }); }
function shownTime(t) {
  const a = V.aim;
  if (a && a.slot === t.slot) { if (V.frozen.has(t.slot)) return a.t; V.aim = null; }
  return timeOf(t.slot) || 0;
}
// The time bar of the tile whose controls show: where its film is (or where the finger holds the bar).
function renderTime() {
  if (!V || V.sel == null) return;
  const t = tileOf(V.sel), layer = $('mv-layer'), bar = t && seekable(t) && layer && layer.querySelector(`[data-slot="${V.sel}"] .mv-seek`);
  if (!bar) return;
  const s = V.scrub, at = s && s.slot === t.slot ? seekTime(s.f, t.duration) : shownTime(t);
  const pct = `${Math.min(100, (at / t.duration) * 100).toFixed(2)}%`, txt = clockOf(at, t.duration), el = bar.previousElementSibling;
  if (bar.style.getPropertyValue('--pct') !== pct) bar.style.setProperty('--pct', pct);
  if (el && el.textContent !== txt) { el.textContent = txt; bar.setAttribute('aria-valuenow', String(Math.floor(at))); bar.setAttribute('aria-valuetext', `${txt} of ${clockOf(t.duration, t.duration)}`); }
}
// The layer covers the sheet as drawn (the canvas is scaled to fit, object-fit: contain); a tile's box is its share of it.
function place() {
  const layer = $('mv-layer'), sc = $('screen');
  if (!layer || !V || !sc) return;
  const pr = $('player').getBoundingClientRect(), r = sc.getBoundingClientRect();
  const f = contain(r.width, r.height);
  V.p.scale = f.k || 1;
  Object.assign(layer.style, { left: `${r.left - pr.left + f.x}px`, top: `${r.top - pr.top + f.y}px`, width: `${f.w}px`, height: `${f.h}px` });
}
const pct = (v, of) => `${(v / of) * 100}%`;
// The player's own buttons a small tile keeps clear of in the full screen layout, in sheet px, each with its air: the close
// button and the layout pill as the page has them now, the large tile's speaker where its own tile has it (the large one
// fills the sheet), the corner its controls take (mvview.js CORNER: kept whether or not they show, so not measured), and
// the volume slider at the left edge.
// What can't be measured (the page not laid out yet) is mvview.js KEEP's.
function keepNow() {
  const sc = $('screen'), r = sc && sc.getBoundingClientRect(), f = r && r.width ? contain(r.width, r.height) : null;
  if (!f || !f.k) return KEEP;
  const air = AIR / f.k;
  const box = (x, y, w, h) => ({ x: x / f.k - air, y: y / f.k - air, w: w / f.k + 2 * air, h: h / f.k + 2 * air });
  const seen = (el) => { const b = el && el.getBoundingClientRect(); return b && b.width ? box(b.left - r.left - f.x, b.top - r.top - f.y, b.width, b.height) : null; };
  const L = largeNow(), layer = $('mv-layer'), tile = L != null && layer && layer.querySelector(`[data-slot="${L}"]`), spk = tile && tile.querySelector('.mv-spk');
  let s = null;
  if (spk) { const a = spk.getBoundingClientRect(), b = tile.getBoundingClientRect(); if (a.width && b.width) s = box(W * f.k - (b.right - a.left), a.top - b.top, a.width, a.height); }
  // (The volume slider whether or not it shows: hidden, it keeps its place, so it is measured all the same (style.css). A
  // phone has none, and nothing is kept for it.)
  return [seen($('p-back')) || KEEP[0], s || KEEP[1], seen($('mv-pill')) || KEEP[2], { x: 0, y: H - CORNER.h / f.k, w: CORNER.w / f.k, h: CORNER.h / f.k }, seen($('p-vol'))].filter(Boolean);
}
// A tile's speaker that would sit under the layout pill (at the screen's right edge) moves to the pill's left.
function clearPill(layer) {
  const pill = $('mv-pill');
  if (!pill) return;
  const pr = pill.getBoundingClientRect();
  for (const b of layer.querySelectorAll('.mv-spk')) {
    b.style.right = '';
    const r = b.getBoundingClientRect(), t = b.parentElement.getBoundingClientRect();
    if (pr.width && r.right > pr.left - 8 && r.left < pr.right && r.bottom > pr.top && r.top < pr.bottom) b.style.right = `${Math.round(t.right - pr.left + 8)}px`;
  }
}
function tileHtml(t, big) {
  const say = tileSay(t), playing = playingOf(t), heard = V.p.heard === t.slot, name = esc(t.title || 'this tile'), at = seekable(t) ? shownTime(t) : 0;
  return `${say ? `<div class="mv-say"><b>${esc(t.title)}</b><span>${esc(say)}</span></div>` : ''}
    <button class="glass-btn mv-spk${heard ? ' on' : ''}" type="button" data-mv="hear" aria-pressed="${heard}" aria-label="Hear ${name}">${heard ? ICONS.speaker : ICONS.speakerOff}</button>
    ${seekable(t) ? `<div class="mv-time glass"><span>${clockOf(at, t.duration)}</span><div class="mv-seek" role="slider" tabindex="0" aria-label="Position in ${name}" aria-valuemin="0" aria-valuemax="${Math.floor(t.duration)}" aria-valuenow="${Math.floor(at)}"><i class="mv-fill"></i><i class="mv-knob"></i></div><span>${clockOf(t.duration, t.duration)}</span></div>` : ''}
    <span class="mv-mark" aria-hidden="true">${markOf(t.sk)}</span>
    <div class="mv-ctl glass">
      ${pausable(t) || !playing ? `<button class="cap icon" type="button" data-mv="play" aria-label="${playing ? `Pause ${name}` : `Play ${name}`}">${playing ? ICONS.pauseS : ICONS.playS}</button>` : ''}
      ${t.duration > 0 ? `<button class="cap icon" type="button" data-mv="back" aria-label="Back 10 seconds">${ICONS.back10}</button><button class="cap icon" type="button" data-mv="fwd" aria-label="Forward 10 seconds">${ICONS.fwd10}</button>` : ''}
      ${t.live ? '<button class="cap mv-live" type="button" data-mv="live" aria-label="Go live"><i aria-hidden="true"></i>Live</button>' : ''}
      ${V.shape !== 'grid' && big ? '' : `<button class="cap icon" type="button" data-mv="large" aria-label="Make ${name} large">${ICONS.enlarge}</button>`}
      <button class="cap icon" type="button" data-mv="close" aria-label="Remove ${name}">${ICONS.close}</button>
    </div>`;
}
function renderLayer() {
  if (!V) return;
  ensureDom();
  place();
  const layer = $('mv-layer'), rects = V.p.shown, seen = new Set();
  let heardSel = false; // (the tile chosen is the one heard: the volume slider shows with its controls, style.css)
  rects.forEach((r, i) => {
    const t = tileOf(r.slot);
    if (!t) return;
    seen.add(String(r.slot));
    let el = layer.querySelector(`[data-slot="${r.slot}"]`);
    if (!el) { el = document.createElement('div'); el.className = 'mv-tile'; el.dataset.slot = String(r.slot); layer.append(el); }
    Object.assign(el.style, { left: pct(r.x, W), top: pct(r.y, H), width: pct(r.w, W), height: pct(r.h, H), zIndex: String(i + 1) });
    el.classList.toggle('sel', V.sel === r.slot);
    if (V.sel === r.slot) heardSel = V.p.heard === r.slot;
    el.classList.toggle('small', !r.big && V.shape !== 'grid');
    const sig = JSON.stringify([t.title, t.status, t.message, t.live, t.duration > 0, Math.round(t.duration), seekable(t), playingOf(t), V.p.heard === r.slot, V.shape, r.big]);
    if (el.dataset.sig !== sig && !(V.scrub && V.scrub.slot === r.slot)) { // (not under a finger on its time bar: drawn when it is let go)
      const had = el.contains(document.activeElement) && document.activeElement.dataset.mv; // (a key press there: its button keeps the focus)
      el.dataset.sig = sig; el.innerHTML = tileHtml(t, r.big);
      if (had) { const b = el.querySelector(`[data-mv="${had}"]`); if (b) b.focus(); }
    }
  });
  for (const el of [...layer.children]) if (!seen.has(el.dataset.slot)) el.remove();
  $('player').classList.toggle('mv-sel-heard', heardSel);
  if (V.scrub && !V.scrub.bar.isConnected) { V.scrub = null; showControls(); } // (its tile went while its time bar was held: let go, nothing sent)
  clearPill(layer);
  const pill = $('mv-pill');
  for (const b of pill.querySelectorAll('[data-shape]')) { const on = b.dataset.shape === V.shape; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  $('mv-add').disabled = slotsNow().length >= 4;
  renderTime();
}

// ---- Touch: a tap hears a tile and shows its controls; a drag moves it ------------------------------------------------
let G = null; // the press under way: {id, x0, y0, slot, from (its rect), on (dragging), fit, rect}
const inView = () => !!V && !!current && current.sk === 'multi' && !current.mini && player === V.p;
const OWN = 'button, input, a, .menu, .vbright, .mv-pill, .mv-time, .mv-undo, .perror, .sc-strip';
function fitNow() { const r = $('screen').getBoundingClientRect(); return { r, f: contain(r.width, r.height) }; }
const sheetAt = (e, fit) => toSheet(fit.f, e.clientX - fit.r.left, e.clientY - fit.r.top);
function wire() {
  if (wired) return;
  wired = true;
  const pl = $('player');
  pl.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary) return; // (a second finger: the press under way goes on, and ends as it ends)
    if (G && G.on) dragOff(); // (a new press while a drag was on, its end never heard: the drag is let go)
    G = null;
    if (!inView() || e.target.closest(OWN)) return;
    e.stopPropagation(); // (not the player's swipe down into the small player: a drag here moves a tile)
    const fit = fitNow(), pt = sheetAt(e, fit), slot = hitTile(V.p.shown, pt.x, pt.y);
    G = { id: e.pointerId, x0: e.clientX, y0: e.clientY, slot, from: slot == null ? null : V.p.shown.find(r => r.slot === slot), on: false, fit };
  }, true);
  addEventListener('pointermove', (e) => {
    if (!G || e.pointerId !== G.id || !V) return;
    const dx = e.clientX - G.x0, dy = e.clientY - G.y0;
    if (!G.on) {
      if (isTap(dx, dy) || G.slot == null) return;
      if (V.shape === 'over' && G.from.big) { G.slot = null; return; } // (the large tile under the small ones stays put)
      G.on = true;
      $('mv-layer').classList.add('dragging');
      V.p.setShade(true, reduced() ? 0 : LOOK_MS);
      if (V.undo) { V.undo = null; hideUndo(); } // (the moment to undo the last removal has passed)
    }
    G.rect = { x: G.from.x + dx / G.fit.f.k, y: G.from.y + dy / G.fit.f.k, w: G.from.w, h: G.from.h };
    // Over the Remove target: it turns red and the tile shrinks. (A drag that begins over it, a tile along the foot, isn't
    // over it until the finger has been somewhere else or come some way: a small move there never removes anything.)
    const pt = sheetAt(e, G.fit), over = overBin(pt.x, pt.y);
    if (!over || Math.hypot(dx, dy) >= ARM_PX) G.armed = true;
    G.hot = !!G.armed && over;
    $('mv-bin').classList.toggle('hot', G.hot);
    V.p.setDrag(G.slot, G.rect, G.hot ? 'hot' : '', reduced() ? 0 : LOOK_MS);
  });
  const end = (e) => {
    const g = G;
    if (!g || e.pointerId !== g.id) return;
    G = null;
    if (!V) return;
    $('mv-layer').classList.remove('dragging');
    if (!g.on) { if (e.type === 'pointerup' && isTap(e.clientX - g.x0, e.clientY - g.y0)) tap(g.slot); return; }
    $('mv-bin').classList.remove('hot');
    V.p.setShade(false, reduced() ? 0 : LOOK_MS);
    if (e.type === 'pointercancel') return layout(EASE_MS, true); // (back where it was)
    if (g.hot) { V.p.dropOut(g.slot, reduced() ? 0 : GONE_MS); return closeTile(g.slot); } // (let go over the target: removed, as by its ×)
    drop(g, sheetAt(e, g.fit));
  };
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  // The click after a press on the picture was handled above: it doesn't go on to show or hide the player's controls.
  pl.addEventListener('click', (e) => { if (inView() && !e.target.closest(OWN)) e.stopPropagation(); }, true);
}
// A drag let go of with no end of its own: the tile back where it was, the Remove target and the dark gone.
function dragOff() {
  G = null;
  if (!V) return;
  $('mv-layer').classList.remove('dragging');
  $('mv-bin').classList.remove('hot');
  V.p.setShade(false, reduced() ? 0 : LOOK_MS);
  layout(EASE_MS, true);
}
function tap(slot) {
  unlockAudio(); // (a tap is the gesture a browser starts sound on: a multi-view opened from a link has had none)
  const shown = !$('controls').classList.contains('hide');
  if (slot == null) { if (shown) hideControls(); else showControls(); return; }
  if (slot === V.sel && slot === V.p.heard && shown) { hideControls(); return; }
  hearSlot(slot); // (the sound moves at once, and the tile's controls show)
}
function drop(g, pt) {
  const r = dropOf(V.shape, largeNow(), V.p.shown, g.slot, pt.x, pt.y, g.rect, V.shape === 'over' ? keepNow() : []);
  if (r.kind === 'swap') { V.arr = swapOrder(V.arr, g.slot, r.with); saveOwn(); layout(EASE_MS, true); }
  else if (r.kind === 'large') { V.arr = swapOrder(V.arr, g.slot, r.with); saveOwn(); setShape(V.shape, r.large); }
  else if (r.kind === 'float') { V.floats = { ...V.floats, [g.slot]: { x: r.x, y: r.y } }; saveOwn(); layout(r.moved ? EASE_MS : 0, true); } // (let go on one of the player's buttons: it slides clear)
  else layout(EASE_MS, true); // (back where it was)
}

// ---- The vehicle's buttons, the phones, the small player: they act on the tile heard -----------------------------------
/** For what reports this screen's state (public/phones.js carState): the tile heard. Null when no view plays here. */
export function multiNow() {
  const t = heardTile();
  if (!t) return null;
  const playing = playingOf(t);
  return { title: t.title, live: !!t.live, state: t.status === 'error' ? 'error' : t.status === 'ended' ? 'ended' : t.status === 'starting' ? 'buffering' : playing ? 'playing' : 'paused',
    time: Math.round((timeOf(t.slot) || 0) * 10) / 10, duration: t.duration || 0, thumb: t.art || null };
}
/** A phone's or the steering wheel's command, while a view plays: true when it was one for the tile heard. And `hear`: a
 *  follower at Control (or a phone) hears another tile, for everyone, as a tap here would (its controls not shown). */
export function multiCommand(c) {
  const t = heardTile();
  if (!t || !c) return false;
  if (c.type === 'hear') { if (tileOf(c.slot) && c.slot !== t.slot) hearSlot(c.slot, false); return true; }
  const playing = playingOf(t);
  if (c.type === 'toggle') { playPause(t.slot); return true; }
  if (c.type === 'pause') { if (playing) playPause(t.slot); return true; }
  if (c.type === 'resume') { if (!playing) playPause(t.slot); return true; }
  if (c.type === 'skip') { if (t.duration > 0) skip(t.slot, Math.round(Number(c.d) || 0)); return true; }
  if (c.type === 'seek') { if (t.duration > 0 && Number.isFinite(Number(c.t))) { freeze(t.slot); tileCall(t.slot, { seek: Math.max(0, Number(c.t)) }); } return true; }
  return false;
}
/** The vehicle's media buttons (util.js mediaButtons) while a view plays. */
export function multiMedia() {
  return { isPaused: () => { const t = heardTile(); return !t || !playingOf(t); },
    play: () => multiCommand({ type: 'resume' }), pause: () => multiCommand({ type: 'pause' }),
    next: () => {}, prev: () => {},
    now: () => { const t = heardTile(); return (t && timeOf(t.slot)) || 0; }, seekTo: (s) => multiCommand({ type: 'seek', t: s }) };
}
/** The player is shown again (from the small player): the tiles' controls are laid out over it again. */
export function multiShown() { if (V) { V.p.dirty = true; renderLayer(); } }
/** The view open in the player, for adding tiles to it (public/mvadd.js): {id, tiles} or null. */
export const viewNow = () => (V && V.st ? { id: V.id, tiles: tilesNow() } : null);
