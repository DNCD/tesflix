// A tile of a multi-view from a service played in a hidden Chrome (Netflix, Prime Video, Apple TV, YouTube TV, Disney+,
// HBO Max, Paramount+, Hulu, Crunchyroll: lib/multiview/services.js), or a stand-in the tests put in a service's place.
//
// Each of a person's services has a Chrome of its own with its own pretend screen and sound card (lib/browser.js), so a
// tile records them just as a film of that service is recorded for a screen (lib/netflix.js streamFilm), only into the two
// raw outputs every feed gives (lib/ffmpeg-args.js screenArgs); FfmpegFeed's queue, cushion and owed sound do the rest.
// Tiles of two services are two Chromes, two screens, two sound cards, each heard in its own recording only (measured:
// NOTES.md). Two of one service can't be (one tab, one player): the second is refused (lib/multiview.js).
//
// It starts, as the person who owns the view (lib/who.js): the service claimed for the view's screen as a tile's (lib/
// players.js), the title opened by the service's own open() (which waits for its picture), held by its hold() (what the
// service's own recording does first: any recording before it ended, the picture edge to edge and kept so, played), then
// recorded. Where it is comes from the service's player, looked at every 2 s: its own clock, its length, its title, a
// refusal in its own words, its end (a series going on to its next episode plays on, named afresh). Paused, it records on:
// the paused picture is the tile's. Moved, played and brought back to live by the service's own player. Its cell changing
// size starts only its ffmpeg again, at the new size: the window and the pretend screen stay as they are.
//
// It ends four ways. Taken away (stop): the recording ends, the page is put back, the service's own leave (Crunchyroll's
// player lets go of its stream only as a person leaving does), then the claim is let go: in a lane of the person's and the
// service's own, so a tile or a film of the same service started straight after begins only once that is done (settled).
// Taken by another screen ("Play here" there), or its Chrome let go: that tile alone ends, saying so ("Netflix moved to
// iPad"), and nothing of the service's is touched after (it is the other screen's now). Its player closed by itself: it
// has ended. A refusal or a fault: in error, in its words. Play on one that ended or failed starts it again.
import { FfmpegFeed, FPS } from './feed.js';
import { screenArgs } from '../ffmpeg-args.js';
import { soundEnv } from '../browser.js';
import * as players from '../players.js';
import * as remote from '../remote.js';
import * as who from '../who.js';

const LOOK_MS = 2000;    // where the service's player is, asked this often
const KEEP = 12;         // pictures waiting at most (0.4 s): a screen can't be held back, only shown late
const LAG = 3;           // pictures between the page and the sheet besides those waiting (the capture, ffmpeg)
const DRIFT_S = 0.6;     // a film this far from where its anchor says: a new anchor (its player is read, not counted)
const GONE_LOOKS = 3;    // no picture this many looks running: its film has ended (a live channel: it stopped)
const SETTLE_MS = 10e3;  // a film of the same service waits this long at most for a tile's leaving

const refusal = (message, status = 409, code = 'MULTI_TILE') => Object.assign(new Error(message), { status, code });

// One lane a person and service: what tiles do with it (starting, leaving), one thing at a time, in order.
const lanes = new Map(), leaving = new Map();
function inLane(key, fn) {
  const p = (lanes.get(key) || Promise.resolve()).then(fn);
  const tail = p.then(() => {}, () => {});
  lanes.set(key, tail);
  tail.then(() => { if (lanes.get(key) === tail) lanes.delete(key); });
  return p;
}
/** A tile of person `uid`'s `sk` still leaving it (its page being put back, its stream let go): a promise that settles when
 *  it has (SETTLE_MS at most), or null. A film of that service started meanwhile waits for it (server.js). */
export function settled(uid, sk) {
  const p = leaving.get(`${uid}|${sk}`);
  return p ? Promise.race([p, new Promise(r => { const t = setTimeout(r, SETTLE_MS); t.unref?.(); })]) : null;
}

export class ScreenFeed extends FfmpegFeed {
  /** `svc`: the service (lib/multiview/services.js); `id`: its title; `want`: the second a film starts at (none: where the
   *  service has it); `ctx`: the person (lib/who.js); `car`: the view's screen. Emits 'info' ({title, art, live, duration})
   *  as it learns them, besides a feed's own. */
  constructor({ ffmpeg = 'ffmpeg', svc, id, want, ctx, car }) {
    super({ ffmpeg, argsFor: () => [], sound: true, live: false, duration: 0, keep: KEEP });
    this.argsFor = (o) => this._args(o);
    this.svc = svc; this.item = String(id); this.ref = null;
    this.want = want === undefined || want === null || want === '' ? NaN : Number(want);
    this.ctx = ctx || who.OWNER; this.car = String(car || ''); this.key = `${this.ctx.uid}|${svc.sk}`;
    this.grip = null; this.halted = false; this.claimed = false; this.title = ''; this.art = ''; this.taken = '';
    this.look = null; this.noPic = 0; this.acts = Promise.resolve(); this.begun = null; this.done = null;
    this.rival = () => false; // (lib/multiview.js: another tile of its view has this service)
  }
  get name() { return this.svc.name; }
  get position() { return this.live ? super.position : this.pos; }
  /** Does it hold its service (claimed for its screen, not ended by a fault, its end or another screen)? */
  holds() { return this.claimed && !this.halted && !this.stopped; }
  _as(fn) { return who.run(this.ctx, fn); }

  start({ w, h } = {}) {
    if (this.stopped) return;
    this.info = { ...this.info, w, h };
    this.begun = inLane(this.key, () => this._as(() => this._open())).catch((err) => this._failed(err));
  }
  async _open() {
    if (this.stopped || this.halted) return;
    if (this.rival()) throw refusal(`${this.name} can be in one tile at a time.`);
    players.claim(this.ctx, this.car, this.svc.sk, { multi: true });
    this.claimed = true;
    this.ref = await this.svc.open(this.item);
    if (this.stopped || this.halted) return;
    const g = await this.svc.hold(this.ref, { at: this.want, lost: (why) => this._lost(why) });
    if (this.halted) { try { await g.release({ quiet: true }); } catch {} return; } // (taken meanwhile: it isn't ours to put back)
    this.grip = g;
    if (this.stopped) return; // (stop's leaving, next in the lane, puts it back)
    const d = await Promise.resolve(this.svc.describe ? this.svc.describe(this.ref) : null).catch(() => null) || {};
    this.title = g.title || d.title || ''; this.art = g.art || d.art || '';
    this.live = !!g.live; this.duration = this.live ? 0 : Number(g.at && g.at.dur) || 0;
    this.look = { t: Number(g.at && g.at.t) || 0, tick: null, playing: true };
    this.env = { ...soundEnv(), DISPLAY: g.display };
    this.noPic = 0;
    this._told();
    if (this.title) { try { players.claim(this.ctx, this.car, this.svc.sk, { multi: true, title: this.title }); } catch {} } // (named, for another screen's question)
    super.start({ w: this.info.w, h: this.info.h, at: 0 });
    clearInterval(this.looking);
    this.looking = setInterval(() => this._look(), LOOK_MS);
    this.looking.unref?.();
  }
  _args({ w, h }) {
    const g = this.grip;
    if (!g) throw new Error('Nothing held to record');
    return screenArgs({ display: g.display, sink: g.sink, w, h, wall0: Date.now() / 1000, size: g.size });
  }
  _told() { this.emit('info', { title: this.title, art: this.art, live: this.live, duration: this.duration }); }

  // A screen has no end of its own: ffmpeg stopping is a fault, tried again (FfmpegFeed's tries), then said.
  _ended(p, code) { return super._ended(p, code === 0 ? 1 : code); }
  _retry() {
    if (this.halted || this.stopped) return;
    if (this.left <= 0) { console.warn(`${this.name} tile: its recording stopped (${String(this.why || '').trim().split('\n').pop().slice(0, 200)})`); return this._halt('error', `${this.name} stopped.`); }
    super._retry();
  }

  // ---- Where it is ----
  async _look() {
    const g = this.grip;
    if (this.stopped || this.halted || !g || this.peeking) return;
    this.peeking = true;
    try {
      const s = await this._as(() => g.where());
      if (g !== this.grip || this.stopped || this.halted || !s) return;
      if (s.refused) return this._halt('error', String(s.refused).slice(0, 300)); // (its player's own notice: a stream limit)
      if (!s.has) {
        if (++this.noPic >= GONE_LOOKS) { if (this.live) return this._halt('error', `${this.name} stopped.`); return this._atEnd(); }
        return;
      }
      this.noPic = 0;
      const t = Number(s.t) || 0, dur = Number(s.dur) > 0 ? Number(s.dur) : 0, title = String(s.title || '').trim();
      let changed = false;
      if (title && title !== this.name && title !== this.title) { this.title = title; changed = true; } // (its next episode)
      if (!this.live && dur && Math.abs(dur - this.duration) > 2) { this.duration = dur; changed = true; }
      if (changed) this._told();
      if (this.live) return;
      if (dur > 0 && t >= dur - 2 && !s.playing) return this._atEnd(dur);
      if (this.status === 'ended' && s.playing) this._status('playing'); // (gone on by itself: its next episode)
      // (Where its player is now reaches the sheet a little later: the pictures waiting, the capture.)
      this.look = { t, tick: this.shownTick == null ? null : this.shownTick + this.queue.length + LAG, playing: !!s.playing && !s.ad && this.status !== 'paused' && this.status !== 'ended' };
    } catch (err) { console.warn(`${this.name} tile: its player didn’t say where it is (${err.message})`); }
    finally { this.peeking = false; }
  }
  // A film at its end: held there, its picture the last one, until it goes on by itself or is played again.
  _atEnd(dur = this.duration) {
    if (this.status === 'ended') return;
    this._place(false, dur || this.pos);
    this._status('ended');
  }
  // Where the film is from now on, at once (`t`, its second; the anchor said now, not at the next look).
  _place(playing, t = this.pos) {
    if (this.live) return;
    this.look = { t, tick: this.shownTick, playing };
    this.pos = t;
    if (this.shownTick != null) this._anchor({ tick: this.shownTick, t, playing });
  }
  // A film's second is its player's, run on from the last look at the sheet's pace while it plays; a live channel's, the
  // sheet's (FfmpegFeed's own).
  _shown(tick, t) {
    if (this.live) return super._shown(tick, t);
    this.shownTick = tick;
    const L = this.look;
    if (!L) return;
    if (L.tick == null) L.tick = tick; // (where it was held is its first picture's)
    let pos = Math.max(0, L.playing ? L.t + (tick - L.tick) / FPS : L.t);
    if (this.duration) pos = Math.min(pos, this.duration);
    this.pos = pos;
    const a = this.anchor;
    if (a && a.tick != null && a.playing === L.playing && Math.abs((a.playing ? a.t + (tick - a.tick) / FPS : a.t) - pos) <= DRIFT_S) return;
    this._anchor({ tick, t: pos, playing: L.playing });
  }

  // ---- Its controls: the service's own player, the recording going on ----
  _act(fn) {
    const g = this.grip;
    this.acts = this.acts.then(() => (g === this.grip && !this.halted && !this.stopped ? this._as(() => fn(g)) : null))
      .catch((err) => console.warn(`${this.name} tile: ${err.message}`));
    return this.acts;
  }
  pause() {
    if (this.stopped) return;
    if (!this.grip || this.halted) throw refusal(this.status === 'starting' ? 'It’s still starting.' : `${this.name} isn’t playing.`);
    if (!this.svc.canPause(this.live)) throw refusal(`${this.name} can’t pause live.`, 400, 'MULTI_NO_PAUSE');
    if (this.status === 'paused') return;
    this._place(false);
    this._status('paused');
    this._act((g) => g.play(false));
  }
  resume() {
    if (this.stopped) return;
    if (this.halted) return this._again(this.status === 'ended' ? 0 : this.live ? NaN : this.pos || this.want); // (played again: started again)
    if (!this.grip) return;
    if (this.status === 'ended') { this._place(true, 0); this._status('playing'); this._act(async (g) => { await g.seek(0); await g.play(true); }); return; }
    if (this.status !== 'paused') return;
    this._place(true);
    this._status('playing');
    this._act((g) => g.play(true));
  }
  seek(t) {
    if (this.stopped || this.live || !this.grip || this.halted) return false;
    const to = Math.max(0, Math.min(Number(t) || 0, this.duration ? Math.max(0, this.duration - 1) : Infinity));
    if (this.status === 'ended') this._status('playing');
    this._place(this.status !== 'paused', to);
    this._act((g) => g.seek(to));
    return true;
  }
  toLive() {
    if (this.stopped || !this.live || !this.grip || this.halted || !this.grip.toLive) return false;
    this._act((g) => g.toLive());
    return true;
  }
  resize(w, h) {
    if (!this.grip || this.halted) { this.info = { ...this.info, w, h }; this.frameBytes = w * h * 3 / 2; this.queue = []; this.pool = []; this.part = null; return; } // (nothing recording: at its new size when it is)
    super.resize(w, h);
  }
  ready() { return !this.grip || this.halted || super.ready(); }

  // ---- Its end ----
  /** Another screen has taken its service (lib/players.js, by way of lib/multiview.js): it ends at once, saying so. */
  lostTo(say) { if (!this.stopped && !this.halted) { this.taken = say; this._lost('taken'); } }
  // The service's own word that the film was taken from it (its recording ended by another, the tab put away, its Chrome let
  // go), or that its player closed by itself ('closed').
  _lost(why) {
    if (this.stopped || this.halted) return;
    if (why === 'closed' && this.grip) return this._halt('ended');
    const h = this.taken ? null : players.holding(this.ctx.uid, this.svc.sk);
    this._halt('error', this.taken || (h && h.car !== this.car ? `${this.name} moved to ${remote.nameOf(h.car)}` : `${this.name} stopped.`), { taken: true });
  }
  _failed(err) {
    if (this.stopped || this.halted) return;
    const said = err && err.status < 500 && err.message;
    if (!said) console.warn(`${this.name} tile: it didn’t start (${(err && err.message) || err})`);
    this._halt('error', said ? err.message : `${this.name} didn’t start. Try again.`, { taken: err && err.code === 'IN_USE' });
  }
  // The recording stops for good here, the last picture held and silent, saying why; the service let go as it ends (put
  // back, left, the claim given up), in the lane. Not one another screen took (`taken`): that is the other screen's now, and
  // only the recording's own hold on it goes (at once, before that screen opens anything).
  _halt(status, say = '', { taken = false } = {}) {
    if (this.halted || this.stopped) return;
    this.halted = true; this.held = true; this.queue = [];
    clearInterval(this.looking); clearInterval(this.watch); clearTimeout(this.again);
    this._kill();
    const g = this.grip, claimed = this.claimed;
    this.grip = null; this.claimed = false;
    if (g && taken) { try { g.release({ quiet: true }); } catch {} }
    if (this.shownTick != null) this._anchor({ tick: this.shownTick, t: this.pos, playing: false });
    this._status(status, '', say);
    if (!claimed || taken) return;
    this._leaving(inLane(this.key, () => this._as(async () => {
      if (g) { try { await g.release(); } catch {} }
      try { await this.svc.leave(); } catch {}
      players.release(this.ctx, this.car, this.svc.sk);
    })).catch(() => {}));
  }
  _leaving(p) {
    this.done = p;
    leaving.set(this.key, p);
    p.then(() => { if (leaving.get(this.key) === p) leaving.delete(this.key); });
    return p;
  }
  _again(from) {
    if (this.stopped) return;
    this.halted = false; this.held = false; this.taken = ''; this.left = this.tries; this.noPic = 0; this.queue = [];
    this.want = Number.isFinite(from) ? from : NaN;
    this._status('starting');
    this.start({ w: this.info.w, h: this.info.h });
  }
  /** Taken away: everything of it ends, and the service is let go (put back, left, the claim given up) after whatever it
   *  was doing with it. Answers when that is done. */
  stop() {
    if (this.stopped) return this.done || Promise.resolve();
    super.stop();
    clearInterval(this.looking);
    const wasHalted = this.halted;
    const done = inLane(this.key, () => this._as(async () => {
      const g = this.grip; this.grip = null;
      if (wasHalted && !g) return; // (its end let it go already)
      if (g && !this.halted) { try { await g.release(); } catch {} }
      if (this.claimed) { try { await this.svc.leave(); } catch {} players.release(this.ctx, this.car, this.svc.sk); }
      this.claimed = false;
    })).catch((err) => console.warn(`${this.name} tile: its service wasn’t let go cleanly (${err.message})`));
    return this._leaving(done);
  }
}
