// Playing a video: opening it, the controls, Skip Intro and Credits, the next episode,
// quality, audio and subtitles.
import { $, esc, enc, anyPhone, onAnyPhoneChange, onPhone, onPhoneChange } from './util.js';
import { markOf, markSays } from './mark.js';
import { cardMeta, clearCard, keepMedia, keepPlaying, keepPosition, mediaButtons, skipTally } from './util.js';
import { LEVEL_SAY, followerRows, goTo, levelSaid, levelSeg, ringedInitial, routeNow, rowLevel, rowSay } from './util.js';
import { Player, setBoost, setCut, setMasterVolume, unlockAudio, supported, engineName, soundLines, pageSpeed } from './player.js';
import { LIFT_TOP, keepLift, liftAt, liftFor, liftHeard, liftLevel, liftOf, liftSource } from './lift.js';
import { MultiPlayer } from './multiplayer.js';
import { isFinished } from './finished.js';
import { dropList, inList, listAgain, listNext, listRepeat, listStep, handedFrom, handedShuffled, musicStarts, openedInList, setListRepeat } from './playlist.js';
import { endMulti, heardSk, leftMulti, multiCommand, multiMedia, multiShown, startMulti } from './multiview.js';
import { addingDone, adding, playerClosed, startAdding, takeTile } from './mvadd.js';
import { parseVtt, CaptionLayer } from './captions.js';
import { goFullscreen, leavePlayer, message, pageBehind, renderFs } from './app.js';
import { PAUSE_SVG, PLAY_SVG, api, clockSpan, fmt, myBuild, pref, prefs, sized, sourceName, sources, toast } from './core.js';
import { askWhere, setFollowerLevel } from './follow.js';
import { playNetflix } from './netflix.js';
import { playPrime } from './prime.js';
import { playAppleTv } from './appletv.js';
import { playWeb } from './web.js';
import { playYtv } from './youtubetv.js';
import { isWeb } from './services.js';
import { isOne, mayPlay } from './takeover.js';
import { toggleScores } from './scores.js';
import { epCard, epCode } from './cards.js';
import { EP_SPEEDS, music, spotifySeek, stopMusic } from './music.js';
import { carId, carQueue, isRear, lastPublish, playNext, pointFollower, publishState, removeWatcher, renderNext, setWatcherLevel, watchers, watchingLine, wirePhoneButton } from './phones.js';

// ---- Player -----------------------------------------------------------------------------

export let player = null, current = null, hideTimer = null, lastReport = 0;
const captions = new CaptionLayer($('captions'));
const LEVELS = [1080, 720, 480, 360];
// Auto starts at the best quality the connection carries, from a short timed download (at most
// 0.7 s and 2 MB, kept for two minutes); it still steps down when the picture stalls.
const LEVEL_KBPS = { 1080: 6000, 720: 3500, 540: 2400, 480: 1800, 360: 1000 }; // (as the server caps each: lib/ffmpeg-args.js)
// The qualities this title comes in: all of them, or for one that never comes taller than `top` (Prime Video and
// Apple TV, in SD here), that height and those below it.
const ladder = () => { const top = current && current.top; return top ? [top, ...LEVELS.filter(l => l < top)] : LEVELS; };
const fit = (l) => ladder().find(x => x <= l) || ladder()[ladder().length - 1];
export const qualities = ladder;
let net = { kbps: 0, at: 0, busy: null };
export const netSpeed = () => net;
export function sampleSpeed() {
  if (net.busy) return net.busy;
  if (net.at && Date.now() - net.at < 120000) return Promise.resolve(net.kbps);
  net.busy = (async () => {
    const ac = new AbortController();
    try {
      const rd = (await fetch('/api/speed', { cache: 'no-store', credentials: 'same-origin', signal: ac.signal })).body.getReader();
      let t0 = 0, n = 0, done = false;
      while (!done) {
        const r = await rd.read();
        if (r.done) { done = true; break; }
        if (!t0) { t0 = performance.now(); continue; } // (counted from the first piece: the wait before it isn't speed)
        n += r.value.length;
        if (performance.now() - t0 > 700) break;
      }
      const secs = (performance.now() - t0) / 1000;
      if (t0 && n > 30000) net = { kbps: Math.round(done && secs < 0.08 ? 100000 : n * 8 / 1000 / secs), at: Date.now(), busy: net.busy }; // (all of it at once: fast)
    } catch {} finally { ac.abort(); net.busy = null; }
    return net.kbps;
  })();
  return net.busy;
}
// (the picture and its sound, with half as much again to spare)
export const levelFor = (kbps) => !kbps ? LEVELS[0] : LEVELS.find(l => (LEVEL_KBPS[l] + 200) * 1.5 <= kbps) || LEVELS[LEVELS.length - 1];

export function report(state) {
  if (!current || current.sk === 'test' || !player || current.live) return;
  const t = player.currentTime, d = player.duration;
  if (!d) return;
  lastReport = Date.now();
  api(`/api/src/${current.sk}/progress`, { body: { id: current.id, state, time: t, duration: d } }).catch(() => {});
}

export function showControls(stay) {
  $('controls').classList.remove('hide');
  $('player').classList.remove('osd-hidden');
  clearTimeout(hideTimer);
  if (!stay && player && player.state === 'playing' && $('p-menu').hidden) hideTimer = setTimeout(hideControls, 3500);
}
// (An upright phone's controls are under the picture, not over it: they stay. style.css .p-under)
export function hideControls() { if (onPhone()) return; $('controls').classList.add('hide'); $('player').classList.add('osd-hidden'); closeMenu(); }

function renderPlayState() {
  publishState();
  const s = player ? player.state : 'idle';
  const mt = current && current.mini ? $('mini').querySelector('[data-v="toggle"]') : null;
  if (mt) { mt.innerHTML = s === 'paused' || s === 'ended' || s === 'error' ? V_PLAY : V_PAUSE; mt.setAttribute('aria-label', s === 'paused' ? 'Play' : 'Pause'); }
  $('p-play').innerHTML = s === 'playing' ? PAUSE_SVG : PLAY_SVG;
  $('p-play').setAttribute('aria-label', s === 'playing' ? 'Pause' : 'Play');
  $('spinner').hidden = s !== 'buffering';
  showControls(s !== 'playing');
}

function renderLabels() {
  if (!current) return;
  const h = player && player.height ? `${player.height}p` : '';
  // (Written only when it changes: rewriting it under a finger loses the tap on the "720p" part.)
  // (a size chosen that doesn't come, the source having no taller one or the service sending less: what plays is beside it)
  const less = current.quality !== 'auto' && player && player.height && player.height < Number(current.quality) * 0.9;
  const q = current.quality === 'auto' ? `Auto${h ? ` <span class="q-h">${h}</span>` : ''}` : `${esc(current.quality)}p${less ? ` <span class="q-h">${h}</span>` : ''}`;
  if ($('p-q').dataset.q !== q) { $('p-q').dataset.q = q; $('p-q').innerHTML = q; }
  $('p-q').hidden = ofSpotify(); // (an episode from Spotify has the one quality; a service played on the server offers what it sends and below: its item's `top`)
  $('p-pip').hidden = false;
  $('p-speed').hidden = !!current.live || ofNetflix();
  setText($('p-speed'), `${speedIs()}×`);
  $('p-speed').classList.toggle('on', speedIs() !== 1);
  const sub = current.tracks.subs.find(s => s.id === current.sub);
  const svcSub = current.svcCc && !current.svcCc.off ? current.svcCc.subs.find(s => s.on) : null;
  setText($('p-cc-label'), inBrowser(current.sk) ? (svcSub ? svcSub.label.slice(0, 24) : 'Subtitles') : sub ? sub.label.split(' · ')[0] : 'Subtitles');
}
// Written only when it changes: this runs with every picture, and each write, even of the same words, has the page laid
// out again (on a slow processor that was the most of what the page did while a film played).
const setText = (el, s) => { if (el.textContent !== s) el.textContent = s; };
const setPct = (el, pct, prop = '--pct') => { const v = `${Math.round(pct * 10) / 10}%`; if (el.style.getPropertyValue(prop) !== v) el.style.setProperty(prop, v); };
// The small player's line as a slider says where the film is, as the music player's does (written only when the second changes).
function miniAria(t, d) {
  const ms = document.querySelector('#mini .mini-seek'), now = String(Math.round(t));
  if (!ms || ms.getAttribute('aria-valuenow') === now) return;
  ms.setAttribute('aria-valuemax', String(Math.round(d))); ms.setAttribute('aria-valuenow', now); ms.setAttribute('aria-valuetext', `${fmt(t)} of ${fmt(d)}`);
}

let seeking = false;
let fpsFrom = null, fpsNow = 0;
function renderTime() {
  if (!player || !current) return;
  // (the mark of the service that plays, before the line over the title: drawn when what plays is from another)
  const pm = $('p-mark'); if (pm && pm.dataset.sk !== String(current.sk || '')) { pm.dataset.sk = String(current.sk || ''); pm.innerHTML = markOf(current.sk); pm.hidden = !pm.firstChild; }
  const d = player.duration || 0, t = player.currentTime;
  if (!current.live) keepPosition(d, t);
  const back = liveBack();
  // (A live channel that says what is on has its programme for a bar, whether or not it can be gone back in.)
  const pg = back || (current.live && current.guided) ? progOf(back ? player.behind : 0) : null;
  if (back || pg) {
    // Live, with its last while kept: the bar is that while, its right end is live. Or the programme, with live marked on it.
    const b = back ? player.behind : 0, live = b < 20, into = pg ? Date.now() - b * 1000 - pg.b : 0;
    pgShown = pg;
    $('p-seek').classList.toggle('prog', !!pg);
    if (pg) { const of = (ms) => `${Math.max(0, Math.min(100, (ms - pg.b) / (pg.e - pg.b) * 100))}%`; $('p-seek').style.setProperty('--live', of(Date.now())); $('p-seek').style.setProperty('--from', of(back ? Math.max(pg.b, reachFrom()) : pg.b)); }
    if (!seeking) {
      const pct = Math.max(0, Math.min(100, pg ? into / (pg.e - pg.b) * 100 : (1 - b / back) * 100));
      $('p-seek').value = String(Math.round(pct * 10)); setPct($('p-seek'), pct);
      setText($('p-time'), pg ? fmt(Math.max(0, into / 1000)) : live ? 'Live' : `−${fmt(b)}`);
      setText($('p-dur'), pg ? fmt((pg.e - pg.b) / 1000) : '');
    }
    const go = $('p-golive');
    go.textContent = live ? 'LIVE' : 'Go live';
    go.classList.toggle('behind', !live);
    if (current.mini && $('mini-prog')) $('mini-prog').style.width = `${Math.max(0, Math.min(100, back ? (1 - b / back) * 100 : into / (pg.e - pg.b) * 100))}%`;
  } else if (!seeking && !current.live) {
    setText($('p-time'), fmt(t));
    setText($('p-dur'), d ? `−${fmt(d - t)}` : '');
    if (d) { const pct = t / d * 100; $('p-seek').value = String(Math.round(pct * 10)); setPct($('p-seek'), pct); if (current.mini && $('mini-prog')) { setPct($('mini-prog'), pct, 'width'); miniAria(t, d); } }
  }
  // How long a live stream has been live, beside the LIVE key (a programme's times take its place: renderProg).
  if (current.began && !(current.guided && current.prog)) { const up = fmt(Math.max(0, (Date.now() - current.began) / 1000)); if ($('p-now').textContent !== up) $('p-now').textContent = up; }
  subTick(t);
  captions.render(t);
  renderMarkers(t, d);
  renderLabels();
  if (!$('p-stats').hidden) {
    const s = player.stats;
    const fs = player.frameStats || s;
    const ahead = player._ahead ? Math.max(0, player._ahead()) : 0;
    // Pictures shown a second, measured over the last couple of seconds.
    const nowMs = performance.now();
    if (!fpsFrom || fpsFrom.p !== player || fs.drawn < fpsFrom.n) { fpsFrom = { p: player, n: fs.drawn, at: nowMs }; fpsNow = 0; }
    else if (nowMs - fpsFrom.at >= 2000) { fpsNow = (fs.drawn - fpsFrom.n) / (nowMs - fpsFrom.at) * 1000; fpsFrom = { p: player, n: fs.drawn, at: nowMs }; }
    const text = statsText(s, fs, ahead), wide = Math.max(...text.split('\n').map(l => l.length));
    if (wide > statsWide) { statsWide = wide; $('p-stats').style.setProperty('--wide', `${wide}ch`); } // (the box grows to its longest line and stays: it never shrinks back while this plays)
    $('p-stats').textContent = text;
  }
  if (player.state === 'playing' && Date.now() - lastReport > 10000) report('playing');
  if (Date.now() - lastPublish > 1000) publishState();
}

// The playback details (the (i) button): what is playing and how it came, plainly; "asked … getting …" when they differ.
// A count in the details, short however long the video runs: 9,999 as it is, then 10.2k, 104k, 1.2M.
const count = (n) => { n = Number(n) || 0; return n < 1e4 ? String(Math.round(n)) : n < 99950 ? `${(n / 1e3).toFixed(1)}k` : n < 999500 ? `${Math.round(n / 1e3)}k` : `${(n / 1e6).toFixed(1)}M`; };
let statsWide = 0; // the longest line the details have shown for this video, in characters
function statsText(s, fs, ahead) {
  const asked = current.quality === 'auto' ? `auto, now ${current.level}p` : `${current.quality}p`;
  const got = player.height || Number((/×(\d+)/.exec(s.size || '') || [])[1]) || 0;
  const short = got && got < current.level * 0.9;
  const mode = String(s.mode || '');
  const route = inBrowser(current.sk) ? 'the server’s hidden browser' : mode === 'copy' ? 'the server, passed on as it came' : mode === 'transcode:plex' ? 'Plex, converted' : mode.startsWith('transcode') ? `the server, converted (${mode.split(':')[1] || ''})` : mode === 'audio' ? 'the server, sound only' : mode || '…';
  const kbps = s.vSecs > 1 ? s.vBytes * 8 / s.vSecs / 1000 : 0;
  const lines = [
    `picture  ${s.size || '…'}${s.fps ? ` · ${Math.round(s.fps * 100) / 100} a second` : ''}`,
    `asked    ${asked}${short ? ` · getting ${got}p` : ''}`,
    ...(kbps ? [`bitrate  ${kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mb/s` : `${Math.round(kbps)} kb/s`}`] : []),
    `codecs   ${s.codec || '…'}`,
    `route    ${route}`,
    `frames   ${count(fs.drawn)} drawn, ${count(fs.dropped)} dropped${fpsNow ? `, ${fpsNow.toFixed(1)} a second` : ''}`,
    ...(s.playMs > 2000 ? [`drawing  up to ${Math.round(s.turns / s.playMs * 1000)} a second · stream ${Math.round(s.fps * 100) / 100} a second · sound clock steps ${Math.round(s.step)} ms`] : []),
    ...(ofNetflix() && nfLine ? [nfLine] : []),
    ...(net.kbps ? [`network  ${(net.kbps / 1000).toFixed(1)} Mb/s`] : []),
    `buffer   ${ahead.toFixed(1)} s ahead`,
    `state    ${player.state}${player.live ? ' · live' : ''}`,
    `engine   ${engineName()}`,
  ];
  return `${lines.join('\n')}\n${soundLines(player)}`;
}

// Speed, for podcasts and talks: kept until TesFlix is closed, never for live channels.
// (A Spotify episode's video has Spotify's own speeds, shared with the music player.)
const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];
let speedNow = 1;
const ofSpotify = () => !!current && current.sk === 'spotify';
// Netflix, and the services played the same way (Disney+, HBO Max, …: web.js; Prime Video, Apple TV), whose film is a recording of their own player on the server.
const inBrowser = (sk) => sk === 'netflix' || sk === 'prime' || sk === 'appletv' || isWeb(sk);
const svcApi = (sk) => (sk === 'netflix' ? '/api/netflix' : sk === 'prime' || sk === 'appletv' ? `/api/${sk}` : `/api/web/${sk}`);
const ofNetflix = () => !!current && inBrowser(current.sk);
// Netflix's player on the server is moved, and says where it went. `nfAt` set: it has moved by
// itself (an advert ended, the next episode began) and the player is only told where it is.
let nfAt = null;
const netflixSeek = (t) => { if (nfAt != null) { const at = nfAt; nfAt = null; return Promise.resolve(at); } return api(`${svcApi(current.sk)}/seek`, { body: { t, id: current.id } }).then(r => r.t); };
let nfWas = null, nfOff = 0, nfStill = 0;
let nfSaw = null, nfLine = ''; // (for the playback details: what Netflix's own player and the recording are doing)
// During an advert the player says so, as Netflix's own does, and the film can't be moved about.
let adTick = null, adEnds = 0, adLabel = '';
const adText = () => { const s = adEnds ? Math.max(0, Math.ceil((adEnds - performance.now()) / 1000)) : -1; return ['Ad', adLabel, s >= 0 ? (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} s`) : ''].filter(Boolean).join(' · '); };
function showAd(ad) {
  const el = $('player');
  let chip = $('p-ad');
  if (!ad) { clearInterval(adTick); adTick = null; adEnds = 0; el.classList.remove('nf-ad'); if (chip) chip.hidden = true; return; }
  if (!chip) { chip = document.createElement('div'); chip.id = 'p-ad'; chip.className = 'p-ad'; $('p-sub').parentNode.insertBefore(chip, $('p-sub')); }
  const n = /\d+\s*(of|\/)\s*\d+/i.exec(`${ad.count || ''} ${ad.text || ''}`), left = /\d+(:\d+)?/.exec(ad.left || '');
  // Netflix is looked at every couple of seconds: between looks the seconds count down here, and are put right only when they have drifted.
  adLabel = n ? n[0].replace(/\s*\/\s*/, ' of ') : '';
  if (left) { const p = left[0].split(':').map(Number), secs = p.length > 1 ? p[0] * 60 + p[1] : p[0], ends = performance.now() + secs * 1000; if (!adEnds || Math.abs(ends - adEnds) > 1600) adEnds = ends; } else adEnds = 0;
  chip.textContent = adText();
  if (!adTick) adTick = setInterval(() => { const c = $('p-ad'); if (c && !c.hidden) c.textContent = adText(); }, 250);
  chip.hidden = false;
  el.classList.add('nf-ad');
}
/** What Netflix says of its film ({t, dur, playing, title}), every couple of seconds: the player's clock and title are kept to it. */
export function netflixSync(s) {
  if (s && s.has) {
    const now = performance.now(), n = s.shown ? s.shown.n : null;
    const fps = nfSaw && n != null && nfSaw.n != null && now > nfSaw.at ? Math.max(0, (n - nfSaw.n) / (now - nfSaw.at) * 1000) : null;
    nfSaw = { n, at: now };
    nfLine = `${String((current && current.sk) || 'netflix').padEnd(8)} ${s.w}×${s.h}${fps != null ? `, ${fps.toFixed(1)} a second` : ''}${s.shown ? `, ${s.shown.d} dropped` : ''}${s.own || (current && current.sk) !== 'netflix' ? '' : ' (its player not found)'}`
      + (s.rec ? `\nrecorded ${s.rec.h || ''}p by ${s.rec.by || ''}, ${s.rec.fps.toFixed(1)} a second, ${s.rec.drop} dropped, ${s.rec.dup} repeated` : '');
  }
  if (!ofNetflix() || !player || !s || !s.has || player.rebasing || !player.wantPlay || player.state !== 'playing') { nfWas = null; nfOff = 0; return; }
  // (The next episode, or a name that came late. Netflix's page calls itself just "Netflix" whenever its player's controls are away: that never replaces a real name.)
  if (s.title && (s.show || (s.title !== 'Netflix' && !current.nfShow)) && $('p-title').textContent !== 'Couldn’t load this') {
    if (s.show) current.nfShow = true;
    const sub = s.episode ? [s.show, s.season ? `Season ${s.season}, Episode ${s.episode}` : `Episode ${s.episode}`].filter(Boolean).join(' · ') : '';
    if (s.title !== current.title || sub !== current.subtitle) { $('p-title').textContent = current.title = s.title; $('p-sub').textContent = current.subtitle = current.about = sub; }
  }
  const moving = nfWas != null && s.t - nfWas > 0.5;
  nfWas = s.t;
  // An advert: Netflix says so on its page; failing that, its film's clock has stood still through two looks while the picture plays on.
  nfStill = s.own && s.playing && !moving ? nfStill + 1 : 0;
  showAd(s.ad || (nfStill >= 2 ? {} : null));
  if (!(s.dur > 0) || !s.playing || !moving) { nfOff = 0; return; } // (an advert: Netflix's own clock waits, and so does this)
  const longer = Math.abs((player.duration || 0) - s.dur) > 2;
  // (Netflix's own player says exactly where it is. The others' are read off their page, a little behind: only a clear, lasting difference is followed, not every look's.)
  const web = current.sk !== 'netflix';
  nfOff = (web ? Math.abs((player.duration || 0) - s.dur) > 30 : longer) || Math.abs(s.t - player.currentTime) > (web ? 20 : 8) ? nfOff + 1 : 0;
  if (nfOff < (web ? 3 : 2)) return;
  nfOff = 0;
  player.duration = s.dur;
  nfAt = s.t;
  setTimeout(() => { nfAt = null; }, 3000); // (not taken up: forgotten, so a later skip of the person's own isn't swallowed)
  player.seek(Math.min(s.t, s.dur - 1));
}
const speeds = () => ofSpotify() ? EP_SPEEDS : SPEEDS;
const speedIs = () => ofSpotify() ? music.speed : speedNow;
export function setSpeed(v) {
  v = speeds().includes(Number(v)) ? Number(v) : 1;
  if (!current || !player || v === speedIs()) return;
  if (ofSpotify()) music.speed = v; else speedNow = v;
  player.reload();
  renderLabels();
}
function streamUrl(t, behind = 0) {
  // (The browser's own player changes speed by itself; ours asks the server to stretch the sound.)
  const sp = ofSpotify() ? `&v=1${music.speed !== 1 ? `&speed=${music.speed}` : ''}${current.audioOnly ? '&dark=1' : ''}` : speedNow !== 1 ? `&speed=${speedNow}` : '';
  if (current.sk === 'test') return `/api/stream/test?t=${t.toFixed(2)}&q=${current.level}${sp}&car=${enc(carId)}`;
  if (current.sk === 'multi') return `/api/multi/${enc(current.id)}/stream?t=${t.toFixed(2)}&car=${enc(carId)}`; // (a multi-view: public/multiview.js)
  const a = current.audio != null ? `&a=${current.audio}` : '';
  const s = burnsSubs() && current.sub != null ? `&s=${enc(current.sub)}` : '';
  return `/api/stream/${current.sk}/${enc(current.id)}?t=${t.toFixed(2)}&q=${current.level}${a}${s}${sp}${behind > 0 ? `&behind=${Math.round(behind)}` : ''}&car=${enc(carId)}`; // (the car: a rear screen following this one reads the same stream, lib/mirror.js)
}

// A playback error says what happened and offers the two things to do about it.
// reopen: the title's details never loaded, so there is no stream to resume: start over.
// (code YT_SIGNIN: YouTube plays it only to someone signed in, an age-restricted video: Sign in, in place of Try again)
// A player that is small (its viewer hidden: a multi-view opened small by public/mvadd.js, a film in the corner) says it
// in a toast instead, and the small player closes.
// A playlist's video that doesn't play is passed over instead (skipBad).
function failed(text, reopen, code) {
  if (skipBad(reopen)) return;
  if (current && current.mini && $('player').hidden) { toast(text || 'That didn’t play.'); closePlayer(); return; }
  showPlayError(text, reopen, code);
}
function showPlayError(text, reopen, code) {
  const el = $('perror');
  const signin = code === 'YT_SIGNIN';
  el.innerHTML = `<p id="perror-text">${esc(text)}</p><div class="row-btns"><button class="btn" type="button" id="perror-retry">${signin ? 'Sign in' : 'Try again'}</button><button class="btn ghost" type="button" id="perror-close">Close</button></div>`;
  el.hidden = false;
  $('perror-retry').onclick = (e) => {
    e.stopPropagation(); unlockAudio();
    if (signin) { leavePlayer(); setTimeout(() => goTo('#/yt-signin'), 0); return; }
    if (reopen && current) return openPlayer(current.sk, current.id);
    if (player) { el.hidden = true; player.play(); }
  };
  $('perror-close').onclick = (e) => { e.stopPropagation(); $('p-back').click(); };
}

// A multi-view's last tile handed to its service (multiview.js toOrdinary: `tc-resume` with `film`, its second): once the
// service's open has come back and its film isn't what plays, the hand-off failed and is dropped, so another title of that
// service doesn't start at the old one's second.
function handOff(sk, opening) {
  return Promise.resolve(opening).finally(() => {
    if (current && current.sk === sk) return; // (it plays: openPlayer took the second, or takes it now)
    try { const h = JSON.parse(sessionStorage.getItem('tc-resume') || 'null'); if (h && h.film && h.sk === sk) sessionStorage.removeItem('tc-resume'); } catch {}
  });
}

/** A multi-view opened straight into the small player (adding tiles to it from the app's pages: public/mvadd.js). */
let openSmall = false; // (a playlist's next video too, while the one before it plays there: openListed)
export function openViewSmall(id) { openSmall = true; return openPlayer('multi', id); }

export async function openPlayer(sk, id, here = false, opened = false) {
  // Adding tiles to a multi-view (public/mvadd.js): whatever was asked for is added as a tile instead, and the page it was
  // asked from stays (a play page moved to by itself is left again).
  if (sk !== 'multi' && !opened && takeTile(sk, id)) { openSmall = false; if (/^#\/play\//.test(routeNow())) goTo(pageBehind(), true); return; }
  // A Netflix title by its id (from a phone, Up Next or the rear screen): Netflix opens it first, then this player takes 'film'.
  // (Each asks a following screen "Play where?" itself, before its service opens anything: `here`, answered already.)
  if (sk === 'netflix' && id !== 'film') return handOff(sk, playNetflix(id, here));
  // A Prime Video or Apple TV title (a channel, an event) by its id, the same: the service opens it in the person's tab, the
  // way a tap on its own page does, then this player takes it (`opened`: it has been). A YouTube TV channel too.
  if (sk === 'prime' && !opened) return handOff(sk, playPrime(String(id), '', '', false, here));
  if (sk === 'appletv' && !opened) return handOff(sk, playAppleTv(String(id), '', here));
  if (sk === 'ytv' && !opened) return handOff(sk, playYtv(String(id), '', here));
  if (isWeb(sk) && id !== 'film') return handOff(sk, playWeb(sk, id, here));
  // A following screen, allowed to choose: for everyone (the main screen plays it and this screen follows), or just here.
  // A channel switch (channelStep) is not asked: it plays here, where the channel before it was playing. Nor is a title a
  // service has opened here already (`opened`, Netflix's 'film'): it was asked before that.
  const stepped = !!stepTo && stepTo.sk === sk && stepTo.id === String(id) && Date.now() - stepTo.at < 120e3;
  if (stepped) stepTo = null;
  const multi = sk === 'multi'; // (a multi-view, public/multiview.js: plays on this screen, the one that started it)
  const small = openSmall; openSmall = false; // (straight into the small player: openViewSmall, openListed)
  if (!here && !stepped && !opened && id !== 'film' && !multi && askWhere('video', { sk, id, list: sk === 'youtube' ? handedFrom(id) : '', shuffle: sk === 'youtube' && handedShuffled(id) }, () => openPlayer(sk, id, true))) return;
  // One of the person's one-player services that no page of its own opened first (a Spotify episode's picture, the test
  // stream standing in): asked here when another of their screens plays one (public/takeover.js).
  if (isOne(sk) && !opened && id !== 'film' && !(current && current.sk === sk && String(current.id) === String(id)) && !(await mayPlay(sk).catch((err) => { toast(err.message); return false; }))) return;
  // The episode in the mini bar, opened again: its viewer comes back as it was.
  if (current && current.mini && player && current.sk === sk && String(current.id) === String(id)) {
    if (sk === 'youtube' && handedFrom(id)) { openedInList(sk, id); renderNext(); publishState(); } // (opened from a playlist now: it goes on from here)
    return restorePlayer();
  }
  stopMusic();
  const p = prefs();
  if (!supported()) {
    message('This browser can’t play video here', window.isSecureContext
      ? 'Update the vehicle’s software.'
      : 'Open TesFlix with https://.');
    return;
  }
  if (multi && current && current.sk === 'multi' && String(current.id) === String(id)) current.keep = true; // (the same view opened again: it goes on, on the server)
  closePlayer(true, sk);
  const h = handed; handed = null; // (the list this channel was opened from, if it was: channelStep)
  ring = h && Date.now() - h.at < 120e3 && h.list[h.i].sk === sk && String(h.list[h.i].id) === String(id) ? h : null;
  const l = listed; listed = null;
  const whole = openedInList(sk, id); // (the YouTube playlist it plays in, if it does: public/playlist.js)
  // Nothing of what was watched before is shown while this starts: the picture is black until its own first one (the player blanks its own canvas as it is made, public/player.js).
  const quality = p.quality;
  const speed = quality === 'auto' ? sampleSpeed() : null; // (timed while the title loads; waited for below, a second at most)
  current = { sk, id, quality, level: quality === 'auto' ? levelFor(net.kbps) : Number(quality), audio: null, sub: null, tracks: { audio: [], subs: [] }, live: false, stalls: [], sid: sessionId(), tl: [], byList: l && l.id === String(id) ? l.tries : whole ? 0 : -1, small };
  // (byList: the playlist chose it, after passing over so many; -1, the person did)
  liftFollow(true); // (its source's level, before anything of it is heard; a multi-view's once its state says which tile is heard)
  $('p-title').textContent = sk === 'test' ? 'Test stream' : '';
  $('p-sub').textContent = sk === 'test' ? 'Generated by the server' : '';
  $('perror').hidden = true;
  $('player').hidden = small;
  $('p-stats').hidden = !p.details;
  statsWide = 0; $('p-stats').style.removeProperty('--wide');
  $('p-stats-btn').hidden = false; // (i): the playback details in one tap, for every video; Settings → Playback → Show playback details opens them as a video starts
  $('captions').className = `captions cap-${p.capSize}`;
  captions.clear();
  closeMenu();
  $('p-eps').hidden = true; $('p-eps').innerHTML = '';
  $('screen').hidden = false;
  player = multi ? new MultiPlayer($('screen'), streamUrl) : new Player($('screen'), streamUrl, { liveSeek: sk === 'spotify' ? spotifySeek : inBrowser(sk) ? netflixSeek : null });
  const me = player;
  $('player').classList.toggle('multi', multi); // (its tiles' controls only: style.css #player.multi)
  if (small) { current.pipWanted = true; current.mini = true; if (multi) current.live = true; renderVmini(); }
  nfAt = null; nfWas = null; nfOff = 0; nfSaw = null; nfLine = ''; nfStill = 0; showAd(null);
  // The car's play/pause button works on a video too.
  // Next: what's first in Up Next, else the next episode. Previous: back to the start of this one.
  // A live channel opened from a list: the next and previous channel in it (channelStep).
  // (A multi-view: the tile heard, public/multiview.js.)
  wheel = mediaButtons(multi ? multiMedia() : { isPaused: () => !player || player.paused, play: () => player && player.play(), pause: () => player && player.pause(),
    next: () => { if (channelStep(1)) return; if (!carQueue.length && current && current.nextEp && !inList()) goNextEp(); else playNext(false); },
    prev: () => { if (channelStep(-1) || listBack()) return; if (player && current && !current.live) player.seek(0); },
    now: () => (player ? player.currentTime : 0), seekTo: (t) => { if (player && current && !current.live) player.seek(t); } });
  keepMedia('video', true); // (the page counts as playing media, so the steering wheel's buttons reach it: util.js)
  player.addEventListener('state', (e) => {
    if (player !== me) return;
    mark({ playing: 'p', paused: 'z', error: 'e', ended: 'x' }[e.detail.state]);
    renderPlayState();
    keepPlaying(e.detail.state === 'playing' || e.detail.state === 'buffering'); // (the steering wheel's play/pause toggles the right way: util.js)
    if (e.detail.state === 'error') failed(e.detail.error);
    else $('perror').hidden = true;
    if (e.detail.state === 'paused') report('paused');
    if (e.detail.state === 'paused' && inBrowser(sk)) api(`${svcApi(sk)}/control`, { body: { play: false, id } }).catch(() => {}); // (Netflix itself waits; Play asks for the film again from there)
    renderTime();
  });
  player.addEventListener('time', renderTime);
  player.addEventListener('time', warmNext);
  player.addEventListener('info', () => { renderTime(); renderLive(); });
  player.addEventListener('ended', async () => {
    report('stopped');
    if (player === me && current && current.mini) {
      if (current.sk !== 'multi' && !adding()) { // (Up Next, then the playlist: on in the small player)
        goingOn = true;
        try { if (await playNext(true)) return; } finally { goingOn = false; }
      }
      if (player === me) closePlayer(true); // (over, with its viewer put away: the mini bar goes too)
      return;
    }
    if (player !== me || !current || current.live) return;
    if (!(await playNext(true)) && player === me && wantNextEp()) countNext(); // (the next episode, after a count of ten: countNext)
  });
  player.addEventListener('stall', () => { if (player === me) mark('s'); });
  player.addEventListener('stall', onStall);
  renderPlayState();
  renderLive();
  renderLabels();
  renderNext();

  if (speed) {
    await Promise.race([speed, new Promise(r => setTimeout(r, 1000))]);
    if (player !== me) return;
    if (current.quality === 'auto') current.level = levelFor(net.kbps);
  }
  let start = 0;
  if (multi) {
    current.live = true;
    const m = await startMulti(player, id);
    if (player !== me) return;
    if (m.error) { $('p-title').textContent = 'Couldn’t load this'; failed(m.error, true); return; }
    start = m.start; current.title = m.title;
    renderLive(); renderLabels();
  } else if (sk !== 'test') {
    const meta = await api(`/api/src/${sk}/item/${enc(id)}?q=${current.level}`).catch(err => ({ error: err.message, code: err.code, unreached: !err.status }));
    if (player !== me) return;
    current.unreached = !!meta.unreached;
    if (meta.error) { $('p-title').textContent = 'Couldn’t load this'; failed(meta.error, true, meta.code); return; }
    current.live = !!meta.live;
    current.relay = !!meta.relay; // (live as it plays, but a title, not a channel: no LIVE badge and no favourite star)
    current.onAir = !!meta.onAir; // (relayed, but on the air: a live channel or event of a service's own, with the LIVE badge and still no star)
    current.top = Number(meta.top) || 0;
    if (current.top) { // (nothing taller is asked for than it comes at; a saved choice above it is taken as its top)
      if (current.quality !== 'auto' && Number(current.quality) > current.top) current.quality = String(current.top);
      current.level = current.quality === 'auto' ? fit(current.level) : Number(current.quality);
    }
    current.fav = !!meta.fav;
    current.canFav = typeof meta.fav === 'boolean'; // (a source that keeps favourites says whether this one is: only then is there a star)
    current.tracks = meta.tracks || { audio: [], subs: [] };
    const def = current.tracks.audio.find(a => a.default);
    current.audio = def ? def.id : null;
    // (`about`: the line under the title without the service's name, which the line shows and the session report already
    // carries as its service: Admin → Sessions read "Reuters World News · Spotify" and then "Spotify".)
    if (meta.type === 'video') {
      $('p-title').textContent = meta.title;
      $('p-sub').textContent = meta.channel || 'YouTube';
      current.about = meta.channel || '';
    } else if (meta.type === 'episode') {
      $('p-title').textContent = meta.title;
      $('p-sub').textContent = current.about = [meta.grandparent, meta.parentIndex != null ? `Season ${meta.parentIndex}, Episode ${meta.index}` : ''].filter(Boolean).join(' · ');
    } else {
      $('p-title').textContent = meta.title;
      current.about = String((meta.live ? meta.station : meta.year) || ''); // (a live channel's programme: the channel's name under it; a Spotify episode: its show)
      current.subtitle = [current.about, sourceName(sk)].filter(Boolean).join(' · '); // (for the phones and the vehicle's own card, which show no logo)
      $('p-sub').textContent = markSays(sk, sourceName(sk)) ? current.about : current.subtitle;
    }
    // What's playing, for wherever the car or the browser shows it (as music does: music.js).
    current.card = [{ title: meta.title || '', artist: current.subtitle || $('p-sub').textContent }, (!meta.live && meta.poster) || meta.art || meta.thumb, meta.art || meta.thumb];
    cardMeta(...current.card);
    if (chosen) sayChosen(meta.title || 'something'); // ("iPad chose Sintel", with Undo) // (the vehicle's own Now Playing card, util.js: a film's poster, an episode's show's, cut to a square by the server: lib/cardart.js. A wide picture lost its sides on the card and left its people tiny, 2026-12-16; it is shown only where there is no poster)
    if ((p.resume || sk === 'spotify') && !meta.live && meta.viewOffset > 30 && !isFinished(meta.viewOffset, meta.duration) && !(current.byList >= 0 && meta.duration < SONG)) start = meta.viewOffset; // (finished.js: as the server decides it)
    if (inBrowser(sk) && !meta.live) start = meta.viewOffset || 0; // (the film is taken from where Netflix has it)
    try {
      const hop = JSON.parse(sessionStorage.getItem('tc-resume') || 'null');
      // (A multi-view's last tile played on its own: a hidden Chrome's film is 'film' here, opened by its service first.)
      if (hop && hop.sk === sk && (hop.id === id || (hop.film && id === 'film')) && Date.now() - hop.at < 10 * 60e3) start = hop.t;
      sessionStorage.removeItem('tc-resume');
    } catch {}
    current.type = meta.type;
    current.prog = meta.prog || null; current.from = meta.from || 0;
    current.guided = !!meta.guided; current.next = meta.next || null; // (a live channel that can say what is on when: progOf)
    current.began = meta.live && Number(meta.began) > 0 && Date.now() - Number(meta.began) < 24 * 3600e3 ? Number(meta.began) : 0; // (when a live stream began, ms: how long it has been live, by the LIVE key. Not for one on all day every day: "32860 hours" says nothing)
    current.markers = meta.markers || [];
    if (meta.type === 'episode') api(`/api/src/${sk}/next/${enc(id)}`).then(r => { if (current && current.id === id) current.nextEp = r.next; }).catch(() => {});
    if (meta.type === 'episode') { current.showId = meta.showId || null; current.season = meta.parentIndex; loadEps(); }
    current.thumb = meta.thumb || meta.art || null;
    current.title = $('p-title').textContent; current.subtitle = current.subtitle || $('p-sub').textContent;
    if (small && current.mini) renderVmini(); // (its name, known now)
    renderProg();
    renderPic();
    publishState();
    if (p.captions && current.tracks.subs.length) {
      selectSub(firstSub(current.tracks.subs).id, true);
    }
    renderLive();
    renderLabels();
  }
  player.open(start);
}

// Channel up and down (the steering wheel's next and previous, the phone's): the page a live channel is opened from hands
// over its list as it shows it (handChannels: [{sk, id, name, ...}], the one tapped, and how to open one, the way a tap
// does), and the player goes along it, wrapping at the ends. Opened from anywhere else (search, Home, a reload): nothing.
let handed = null, ring = null, switching = false, stepTo = null;
export function handChannels(list, i, open) { handed = Array.isArray(list) && list.length > 1 && list[i] ? { list, i, open, at: Date.now() } : null; }
/** Go `d` (1 or -1) along the list a live channel was opened from. False when there is none, and next and previous do what they always did. */
export function channelStep(d) {
  const r = ring;
  if (!r || !current || !current.live) return false;
  if (switching) return true; // (a switch under way, which can take Prime Video most of a minute: presses meanwhile are let go)
  const i = (r.i + (d < 0 ? -1 : 1) + r.list.length) % r.list.length, c = r.list[i], was = current;
  switching = true;
  $('p-title').textContent = c.name || ''; $('p-sub').textContent = '';
  handChannels(r.list, i, r.open);
  stepTo = { sk: c.sk, id: String(c.id), at: Date.now() }; // (opened where this one plays, with no "Play where?": openPlayer)
  Promise.resolve().then(() => r.open(c)).catch(() => {}).finally(() => {
    switching = false;
    if (current === was && ring === r) { $('p-title').textContent = was.title || ''; $('p-sub').textContent = was.subtitle || ''; handed = null; stepTo = null; } // (it didn't open: still on this one)
  });
  return true;
}
export const hasChannels = () => !!(ring && current && current.live);

// ---- A YouTube playlist, played through (public/playlist.js) ------------------------------------------------------
// A video opened from its playlist's page goes on to the one after it, at once (a jukebox: no count, and no "Still
// watching?"), in the small player too. The steering wheel's and the phone's next and previous go along it.
const SONG = 20 * 60; // seconds: gone on to by itself, a video shorter than this plays from its start, a longer one from where it was left
const PASS_OVER = 3;  // videos in a row that don't play are passed over; the one after them says why
const WARM_AT = 60;   // seconds before the end that the next video's address is looked up
let listed = null;    // the video the list is opening, and how many were passed over to reach it
function openListed(v, tries = 0) {
  const small = !!(current && current.mini && $('player').hidden), hash = `#/play/youtube/${enc(v.id)}`;
  // (The same video again, one alone on Repeat: from its start.)
  if (player && current && !tries && current.sk === 'youtube' && String(current.id) === v.id) { openedInList('youtube', v.id); player.play(); if (player.currentTime > 1) player.seek(0); renderNext(); return; }
  listed = { id: v.id, tries };
  stepTo = { sk: 'youtube', id: v.id, at: Date.now() }; // (where the one before it played, with no "Play where?": openPlayer)
  if (small) { openSmall = true; openPlayer('youtube', v.id); }
  else if (routeNow() === hash) openPlayer('youtube', v.id);
  else goTo(hash, /^#\/play\//.test(routeNow())); // (in this one's place: Back leaves the player, however many have played)
}
/** Up Next's video: small, if the one before it played in the small player. (A service whose player is opened for it first
 *  comes up in the full one, as it does from its own page.) */
export function openQueued(sk, id) {
  if (current && current.mini && $('player').hidden && current.sk !== 'multi' && !adding() && !isOne(sk) && !isWeb(sk) && !['netflix', 'prime', 'appletv', 'ytv'].includes(sk)
    && !(current.sk === sk && String(current.id) === String(id))) { stepTo = { sk, id: String(id), at: Date.now() }; openSmall = true; openPlayer(sk, String(id)); }
  else goTo(`#/play/${sk}/${enc(id)}`);
}
/** A video of a playlist just handed over (public/phones.js): opened by its address, or here when that is already the page. */
export function openHanded(id) { const hash = `#/play/youtube/${enc(id)}`; if (routeNow() === hash) openPlayer('youtube', id); else goTo(hash); }
/** On to the playlist's next video. False when there is none, or while tiles are being added to a multi-view (it would be one). */
export function listOn(tries = 0) { if (adding()) return false; const v = listStep(1); if (!v) return false; openListed(v, tries); return true; }
// Back: the one before it, within the first three seconds; later in, this one's start, as a song's.
function listBack() {
  if (!inList() || adding() || !player || player.currentTime > 3) return false;
  const at = listHere(), v = listStep(current && current.sk === 'youtube' && at && String(current.id) === at.id ? -1 : 0); if (!v) return false; // (during Up Next's: the one it came after)
  openListed(v);
  return true;
}
// A video the list came to by itself that never showed a picture (private, removed, blocked here) is passed over, saying
// which. Not with TesFlix itself out of reach (`reopen` and no answer from it: the connection, not the video).
function skipBad(reopen) {
  const c = current;
  if (!c || !(c.byList >= 0) || c.byList >= PASS_OVER || !navigator.onLine || adding() || (player && player.stats && player.stats.drawn > 0) || !listNext()) return false;
  if (reopen && c.unreached) return false;
  const name = c.title || (listHere() || {}).title;
  setTimeout(() => { if (current === c && listOn(c.byList + 1)) toast(name ? `Skipped: ${name}` : 'Skipped a video that can’t be played'); }, 0);
  return true;
}
const listHere = () => listStep(0);
function warmNext() {
  const c = current, v = c && player && !c.live && c.warmed !== true && player.duration && player.duration - player.currentTime < WARM_AT ? listNext() : null;
  if (!v || carQueue.length) return;
  c.warmed = true;
  api('/api/yt/warm', { body: { ids: [v.id], q: c.level } }).catch(() => {});
}
/** The player's Repeat: there while a playlist plays. */
export function renderRepeat() {
  const b = $('p-rep'), on = listRepeat();
  b.hidden = !inList() || !current;
  b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
}

// A live channel that says what is on when (`guided`: YouTube TV, Prime Video): the bar is the programme being watched,
// with a mark where live is, and nothing past live can be gone to. Its source is asked what is on at the picture's time
// (`/item/<id>?at=`), so the title follows the guide when the next programme begins.
// Null when the programme isn't known: then the bar is the last while, as for any other live stream.
let pgShown = null, progAsked = 0;
function progOf(behind) {
  if (!current || !current.guided) return null;
  const at = Date.now() - behind * 1000, pg = current.prog;
  if (pg && pg.e > pg.b && at >= pg.b - 8000 && at < pg.e) return pg;
  if (Date.now() - progAsked > 15000) { // (the next programme has begun, or this one was never known: asked for, not more than every so often)
    progAsked = Date.now();
    const { id, sk } = current;
    api(`/api/src/${sk}/item/${enc(id)}?at=${Math.round(at)}`).then(m => {
      if (!current || current.id !== id || current.sk !== sk || !m.prog) return;
      current.prog = m.prog; current.next = m.next || null;
      if (m.title && m.title !== current.title) {
        $('p-title').textContent = current.title = m.title;
        const mini = document.querySelector('#mini .mini-txt b'); if (mini) mini.textContent = m.title;
        cardMeta({ title: m.title, artist: current.subtitle || '' }, current.thumb);
        publishState();
      }
      renderProg(); renderLive();
    }).catch(() => {});
  }
  return null;
}
// What is on: its times by the LIVE badge, and what follows it at the right end over the bar (not when it is more of the same).
function renderProg() {
  const pg = current && current.live && current.guided ? current.prog : null, n = pg && current.next;
  $('p-now').textContent = pg ? clockSpan(pg.b, pg.e) : '';
  const t = n && n.t && n.t !== current.title ? n.t : '';
  $('p-later-t').textContent = t;
  $('p-later').hidden = !t;
}
// The earliest moment the live stream can be gone back to (ms): YouTube TV says it (`from`, about when the channel was
// opened); otherwise as far back as the stream goes from now (Prime Video's last hour moves along with live).
const reachFrom = () => Math.max(current && current.from || 0, Date.now() - liveBack() * 1000);
// Where on the bar a finger is, as seconds behind live, and what to call it. (A finger left of the earliest point is taken there.)
const behindAt = (back, v) => { const far = Math.max(0, (Date.now() - reachFrom()) / 1000); return Math.min(far, pgShown ? Math.max(0, (Date.now() - (pgShown.b + v / 1000 * (pgShown.e - pgShown.b))) / 1000) : back * (1 - v / 1000)); };
const barText = (back, v) => { const behind = behindAt(back, v); return behind < 20 ? 'Live' : pgShown ? fmt(Math.max(0, (Date.now() - behind * 1000 - pgShown.b) / 1000)) : `−${fmt(behind)}`; };
// How far back the live stream being watched can go (s), or 0.
const liveBack = () => (player && player.live && player.dvr > 60 ? player.dvr : 0);
function renderLive() {
  const live = !!(current && (current.live || (player && player.live)));
  const back = live && liveBack(); // a live stream with its last while kept: it has a timeline too
  // (A programme that can't be gone back in still has its bar, with no handle, and no back or forward.)
  const pg = live && !!current && !!current.guided && !!current.prog;
  for (const id of ['p-seek', 'p-times']) $(id).hidden = live && !back && !pg;
  for (const id of ['p-rew', 'p-fwd']) $(id).hidden = live && !back;
  $('p-seek').disabled = live && !back;
  const relay = !!(current && current.relay);
  $('p-live').hidden = !live || (relay && !current.onAir);
  $('p-fav').hidden = !live || !(current && current.canFav); // (a Twitch follow, a YouTube TV favourite, are made on their own service: no star here)
  if (!back) { $('p-golive').textContent = 'LIVE'; $('p-golive').classList.remove('behind'); } // (nothing to go back in: always at live)
  if (current) { $('p-fav').textContent = current.fav ? '★' : '☆'; $('p-fav').setAttribute('aria-pressed', String(!!current.fav)); }
  $('p-cc').hidden = !current || (!inBrowser(current.sk) && !current.tracks.subs.length && current.tracks.audio.length < 2); // (a service played on the server: its own player's subtitles)
}

// ---- Skip Intro / Credits, and the next episode -------------------------------------
// Plex's (Jellyfin's) intro and credits markers give a Skip button, for the credits as for the intro; either can be
// skipped automatically (Settings → Playback). The next episode is offered once this one has ended, as Plex's own apps
// do: an "Up Next" card counts ten seconds and the next one starts, so nothing of an episode is cut. "Play now" goes
// at once; a tap anywhere else stops the count. After four hours with nobody touching the screen the card waits for a
// tap. Anything waiting in Up Next plays first.
// (Before 2026-12-07 the card came up at the credits, counted ten seconds and cut the rest of the episode.)
const wantNextEp = () => !!(current && current.nextEp && prefs().autoNext && !current.nextDismissed && !carQueue.length);
function goNextEp() {
  const ep = current && current.nextEp;
  hideNextCard();
  if (ep) goTo(`#/play/${current.sk}/${enc(ep.id)}`);
}
let nextCard = null; // {timer, left}: `left` is null until the episode has ended, then the seconds still to count
const NEXT_IN = 10; // seconds counted once an episode has ended, before the next one starts
const STILL_HERE = 4 * 3600e3; // nobody has touched the screen for this long: the card waits for a tap and doesn't count
let touchedAt = Date.now(), touchWired = false;
function hideNextCard() {
  if (nextCard) clearInterval(nextCard.timer);
  nextCard = null;
  $('p-upnext').hidden = true;
}
function showNextCard() {
  if (nextCard) return;
  const ep = current.nextEp;
  const box = $('p-upnext');
  box.innerHTML = `${ep.thumb ? `<img src="${esc(sized(ep.thumb, 320, 180))}" alt="">` : ''}
    <div class="un-body"><span class="un-h" id="un-h">Up Next</span><b>${esc([epCode(ep), ep.title].filter(Boolean).join(' · '))}</b>
    <div class="un-btns"><button class="btn" type="button" id="un-play">Play now</button><button class="btn ghost" type="button" id="un-cancel">Cancel</button></div></div>`;
  box.hidden = false;
  nextCard = { timer: 0, left: null };
  $('un-play').onclick = (e) => { e.stopPropagation(); goNextEp(); };
  $('un-cancel').onclick = (e) => { e.stopPropagation(); if (current) current.nextDismissed = true; hideNextCard(); };
}
// The episode has ended: the card (shown now, if the credits hadn't already brought it) counts down and the next
// episode starts. A tap anywhere but "Play now" stops the count and the card waits.
function countNext() {
  if (!current || !current.nextEp) return;
  showNextCard();
  if (!nextCard || nextCard.left != null) return;
  if (Date.now() - touchedAt > STILL_HERE) { $('un-h').textContent = 'Still watching?'; return; }
  nextCard.left = NEXT_IN;
  const draw = () => { $('un-play').textContent = `Play in ${Math.ceil(nextCard.left)}`; };
  draw();
  nextCard.timer = setInterval(() => {
    if (!nextCard) return;
    nextCard.left -= 0.25;
    if (nextCard.left <= 0) goNextEp(); else draw();
  }, 250);
}
function stopNextCount(e) {
  touchedAt = Date.now();
  if (!nextCard || nextCard.left == null || !nextCard.timer || (e.target.closest && e.target.closest('#un-play'))) return;
  clearInterval(nextCard.timer); nextCard.timer = 0;
  if ($('un-play')) $('un-play').textContent = 'Play now';
}
const SKIP_IN = 3; // seconds of an intro shown before it's skipped by itself
let counting = null; // the intro (its start) being counted down to its skip
// A tap anywhere on the video but the button stops the count: the intro plays, the button stays.
function stopCount(e) {
  if (counting == null || !current || e.target.closest('#p-skip')) return;
  (current.autoSkipped || (current.autoSkipped = new Set())).add(counting);
  counting = null;
  $('p-skip-ring').hidden = true;
}
let countWired = false;
function renderMarkers(t, d) {
  const skip = $('p-skip'), ring = $('p-skip-ring');
  if (!countWired) { countWired = true; $('player').addEventListener('pointerdown', stopCount, true); }
  if (!touchWired) { touchWired = true; document.addEventListener('pointerdown', stopNextCount, true); document.addEventListener('keydown', () => { touchedAt = Date.now(); }, true); }
  if (!current || current.live || !d) { skip.hidden = true; counting = null; return; }
  const m = (current.markers || []).find(k => t >= k.start && t < k.end - 1);
  if (nextCard && player && player.state !== 'ended') hideNextCard(); // (the card belongs to an episode that has ended: gone back into, it goes)
  // Skip intros (or credits) automatically, each its own choice in Settings → Playback, both off to begin
  // with: the button shows a ring that counts 3 s first. Tapping the button skips now; a tap anywhere else
  // stops the count (stopCount). Once each, so stopping it or seeking back into it stays put. Skipping the last
  // credits ends the episode, and the next one is offered from there (countNext).
  const done = current.autoSkipped || (current.autoSkipped = new Set());
  const wanted = m && (m.type === 'intro' ? prefs().skipIntro : prefs().skipCredits);
  const auto = !!(wanted && player && !done.has(m.start));
  counting = auto ? m.start : null;
  if (auto) {
    if (!current.skipFrom || current.skipFrom.start !== m.start || t < current.skipFrom.t) current.skipFrom = { start: m.start, t };
    const left = SKIP_IN - (t - current.skipFrom.t);
    if (left <= 0) {
      done.add(m.start); counting = null;
      player.seek(Math.min(m.end, d - 0.5));
      toast(m.type === 'intro' ? 'Skipped the intro' : 'Skipped the credits');
      skip.hidden = true;
      return;
    }
    $('p-skip-n').textContent = Math.ceil(left);
    $('p-skip-arc').style.strokeDashoffset = (81.7 * (1 - left / SKIP_IN)).toFixed(1);
  }
  const show = !!m;
  skip.hidden = !show;
  ring.hidden = !auto;
  if (show) {
    $('p-skip-t').textContent = m.type === 'intro' ? 'Skip Intro' : 'Skip Credits';
    skip.setAttribute('aria-label', `${m.type === 'intro' ? 'Skip Intro' : 'Skip Credits'}${auto ? `, in ${Math.ceil(left0(t))} seconds` : ''}`);
    skip.onclick = (e) => { e.stopPropagation(); done.add(m.start); counting = null; if (player) player.seek(Math.min(m.end, d - 0.5)); skip.hidden = true; };
  }
}
const left0 = (t) => (current && current.skipFrom ? Math.max(0, SKIP_IN - (t - current.skipFrom.t)) : 0);

// Auto goes back up as well. A few minutes after the quality was lowered (or began below the best), what the connection
// has to spare is measured again, while the video plays, and the quality goes up one step if there is room for the
// difference with half as much again. Looked at once a minute.
const UP_FIRST = 3 * 60e3, UP_MOST = 30 * 60e3;
async function maybeRaise() {
  const c = current, p = player;
  if (!c || !p || c.quality !== 'auto' || ofSpotify() || c.sk === 'multi' || p.state !== 'playing') return; // (a multi-view's stream has the one quality)
  const steps = ladder(), i = steps.indexOf(c.level), now = Date.now();
  if (i <= 0) return;
  if (!c.upAt) { c.upAt = now + UP_FIRST; return; }
  if (now < c.upAt) return;
  c.upAt = now + (c.upHold || UP_FIRST);
  net.at = 0; // (measured afresh: what is to spare beside the video playing now)
  const spare = await sampleSpeed();
  if (current !== c || player !== p || c.quality !== 'auto' || c.level !== steps[i]) return;
  const up = steps[i - 1];
  if (!(spare >= (LEVEL_KBPS[up] - LEVEL_KBPS[c.level] + 200) * 1.5)) return;
  c.level = up; c.raisedAt = Date.now(); c.stalls = [];
  mark('l', up);
  p.reload();
}

function onStall() {
  if (!current || current.quality !== 'auto' || ofSpotify() || current.sk === 'multi') return; // (a Spotify episode has one quality, and asking again would start it over; a multi-view's sheet, too)
  const now = Date.now();
  current.stalls = current.stalls.filter(t => now - t < 60000).concat(now);
  const steps = ladder(), i = steps.indexOf(current.level);
  if (current.stalls.length >= 2 && i >= 0 && i < steps.length - 1) {
    const from = current.level;
    // (Lowered soon after being raised: the way up is tried less often from here, three times as long each time.)
    current.upHold = current.raisedAt && now - current.raisedAt < 2 * 60e3 ? Math.min(UP_MOST, (current.upHold || UP_FIRST) * 3) : current.upHold || UP_FIRST;
    current.upAt = now + current.upHold;
    current.level = steps[i + 1];
    mark('l', current.level);
    current.stalls = [];
    toast('Lowered the quality to match your connection');
    player.reload();
  }
}

// Captions are on and nothing is chosen yet: the person's own language in full (a "Forced" track only
// covers the foreign lines, SDH adds sound descriptions), then the source's own choice, then the first.
function firstSub(subs) {
  let mine = '';
  try { mine = new Intl.DisplayNames(['en'], { type: 'language' }).of((navigator.language || 'en').split('-')[0]) || ''; } catch {}
  const full = subs.filter(x => !/forced/i.test(x.label));
  const own = full.filter(x => mine && x.label.startsWith(mine));
  return own.find(x => !/sdh/i.test(x.label)) || own[0] || subs.find(x => x.default) || full[0] || subs[0];
}
// Subtitles inside the video file come a stretch at a time (SUB_WINDOW seconds, as server.js cuts them):
// the stretch being watched, then the next shortly before it is needed. Other tracks come whole.
const SUB_WINDOW = 900;
// A title on a server a Plex friend shares: its subtitles come drawn into the picture by that Plex (server.js, `s`).
const burnsSubs = () => !!current && !!(sources().find(x => x.id === current.sk) || {}).shared;
async function fetchSubs(url, want, id, notice) {
  const slow = notice ? setTimeout(() => { if (current === want && current.sub === id) toast('Loading subtitles…'); }, 1500) : 0;
  let r = await fetch(url, { credentials: 'same-origin' }).finally(() => clearTimeout(slow));
  // 202: the server is still pulling them out of the file. Ask again until they're ready.
  for (let i = 0; r.status === 202 && i < 60; i++) {
    await new Promise(ok => setTimeout(ok, 4000));
    if (current !== want || current.sub !== id) return null;
    r = await fetch(url, { credentials: 'same-origin' });
  }
  if (!r.ok || r.status === 202) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error(j.error || 'Subtitles aren’t available right now'), { wait: Number(j.wait) || 0 }); } // (wait: s until the server asks its source again)
  return r.text();
}
function subWindow(k) {
  const want = current, id = current.sub, w = current.subWin;
  if (!w || w.got.has(k)) return;
  w.got.set(k, null); // (asked for)
  fetchSubs(`/api/src/${want.sk}/subs/${enc(want.id)}/${enc(id)}?from=${k * SUB_WINDOW}`, want, id, false)
    .then(text => { if (text == null || current !== want || want.subWin !== w) return; w.got.set(k, parseVtt(text)); if (w.k === k) { captions.set(w.got.get(k)); renderTime(); } })
    .catch(() => { if (want.subWin === w) { w.got.delete(k); w.retry = Date.now() + 15000; } });
}
// Called with the time as it moves: the stretch for this moment on screen, the next one asked for a minute ahead.
function subTick(t) {
  const w = current && current.subWin;
  if (!w || !(t >= 0)) return;
  const k = Math.floor(t / SUB_WINDOW);
  if (k !== w.k) { w.k = k; captions.set(w.got.get(k) || []); }
  if (w.retry && Date.now() < w.retry) return;
  if (!w.got.has(k)) subWindow(k);
  if (t > (k + 1) * SUB_WINDOW - 60 && !w.got.has(k + 1)) subWindow(k + 1);
}
async function selectSub(id, opening = false) {
  current.sub = id;
  current.subWin = null;
  captions.clear();
  renderLabels();
  publishState();
  // (A friend's shared server: its Plex draws the subtitle into the picture, so a change starts the stream again where it is.)
  if (burnsSubs()) { if (!opening && player) player.reload(); return; }
  if (id == null) return;
  const want = current;
  try {
    const k = Math.max(0, Math.floor(((player && player.currentTime) || 0) / SUB_WINDOW));
    // Chosen just now (pick=1). Refused for a while (YouTube's, lib/youtube.js subtitle()): said once, asked again when the server says it's worth it.
    let text;
    const ask = want.subAsk = {}, mine = () => current === want && current.sub === id && want.subAsk === ask; // (chosen again: that choice asks)
    for (let pick = true; ; pick = false) {
      try { text = await fetchSubs(`/api/src/${want.sk}/subs/${enc(want.id)}/${enc(id)}?from=${k * SUB_WINDOW}${pick ? '&pick=1' : ''}`, want, id, pick); break; }
      catch (err) {
        if (!mine()) return;
        if (!err.wait) throw err;
        if (pick) toast(err.message);
        await new Promise(ok => setTimeout(ok, Math.max(15, Math.min(1800, err.wait)) * 1000));
        if (!mine()) return;
      }
    }
    if (text == null || current !== want || current.sub !== id) return;
    const cues = parseVtt(text);
    if (/^WEBVTT windowed/.test(text)) current.subWin = { k, got: new Map([[k, cues]]), retry: 0 };
    captions.set(cues); renderTime();
  } catch (err) { if (current === want) toast(err.message); }
}

// A following screen's volume: 0–100 %, remembered on that screen, for everything it plays.
function setVol(pct, save) {
  pct = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  $('p-vol-fill').style.height = `${pct}%`;
  $('p-vol').classList.toggle('low', pct < 14);
  $('p-vol').setAttribute('aria-valuenow', String(pct));
  $('p-vol').setAttribute('aria-valuetext', `${pct}%`);
  setMasterVolume(pct / 100);
  if (save) pref.set('rearVolume', pct);
}
// The main screen's slider: muted at the bottom, the sound as sent (100 %) at the middle mark, boosted above it up to
// BOOST_MAX times (its arithmetic: lift.js). Remembered on this screen for each source (liftFollow).
function setLift(pct, save) {
  pct = liftLevel(pct);
  const at = liftAt(pct), vv = $('p-vol'), fill = $('p-vol-fill');
  fill.style.height = `${at * 100}%`;
  if (pct > 100) fill.style.setProperty('--mark', `${50 / at}%`);
  vv.classList.toggle('low', at < 0.14);
  vv.classList.toggle('boosted', pct > 100);
  vv.classList.toggle('reached', pct >= 100); // (the mark: a white line on the glass under it, a faint dark one on the fill over it)
  vv.classList.toggle('muted', !pct);
  vv.dataset.pct = pct ? `${pct}%` : 'Muted';
  vv.setAttribute('aria-valuenow', String(pct));
  vv.setAttribute('aria-valuetext', pct === 100 ? '100%, as sent' : vv.dataset.pct);
  const heard = liftHeard(pct, anyPhone()); // (a phone has no slider and keys of its own: the sound as sent there)
  setCut(heard.vol); // (for what is watched only: music is heard as sent, player.js)
  setBoost(heard.boost);
  if (save && pct && liftSk) pref.set('lifts', keepLift(pref.get('lifts', []), liftSk, pct)); // (muted isn't kept: the next title isn't silent)
}
// The source whose level the slider has (lift.js liftSource): what plays, or in a multi-view the source of the tile heard.
// When it changes, the slider takes that source's kept level, as it shows; a title opened (`fresh`) takes it again, so one
// left muted opens at its level.
let liftSk = null;
export function liftFollow(fresh = false) {
  if (isRear) return; // (a following screen's slider is its own volume, for everything it plays)
  if (fresh) liftSk = null;
  const sk = liftSource(current && current.sk, heardSk());
  if (!sk || sk === liftSk) return;
  liftSk = sk;
  setLift(liftFor(pref.get('lifts', []), sk), false);
}

// Brightness: 15–100 %, remembered on this car. Only the car's screen sets it.
function setBright(pct, save) {
  pct = Math.max(15, Math.min(100, Math.round(Number(pct) || 100)));
  const fill = (pct - 15) / 85 * 100;
  $('p-bright-fill').style.height = `${fill}%`;
  $('p-bright').classList.toggle('low', fill < 14);
  $('p-bright').setAttribute('aria-valuenow', String(pct));
  $('p-bright').setAttribute('aria-valuetext', `${pct}%`);
  $('dim').style.opacity = String(1 - pct / 100);
  if (save) pref.set('brightness', pct);
}

export function setQuality(q) {
  if (!current || !player || current.sk === 'multi') return; // (its sheet has one quality: asked again, the view would only start over)
  current.quality = String(q);
  current.level = current.quality === 'auto' ? fit(levelFor(net.kbps)) : Number(q);
  mark('l', current.level);
  current.stalls = [];
  player.reload();
  renderLabels();
}
export function setAudio(id) {
  if (!current || !player || !current.tracks.audio.some(a => a.id === id)) return;
  current.audio = id;
  player.reload();
}
export function setSub(id) {
  if (!current) return;
  const sub = id == null ? null : current.tracks.subs.find(s => String(s.id) === String(id));
  pref.set('captions', !!sub);
  selectSub(sub ? sub.id : null);
}
// A service played on the server (Netflix, Disney+, Prime Video, …): its own subtitles and audio languages, read off its
// player and chosen there, so they are drawn into its picture as the service draws them (lib/subtitles.js).
function loadSvcCc() {
  const want = current;
  if (want.ccAsking) return;
  want.ccAsking = true;
  const done = (c) => { want.ccAsking = false; if (current !== want) return; current.svcCc = c; current.ccAt = Date.now(); renderLabels(); if (!$('p-menu').hidden && $('p-menu').dataset.kind === 'cc') openMenu('cc'); };
  api(`${svcApi(want.sk)}/subs?id=${enc(want.id)}`, { timeout: 45000 }).then(done, (err) => done({ subs: [], audio: [], off: true, error: err.message }));
}
async function chooseSvcCc(kind, track) {
  const want = current;
  try {
    const c = await api(`${svcApi(want.sk)}/subs`, { body: { id: want.id, kind, track }, timeout: 45000 });
    if (current === want) { current.svcCc = c; renderLabels(); }
  } catch (err) { if (current === want) toast(err.message); }
}
export async function setFav(on) {
  if (!current || !current.live || !current.canFav) return;
  current.fav = on;
  renderLive();
  publishState();
  await api(`/api/src/${current.sk}/live/fav`, { body: { id: current.id, on } }).catch(err => toast(err.message));
}

// Subtitles-audio and quality menus: a glass popover beside the brightness
// slider; the play controls stay where they are.
function openMenu(kind) {
  const m = $('p-menu');
  const item = (on, label, attrs, note = '') => `<button role="menuitemradio" aria-checked="${on}" class="mi${on ? ' on' : ''}" ${attrs}><span>${esc(label)}</span>${note ? `<span class="note">${esc(note)}</span>` : ''}</button>`;
  if (kind === 'q') {
    m.innerHTML = `<div class="mh">Quality</div>` + [['auto', 'Auto', current.quality === 'auto' ? `${(player && player.height) || current.level}p now` : '']]
      .concat(ladder().map(l => [String(l), `${l}p`, ''])).map(([v, l, note]) => item(current.quality === v, l, `data-q="${v}"`, note)).join('');
  } else if (kind === 'rear') {
    // Everyone following this screen, however it joined, in one list: its initial ringed in its level's colour, its name and
    // how it joined, Stop (a following screen: on its own until this title ends) or Remove (a watch-along device: it needs a
    // new code), and its level (Watch, Control or Choose, however it joined), with a line under it as it is set saying what
    // that level allows (util.js rowSay). A device that is both is one row (util.js followerRows).
    m.innerHTML = `<div class="mh">Following</div>${followerRows(following, watchers).map(r => {
      const off = rowOff(r);
      const how = r.screen && r.device ? 'Signed in · watch along' : r.screen ? `Signed in · ${r.screen.near ? 'this network' : 'another network'}` : 'Watch along · code';
      const act = r.screen && !r.screen.off ? `<button class="btn-s" type="button" data-rstop="${esc(r.screen.id)}">Stop</button>` : r.device ? `<button class="btn-s" type="button" data-wremove="${esc(r.device.id)}">Remove</button>` : '';
      // (Its badge and name: a tap makes that device show its name for a moment, "which one is that?")
      return `<div class="fl-scr${off ? ' off' : ''}"><div class="fl-top"><button type="button" class="fl-who" data-pf="${esc(r.screen ? r.screen.id : '')}" data-pw="${esc(r.device ? r.device.id : '')}" aria-label="Show which one is ${esc(r.name)}">${ringedInitial(r.name, rowLevel(r), off)}<span class="grow"><b>${esc(r.name)}</b><span>${off ? 'Reconnecting' : how}</span></span></button>${act}</div>
        ${levelSeg(r.name, rowLevel(r), `data-fid="${esc(r.screen ? r.screen.id : '')}" data-wid="${esc(r.device ? r.device.id : '')}" data-row="${esc(r.id)}"`)}${rowSay(r.id, LEVEL_SAY, rowLevel(r), 'fl-say')}</div>`;
    }).join('')}`;
  } else if (kind === 'watch') {
    // Watching along (lib/watch.js): each device, to remove.
    m.innerHTML = `<div class="mh">Watching along</div>${watchers.map(w => `<button class="mi" data-wremove="${esc(w.id)}"><span>Remove ${esc(w.name)}</span></button>`).join('')}`;
  } else if (kind === 'sp') {
    m.innerHTML = `<div class="mh">Speed</div>` + speeds().map(v => item(speedIs() === v, v === 1 ? 'Normal' : `${v}×`, `data-speed="${v}"`)).join('');
  } else if (inBrowser(current.sk)) {
    const c = current.svcCc, name = sourceName(current.sk) || 'The service';
    if (c && !c.subs.length && !c.audio.length && Date.now() - (current.ccAt || 0) > 3000) loadSvcCc(); // (nothing found last time: asked again on a later tap)
    if (!c) { m.innerHTML = `<div class="mh">Subtitles</div><div class="mi-note">Asking ${esc(name)}’s player…</div>`; loadSvcCc(); }
    else m.innerHTML = `<div class="mh">Subtitles</div>${item(c.off, 'Off', 'data-ssub="off"')}${c.subs.map(s => item(s.on, s.label, `data-ssub="${esc(s.id)}"`)).join('')}
      ${c.subs.length ? '' : `<div class="mi-note">${esc(c.error || `${name}’s player didn’t offer any here`)}</div>`}
      ${c.audio.length > 1 ? `<div class="mh">Audio</div>${c.audio.map(a => item(a.on, a.label, `data-saud="${esc(a.id)}"`)).join('')}` : ''}`;
  } else {
    const t = current.tracks;
    m.innerHTML = `<div class="mh">Subtitles</div>${item(current.sub == null, 'Off', 'data-sub=""')}${t.subs.map(s => item(current.sub === s.id, s.label, `data-sub="${esc(s.id)}"`)).join('')}
      ${t.subs.length ? '' : `<div class="mi-note">${current.live && !current.relay ? 'No subtitles on this channel' : 'No subtitles for this title'}</div>`}
      ${t.audio.length > 1 ? `<div class="mh">Audio</div>${t.audio.map(a => item(current.audio === a.id, a.label, `data-audio="${esc(a.id)}"`)).join('')}` : ''}`;
  }
  m.insertAdjacentHTML('afterbegin', '<div class="m-grab" aria-hidden="true"></div>'); // (an upright phone's sheet handle: style.css)
  m.dataset.kind = kind;
  m.hidden = false;
  $('p-q').setAttribute('aria-expanded', String(kind === 'q'));
  $('p-speed').setAttribute('aria-expanded', String(kind === 'sp'));
  $('p-cc').setAttribute('aria-expanded', String(kind === 'cc'));
  $('p-rear').setAttribute('aria-expanded', String(kind === 'rear'));
  showControls(true);
}
// An upright phone lists the season's episodes under the controls (style.css .p-eps): the title page's list, the one playing
// lit, a tap playing another. Asked for only there (a phone turned upright later asks then), and only for an episode of a
// show its source lists by season or as one list; a film, a live channel or a video lists nothing.
async function loadEps() {
  const want = current, box = $('p-eps');
  if (!want || want.type !== 'episode' || !want.showId || want.epsAsked || !onPhone()) return;
  want.epsAsked = true;
  try {
    const kids = (await api(`/api/src/${want.sk}/children/${enc(want.showId)}`)).items || [];
    const season = kids[0] && kids[0].type === 'season' ? kids.find(s => Number(s.index) === Number(want.season)) : null;
    const eps = season ? (await api(`/api/src/${want.sk}/children/${enc(season.id)}`)).items || []
      : kids.filter(e => e.type === 'episode' && (e.parentIndex == null || want.season == null || Number(e.parentIndex) === Number(want.season)));
    if (current !== want || !eps.length) return;
    box.innerHTML = `<h2>${esc(season ? season.title : 'Episodes')}</h2><div class="eps tp-eps">${eps.map(e => epCard(e, String(e.id) === String(want.id))).join('')}</div>`;
    box.hidden = false;
  } catch {}
}
onPhoneChange(() => { if (onPhone()) { loadEps(); showControls(true); } else showControls(); });

function closeMenu() {
  $('p-menu').hidden = true;
  $('p-q').setAttribute('aria-expanded', 'false');
  $('p-speed').setAttribute('aria-expanded', 'false');
  $('p-cc').setAttribute('aria-expanded', 'false');
  $('p-rear').setAttribute('aria-expanded', 'false');
}

// ---- A Spotify episode's video keeps playing when its viewer is left ----------------------
// It is one recording of picture and sound: closing the viewer would stop the sound, and
// starting the sound alone would mean a gap. So the viewer is only put away. The sound
// carries on, the mini bar shows the picture small (or the cover, with the picture off),
// and a tap on it brings the viewer back as it was.
const V_PLAY = '<svg width="34" height="34" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z"></path></svg>';
const V_PAUSE = '<svg width="34" height="34" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z"></path></svg>';
const V_STOP = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>';
// The small player sits in a corner, and can be dragged or flicked to another: it lands in
// the corner it was heading for, and stays there next time.
const CORNERS = ['br', 'bl', 'tr', 'tl'];
function pipCorner(c) { const m = $('mini'); for (const x of CORNERS) m.classList.toggle(`pip-${x}`, x === c); if (!c) { m.style.transform = ''; m.style.width = ''; } }
// As wide as asked, within what the window allows (the picture and the strip under it must fit above the bar at the bottom).
const pipWidth = (w) => Math.round(Math.max(300, Math.min(Number(w) || 460, innerWidth - 48, (innerHeight - 290) * 16 / 9)));
let pipDrag = null, pipDragged = 0, pipSize = null;
function wirePip() {
  const m = $('mini');
  m.addEventListener('pointerdown', (e) => {
    if (!m.classList.contains('pip') || e.target.closest('.mini-ctl')) return;
    // The arc at the card's inner corner: dragging it sizes the card, the docked corner staying put.
    if (e.target.closest('.pip-size')) {
      e.preventDefault(); e.stopPropagation();
      const r = m.getBoundingClientRect(), left = m.classList.contains('pip-bl') || m.classList.contains('pip-tl');
      pipSize = { id: e.pointerId, anchor: left ? r.left : r.right };
      m.classList.add('sizing');
      return;
    }
    e.preventDefault(); // (no text selection, no picture being dragged off)
    pipDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, lx: e.clientX, ly: e.clientY, lt: performance.now(), vx: 0, vy: 0 };
  });
  // (Followed over the whole window: a quick flick leaves the card before it has moved.)
  window.addEventListener('pointermove', (e) => {
    if (pipSize && e.pointerId === pipSize.id) { e.preventDefault(); m.style.width = `${pipWidth(Math.abs(e.clientX - pipSize.anchor))}px`; return; }
    const d = pipDrag;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.on) { if (Math.hypot(dx, dy) < 10) return; d.on = true; m.classList.remove('settling'); m.classList.add('dragging'); }
    e.preventDefault();
    const now = performance.now(), dt = Math.max(1, now - d.lt);
    d.vx = d.vx * 0.6 + ((e.clientX - d.lx) / dt) * 0.4; d.vy = d.vy * 0.6 + ((e.clientY - d.ly) / dt) * 0.4; // px a millisecond, smoothed
    d.lx = e.clientX; d.ly = e.clientY; d.lt = now;
    m.style.transform = `translate(${dx}px, ${dy}px)`;
  });
  const drop = (e) => {
    if (pipSize && (!e || e.pointerId === pipSize.id)) { pipSize = null; pipDragged = Date.now(); m.classList.remove('sizing'); pref.set('pipWidth', Math.round(m.getBoundingClientRect().width)); return; }
    const d = pipDrag;
    if (!d || (e && e.pointerId !== d.id)) return;
    pipDrag = null;
    if (!d.on) return;
    pipDragged = Date.now(); // (the tap that ends a drag doesn't open the viewer)
    const was = m.getBoundingClientRect();
    // Where it was heading: its middle, carried on a little by the flick.
    const cx = was.left + was.width / 2 + d.vx * 220, cy = was.top + was.height / 2 + d.vy * 220;
    const c = (cy < innerHeight / 2 ? 't' : 'b') + (cx < innerWidth / 2 ? 'l' : 'r');
    pipCorner(c); pref.set('pipCorner', c);
    m.style.transform = '';
    const now = m.getBoundingClientRect();
    m.style.transform = `translate(${was.left - now.left}px, ${was.top - now.top}px)`;
    m.getBoundingClientRect(); // (so the glide starts from where it was let go)
    m.classList.remove('dragging'); m.classList.add('settling');
    m.style.transform = '';
    setTimeout(() => m.classList.remove('settling'), 320);
  };
  window.addEventListener('pointerup', drop);
  window.addEventListener('pointercancel', drop);
}
// (The same for every kind of video: the X stops it; Picture in picture, or a swipe down on the
// picture, keeps it playing small. Not the browser's own player, which can't be copied small.)
// (One opened straight into the small player, a playlist's next, is kept while it loads, and the one that ended while what
// comes next is asked for: a page opened in that moment closed the player and ended the playlist.)
let goingOn = false;
const keeps = () => !!current && !!player && (current.pipWanted || current.mini) && player.state !== 'error' && (player.state !== 'ended' || goingOn) && (player.state !== 'idle' || !!current.small);
// A film in the small player: press along its bottom line and drag to move through it, or hold it a moment. While held the
// line lifts into a track with a knob and the second line of text gives the time; the film goes there on letting go. A
// plain tap there does what a tap there did before the line was one (opens the player, or the card's own drag takes a
// press that moves up or down). Arrow keys move 10 s. (The seek is kept from the card: it is not a drag of it, nor "open".)
const SEEK_PX = 6, SEEK_HOLD = 250;
let miniHeld = null; // (the strip's press under way: let go of wherever the small player goes, endMiniSeek)
function endMiniSeek() {
  const h = miniHeld; miniHeld = null;
  if (h) clearTimeout(h.timer);
  seeking = false;
  const m = $('mini'); if (m) m.classList.remove('seeking');
}
function wireMiniSeek(m) {
  endMiniSeek(); // (drawn afresh: a press on the line before is over)
  const s = m.querySelector('.mini-seek'), sub = m.querySelector('.mini-txt span');
  if (!s) return;
  let was = '', swallow = 0;
  const dur = () => (player && current && !current.live && player.duration ? player.duration : 0);
  const at = (x, r) => { const pad = 18; return Math.max(0, Math.min(1, (x - r.left - pad) / Math.max(1, r.width - pad * 2))); };
  const show = (f) => { const d = dur(); if ($('mini-prog')) $('mini-prog').style.width = `${f * 100}%`; if (sub && d) sub.textContent = `${fmt(d * f)} of ${fmt(d)}`; };
  // Moved sideways or held: it is a seek (and not the card's drag).
  const arm = () => {
    const h = miniHeld;
    if (!h || h.s !== s || h.on) return;
    if (pipDrag && pipDrag.id === h.id) { if (pipDrag.on) { endMiniSeek(); return; } pipDrag = null; }
    h.on = true; was = sub ? sub.textContent : '';
    seeking = true; m.classList.add('seeking');
    show(h.pct);
  };
  const end = (go) => {
    const h = miniHeld;
    if (!h || h.s !== s) return;
    endMiniSeek();
    if (!h.on) return;
    swallow = Date.now(); // (the click that ends a seek opens nothing)
    if (sub) sub.textContent = was;
    const d = dur();
    if (go && d) player.seek(Math.min(h.pct * d, Math.max(0, d - 1)));
    renderTime();
  };
  s.addEventListener('pointerdown', (e) => {
    if (!dur() || e.button > 0 || !e.isPrimary) return;
    e.preventDefault(); // (no text selection)
    try { s.setPointerCapture(e.pointerId); } catch {}
    const r = s.getBoundingClientRect(); // (measured once, at the press: not on every move)
    endMiniSeek();
    miniHeld = { s, id: e.pointerId, x0: e.clientX, r, pct: at(e.clientX, r), on: false, timer: setTimeout(arm, SEEK_HOLD) };
    // (Not stopped: the card's drag may take it yet, wirePip.)
  });
  s.addEventListener('pointermove', (e) => {
    const h = miniHeld;
    if (!h || h.s !== s || e.pointerId !== h.id) return;
    h.pct = at(e.clientX, h.r);
    if (!h.on && Math.abs(e.clientX - h.x0) >= SEEK_PX) arm();
    if (h.on) { e.stopPropagation(); show(h.pct); }
  });
  s.addEventListener('pointerup', (e) => { if (miniHeld && e.pointerId === miniHeld.id) end(true); });
  s.addEventListener('pointercancel', () => end(false));
  s.addEventListener('lostpointercapture', () => end(false)); // (taken away, or the strip gone from under it)
  // A tap that was no seek: what is under the line there has it (the title: open; elsewhere on the card, nothing).
  s.addEventListener('click', (e) => {
    e.stopPropagation();
    if (Date.now() - swallow < 400) return;
    const under = document.elementsFromPoint(e.clientX, e.clientY).find(el => !s.contains(el) && m.contains(el) && el !== m);
    const b = under && under.closest('[data-v]');
    if (b && m.contains(b)) b.click();
  });
  s.addEventListener('keydown', (e) => {
    const k = e.key === 'ArrowRight' ? 10 : e.key === 'ArrowLeft' ? -10 : 0, d = dur();
    if (!k || !d) return;
    e.preventDefault(); e.stopPropagation();
    player.seek(Math.max(0, Math.min(d - 1, player.currentTime + k)));
  });
}
function renderVmini() {
  const m = $('mini'), paused = player.state === 'paused';
  m.classList.add('vmini');
  const txt = `<span class="mini-txt"><b>${esc(current.title || '')}</b><span>${esc(current.subtitle || '')}</span></span>`;
  // Back 10 and on 30, as in the viewer (the same pictures): the way past an advert without opening it. Not for a live channel.
  const skip = (v, id, label) => current.live && !liveBack() ? '' : `<button type="button" class="skip" data-v="${v}" aria-label="${label}">${$(id).innerHTML}</button>`;
  const ctl = `<div class="mini-ctl">${skip('rew', 'p-rew', 'Back 10 seconds')}<button type="button" data-v="toggle" aria-label="${paused ? 'Play' : 'Pause'}">${paused ? V_PLAY : V_PAUSE}</button>${skip('fwd', 'p-fwd', 'Forward 30 seconds')}<button type="button" data-v="stop" aria-label="Stop">${V_STOP}</button></div>`;
  const back = `aria-label="Back to ${esc(current.title || 'the episode')}"`;
  // The line along the bottom: for a film, also where you move through it (pressed and dragged, as the music player's: wireMiniSeek below). A channel's and a multi-view's only shows.
  const bar = current.live || current.sk === 'multi' ? '<div class="mini-bar"><i id="mini-prog"></i></div>'
    : '<div class="mini-seek" role="slider" tabindex="0" aria-label="Position" aria-valuemin="0"><div class="mini-bar"><i id="mini-prog"><b class="mini-knob"></b></i></div></div>';
  // With the picture: a small player of its own in the corner (the picture on top, big enough to
  // watch). With the sound alone: the ordinary bar, with the cover.
  m.classList.toggle('pip', !current.audioOnly);
  pipCorner(current.audioOnly ? '' : adding() ? 'br' : pref.get('pipCorner', 'br')); // (adding tiles to a multi-view: its bar is at the bottom left, public/mvadd.js)
  m.style.width = current.audioOnly ? '' : `${pipWidth(pref.get('pipWidth', 460))}px`;
  m.innerHTML = current.audioOnly
    ? `<button class="mini-open" type="button" data-v="open" ${back}>${current.thumb ? `<img src="${sized(current.thumb, 112, 112)}" alt="">` : '<span class="mini-noart"></span>'}${txt}</button>${ctl}${bar}`
    : `<button class="pip-open" type="button" data-v="open" ${back}><canvas class="mini-pip" id="mini-pip" width="640" height="360"></canvas></button>
      <div class="pip-row"><button class="mini-open" type="button" data-v="open" tabindex="-1" aria-hidden="true">${txt}</button>${ctl}</div>${bar}
      <div class="pip-size" role="separator" aria-label="Drag to resize"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M 26.9 29.4 A 18 18 0 0 1 10.6 13.1"></path></svg></div>`;
  m.hidden = false;
  wireMiniSeek(m);
  player.mirror = $('mini-pip') || null;
  if (player.mirror) { try { player.mirror.getContext('2d').drawImage($('screen'), 0, 0, player.mirror.width, player.mirror.height); } catch {} } // (the picture at once, not black until the next frame)
  renderTime();
}
// Into the small player, from the button or a swipe: the card appears where the picture
// was (`from`, a rectangle on screen) and glides to its corner, in one movement. The viewer
// is put away here and now, not when the page behind has finished changing.
function goPip(from) {
  if (!current || !player) return;
  current.pipWanted = true;
  if (!minimizePlayer()) return;
  const m = $('mini');
  if (from && m.classList.contains('pip')) {
    const to = m.getBoundingClientRect(), k = Math.max(0.2, from.width / to.width);
    m.classList.remove('settling');
    m.style.transform = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${k})`;
    m.getBoundingClientRect(); // (so the glide starts from there)
    m.classList.add('settling');
    m.style.transform = '';
    // The page behind is drawn again only once the glide is over: doing it at the same moment
    // held the glide up by a fifth of a second.
    setTimeout(() => { m.classList.remove('settling'); leavePlayer(); }, 320);
    return;
  }
  leavePlayer();
}
/** Leaving the viewer: true when what was playing carries on in the mini bar (so it must not be closed). */
export function minimizePlayer() {
  if (!keeps()) return false;
  if (current.mini) return true;
  current.mini = true;
  closeMenu(); hideNextCard();
  $('player').hidden = true; $('tapgate').hidden = true;
  renderVmini();
  publishState();
  return true;
}
function restorePlayer() {
  endMiniSeek(); // (a press on its line under way goes with it: the film's time isn't held still)
  current.mini = false; current.pipWanted = false;
  player.mirror = null;
  const m = $('mini'); m.classList.remove('vmini', 'pip'); pipCorner(''); m.hidden = true; m.innerHTML = '';
  $('player').hidden = false;
  renderPlayState(); renderTime(); renderLabels(); renderPic();
  if (current.sk === 'multi') multiShown(); // (its tiles' controls are laid out over the picture again)
}
// Picture or sound alone, for a Spotify episode: the same stream either way (no gap); with the
// picture off the server sends a blank one, which costs about a sixth of the data.
function renderPic() {
  const b = $('p-pic'), on = !!current && current.sk === 'spotify';
  b.hidden = !on;
  if (!on) { $('p-poster').hidden = true; return; }
  b.textContent = current.audioOnly ? 'Video' : 'Audio only';
  b.setAttribute('aria-pressed', String(!!current.audioOnly));
  const poster = $('p-poster');
  poster.hidden = !current.audioOnly;
  if (current.audioOnly && current.thumb && poster.dataset.of !== current.thumb) { poster.dataset.of = current.thumb; poster.src = sized(current.thumb, 720, 720); }
}
function togglePic() {
  if (!current || current.sk !== 'spotify') return;
  current.audioOnly = !current.audioOnly;
  renderPic();
  api('/api/spotify/picture', { body: { on: !current.audioOnly } }).catch(() => {});
}

// How this playback went, told to the server for the owner's admin page (Sessions: lib/sessions.js): the counts, what
// it was, and what happened along it. Sent each minute while it goes on (`done` false) and once more as it closes, so a
// playback cut off by the screen closing is still kept up to its last minute.
const sessionId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), x => x.toString(36)).join('').slice(0, 16);
// Something happened along this playback: [seconds from its start, what, value]. 'p' playing, 's' ran dry, 'z' paused,
// 'l' the picture's height asked for, 'e' stopped by an error, 'x' played to its end. The height it began at goes in before
// the first picture. The server keeps 200: the last place says 'c', the list was full (lib/sessions.js draws the rest as not recorded).
function mark(what, v) {
  const s = player && player.stats, tl = current && current.tl;
  if (!what || !s || !tl) return;
  const t = Math.max(0, Math.round((Date.now() - (s.since || Date.now())) / 1000));
  if (tl.length >= 198) { if (tl[tl.length - 1][1] !== 'c') tl.push([t, 'c']); return; }
  if (what === 'p' && !tl.some(e => e[1] === 'l') && current.level) tl.push([t, 'l', current.level]);
  if (what !== 'l' && tl.length && tl[tl.length - 1][1] === what) return;
  tl.push(v === undefined ? [t, what] : [t, what, v]);
}
setInterval(() => { if (player && current) { reportHealth(false); maybeRaise().catch(() => {}); } }, 60000);
function reportHealth(done = true) {
  const s = player && player.stats;
  if (!s || !current || !(s.drawn > 0)) return;
  const secs = Math.round((Date.now() - (s.since || Date.now())) / 1000);
  if (secs < 20) return; // (too short to say anything)
  api('/api/health', { body: { kind: (sources().find(x => x.id === current.sk) || {}).kind || current.sk, live: !!current.live, size: s.size, screen: `${innerWidth}×${innerHeight} at ${Math.round(devicePixelRatio * 100) / 100}x`, mode: s.mode, codec: s.codec,
    drawn: s.drawn, dropped: s.dropped, stalls: s.stalls, reconnects: s.reconnects, secs, over: s.over, turns: s.turns, playMs: Math.round(s.playMs), fps: s.fps, step: s.step, unseen: s.unseen, // (what the screen could draw: player.js stats)
    gaps: s.gaps, gapMax: s.gapMax, leadMin: s.leadMin, long: s.long, longMax: s.longMax, hitch: s.hitch, speed: pageSpeed().ms, cores: pageSpeed().cores, // (how the sound kept up, and what class of device: player.js)
    sid: current.sid, done, title: current.title || '', sub: current.about ?? current.subtitle ?? '', tl: current.tl, build: myBuild() } }).catch(() => {});
}
export function closePlayer(silent, nextSk = '') {
  if (scrub != null) { scrub = null; scrubOver = true; seeking = false; $('p-bubble').hidden = true; }
  endMiniSeek(); // (held on the small player's line as it went: the next film's time and bar aren't held still)
  const m = $('mini');
  if (m.classList.contains('vmini')) { m.classList.remove('vmini', 'pip'); pipCorner(''); m.hidden = true; m.innerHTML = ''; }
  $('p-pic').hidden = true; $('p-poster').hidden = true;
  $('player').classList.remove('multi');
  if (current && current.sk === 'multi') { if (current.keep) leftMulti(); else endMulti(current.id); } // (the view ends with its player: its tiles stop on the server. Not the same view opened again)
  if (!silent) dropList(); // (closed by the person: the playlist it was in ends with it)
  if (!silent && current) playerClosed(); // (what played closed by the person: adding tiles to a multi-view ends too, public/mvadd.js)
  if (player) {
    if (current && current.sk === 'ytv' && nextSk !== 'ytv' && nextSk !== 'multi') api('/api/ytv/leave', { body: {} }).catch(() => {}); // (the channel stops on the server: it would hold one of the membership's streams. Not when another channel has just been opened in its place)
    if (!silent) report('stopped');
    reportHealth();
    player.destroy();
    player = null;
  }
  current = null;
  keepMedia('video', false);
  hideNextCard();
  $('p-skip').hidden = true;
  $('p-seek').classList.remove('prog'); pgShown = null; progAsked = 0; $('p-seek').disabled = false;
  $('p-now').textContent = ''; $('p-later').hidden = true;
  $('p-golive').textContent = 'LIVE'; $('p-golive').classList.remove('behind');
  ring = null;
  captions.clear();
  closeMenu();
  $('p-eps').hidden = true; $('p-eps').innerHTML = '';
  renderNext();
  $('player').hidden = true;
  $('tapgate').hidden = true;
  publishState();
}

// The vehicle's card and the wheel, this video's again after a game had them (gamesound.js).
let wheel = null;
export function videoCard() { if (!current || !wheel) return; mediaButtons(wheel); if (current.card) cardMeta(...current.card); else clearCard(); } // (a multi-view names nothing on the card)
// (On while it plays, and while the next of a playlist or Up Next is found and loads: a game in the small window took the card
// for those seconds at each step.)
export const videoOn = () => !!current && !!player && (goingOn || ['playing', 'buffering', 'idle'].includes(player.state));
// A controller's right stick over a video (nav.js): the volume by so many points, and through the video by so much of it. The
// bar moves with it and shows the time; the video goes there once, as the stick is let go.
let nudge = null, scrub = null, scrubOver = false; // (scrubOver: the video went while the stick was held; the next one isn't moved by it)
export function nudgeVolume(d) { if (nudge && current && current.sk !== 'multi') nudge(d); }
export function scrubBy(part) {
  const s = $('p-seek');
  if (scrubOver || !current || current.sk === 'multi' || !player || s.disabled || $('player').classList.contains('nf-ad') || !(player.duration || liveBack())) return;
  if (scrub == null) scrub = Number(s.value) / 1000;
  scrub = Math.max(0, Math.min(1, scrub + part));
  s.value = String(Math.round(scrub * 1000)); s.dispatchEvent(new Event('input'));
}
export function scrubEnd() { scrubOver = false; if (scrub == null) return; scrub = null; if (player && current) $('p-seek').dispatchEvent(new Event('change')); }
export function wirePlayer() {
  const p = () => player;
  $('p-play').onclick = (e) => { e.stopPropagation(); unlockAudio(); if (!p()) return; const first = p().state === 'ended' && listAgain(); if (first) return openListed(first); p().state === 'playing' ? p().pause() : p().play(); };
  // Skips add up (util.js): tap +30 three times, one jump of +90 s.
  const skip = skipTally((d) => { if (p()) p().seek(p().currentTime + d); });
  $('p-rew').onclick = (e) => { e.stopPropagation(); if (p()) { skip(e.currentTarget, -10); showControls(); } };
  $('p-fwd').onclick = (e) => { e.stopPropagation(); if (p()) { skip(e.currentTarget, 30); showControls(); } };
  // X stops what's playing and goes Home (not Back).
  $('p-back').onclick = (e) => { e.stopPropagation(); leavePlayer(); };
  $('p-pic').onclick = (e) => { e.stopPropagation(); togglePic(); };
  $('p-golive').onclick = (e) => { e.stopPropagation(); if (player && liveBack()) player.seekBehind(0); };
  // Picture in picture: the video carries on in a small player while the rest of TesFlix is used.
  $('p-pip').onclick = (e) => { e.stopPropagation(); goPip($('player').getBoundingClientRect()); };
  // Repeat: the playlist starts again after its last video.
  $('p-rep').onclick = (e) => { e.stopPropagation(); setListRepeat(!listRepeat()); renderNext(); publishState(); showControls(); };
  // Multi-view: what plays goes small, and Play anywhere adds a tile to it (public/mvadd.js).
  $('p-mv').onclick = (e) => { e.stopPropagation(); startAdding(); };
  // Scores: the strip under the picture shows or goes (public/scores.js).
  $('p-sc').onclick = (e) => { e.stopPropagation(); toggleScores(); showControls(); };
  // Screens are following this one: their menu (each one's level, and Stop: on its own until this title ends).
  $('p-rear').onclick = (e) => { e.stopPropagation(); if (!$('p-menu').hidden && $('p-menu').dataset.kind === 'rear') closeMenu(); else openMenu('rear'); };
  // The mini bar, while it holds an episode's video.
  $('mini').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b || !current || !current.mini || !player || Date.now() - pipDragged < 400) return;
    if (b.dataset.v === 'open') { if (!addingDone()) goTo(current.sk === 'multi' ? `#/multi/${enc(current.id)}` : `#/play/${current.sk}/${enc(current.id)}`); } // (adding tiles: as Done, public/mvadd.js)
    else if (b.dataset.v === 'toggle') { unlockAudio(); if (current.sk === 'multi') multiCommand({ type: 'toggle' }); else player.state === 'paused' ? player.play() : player.pause(); }
    else if (b.dataset.v === 'rew') skip(b, -10);
    else if (b.dataset.v === 'fwd') skip(b, 30);
    else if (b.dataset.v === 'stop') closePlayer();
  });
  wirePip();
  // A swipe down on the picture puts the video into the small player (as the button does).
  // Not from a button, the seek bar, the brightness strip or a menu, which have drags of their own.
  let sw = null, swiped = 0;
  const pl = $('player');
  pl.addEventListener('pointerdown', (e) => {
    sw = null;
    if (!current || !player || current.mini || !e.isPrimary) return;
    if (e.target.closest('button, input, a, .menu, .vbright, .seek-wrap, .p-tools, .transport, .perror, .p-upnext, .sc-strip')) return;
    if (onPhone() && e.target.closest('.p-under')) return; // (an upright phone's controls and episodes scroll under the picture: a drag there is theirs)
    sw = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, dy: 0 };
  });
  window.addEventListener('pointermove', (e) => {
    if (!sw || e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (!sw.on) { if (dy < 14 || Math.abs(dx) > dy) { if (Math.abs(dx) > 30 || dy < -20) sw = null; return; } sw.on = true; pl.classList.add('swiping'); }
    sw.dy = Math.max(0, dy);
    // The picture follows the finger down and shrinks towards the corner it is going to.
    const k = Math.min(1, sw.dy / (innerHeight * 0.6));
    pl.style.transform = `translateY(${sw.dy * 0.6}px) scale(${1 - k * 0.35})`;
    pl.style.opacity = String(1 - k * 0.4);
  });
  const swEnd = (e) => {
    const s = sw;
    if (!s || (e && e.pointerId !== s.id)) return;
    sw = null;
    if (!s.on) return;
    swiped = Date.now();
    const go = e.type === 'pointerup' && s.dy > Math.min(140, innerHeight * 0.16) && current && player;
    const from = go ? pl.getBoundingClientRect() : null; // (where the picture is now, pulled down and shrunk)
    if (go) goPip(from); // the viewer is put away as it is; the card carries on from there
    pl.classList.remove('swiping');
    pl.style.transform = ''; pl.style.opacity = '';
  };
  window.addEventListener('pointerup', swEnd);
  window.addEventListener('pointercancel', swEnd);
  pl.addEventListener('click', (e) => { if (Date.now() - swiped < 400) { e.stopPropagation(); e.preventDefault(); } }, true); // (the tap that ends a swipe isn't a tap on the picture)
  // Music starting takes the mini bar over.
  music.beforePlay = () => { if (current && current.mini) closePlayer(); musicStarts(); };
  $('p-stats-btn').onclick = (e) => { e.stopPropagation(); $('p-stats').hidden = !$('p-stats').hidden; renderTime(); };
  try { localStorage.removeItem('tesflix.mixdown'); } catch {} // (a choice kept on this screen on 2026-12-15 only, read no longer)
  const toggleMenu = (kind) => (e) => {
    e.stopPropagation();
    if (!current) return;
    if (!$('p-menu').hidden && $('p-menu').dataset.kind === kind) closeMenu(); else openMenu(kind);
  };
  $('p-q').onclick = toggleMenu('q');
  $('p-speed').onclick = toggleMenu('sp');
  $('p-cc').onclick = toggleMenu('cc');
  $('p-fav').onclick = (e) => { e.stopPropagation(); if (current) setFav(!current.fav); };
  $('p-fs').onclick = (e) => { e.stopPropagation(); goFullscreen(); };
  $('fs-btn').onclick = () => goFullscreen();
  renderFs();
  $('p-next').onclick = (e) => { e.stopPropagation(); playNext(false); };
  wirePhoneButton(); // (press: pair a phone; hold: disconnect them all. public/phones.js)
  $('tapgate').onclick = () => { unlockAudio(); $('tapgate').hidden = true; if (player && player.state === 'paused' && player.wantPlay !== false) player.play(); };
  $('p-menu').onclick = (e) => {
    e.stopPropagation();
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.pf !== undefined) { pointFollower(b.dataset.pf, b.dataset.pw, b.querySelector('.flw-i')); return; } // (the menu stays open)
    if (!current || !player) return;
    if (b.dataset.level) { // (a row's level: its following screen's, and its watch-along device's too, when it is both)
      const l = b.dataset.level, f = following.find(x => x.id === b.dataset.fid), w = watchers.find(x => x.id === b.dataset.wid);
      if (f) { f.level = l; setFollowerLevel(f.id, l).catch(err => toast(err.message)); }
      if (w) { w.level = l; setWatcherLevel(w.id, l).catch(err => toast(err.message)); }
      levelSaid(b.dataset.row, l); // (its line under it: what that level allows)
      drawRear(); openMenu('rear'); return;
    }
    if (b.dataset.wremove) { removeWatcher(b.dataset.wremove); closeMenu(); return; }
    if (b.dataset.rstop) { api('/api/car/followers/stop', { body: { car: carId, id: b.dataset.rstop } }).catch(() => {}); closeMenu(); return; }
    if (b.dataset.speed !== undefined) setSpeed(b.dataset.speed);
    else if (b.dataset.q !== undefined) setQuality(b.dataset.q);
    else if (b.dataset.audio !== undefined) setAudio(Number(b.dataset.audio));
    else if (b.dataset.sub !== undefined) setSub(b.dataset.sub === '' ? null : b.dataset.sub);
    else if (b.dataset.ssub !== undefined) chooseSvcCc('subs', b.dataset.ssub);
    else if (b.dataset.saud !== undefined) chooseSvcCc('audio', b.dataset.saud);
    closeMenu();
    showControls();
    renderTime();
  };
  // An upright phone's menus are a sheet from the foot of the screen (style.css): a drag down from its handle closes it.
  let mDrag = null;
  const pm = $('p-menu');
  pm.addEventListener('pointerdown', (e) => { if (onPhone() && e.target.closest('.m-grab')) { mDrag = e.clientY; try { pm.setPointerCapture(e.pointerId); } catch {} } });
  pm.addEventListener('pointermove', (e) => { if (mDrag != null) pm.style.transform = `translateY(${Math.max(0, e.clientY - mDrag)}px)`; });
  const mEnd = (e) => { if (mDrag == null) return; const d = e.clientY - mDrag; mDrag = null; pm.style.transform = ''; if (d > 80) closeMenu(); };
  pm.addEventListener('pointerup', mEnd); pm.addEventListener('pointercancel', mEnd);

  // A following screen's own volume (a Tesla rear screen's volume buttons also change the main screen's): the same kind of slider, on the left.
  // On the main screen the same slider boosts the sound above the vehicle's volume.
  const vv = $('p-vol');
  vv.hidden = false;
  {
    const [hi, set, step] = isRear ? [100, setVol, 5] : [LIFT_TOP, setLift, 10];
    const toVal = isRear ? (at) => at * 100 : liftOf;
    vv.classList.toggle('boost', !isRear);
    vv.setAttribute('aria-valuemax', String(hi));
    if (!isRear) vv.setAttribute('aria-label', 'Volume, with a boost above normal');
    // (The one level kept for everything before 2026-12-15 goes, not carried over: each source starts at 100 %.)
    if (!isRear) { try { localStorage.removeItem('tesflix.boost'); } catch {} }
    set(isRear ? pref.get('rearVolume', 100) : 100, false);
    if (!isRear) liftFollow(true);
    const volY = (e) => { const r = vv.getBoundingClientRect(); return toVal(1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))); };
    // The main screen's: a tap on the speaker at its foot mutes, and another brings back the level it had (a ghost of the fill
    // shows where); a tap elsewhere sets that level. Nothing changes as it is pressed: a move of 6 px makes it a drag, from
    // anywhere (the speaker too), a lift in place a tap. Taken down to muted, the level brought back is the one from before,
    // not the last on the way down. (A following screen's sets the level as it is pressed, as before.)
    let vdrag = null, back = 100, was0 = null; // (was0: the level a controller's stick is moving, in parts of a point)
    const now = () => Number(vv.getAttribute('aria-valuenow')) || 0;
    const onIcon = (e) => e.clientY > vv.querySelector(':scope > .sun').getBoundingClientRect().top - 12;
    const lift = (pct) => {
      const was = now();
      if (was && !liftLevel(pct)) { back = (vdrag && vdrag.from) || was; $('p-vol-back').style.height = `${liftAt(back) * 100}%`; }
      setLift(pct, true);
    };
    const put = isRear ? (v) => setVol(v, true) : lift;
    const mute = () => lift(now() ? 0 : back);
    vv.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      vdrag = { y: e.clientY, from: now(), moved: isRear, icon: !isRear && onIcon(e) };
      try { vv.setPointerCapture(e.pointerId); } catch {}
      if (isRear) { vv.classList.add('drag'); put(volY(e)); }
      showControls(true);
    });
    vv.addEventListener('pointermove', (e) => {
      if (!vdrag) return;
      if (!vdrag.moved) { if (Math.abs(e.clientY - vdrag.y) < 6) return; vdrag.moved = true; vv.classList.add('drag'); }
      put(volY(e));
    });
    const vend = (e) => {
      const d = vdrag;
      if (!d) return;
      vdrag = null; vv.classList.remove('drag');
      if (!d.moved && e.type === 'pointerup') { if (d.icon) mute(); else put(volY(e)); }
      showControls();
    };
    vv.addEventListener('pointerup', vend); vv.addEventListener('pointercancel', vend);
    vv.addEventListener('click', (e) => e.stopPropagation());
    vv.addEventListener('keydown', (e) => {
      const cur = now();
      if (!isRear && (e.key === 'm' || e.key === 'M' || e.key === ' ')) { mute(); e.preventDefault(); }
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { put(cur + step); e.preventDefault(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { put(cur - step); e.preventDefault(); }
    });
    nudge = (d) => { if (!vv.offsetWidth) return; was0 = was0 == null || Math.abs(was0 - now()) > 3 ? now() : was0; was0 = Math.max(0, Math.min(hi, was0 + d * (hi > 100 ? 1.5 : 1))); if (Math.round(was0) !== now()) put(Math.round(was0)); showControls(); };
    // (A phone has no slider: style.css. The kept level comes back as the window stops being a phone's.)
    if (!isRear) onAnyPhoneChange(() => setLift(now(), false));
  }

  // Vertical brightness slider: drag anywhere on it.
  const vb = $('p-bright');
  setBright(pref.get('brightness', 100), false);
  const fromY = (e) => { const r = vb.getBoundingClientRect(); return 15 + (1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))) * 85; };
  let dragging = false;
  vb.addEventListener('pointerdown', (e) => { e.stopPropagation(); dragging = true; try { vb.setPointerCapture(e.pointerId); } catch {} setBright(fromY(e), true); showControls(true); });
  vb.addEventListener('pointermove', (e) => { if (dragging) setBright(fromY(e), true); });
  const end = () => { if (dragging) { dragging = false; showControls(); } };
  vb.addEventListener('pointerup', end); vb.addEventListener('pointercancel', end);
  vb.addEventListener('click', (e) => e.stopPropagation());
  vb.addEventListener('keydown', (e) => {
    const cur = Number(vb.getAttribute('aria-valuenow')) || 100;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { setBright(cur + 5, true); e.preventDefault(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { setBright(cur - 5, true); e.preventDefault(); }
  });

  const seek = $('p-seek');
  seek.oninput = () => {
    seeking = true; showControls(true);
    seek.style.setProperty('--pct', `${seek.value / 10}%`);
    const back = liveBack();
    if (back || (p() && p().duration)) {
      const at = back ? barText(back, seek.value) : fmt(seek.value / 1000 * p().duration);
      $('p-time').textContent = at;
      // The time you're dragging to, above the finger (which covers the bar).
      const b = $('p-bubble'), w = seek.clientWidth, x = 18 + (seek.value / 1000) * (w - 36);
      b.textContent = at; b.hidden = false;
      b.style.left = `${Math.max(46, Math.min(w - 46, x))}px`;
    }
  };
  const endSeek = () => { $('p-bubble').hidden = true; };
  seek.onchange = () => {
    seeking = false; endSeek();
    const back = liveBack();
    if (back) p().seekBehind(behindAt(back, seek.value));
    else if (p() && p().duration) p().seek(seek.value / 1000 * p().duration);
    showControls();
  };
  for (const ev of ['pointerup', 'pointercancel', 'blur']) seek.addEventListener(ev, endSeek);
  seek.onclick = (e) => e.stopPropagation();
  // The first tap anywhere unlocks audio for the rest of the visit.
  document.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
  $('controls').onclick = (e) => {
    if (!$('p-menu').hidden) { closeMenu(); showControls(); return; }
    if (e.target.closest('button, input, .vbright')) return;
    // A tap on the picture (not a button) toggles the controls, playing or paused.
    if ($('controls').classList.contains('hide')) showControls(); else hideControls();
  };
  $('player').onclick = (e) => { if ($('controls').classList.contains('hide')) { e.stopPropagation(); showControls(); } };
  // With a mouse (a computer's screen): moving it over the picture brings the controls back, as a tap does, and they
  // go again 3.5 s after it rests; the pointer goes with them (style.css, .osd-hidden). Only a real move counts: the
  // browser also sends one when what is under a still pointer changes.
  let mouseAt = 0;
  $('player').addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || (!e.movementX && !e.movementY) || performance.now() - mouseAt < 250) return;
    mouseAt = performance.now();
    if (!seeking) showControls();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) report(player && player.state === 'playing' ? 'paused' : 'stopped'); });
}

// Watching along from this screen (lib/watch.js): a quiet line under the player's tools, shown with its controls, with Remove.
// (Its circle holds the watch-along glyph, as the phone sheet's Watch along tile: a letter "i" there read as "iPad"'s initial
// before the name, beside the ringed initials in the tools, 2026-12-10.)
const PW_GLYPH = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="2.5" width="17" height="19" rx="2.5"></rect><path d="M10.2 9v6l5-3z" fill="currentColor"></path></svg>';
export function setWatchNotice(list) {
  const el = $('p-watch');
  if (!el) return;
  setRear({ list: following }); // (the following screens' button counts them too)
  el.hidden = !list.length;
  if (!list.length) { if ($('p-menu').dataset.kind === 'watch') closeMenu(); return; }
  el.innerHTML = `<span class="pw-i" aria-hidden="true">${PW_GLYPH}</span><span class="pw-t">${watchingLine(list)}</span><button type="button" class="toast-act" id="p-watch-x">Remove</button>`;
  $('p-watch-x').onclick = (e) => { e.stopPropagation(); if (list.length === 1) removeWatcher(list[0].id); else openMenu('watch'); };
}
// The screens following this one (public/follow.js): the player's tools show the one's name, or how many ("3 screens"),
// which opens their menu. Watch-along devices count too (they are in the same menu).
let following = [];
export function setRear(d) {
  following = (d && Array.isArray(d.list)) ? d.list : [];
  drawRear();
  document.dispatchEvent(new Event('tf-followers')); // (the info (i) button names them: public/info.js)
}
/** The screens and watch-along devices following this one, one row each (the info (i) button: public/info.js). */
export const followersNow = () => followerRows(following, watchers);
// The button: each follower's initial ringed in its level's colour (greyed while its connection is away), and how many.
const rowOff = (r) => (!r.screen || !!r.screen.off) && (!r.device || !!r.device.off);
function drawRear() {
  const b = $('p-rear'); if (!b) return;
  const rows = followerRows(following, watchers);
  b.hidden = !rows.length;
  const html = `<span class="flw">${rows.slice(0, 4).map(r => ringedInitial(r.name, rowLevel(r), rowOff(r))).join('')}</span>${rows.length > 1 ? `<span class="rear-l">${rows.length}</span>` : ''}`;
  if (b.innerHTML !== html) b.innerHTML = html;
  b.setAttribute('aria-label', `Following: ${rows.map(r => r.name).join(', ')}`);
  if (!$('p-menu').hidden && $('p-menu').dataset.kind === 'rear') { if (rows.length) openMenu('rear'); else closeMenu(); }
}
// A follower chose what plays (at "choose": a following screen, or a device by code from its Browse): as it starts, the main
// screen says so, with Undo back to what was playing, at its place. Undo only where reopening a title by its id resumes it
// there: a film or episode the server streams (Plex, Jellyfin, YouTube, Stremio, an IPTV film, a past Twitch broadcast). Not a
// live channel (no place to go back to), nor a service played in its hidden Chrome (Netflix, Prime Video, Apple TV, YouTube
// TV, Disney+, HBO Max, Paramount+, Hulu, a Spotify episode: each opens where the service itself has it, and taking it back
// may ask about another screen), nor the test stream: there "… chose …" alone.
let chosen = null, picked = null;
const canUndo = (c) => !!c && !c.live && !c.relay && !isOne(c.sk) && c.sk !== 'test';
export function chosenBy(by) {
  chosen = { by: String(by || 'A screen'), at: Date.now(), prev: current && player && canUndo(current) ? { sk: current.sk, id: current.id, t: player.currentTime } : null };
  if (picked && Date.now() - picked.at < 5e3) { const t = picked.title; picked = null; sayChosen(t); } // (songs already started: public/phones.js)
}
/** Songs a follower picked have started (public/phones.js): "iPad chose …" too (who chose may be heard a moment after). */
export function musicChosen(title) { if (chosen) sayChosen(title || 'something'); else picked = { title: title || 'something', at: Date.now() }; }
function sayChosen(title) {
  const c = chosen; chosen = null;
  if (!c || Date.now() - c.at > 20e3) return;
  const prev = c.prev;
  toast(`${c.by} chose ${title}`, prev ? { label: 'Undo', run: () => { try { sessionStorage.setItem('tc-resume', JSON.stringify({ sk: prev.sk, id: prev.id, t: prev.t, at: Date.now() })); } catch {} goTo(`#/play/${prev.sk}/${enc(prev.id)}`); } } : undefined);
}
