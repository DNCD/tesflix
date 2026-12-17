// A following screen and its main screen (lib/remote.js "Following", lib/mirror.js).
//
// The server says when this screen follows a main screen ('follow' on the car's events) and
// passes on everything the main screen reports ('lead'). This screen then shows the main screen's own
// stream, from the server's splitter, with no sound (the vehicle's speakers have it), in
// step with it: the main screen reports where it is with the server's time of that moment,
// and both screens know how their clocks differ from the server's. Its volume slider turns
// on sound for headphones on this screen (off until touched; the main screen's speakers play on).
//
// Its controls look and sit like the player's own. What they do is set on the main screen, for this
// screen (its level): at "watch" only this screen's brightness and subtitles; at "control"
// also play, pause, seek and stop the main screen, and play its game; at "choose" also
// pick what plays for everyone (askWhere). The server checks the level on every command.
// It follows only once the main screen has allowed it, on any network (askFollow); with more than one
// main screen on, the person chooses (showPicker).
// A multi-view on the main screen: its tiles, as that screen has them, the tile heard heard (public/mvmirror.js); the
// controls are the tile heard's (its time, play or pause and skips at Control), and at Control a tap on another tile hears
// it for everyone. No subtitles.
import { FrameMeter, Player, audioContext, filmShift, followPlace, followSongKey, followVolume, movedOnFrom, setMasterVolume, soundLines } from './player.js';
import { playGame } from './game.js';
import { $, LEVEL_NAME, closeLockCard, drawFsBtn, enc, esc, fsToggle, levelChip, lockCard, onFsChange, pulseChip, queueRows, queueTo, routeNow, skipTally } from './util.js';
import { carId, isRear, setScreenRole } from './phones.js';
import { PAUSE_SVG, PLAY_SVG, api, fmt, pref, prefs, sized, toast } from './core.js';
import { goTo } from './util.js';
import { leavePlayer } from './app.js';
import { stopMusic } from './music.js';
import { holdButton } from './settings.js';
import { CaptionLayer, SubLoader } from './captions.js';
import { isOne, mayPlay, movedNotice } from './takeover.js';
import { closeBrowse, openBrowse } from './choose.js';
import { openMirror } from './mvmirror.js';

// ---- The server's clock --------------------------------------------------------------------
// The quickest of five round trips: the server's time is taken to be halfway through it.
let off = 0, offAt = 0, syncing = null, rtt = 0;
export const serverNow = () => Date.now() + off;
export function syncClock(force) {
  if (syncing || (!force && Date.now() - offAt < 60e3)) return syncing || Promise.resolve();
  offAt = Date.now();
  return (syncing = (async () => {
    let best = Infinity, o = off;
    for (let i = 0; i < 5; i++) {
      const t0 = Date.now();
      try {
        const r = await fetch('/api/car/clock', { cache: 'no-store', credentials: 'same-origin' }).then(x => x.json());
        const t1 = Date.now();
        if (t1 - t0 < best) { best = t1 - t0; o = r.now - (t0 + t1) / 2; }
      } catch {}
    }
    if (best < Infinity) { off = o; rtt = best; }
  })().finally(() => { syncing = null; }));
}

// ---- What this following screen may do on its main screen ----------------------------------
// From the server: this screen's level on the main screen it follows, or on the one it would follow ('front'), and that one's name.
let level = 'watch', leadName = '', front = { present: false, title: '', level: 'watch' }, offline = false;
const can = (what) => what === 'control' ? level !== 'watch' : what === 'choose' ? level === 'choose' : true;
const mainName = () => leadName || front.name || 'The main screen';
/** A command to the main screen, as this screen may send it (the server checks it again). */
function toFront(body) {
  return api('/api/car/front', { body: { car: carId, ...body } }).catch((err) => { toast(err.message); throw err; });
}
export function setLevel(d) {
  const was = level;
  if (d && typeof d === 'object') { level = d.level || 'watch'; if (d.name) leadName = d.name; if (d.id && front.id === d.id) front = { ...front, level }; } else level = d || 'watch'; // (the offer's level too: after unfollowing, not the one from before)
  if (level !== 'choose') closeBrowse(); // (Choose taken back while browsing: straight back to the picture, which says so)
  if (lead) { render(); if (was !== level) levelSaid(was); }
}
// Browse (at Choose, from the tools): the main screen's library, as its person and profile, over this picture, which plays
// on underneath with its sound as it was (public/choose.js, public/remote.js as a chooser). Picture, or a pick played now,
// comes back. Beside it, this screen's own Home keeps its "Play where?" for its own library (askWhere below).
function browse() {
  if (!can('choose')) return;
  closeMenu(); closeLockCard();
  openBrowse(carId, () => { if (view && lead) showControls(); });
}
// A follower chose what the main screen plays now (this one or another: the later pick wins): said once, as it starts.
let chosen = null;
export function chosenBy(d) { chosen = { by: String((d && d.by) || ''), at: Date.now() }; }
function sayChosen(state) {
  const c = chosen && Date.now() - chosen.at < 20e3 ? chosen : null;
  if (!c) return;
  chosen = null;
  if (c.by !== myName) toast(`${c.by} chose ${state.title || 'something'}`);
}
/** This screen's connection to the server went (false) or is back (true): while away, the controls wait, locked, under
 * "Reconnecting", its chip kept (its level is the main screen's record, sent again as it connects). */
export function followConn(on) {
  if (offline === !on) return;
  offline = !on;
  if (view && lead) { render(); if (offline) showControls(true); else showControls(); }
}
// The main screen changed this screen's level: the chip pulses once and one line says so (given, or taken back).
const RANK = { watch: 0, control: 1, choose: 2 };
function levelSaid(was) {
  closeLockCard();
  pulseChip(view && q('.f-who .lvl'));
  toast(level === 'watch' ? `${mainName()} has the controls` : RANK[level] > RANK[was] ? `${mainName()} gave you ${LEVEL_NAME[level]}` : `${mainName()} set you to ${LEVEL_NAME[level]}`);
  showControls();
}

// ---- Following --------------------------------------------------------------------------
let lead = null, st = null, view = null, fp = null, gp = null, mv = null, shown = '', retryTimer = null, hideTimer = null; // (mv: a multi-view's mirror, whose player is fp)
let subPick, subShown = null, seeking = false; // (subPick: this screen's own choice of subtitles; undefined: the front's)
let captions = null, subs = null;

// Where the front is now, on its stream's own clock (player.js followPlace).
const frontAt = () => followPlace(st && st.sync, serverNow());

const X_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>';
const CC_SVG = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3.5"></rect><path d="M7 11h3M7 14.5h6M13 11h4M15.5 14.5H17"></path></svg>';
const SCREEN_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="12" rx="2.5"></rect><path d="M9 20h6"></path></svg>';
const REW_SVG = '<svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5"></path><path d="M4.5 3.8v3.6h3.6"></path><text x="12.2" y="15" text-anchor="middle" font-size="6.6" font-family="Inter, sans-serif" font-weight="700" fill="currentColor" stroke="none">10</text></svg>';
const FWD_SVG = '<svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5"></path><path d="M19.5 3.8v3.6h-3.6"></path><text x="11.8" y="15" text-anchor="middle" font-size="6.6" font-family="Inter, sans-serif" font-weight="700" fill="currentColor" stroke="none">30</text></svg>';
const SUN_SVG = '<svg class="sun" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"></path></svg>';
const SOUND_SVG = '<svg class="sun s-on" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"></path><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"></path></svg>';
const MUTED_SVG = '<svg class="sun s-off" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 9.5H7L11.5 5.5v13L7 14.5H3.5z"></path><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"></path></svg>';
const BROWSE_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-4-4"></path></svg>';
const PHONES_SVG ='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3"></path><rect x="3" y="14" width="4.5" height="6.5" rx="1.8"></rect><rect x="16.5" y="14" width="4.5" height="6.5" rx="1.8"></rect></svg>';

const q = (sel) => view.querySelector(sel);
function ensureView() {
  if (view) return;
  view = document.createElement('section');
  view.className = 'player follow locked';
  view.hidden = true;
  view.innerHTML = `<canvas class="screen"></canvas>
    <div class="captions" hidden></div>
    <div class="dim" aria-hidden="true"></div>
    <div class="spinner" hidden></div>
    <div class="follow-stats" hidden></div>
    <div class="f-reconn glass" role="status" hidden><span class="spin" aria-hidden="true"></span>Reconnecting</div>
    <div class="controls">
      <div class="shade" aria-hidden="true"></div>
      <button class="glass-btn round-60 p-close" data-f="close" aria-label="Close">${X_SVG}</button>
      <div class="p-tools glass">
        <button class="cap f-browse" data-f="browse" hidden>${BROWSE_SVG}<span>Browse</span></button>
        <button class="cap f-who" data-f="who" aria-haspopup="true"><span class="f-who-n"></span><span class="f-who-l"></span></button>
        <button class="cap" data-f="cc" aria-haspopup="true">${CC_SVG}<span class="f-cc-l">Subtitles</span></button>
        <button class="cap icon" data-f="fs" aria-label="Full screen" hidden></button>
      </div>
      <div class="transport">
        <button class="t-btn" data-f="rew" aria-label="Back 10 seconds">${REW_SVG}</button>
        <button class="t-btn big" data-f="play" aria-label="Play or pause"></button>
        <button class="t-btn" data-f="fwd" aria-label="Forward 30 seconds">${FWD_SVG}</button>
      </div>
      <div class="vbright vvol glass off" data-f="vol" role="slider" aria-label="Sound on this screen" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="Off" tabindex="0" hidden><div class="vfill"></div>${MUTED_SVG}${SOUND_SVG}</div>
      <div class="f-hint glass" hidden>${PHONES_SVG}Best with headphones</div>
      <div class="vbright glass" data-f="bright" role="slider" aria-label="Picture brightness" aria-valuemin="15" aria-valuemax="100" aria-valuenow="100" tabindex="0"><div class="vfill"></div>${SUN_SVG}</div>
      <div class="p-bottom">
        <div class="p-meta-row"><div class="p-meta"><div class="p-sub f-sub"></div><div class="p-title f-title"></div></div></div>
        <div class="seek-wrap f-seek-wrap" data-f="seekbar"><input class="seek f-seek" type="range" min="0" max="1000" value="0" aria-label="Position"></div>
        <div class="p-times f-times"><span class="f-time">0:00</span><span class="f-dur"></span></div>
      </div>
    </div>
    <div class="menu glass f-menu" role="menu" hidden></div>
    <div class="np f-np" hidden><div class="np-bg f-np-bgw"><img class="f-np-bg" alt=""></div><div class="np-cover"><img class="f-np-cover" alt=""></div>
      <div class="np-main"><div class="np-t"><h1 class="f-np-t"></h1><p class="f-np-a"></p></div>
        <div class="np-seek" data-f="mseekbar"><input class="seek f-np-seek" type="range" min="0" max="1000" value="0" aria-label="Position" disabled><div class="np-times"><span class="f-np-time">0:00</span><span class="f-np-dur"></span></div></div>
        <div class="np-ctl"><button type="button" data-f="mprev" aria-label="Previous">${M_PREV}</button><button type="button" class="np-play" data-f="mtoggle" aria-label="Play or pause"></button><button type="button" data-f="mnext" aria-label="Next">${M_NEXT}</button></div>
        <div class="np-queue glass f-np-q" hidden><div class="np-qh">Up next</div><div class="np-ql"></div></div></div></div>`;
  document.body.appendChild(view);
  captions = new CaptionLayer(q('.captions')); subs = new SubLoader(captions);
  // A tap on the picture shows the controls, or hides them.
  // (A mouse moving over the picture brings the controls back, as a tap does; its pointer leaves with them: .osd-hidden.)
  { let mouseAt = 0; view.addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse' || (!e.movementX && !e.movementY) || performance.now() - mouseAt < 250) return; mouseAt = performance.now(); showControls(); }); }
  view.addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b && mv && q('.f-menu').hidden && hearTap(e)) return;
    if (!b) { if (!q('.f-menu').hidden) return closeMenu(); return q('.controls').classList.contains('hide') ? showControls() : hideControls(); }
    e.stopPropagation();
    act(b.dataset.f);
  });
  // A bar touched while locked (a tap or the start of a drag): who has the controls, over the bar, not on it.
  view.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-f="seekbar"], [data-f="mseekbar"]');
    if (b && (!can('control') || offline)) { lockCard(b, `${mainName()} has the controls`, { above: true }); showControls(true); }
  });
  q('.f-menu').addEventListener('click', (e) => {
    e.stopPropagation();
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.sub !== undefined) pickSub(b.dataset.sub === '' ? null : b.dataset.sub);
    else if (b.dataset.stop) stopForAll();
    else if (b.dataset.leave) leave();
    else if (b.dataset.main) { const m = whoList.find(x => x.id === b.dataset.main); if (m && !m.following) chooseMain(m); }
    closeMenu();
  });
  const seek = q('.f-seek');
  seek.addEventListener('input', () => { seeking = true; showControls(true); seek.style.setProperty('--pct', `${seek.value / 10}%`); q('.f-time').textContent = fmt(seek.value / 1000 * (st && st.duration || 0)); });
  seek.addEventListener('change', () => {
    seeking = false;
    if (can('control') && st && st.duration) toFront({ type: 'seek', t: seek.value / 1000 * st.duration }).catch(() => {});
    showControls();
  });
  // Music's bar, at Control: the main screen's song moves there (as its own Now Playing's bar does).
  const mseek = q('.f-np-seek');
  mseek.addEventListener('input', () => { if (!st || st.view !== 'music') return; mseeking = true; const d = Number(st.duration) || 0; mseek.style.setProperty('--pct', `${mseek.value / 10}%`); q('.f-np-time').textContent = fmt(mseek.value / 1000 * d); });
  mseek.addEventListener('change', () => {
    mseeking = false;
    const d = st && st.view === 'music' ? Number(st.duration) || 0 : 0;
    if (can('control') && d) toFront({ type: 'mseek', t: mseek.value / 1000 * d }).catch(() => {});
  });
  wireBright(q('[data-f="bright"]'));
  wireVol(q('[data-f="vol"]'));
  placeVol(); PHONE_VOL.addEventListener('change', placeVol);
  // Full screen, beside Subtitles: as on the watch-along page (util.js), and never in the vehicle, whose browser has none.
  const fsb = q('[data-f="fs"]'), drawFs = () => drawFsBtn(fsb);
  onFsChange(drawFs);
  drawFs();
}

const skip = skipTally((d) => toFront({ type: 'skip', d: Math.max(-600, Math.min(600, d)) }).catch(() => {}));
// A multi-view: a tap on a tile not heard, at Control, hears it for everyone (the main screen does, and this one follows).
function hearTap(e) {
  const slot = mv.tileAt(e.clientX, e.clientY);
  if (slot == null || slot === mv.p.heard || !can('control') || offline) return false;
  toFront({ type: 'hear', slot }).catch(() => {});
  showControls();
  return true;
}
function act(f) {
  if (f === 'close') return closeAsk();
  if (f === 'cc') return q('.f-menu').hidden ? openSubs() : closeMenu();
  if (f === 'who') return q('.f-menu').hidden ? openWho() : closeMenu();
  if (f === 'browse') return browse();
  if (f === 'bright' || f === 'vol') return;
  if (f === 'seekbar' || f === 'mseekbar') return; // (the bar: dragged, it seeks; locked, its card comes as it is touched, below)
  if (f === 'fs') { fsToggle(() => toast('This browser didn’t allow full screen')); return showControls(); }
  if (!can('control') || offline) { lockCard(q(`[data-f="${f}"]`), `${mainName()} has the controls`, { above: f === 'seekbar' }); return showControls(true); } // (a card by it, not over the bar)
  if (f === 'mprev' || f === 'mtoggle' || f === 'mnext') { toFront({ type: f }).catch(() => {}); return showControls(); } // (music on the main screen)
  if (f === 'play') toFront({ type: 'toggle' }).catch(() => {});
  else if (f === 'rew' || f === 'fwd') skip(q(`[data-f="${f}"]`), f === 'rew' ? -10 : 30); // (skips add up: util.js)
  showControls();
}

// ✕: at "watch" this screen just leaves; above it, it may stop the film for everyone.
function closeAsk() {
  if (!can('control')) return leave();
  const m = q('.f-menu');
  m.innerHTML = `<div class="mh">${esc(st && st.title || 'Close')}</div><button class="mi" data-stop="1"><span>Stop for everyone</span></button><button class="mi" data-leave="1"><span>Just this screen</span></button>`;
  m.classList.add('f-left');
  m.hidden = false;
  showControls(true);
}
function leave() { api('/api/car/follow', { body: { car: carId, on: false } }).catch(() => {}); }
/** Settings opened on this screen while it follows (a toast's or a notice's link, the address): the view, over every page,
 * hid it. This screen goes on its own, as ✕'s "Just this screen" does, and "Follow …" at the top takes it back. */
export function stepAside() {
  if (!lead || !view || view.hidden) return;
  leave();
  unfollow();
}
// "Stop for everyone": it names what this screen shows, and the server stops only that (lib/remote.js stopsWhatItShows).
// Stopped: this screen closes as the main screen's player does (the server says so a moment later), with no offer to keep
// watching here (it asked for the stop); if the main screen hasn't stopped it within 6 s, that is said. Not stopped: why,
// once. Showing what the main screen already stopped (a missed word from the server): it just closes. Showing an earlier
// title: it is shown what plays now, and told.
let stopAsked = 0, stopCheck = null;
const showsKey = (s) => !s ? '' : s.view === 'player' ? `${s.sk}/${s.id}` : s.view === 'game' ? `game:${s.kind}` : s.view || '';
function stopForAll() {
  const s = st || {}, key = showsKey(s), me = stopAsked = Date.now();
  clearTimeout(stopCheck);
  api('/api/car/front', { body: { car: carId, type: 'stop', view: s.view, sk: s.sk, id: s.id != null ? String(s.id) : undefined, kind: s.kind } })
    .then(() => { stopCheck = setTimeout(() => { if (stopAsked === me && lead && st && showsKey(st) === key && st.state !== 'ended') toast(`${mainName()} didn’t stop`); }, 6000); })
    .catch((err) => {
      stopAsked = 0;
      if (err.code === 'NOT_PLAYING') { if (lead) unfollow(); return; }
      toast(err.message);
      if (err.code === 'NO_FRONT' && lead) unfollow(); // (its main screen is gone: nothing to show)
    });
}

function openSubs() {
  const subs = (st && st.tracks && st.tracks.subs) || [];
  const on = subPick === undefined ? (st && st.subId != null ? st.subId : null) : subPick;
  const item = (yes, label, attrs) => `<button role="menuitemradio" aria-checked="${yes}" class="mi${yes ? ' on' : ''}" ${attrs}><span>${esc(label)}</span></button>`;
  const m = q('.f-menu');
  m.classList.remove('f-left');
  // (inPicture: a friend's shared Plex draws the main screen's choice into the one picture everyone sees: none of this screen's own)
  m.innerHTML = st && st.inPicture ? `<div class="mh">Subtitles</div><div class="mi-note">${esc(mainName())} chooses the subtitles for this title</div>`
    : `<div class="mh">Subtitles</div>${item(on == null, 'Off', 'data-sub=""')}${subs.map(s => item(String(on) === String(s.id), s.label, `data-sub="${esc(s.id)}"`)).join('')}${subs.length ? '' : '<div class="mi-note">No subtitles for this title</div>'}`;
  m.hidden = false;
  showControls(true);
}
function closeMenu() { q('.f-menu').hidden = true; if (fp && fp.state === 'playing') showControls(); }
// The tools' first button: which main screen this one follows and what it may do there. Its menu: the main screens of this
// account that are on (another one to follow; one not yet allowed asks first), this screen's level, and Stop following.
const LEVEL_SAYS = { watch: 'Brightness, subtitles and sound on this screen', control: 'Play, pause and stop', choose: 'Play, pause, stop, and pick what plays for everyone' };
let whoList = [];
async function openWho() {
  const m = q('.f-menu');
  m.classList.remove('f-left');
  const draw = () => {
    const lv = REAR_LEVELS.find(([v]) => v === level) || REAR_LEVELS[0];
    m.innerHTML = `<div class="mh">Following</div>${whoList.map(x => `<button role="menuitemradio" aria-checked="${x.following}" class="mi${x.following ? ' on' : ''}" data-main="${esc(x.id)}"><span>${esc(x.name)}</span><span class="note">${x.asks ? 'Asks first' : x.near ? 'This network' : 'Another network'}</span></button>`).join('')}${myName ? `<div class="mi-note">Shown there as “${esc(myName)}”</div>` : ''}
      <div class="mh sep">${esc(lv[1])}</div><div class="mi-note">${esc(LEVEL_SAYS[level] || '')}</div><button class="mi" data-leave="1"><span>Stop following</span></button>`;
  };
  whoList = whoList.length ? whoList : [{ id: lead, name: mainName(), following: true, near: true }];
  draw();
  m.hidden = false;
  showControls(true);
  try { whoList = (await api(`/api/car/mains?car=${enc(carId)}`)).mains || []; if (!m.hidden) draw(); } catch {}
}
function pickSub(id) { subPick = id; loadSubs(); }

// Subtitles: the front's, unless this screen picked its own (for this title). A stretch at a time, asked again until they
// come (captions.js SubLoader).
function loadSubs() {
  const id = subPick === undefined || (st && st.inPicture) ? (st && st.subId != null ? st.subId : null) : subPick;
  const key = id == null || !st || st.inPicture ? null : `${st.sk}/${st.id}/${id}`; // (inPicture: already in the picture, nothing to fetch)
  const sub = st && st.tracks && (st.tracks.subs || []).find(s => String(s.id) === String(id));
  q('.f-cc-l').textContent = sub ? String(sub.label).split(' · ')[0] : 'Subtitles';
  if (key === subShown) return;
  subShown = key;
  q('.captions').className = `captions cap-${prefs().capSize || 'm'}`;
  const sk = st && st.sk, item = st && st.id;
  subs.want(key, (from) => `/api/src/${sk}/subs/${enc(item)}/${enc(id)}?from=${from}`);
}

// Brightness: this screen's own, as in the player.
function setBright(el, pct, save) {
  pct = Math.max(15, Math.min(100, Math.round(Number(pct) || 100)));
  const fill = (pct - 15) / 85 * 100;
  el.querySelector('.vfill').style.height = `${fill}%`;
  el.classList.toggle('low', fill < 14);
  el.setAttribute('aria-valuenow', String(pct));
  q('.dim').style.opacity = String(1 - pct / 100);
  if (save) pref.set('brightness', pct);
}
function wireBright(el) {
  setBright(el, pref.get('brightness', 100), false);
  const fromY = (e) => { const r = el.getBoundingClientRect(); return 15 + (1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))) * 85; };
  let drag = false;
  el.addEventListener('pointerdown', (e) => { e.stopPropagation(); drag = true; try { el.setPointerCapture(e.pointerId); } catch {} setBright(el, fromY(e), true); showControls(true); });
  el.addEventListener('pointermove', (e) => { if (drag) setBright(el, fromY(e), true); });
  const end = () => { if (drag) { drag = false; showControls(); } };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}

// Sound on this screen, for headphones: off on every fresh page (browsers start sound only
// from a touch). Once on, it stays on, at its level, from one title to the next. The level is
// the one the player's own slider has on this screen (`rearVolume`).
let soundOn = false, soundOk = false, hintTimer = null;
function setSound(pct) {
  const was = soundOn;
  soundOn = pct > 0;
  if (soundOn) {
    pref.set('rearVolume', pct);
    setMasterVolume(pct / 100);
    mirrorVol(pct);
    startSound();
  }
  if (fp) fp.sound(soundOn);
  musicSound(); // (music on the main screen: its song, fetched only while the sound is on)
  if (soundOn && !was) soundHint();
  drawVol();
}
// In the touch itself: the browser lets sound start only there.
function startSound() {
  const ctx = audioContext();
  if (ctx.state !== 'running' && !(fp && fp.state === 'paused')) ctx.resume().catch(() => {});
}
function drawVol() {
  if (!view) return;
  const el = q('[data-f="vol"]');
  const can = fp ? fp.soundable : null;
  if (can !== null) soundOk = can; // (between titles: as it was)
  el.hidden = st && st.view === 'music' ? !musicSoundable() : !soundOk || (!!st && st.view === 'game'); // (a game's sound stays on the main screen)
  const pct = soundOn ? pref.get('rearVolume', 100) : 0;
  el.classList.toggle('off', !soundOn);
  el.classList.toggle('low', soundOn && pct < 14);
  el.querySelector('.vfill').style.height = `${pct}%`;
  el.setAttribute('aria-valuenow', String(pct));
  el.setAttribute('aria-valuetext', soundOn ? `${pct}%` : 'Off');
  if (PHONE_VOL.matches) el.setAttribute('aria-pressed', String(soundOn)); else el.removeAttribute('aria-pressed');
}
// The player's own slider on this screen (public/playback.js) shows the same level.
function mirrorVol(pct) {
  const v = $('p-vol'), f = $('p-vol-fill');
  if (!v || !f) return;
  f.style.height = `${pct}%`;
  v.classList.toggle('low', pct < 14);
  v.setAttribute('aria-valuenow', String(pct));
  v.setAttribute('aria-valuetext', `${pct}%`);
}
// The first time sound is turned on here: one line beside the slider for a few seconds.
function soundHint() {
  if (pref.get('soundHint', false)) return;
  pref.set('soundHint', true);
  const h = q('.f-hint');
  h.hidden = false;
  showControls(true);
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => { h.hidden = true; showControls(); }, 4000);
}
// A phone: the slider is one sound button, first in the tools (style.css), off until touched; the phone's own keys set how
// loud. (A click, not a press: a phone's browser starts sound only from a finished touch.)
const PHONE_VOL = matchMedia('(max-width: 640px), (max-height: 520px) and (pointer: coarse)');
function placeVol() {
  const el = q('[data-f="vol"]'), phone = PHONE_VOL.matches;
  if (phone) q('.p-tools').prepend(el); else q('.f-hint').before(el);
  el.setAttribute('role', phone ? 'button' : 'slider');
}
function wireVol(el) {
  const fromY = (e) => { const r = el.getBoundingClientRect(); return (1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))) * 100; };
  let drag = false, was = 100;
  el.addEventListener('click', () => { if (PHONE_VOL.matches) { setSound(soundOn ? 0 : followVolume(pref.get('rearVolume', 100), false, true)); showControls(); } });
  el.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (PHONE_VOL.matches) return; drag = true; was = pref.get('rearVolume', 100); try { el.setPointerCapture(e.pointerId); } catch {} setSound(followVolume(fromY(e), soundOn, true)); showControls(true); });
  el.addEventListener('pointermove', (e) => { if (drag) setSound(followVolume(fromY(e), soundOn, false)); });
  // (A finger's touch counts as one only when it lifts: the sound is started again there.
  // Dragged down to off, the level kept is the one from before, not the last on the way down.)
  const end = () => {
    if (!drag) return;
    drag = false;
    if (soundOn) startSound();
    else { pref.set('rearVolume', was); setMasterVolume(was / 100); mirrorVol(was); }
    showControls();
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', (e) => {
    if (PHONE_VOL.matches && (e.key === 'Enter' || e.key === ' ')) { el.click(); e.preventDefault(); return; }
    const cur = soundOn ? pref.get('rearVolume', 100) : 0;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { setSound(followVolume(cur + 5, soundOn, true)); e.preventDefault(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { setSound(followVolume(cur - 5, soundOn, false)); e.preventDefault(); }
  });
}

function showControls(stay) {
  q('.controls').classList.remove('hide');
  view.classList.remove('osd-hidden');
  clearTimeout(hideTimer);
  if (!stay && (gp || (fp && fp.state === 'playing')) && q('.f-menu').hidden && q('.f-hint').hidden) hideTimer = setTimeout(hideControls, 3500);
}
function hideControls() { q('.controls').classList.add('hide'); view.classList.add('osd-hidden'); q('.f-menu').hidden = true; }

// What the controls show: the main screen's name and this screen's level, its title, play or pause, and for a game none of the film's.
function render() {
  if (!view) return;
  view.classList.toggle('locked', !can('control') || offline);
  q('.f-who-n').textContent = mainName();
  if (q('.f-who-l').dataset.l !== level) { q('.f-who-l').dataset.l = level; q('.f-who-l').innerHTML = levelChip(level); }
  q('.f-who').setAttribute('aria-label', `${mainName()}, ${LEVEL_NAME[level] || 'Watch'}`);
  q('[data-f="browse"]').hidden = !can('choose'); // (Browse: at Choose only)
  view.classList.toggle('f-game', !!st && st.view === 'game');
  const h = mv && mv.heardTile(); // (a multi-view: its tile heard, as this screen has it already)
  view.classList.toggle('f-multi', !!mv);
  view.classList.toggle('f-live', h ? !!h.live : !!st && !!st.live);
  q('.f-title').textContent = (h ? h.title : st && st.title) || '';
  q('.f-sub').textContent = h ? '' : (st && st.sub) || '';
  const playing = !!st && st.state === 'playing';
  const pb = q('[data-f="play"]');
  pb.innerHTML = playing ? PAUSE_SVG : PLAY_SVG;
  pb.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  q('.f-np-seek').disabled = !can('control') || offline || !(st && st.view === 'music' && Number(st.duration) > 0); // (music's bar: at Control)
  q('.f-seek').disabled = !can('control') || offline;
  q('.f-reconn').hidden = !offline;
  drawVol();
}

// The time, the bar and the subtitles, as the picture goes.
let tickTimer = null;
const meter = new FrameMeter();
function tick() {
  if (!view || view.hidden) return;
  if (st && st.view === 'music') return tickMusic();
  // (The film's time: the stream's, moved by the main screen's seeks, player.js filmShift. A multi-view: the tile heard's own.)
  const h = mv && mv.heardTile(), live = h ? !!h.live : !!(st && st.live);
  const t = h ? mv.heardTime() || 0 : fp && !mv ? fp.currentTime + filmShift(st) : 0, d = h ? h.duration || 0 : !mv && st && st.duration || 0;
  if (!seeking) {
    q('.f-time').textContent = live ? 'Live' : fmt(t);
    q('.f-dur').textContent = d && !live ? `−${fmt(Math.max(0, d - t))}` : '';
    const pct = d ? Math.max(0, Math.min(100, t / d * 100)) : 0;
    q('.f-seek').value = String(Math.round(pct * 10)); q('.f-seek').style.setProperty('--pct', `${pct}%`);
  }
  q('.spinner').hidden = !(fp && fp.state === 'buffering');
  subs.tick(fp && !mv ? t : -1);
  // Playback details (this screen's own setting): how far from the main screen, how evenly the pictures come (FrameMeter).
  const el = q('.follow-stats'), want = !!prefs().details;
  const on = want && fp && fp.state === 'playing' && frontAt();
  el.hidden = !on;
  meter.watch(want ? fp : null);
  if (on) {
    const dms = Math.round((fp.currentTime - frontAt().t) * 1000);
    const trim = fp.hasAudio && fp.clock.trim ? ` · sound ${fp.clock.trim >= 1 ? '+' : '−'}${Math.abs((fp.clock.trim - 1) * 100).toFixed(2)} %` : '';
    el.textContent = meter.text(dms, rtt).replace('the main screen', mainName()) + trim + `\n${soundLines(fp)}`;
  }
}

function closeAll() {
  closeMusicSound();
  clearTimeout(retryTimer);
  if (mv) { mv.close(); mv = null; fp = null; } // (its player with it)
  if (fp) { fp.destroy(); fp = null; }
  meter.watch(null);
  if (gp) { const g = gp; gp = null; try { g.stop(); } catch {} } // (only this screen's watching ends: the server passes nothing of it to the game)
}

// The front's game: its picture, as the server copies it (no sound). At "control" and above,
// a controller on this screen plays it (the server passes it on; the one last moved has the game).
function openGame() {
  closeAll();
  shown = `game:${st.kind}:${st.title || ''}`;
  const me = gp = playGame(q('canvas'), {
    kind: st.kind, silent: true,
    socket: () => new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/games/watch?car=${enc(carId)}`),
    onState: () => {},
    onEnd: () => { if (gp === me) { gp = null; retryTimer = setTimeout(() => { if (lead && st && st.view === 'game' && !gp) openGame(); }, 2000); } },
  });
  showControls();
}

function open() {
  closeAll();
  const at = frontAt();
  if (!lead || !at) return;
  shown = `${st.sk}/${st.id}`;
  subPick = undefined; subShown = null; subs.want(null);
  const urlFor = (t) => `/api/car/mirror?car=${enc(carId)}&t=${Math.max(0, t).toFixed(3)}`, movedOn = movedOnFrom(shown, () => (lead && st && st.view === 'player' ? `${st.sk}/${st.id}` : ''));
  // A multi-view: its tiles from its sheet, laid out as the main screen has them (its small ones clear of this screen's buttons).
  if (st.sk === 'multi') {
    mv = openMirror({ canvas: q('canvas'), box: view, urlFor, stateUrl: `/api/car/mirror/view?car=${enc(carId)}`, follow: frontAt, movedOn, keepOf: () => [...view.querySelectorAll('.p-close, .p-tools, .transport, .vbright:not([hidden])')] });
    mv.onChange = () => { if (mv && view) render(); };
  }
  const me = fp = mv ? mv.p : new Player(q('canvas'), urlFor, { silent: true, follow: frontAt, movedOn });
  if (soundOn) me.sound(true); // (on from an earlier title: this one starts with it)
  me.addEventListener('info', () => { if (fp === me) drawVol(); });
  // (The front moved to a stream this one can't carry on from, or its stream isn't kept yet: start again where the front is.)
  me.addEventListener('state', (e) => {
    if (fp !== me) return;
    if (e.detail.state === 'error' || e.detail.state === 'ended') retryTimer = setTimeout(() => { if (fp === me) open(); }, 1500);
    if (e.detail.state === 'playing') showControls(); else if (e.detail.state === 'paused') showControls(true);
  });
  me.open(at.t);
  if (!mv) loadSubs();
}

/** The server says whom this screen follows (null: it is on its own; `d`: why, and what was playing). */
export function follow(l, state, lvl, d = {}) {
  if (!l) return unfollow(d);
  ensureView();
  clearStopOffer();
  closePicker();
  pickerSeen = true; // (it follows: the picker isn't put in its way later, when the main screen stops; it is in its menu and Settings)
  if (d.name) leadName = d.name;
  offerFront({ ...front, title: '' });
  // (Its own video or music gives way: the front's picture takes the screen.)
  try { if (!$('player').hidden) leavePlayer(); } catch {}
  try { stopMusic(); } catch {}
  if (lvl) level = lvl;
  lead = l;
  view.hidden = false;
  document.body.classList.add('following');
  clearInterval(tickTimer);
  tickTimer = setInterval(tick, 250);
  showControls();
  syncClock(true).then(() => update(state));
}

/** What the front reports, as it reports it. */
export function update(state) {
  if (!lead || !state) return;
  const was = st;
  st = state; stAt = Date.now();
  if (chosen && (state.view === 'player' || state.view === 'music') && (!was || was.sk !== state.sk || String(was.id) !== String(state.id))) sayChosen(state); // ("Rear screen chose …")
  render();
  // Music on the main screen: its Now Playing, read from what it reports (title, cover, place); no stream to show.
  view.classList.toggle('f-music', state.view === 'music');
  q('.f-np').hidden = state.view !== 'music';
  if (state.view === 'music') { if (shown !== 'music') { closeAll(); shown = 'music'; } drawMusic(); musicSound(); drawVol(); syncClock(); return; }
  if (mp) closeMusicSound();
  if (state.view === 'game') { if (!gp || shown !== `game:${state.kind}:${state.title || ''}`) openGame(); return; }
  if (state.view !== 'player') return;
  // A new title on the front: black until its own first picture (never the last of the one before).
  if (shown !== `${state.sk}/${state.id}`) { closeAll(); shown = ''; blank(); }
  // (Once the front says where it is: open() waits for that. And once its picture plays: before, the server may not have its
  // stream yet, and asking then is refused, NOT_HELD, which said "Stream answered 409" at every title change.)
  if (!fp && (state.state === 'playing' || state.state === 'paused' || state.sk === 'multi')) open(); // (a multi-view's sheet plays whatever its tile heard is doing: starting, failed)
  else if (fp && !mv) loadSubs();
  syncClock();
}
// ---- Music on the main screen ------------------------------------------------------------------------------------
// The main screen's Now Playing, drawn from what it reports: its cover (the artist's art behind, else the cover blurred), title,
// artist and album, its place (moving on from the main screen's last report, on the server's clock), and Up next (the queue,
// the song playing on its top row). At Control the bar, previous, play or pause and next reach the main screen; at Watch they
// are dimmed and say who has the controls. Its sound: the slider below (off until touched).
let stAt = 0, mseeking = false, queueShown = '';
const M_PREV = '<svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9.5 12z"></path></svg>';
const M_NEXT = '<svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l10.5-7z"></path></svg>';
const M_PLAY = '<svg width="34" height="34" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z"></path></svg>';
const M_PAUSE = '<svg width="34" height="34" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z"></path></svg>';
// Its sound, on this screen, for headphones: the same slider as a film's, off on every fresh page until touched. Turned on,
// the song is read from the server's copy of the main screen's own stream (lib/mirror.js: nothing converted again), in step
// with it by the same clock as a film's sound (`follow`: the main screen's place, the drift trimmed or re-anchored). Off,
// nothing is fetched. A Spotify song too (2026-12-09): recorded live from the one Spotify player on the server, it is
// followed on its stream's own clock (player.js streamTime, followSongKey), and each skip is a new stream, joined afresh.
let mp = null, mpItem = '', mpAfter = 0, mpTimer = null; // (mpAfter: no new song's player before then, while the one before plays out)
const musicSoundable = () => !!st && st.view === 'music' && typeof AudioDecoder !== 'undefined';
const musicAt = () => st && st.view === 'music' ? followPlace(st.sync, serverNow()) : null;
function musicSound() {
  const want = soundOn && lead && musicSoundable() ? followSongKey(st) : '';
  if (want === mpItem && (mp || !want)) return;
  const wait = closeMusicSound(want && st.sync && st.sync.cut);
  if (wait) mpAfter = performance.now() + wait + 20;
  clearTimeout(mpTimer);
  if (want && mpAfter > performance.now()) { mpItem = want; mpTimer = setTimeout(() => { if (mpItem === want && !mp) { mpItem = ''; musicSound(); } }, mpAfter - performance.now()); return; } // (its sound card is the one before's until then)
  const at = want && musicAt();
  if (!at) return;
  mpItem = want;
  const item = `${st.sk}/${st.id}`;
  const me = mp = new Player(null, (t) => `/api/car/mirror?car=${enc(carId)}&kind=audio&item=${enc(item)}&t=${Math.max(0, t).toFixed(3)}`, { audioOnly: true, follow: musicAt, movedOn: movedOnFrom(want, () => (lead && musicSoundable() ? followSongKey(st) : '')) });
  // (The main screen's song moved to a stream this one can't carry on from, or isn't kept yet: start again where it is.)
  me.addEventListener('state', (e) => { if (mp === me && (e.detail.state === 'error' || e.detail.state === 'ended')) setTimeout(() => { if (mp === me) { closeMusicSound(); musicSound(); } }, 1500); });
  me.open(at.t);
}
// Let go with a 15 ms fade, not a click: at once, or at `cut` (the server's time the main screen stops hearing it: an album's
// next song starts on its last sample), up to 2 s on. Meanwhile it plays on unfollowed: the report is the next song's.
// Returns how long it plays on (ms): the next song's player waits that long (made sooner, it would stop the shared sound).
function closeMusicSound(cut) {
  const old = mp; mp = null; mpItem = '';
  if (!old) return 0;
  old.followFn = () => null;
  const g = old.clock && old.clock.reanchor && old.state === 'playing' ? old.clock.gain.gain : null;
  const wait = g && cut ? Math.max(0, Math.min(2000, cut - serverNow())) : 0;
  setTimeout(() => {
    const t = g ? old.clock.ctx.currentTime : 0;
    if (g) { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 0.015); }
    setTimeout(() => { try { old.destroy(); } catch {} }, g ? 40 : 0);
  }, wait);
  return wait;
}

function drawMusic() {
  const art = st.cover || '', hero = st.hero || '';
  const cover = q('.f-np-cover'), bg = q('.f-np-bg'), bgw = q('.f-np-bgw');
  const src = art ? sized(art, 720, 720) : '', bsrc = hero ? sized(hero, 1920, 1080) : art ? sized(art, 300, 300) : '';
  if (cover.getAttribute('src') !== src) { cover.hidden = !src; if (src) cover.src = src; else cover.removeAttribute('src'); }
  if (bg.getAttribute('src') !== bsrc) { bg.hidden = !bsrc; if (bsrc) bg.src = bsrc; else bg.removeAttribute('src'); }
  bgw.classList.toggle('np-hero', !!hero); // (as the main screen's: the artist's art sharp behind, darkened toward the text)
  q('.f-np-t').textContent = st.title || '';
  q('.f-np-a').textContent = [st.artist, st.album && st.album !== st.artist ? st.album : ''].filter(Boolean).join(' · ');
  const playing = st.state === 'playing', pb = q('.f-np [data-f="mtoggle"]');
  pb.innerHTML = playing ? M_PAUSE : M_PLAY; pb.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  q('.f-np-seek').disabled = !can('control') || offline || !(Number(st.duration) > 0);
  // Up next: drawn again only when the queue or the song playing changes, so a list scrolled here stays where it was put.
  const queue = Array.isArray(st.queue) ? st.queue : [], i = Number.isInteger(st.i) ? st.i : -1;
  const key = JSON.stringify([i, queue.map(x => [x.title, x.duration])]);
  const box = q('.f-np-q');
  box.hidden = queue.length < 2; // (one song: nothing else to show, as the main screen's own list would show just it)
  if (key !== queueShown) { queueShown = key; const list = box.querySelector('.np-ql'); list.innerHTML = queueRows(queue, i); queueTo(list, i); }
  tickMusic();
}
// Where the main screen's song is now: its last report's place, moved on by the server's time since (both screens' clocks
// measured against the server's: syncClock).
function musicTime() {
  const d = Number(st.duration) || 0, at = st.sync && Number(st.sync.at);
  const since = st.state !== 'playing' ? 0 : at ? (serverNow() - at) / 1000 : (Date.now() - stAt) / 1000;
  return Math.max(0, Math.min(d || Infinity, (Number(st.time) || 0) + Math.max(0, since)));
}
function tickMusic() {
  if (mseeking) return;
  const d = Number(st.duration) || 0, t = musicTime();
  const pct = d ? Math.max(0, Math.min(100, t / d * 100)) : 0;
  q('.f-np-seek').value = String(Math.round(pct * 10)); q('.f-np-seek').style.setProperty('--pct', `${pct}%`);
  q('.f-np-time').textContent = fmt(t); q('.f-np-dur').textContent = d ? `−${fmt(Math.max(0, d - t))}` : '';
}

function blank() {
  const c = q('canvas');
  try { const x = c.getContext('2d', { alpha: false, desynchronized: true }); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); } catch {} // (the same settings as the players ask for: see public/player.js)
}

function unfollow(d = {}) {
  const was = lead;
  lead = null; st = null; shown = ''; queueShown = '';
  if (was && d.item && (d.why === 'stopped' || d.why === 'off') && Date.now() - stopAsked > 15e3) stopOffer(d); // (not after its own Stop for everyone)
  if (was && d.why === 'moved' && d.moved) movedNotice(d.moved); // (its main screen's player went to another screen: lib/players.js)
  closeAll();
  clearInterval(tickTimer);
  if (view) { view.hidden = true; subs.want(null); subShown = null; }
  document.body.classList.remove('following');
  offerFront(front);
}

// What Diagnostics (and a test) can see: this screen's place and the front's, now.
export const followStats = () => { const fp_ = fp || mp; return fp_ && { music: !fp && !!mp, multi: mv ? { heard: fp_.heard, tile: mv.heardTime(), anchors: mv.anchorsOf(fp_.heard), shown: fp_.shown.map(r => ({ ...r })), frozen: [...fp_.frozen.keys()], track: fp_.sTrack, slots: fp_.soundSlots.slice() } : null, t: fp_.currentTime, state: fp_.state, front: fp ? frontAt() : musicAt(), drawn: fp_.stats.drawn, dropped: fp_.stats.dropped, stalls: fp_.stats.stalls, ahead: fp_._ahead(),
  sound: fp_.hasAudio ? (fp_.volume ? 'on' : 'muted') : fp_.soundIn ? 'starting' : 'off', soundable: fp_.soundable, latency: fp_.clock && fp_.clock.latency, trim: fp_.clock && fp_.clock.trim,
  trimLo: fp_.clock && fp_.clock.trimLo, trimHi: fp_.clock && fp_.clock.trimHi, lined: fp_.clock && fp_.clock.lined, anchors: fp_.stats.anchors || 0, ctx: fp_.clock && fp_.clock.ctx ? fp_.clock.ctx.state : null, subs: subShown, cues: captions ? captions.cues.length : 0 }; };

// ---- On its own: "Follow Tesla" ------------------------------------------------------------
// The server says which main screen this following screen could follow (its name, whether it asks first) and what it
// is playing, while this screen isn't following it; and how many main screens of its account are on (more than one: the
// picker, once a visit). It asks by itself, once a page (autoAsk), when it was just made a following screen (whichever main
// screen it would follow, playing or not), or when it followed that main screen before following needed allowing
// (`known`, 2026-12-10) and that one plays something. Never over the picker: picking there asks.
let offerEl = null, pickerSeen = false, autoAsked = false;
const justFollowing = () => { try { return sessionStorage.getItem('tesflix.askFollow') === '1'; } catch { return false; } }; // (set by phones.js setScreenRole)
export function offerFront(info) {
  front = info && typeof info === 'object' ? info : { present: false, title: '', level: 'watch' };
  if (!lead) { level = front.level || 'watch'; leadName = front.name || ''; }
  if (!offerEl) {
    offerEl = document.createElement('button');
    offerEl.type = 'button';
    offerEl.className = 'follow-offer glass';
    offerEl.hidden = true;
    offerEl.addEventListener('click', () => { offerEl.hidden = true; if (front.asks) askFollow(front.id, front.name); else api('/api/car/follow', { body: { car: carId, on: true, lead: front.id } }).catch(() => {}); });
    document.body.appendChild(offerEl);
  }
  offerEl.hidden = !front.title || !!lead || !!stopEl;
  offerEl.innerHTML = `<span class="fo-k">Follow ${esc(front.name || '')}</span><span class="fo-t">${esc(front.title || '')}</span>`;
  if (!isRear || lead || !$('sheet').hidden || document.querySelector('.role-ask')) return;
  if (front.count > 1 && !pickerSeen && performance.now() < 30e3) { pickerSeen = true; autoAsked = true; try { sessionStorage.removeItem('tesflix.askFollow'); } catch {} showPicker(); } // (only as the screen comes on)
  else if (front.count <= 1 && front.asks && front.id && !asking && !autoAsked && (justFollowing() || (front.known && front.title))) {
    autoAsked = true; try { sessionStorage.removeItem('tesflix.askFollow'); } catch {}
    askFollow(front.id, front.name, true);
  }
}

// ---- Which screen to follow (the picker) ---------------------------------------------------------------------
// Each main screen of this account that is on: its name, what it plays with a still of it (refreshed every 3 s while the
// picker is open; the poster until a still comes, and if none can be had), and whether following it asks first. One
// playing nothing is shown greyed. Picking one follows it, or asks.
let pickTimer = null, pickShown = 0;
const IDLE_SVG = '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="12" rx="2.5"></rect><path d="M9 20h6"></path></svg>';
const tagOf = (m) => m.asks ? 'Asks first' : m.near ? 'This network' : 'Another network';
export async function showPicker() {
  const card = $('sheet-card'), me = ++pickShown;
  let list;
  try { list = (await api(`/api/car/mains?car=${enc(carId)}`)).mains || []; } catch (err) { toast(err.message); return; }
  if (me !== pickShown) return;
  if (!list.length) { toast('No other screen is on'); return; }
  card.classList.add('compact', 'pick-sheet');
  card.innerHTML = `<h2 class="pick-h">Follow which screen?</h2>
    <div class="svc-choices one">${list.map(m => `<button class="svc-choice${m.playing ? '' : ' idle'}" type="button" data-pick="${esc(m.id)}">${m.playing && m.thumb ? `<img class="f-thumb" src="${sized(m.thumb, 256, 144)}" alt="">` : `<span class="f-idle">${IDLE_SVG}</span>`}<span class="grow"><b>${esc(m.name)}</b><span class="hint">${esc(m.playing ? m.title || 'Playing' : 'Nothing playing')}</span></span><span class="tag">${tagOf(m)}</span></button>`).join('')}</div>
    <button class="btn ghost block" type="button" data-pick="">Not now</button>`;
  $('sheet').hidden = false;
  card.onclick = (e) => {
    const b = e.target.closest('[data-pick]'); if (!b) return;
    closePicker();
    const m = list.find(x => x.id === b.dataset.pick);
    if (m) chooseMain(m);
  };
  $('sheet').onclick = (e) => { if (e.target === $('sheet')) closePicker(); };
  // The stills: fetched beside the page, put in only once one has come, so a row never shows a broken picture.
  const stills = () => {
    if (me !== pickShown || $('sheet').hidden) return closePicker();
    for (const m of list) {
      if (!m.playing) continue;
      const row = card.querySelector(`[data-pick="${CSS.escape(m.id)}"]`); if (!row) continue;
      const img = new Image();
      img.onload = () => {
        if (me !== pickShown) return;
        let el = row.querySelector('.f-thumb');
        if (!el) { el = document.createElement('img'); el.className = 'f-thumb'; el.alt = ''; row.querySelector('.f-idle').replaceWith(el); }
        el.src = img.src;
      };
      img.src = `/api/car/still?car=${enc(carId)}&lead=${enc(m.id)}&n=${Date.now()}`;
    }
  };
  stills();
  clearInterval(pickTimer);
  pickTimer = setInterval(stills, 3000);
}
function closePicker() {
  clearInterval(pickTimer); pickTimer = null;
  const card = $('sheet-card');
  if (!card.classList.contains('pick-sheet')) return;
  pickShown++;
  $('sheet').hidden = true; card.innerHTML = ''; card.classList.remove('compact', 'pick-sheet'); card.onclick = null; $('sheet').onclick = null;
}
function chooseMain(m) {
  if (m.asks) return askFollow(m.id, m.name);
  api('/api/car/follow', { body: { car: carId, on: true, lead: m.id } }).catch((err) => { if (err.code === 'ASK_FIRST') askFollow(m.id, m.name); else toast(err.message); });
}

// ---- Asking a main screen ------------------------------------------------------------------------------------------
// Every following screen asks, on any network (lib/remote.js "Following"). The main screen hears (its notice: askNotice)
// and its person holds Allow, or not. Here: waiting, with Cancel; then following, or "didn't allow it" / "no answer",
// with Ask again (not before the server lets it: no countdown is shown). Asked by itself (`quiet`: offerFront), a wait
// after a refusal says nothing: "Follow Tesla" stays.
let myName = '', asking = null, askAgainTimer = null;
export const setMyName = (n) => { myName = n || myName; };
/** Its main screen pointed at it in its list ("which one is that?"): the chip pulses for about 3 s while it follows, and
 * its name shows. */
export function pointed(d) {
  if (d && d.name) myName = String(d.name);
  if (view && !view.hidden && lead) { pulseChip(q('.f-who .lvl'), 'lvl-point'); showControls(true); }
  toast(`This is ${myName || 'this screen'}`);
}
function askSheet(html) {
  const card = $('sheet-card');
  closePicker();
  card.classList.add('compact');
  card.innerHTML = `<div class="item-sheet">${html}</div>`;
  $('sheet').hidden = false;
  return card;
}
function closeAskSheet() { clearTimeout(askAgainTimer); asking = null; $('sheet').hidden = true; $('sheet-card').innerHTML = ''; $('sheet-card').classList.remove('compact'); $('sheet-card').onclick = null; }
export async function askFollow(id, name, quiet) {
  if (!id) return;
  asking = { id, name: name || 'the main screen' };
  let r;
  try { r = await api('/api/car/follow-ask', { body: { car: carId, lead: id } }); }
  catch (err) { if (err.code === 'ASK_WAIT' && !quiet) return askEnded({ lead: id, name, result: 'wait', until: err.until }); asking = null; if (!quiet) toast(err.message); return; }
  if (r.allowed) { asking = null; api('/api/car/follow', { body: { car: carId, on: true, lead: id } }).catch(() => {}); return; }
  const card = askSheet(`<h2 class="where-h">Waiting for ${esc(asking.name)}</h2><p class="waiting">Allow it on ${esc(asking.name)}’s screen</p>${myName ? `<p class="ra-foot">Shown there as “${esc(myName)}”</p>` : ''}<button class="btn ghost block" type="button" data-a="cancel">Cancel</button>`);
  card.onclick = (e) => { if (!e.target.closest('[data-a="cancel"]')) return; api('/api/car/follow-ask', { body: { car: carId, lead: id, cancel: true } }).catch(() => {}); closeAskSheet(); };
}
/** The main screen answered (or the two minutes ran out). */
export function askEnded(d) {
  if (!d) return;
  if (d.result === 'allowed') { if (asking && asking.id === d.lead) closeAskSheet(); toast(`Following ${d.name}`); return; }
  if (d.result === 'cancelled') return;
  if (d.result !== 'wait' && (!asking || asking.id !== d.lead)) return;
  const name = d.name || (asking && asking.name) || 'The main screen';
  const card = askSheet(`<h2 class="where-h">${d.result === 'timeout' ? `No answer from ${esc(name)}` : d.result === 'wait' ? `Can’t ask ${esc(name)} yet` : `${esc(name)} didn’t allow it`}</h2><button class="btn block" type="button" data-a="again"${d.result === 'timeout' ? '' : ' disabled'}>Ask again</button><button class="btn ghost block" type="button" data-a="close">Close</button>`);
  asking = { id: d.lead, name };
  clearTimeout(askAgainTimer);
  if (d.result !== 'timeout') askAgainTimer = setTimeout(() => { const b = card.querySelector('[data-a="again"]'); if (b) b.disabled = false; }, Math.max(1000, (Number(d.until) || Date.now() + 60e3) - Date.now()));
  card.onclick = (e) => {
    const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
    const again = b.dataset.a === 'again' && asking;
    const { id, name: n } = asking || {};
    closeAskSheet();
    if (again) askFollow(id, n);
  };
}

// ---- The main screen stopped: keep watching here -------------------------------------------------------------------
// The main screen's ✕ (or it went off) stops its following screens too. Each is offered, for 15 s, to keep watching on
// its own from the same place; taking it plays the title here (and it is then on its own). Not taking it, it stays a
// following screen: it follows what the main screen plays next. KEEP_ON_STOP turns that round (it keeps watching by itself).
const KEEP_ON_STOP = false, STOP_OFFER_MS = 15000;
let stopEl = null, stopTimer = null, playHere = null;
/** A title this screen chose to keep watching on its own: played here, not asked "Play where?" (askWhere). */
const keptHere = (sk, id) => !!playHere && playHere.sk === sk && String(playHere.id) === String(id) && Date.now() - playHere.at < 60e3;
function keepWatching(it) {
  clearStopOffer();
  playHere = { sk: it.sk, id: it.id, at: Date.now() };
  try { sessionStorage.setItem('tc-resume', JSON.stringify({ sk: it.sk, id: it.id, t: Math.max(0, (Number(it.t) || 0) - 2), at: Date.now() })); } catch {} // (from where it was: public/playback.js takes it)
  goTo(`#/play/${it.sk}/${enc(it.id)}`);
}
function stopOffer(d) {
  if (KEEP_ON_STOP) return keepWatching(d.item);
  clearStopOffer();
  stopEl = document.createElement('div');
  stopEl.className = 'f-ask on-page glass';
  stopEl.setAttribute('role', 'status');
  stopEl.innerHTML = `<span class="fa-t"><b><em>${esc(d.name || mainName())}</em> ${d.why === 'off' ? 'is off' : 'stopped'}</b><span>${esc(d.item.title || '')}</span></span><button class="btn" type="button" data-s="keep">Keep watching here</button><button class="news-x" type="button" data-s="x" aria-label="Not now">✕</button>`;
  stopEl.onclick = (e) => { const b = e.target.closest('[data-s]'); if (!b) return; if (b.dataset.s === 'keep') keepWatching(d.item); else clearStopOffer(); };
  document.body.appendChild(stopEl);
  if (offerEl) offerEl.hidden = true;
  stopTimer = setTimeout(clearStopOffer, STOP_OFFER_MS);
}
function clearStopOffer() { clearTimeout(stopTimer); if (stopEl) { stopEl.remove(); stopEl = null; } }

// ---- Choosing for everyone --------------------------------------------------------------
// At "choose", something picked on the rear screen can play for the whole vehicle: the front
// plays it (one stream, its sound on the speakers) and this screen follows. Returns true when
// it asked; `here()` plays it on this screen alone. The services played in the person's hidden Chrome (Netflix, Prime
// Video, Apple TV, YouTube TV, Disney+ and the rest, Spotify) too: the main screen opens the title by its id with its own
// player, and this screen follows it as any film (lib/mirror.js). Their one player is taken for the main screen first,
// and asked here if another of the person's screens is playing one (public/takeover.js). `x.title`: for Up Next, where
// the service's own item says only what is playing now.
export function askWhere(kind, x, here) {
  if (!isRear || !front.present || level !== 'choose') return false;
  if (kind === 'video' && keptHere(x.sk, x.id)) return false; // (kept watching here after the main screen stopped)
  if (kind === 'game' && x.kind === 'gfn') return false; // (GeForce NOW's picture never passes through the server: no one else could see it)
  const card = $('sheet-card');
  card.classList.add('compact');
  card.innerHTML = `<h2 class="where-h">Play where?</h2>
    <div class="where-list">
      <button class="btn block" data-w="all">Play for everyone</button>
      ${kind === 'video' ? '<button class="btn ghost block" data-w="next">Add to Up Next</button>' : ''}
      <button class="btn ghost block" data-w="here">Just here</button>
    </div>`;
  $('sheet').hidden = false;
  const done = () => { $('sheet').hidden = true; card.innerHTML = ''; card.classList.remove('compact'); };
  // (Picked by its player's address: back to the page it was picked from, which stays; the front's picture comes over it.
  // A service's own page picks without leaving itself.)
  const back = () => { if (kind === 'video' && history.length > 1 && routeNow().startsWith('#/play/')) history.back(); };
  card.onclick = async (e) => {
    const b = e.target.closest('[data-w]'); if (!b) return;
    done();
    const w = b.dataset.w;
    if (w === 'here') return here();
    // One of the person's one-player services, for everyone: taken for the main screen first (asked here about another screen's).
    const one = kind === 'video' ? (isOne(x.sk) ? x.sk : '') : kind === 'music' ? ((x.list || []).find(t => t && t.type === 'track' && isOne(t.sk)) || {}).sk || '' : '';
    if (w === 'all' && one && !(await mayPlay(one, kind === 'video' ? x.title : '', false, { everyone: true }).catch((err) => { toast(err.message); return false; }))) { back(); return; }
    back();
    try {
      if (kind === 'video' && w === 'all') await toFront({ type: 'play', sk: x.sk, id: String(x.id), ...(x.list ? { list: x.list, ...(x.shuffle ? { shuffle: true } : {}) } : {}) }); // (from a YouTube playlist: the main screen plays it through)
      else if (kind === 'video') {
        const it = isOne(x.sk) ? { title: x.title || '' } : await api(`/api/src/${x.sk}/item/${enc(x.id)}`).catch(() => ({}));
        await toFront({ type: 'queue', sk: x.sk, id: String(x.id), title: String(it.title || '').slice(0, 200), sub: String(it.subtitle || it.year || '').slice(0, 200), thumb: typeof it.thumb === 'string' && it.thumb.startsWith('/api/') ? it.thumb : '' });
        toast('Added to Up Next');
      } else if (kind === 'music') await toFront({ type: 'mlist', list: x.list.slice(0, 250), i: Math.min(x.i || 0, 249), shuffle: !!x.shuffle });
      else if (kind === 'game') await toFront({ type: 'game', kind: x.kind, id: String(x.id), name: x.name || undefined, where: x.where || undefined });
    } catch {}
  };
  $('sheet').onclick = (e) => { if (e.target === $('sheet')) { done(); back(); } };
  return true;
}

// ---- A main screen signs a following screen in --------------------------------------------
// The following screen shows its sign-in code; this screen (on the same network, signed in) is
// asked whether to sign it in as itself. Held, not tapped: it hands over this account.
let askEl = null, askTimer = null;
export function askRearSignin(d) {
  if (!d || !d.code) return;
  if (askEl) askEl.remove();
  clearTimeout(askTimer);
  askEl = document.createElement('div');
  askEl.className = 'sheet rear-ask';
  askEl.innerHTML = `<div class="sheet-card compact glass" role="dialog" aria-label="Sign in this screen">
    <h2>Sign in this screen?</h2>
    <p class="ra-code mono"></p>
    <p class="muted">Only if the other screen shows this code.</p>
    <div class="row-btns"><button class="btn hold" type="button" id="ra-yes"><span class="fill"></span><span class="lbl">Hold to sign in</span></button><button class="btn ghost" type="button" id="ra-no">Not now</button></div>
  </div>`;
  askEl.querySelector('.ra-code').textContent = d.pretty || d.code;
  document.body.appendChild(askEl);
  const close = () => { if (askEl) { askEl.remove(); askEl = null; } clearTimeout(askTimer); };
  askEl.querySelector('#ra-no').onclick = close;
  holdButton(askEl.querySelector('#ra-yes'), async () => {
    try { await api('/api/car/rear-signin', { body: { car: carId, code: d.code } }); toast('Signed in'); }
    catch (err) { toast(err.message); }
    close();
  });
  askTimer = setTimeout(close, 2 * 60e3);
}

// ---- Which screen is this? -------------------------------------------------------------------
// Asked once, when this screen comes on while another screen of the same account is already on
// (lib/remote.js). Each choice is drawn as the vehicle from above with that screen lit. A following
// screen asks its main screen at once (a reload: it connects as a following screen, and offerFront asks).
const SEAT = (lit) => `<svg class="ra-car" viewBox="0 0 64 104" aria-hidden="true">
  <rect x="6" y="4" width="52" height="96" rx="20" class="ra-body"></rect>
  <rect x="13" y="30" width="16" height="20" rx="5" class="ra-seat"></rect><rect x="35" y="30" width="16" height="20" rx="5" class="ra-seat"></rect>
  <rect x="13" y="62" width="38" height="20" rx="6" class="ra-seat"></rect>
  <rect x="24" y="${lit === 'front' ? 20 : 55}" width="16" height="${lit === 'front' ? 6 : 4}" rx="2" class="ra-screen"></rect>
</svg>`;
let roleEl = null;
export function askScreenRole() {
  if (roleEl || document.querySelector('.rear-ask')) return;
  roleEl = document.createElement('div');
  roleEl.className = 'sheet role-ask';
  roleEl.innerHTML = `<div class="sheet-card compact glass" role="dialog" aria-modal="true" aria-labelledby="ra-h" tabindex="-1">
    <h2 id="ra-h">Another of your screens is on</h2>
    <p class="muted">Which one is this?</p>
    <div class="ra-pick">
      <button class="ra-opt" type="button" data-role="front">${SEAT('front')}<span class="ra-t">Main screen</span><span class="ra-s">Plays for everyone</span></button>
      <button class="ra-opt" type="button" data-role="rear">${SEAT('rear')}<span class="ra-t">Following screen</span><span class="ra-s">Shows what a main screen plays, or its own with headphones</span></button>
    </div>
    <p class="ra-foot">You can change this, and its name, in Settings → Display.</p>
  </div>`;
  document.body.appendChild(roleEl);
  roleEl.querySelector('.sheet-card').focus(); // (the sheet, not a choice: neither looks picked already)
  roleEl.onclick = (e) => {
    const b = e.target.closest('[data-role]'); if (!b) return;
    setScreenRole(b.dataset.role);
    roleEl.remove(); roleEl = null;
    if (b.dataset.role === 'rear') location.reload(); // (it connects again as a following screen and asks to follow)
    else toast('This is the main screen');
  };
}

// ---- On a main screen: a screen asks to follow ------------------------------------------------------------------------
// Its second line says where it is ("This network" or "Another network"), so the person allowing knows if it is nearby.
// A compact notice (the watch-along notice's twin): top centre over the player, in a wide film's black band, or under the
// top bar on any other page. It never pauses or covers the film, and stays until it is answered or the ask runs out
// (2 min: 'followasked'). Allow is held, as the app's other holds; ✕ is "Not now" (the asking screen then waits).
// Several at once: the newest shows, the others after it. Also answered in Settings → Devices.
const asksHere = new Map(); // id -> {name}
let askNoteEl = null;
export function followAsk(d) {
  if (!d || !d.id) return;
  asksHere.delete(d.id);
  asksHere.set(d.id, { name: d.name || 'A screen', near: !!d.near });
  drawAskNote();
}
export function followAsked(d) { if (d && asksHere.delete(d.id)) drawAskNote(); }
export const asksWaiting = () => [...asksHere].map(([id, a]) => ({ id, ...a }));
export async function answerFollow(id, allow) {
  try { await api('/api/car/follow-answer', { body: { car: carId, id, allow } }); }
  catch (err) { toast(err.message); }
  if (asksHere.delete(id)) drawAskNote();
}
function drawAskNote() {
  if (askNoteEl) { askNoteEl.remove(); askNoteEl = null; }
  const last = [...asksHere].pop();
  if (!last) return;
  const [id, a] = last;
  askNoteEl = document.createElement('div');
  askNoteEl.className = 'f-ask glass';
  askNoteEl.setAttribute('role', 'alertdialog');
  askNoteEl.setAttribute('aria-label', `${a.name} wants to follow`);
  askNoteEl.innerHTML = `<span class="fa-i" aria-hidden="true">${SCREEN_SVG}</span><span class="fa-t"><b><em>${esc(a.name)}</em> wants to follow</b><span>${a.near ? 'This network' : 'Another network'}</span></span><button class="btn hold allow" type="button"><span class="fill"></span><span class="lbl">Hold to allow</span></button><button class="news-x" type="button" aria-label="Not now">✕</button>`;
  holdButton(askNoteEl.querySelector('.hold'), () => answerFollow(id, true));
  askNoteEl.querySelector('.news-x').onclick = (e) => { e.stopPropagation(); answerFollow(id, false); };
  askNoteEl.addEventListener('click', (e) => e.stopPropagation()); // (a tap on it isn't a tap on the picture under it)
  document.body.appendChild(askNoteEl);
}

// ---- On the main screen: what each following screen may do -------------------------------------------
export const REAR_LEVELS = [['watch', 'Watch', ''], ['control', 'Control', 'Play, pause, stop'], ['choose', 'Choose', 'Pick what plays']];
/** The level of one following screen (`id`) on this main screen. */
export async function setFollowerLevel(id, l) {
  const r = await api('/api/car/followers/level', { body: { car: carId, id, level: l } });
  return r.level;
}
