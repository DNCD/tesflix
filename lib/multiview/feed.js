// One tile of a multi-view: where its pictures and sound come from (lib/multiview.js, lib/multiview/compose.js).
//
// A feed hands the sheet a picture at a time, already the size of its cell, and the sound that goes with that picture.
// Raw pictures carry no times, so the two are kept together by counting: each picture taken is 1/30 s, and the 1600
// samples taken with it are the same 1/30 s. A feed that runs short gives silence and owes what it didn't give, so its
// sound never slides away from its picture.
//
// The same counting says where a tile is: the first picture of an ffmpeg started at second `at` of a film is that second,
// and each one after it 1/30 s on. A live channel's own clock means nothing to the vehicle, so its seconds are the sheet's:
// its first picture is the sheet second it is shown at, and every second it is held up (paused, run dry) leaves it that
// much further behind. Each feed says where it is by an anchor ('anchor': {tick, t, playing}: at sheet tick `tick` it
// showed its own second t), given again whenever where it is stops following from the last one: its first picture, a
// pause, a new start, a seek, a stall it came back from.
//
// Feed is what the sheet asks of any tile. FfmpegFeed reads a source through ffmpeg; ScreenFeed (lib/multiview/screen.js)
// records a hidden Chrome's screen (its pictures and sound the same two raw outputs), its pause and seek asking the
// service's own player.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

export const FPS = 30, RATE = 48000, PER_FRAME = RATE / FPS; // samples a picture (1600)
const BYTES_PER_SAMPLE = 4;     // stereo s16le
const QUEUE = 30;               // pictures held ready (1 s): a raw 960×540 one is 760 kB, so this is a feed's main cost
const CUSHION = 8;              // …and this many before it is shown at all, at the start and after it ran dry
const SOUND_KEEP_S = 5;         // sound held at most: more is let go (ffmpeg must never wait on the sound while the picture starves)
const STALL_MS = 8000;          // nothing from the source this long: ffmpeg is started again
const OPEN_MS = 20000;          // a source being found again (a Plex conversion asked for) this long: tried again
const TRIES = 3;                // …this many times, then the tile says what went wrong
const DRIFT = 1.5 / FPS;        // a tile this far from where its anchor says: a new anchor
const SKIP_MAX = 15 * FPS;      // pictures let go at most to reach the second asked for (a source that started that much early)
const DRY_TICKS = 3;            // …and one with no picture for this many ticks is said to be held there
export const LIVE_HOLD_MS = 20e3; // a live channel paused this long is let go, and played again from live
const FILM_HOLD_MS = 60e3;        // a film paused this long is let go too (its source's connection with it), and read again from where it was

/** What every feed offers. `info`: {w, h, sound}; `live`; `duration` (a film's, in seconds; 0 when unknown).
 * Emits 'status' ({status: 'starting'|'playing'|'paused'|'ended'|'error', why}) and 'anchor' ({tick, t, playing}; tick
 * null: before anything was shown). */
export class Feed extends EventEmitter {
  constructor({ live = true, duration = 0 } = {}) {
    super();
    this.status = 'starting'; this.info = { w: 0, h: 0, sound: false };
    this.live = !!live; this.duration = Number(duration) || 0;
    this.pos = 0; this.shownTick = null; this.anchor = null;
  }
  /** Where it is in its own time: the second of the picture shown (a film's; a live channel's on the sheet's clock). */
  get position() { return this.pos; }
  /** Begin, at w×h (even), from second `at` (a film). */
  start({ w, h, at = 0 } = {}) { this.info = { ...this.info, w, h }; this.pos = at; }
  /** End it for good, every process with it. */
  stop() {}
  /** Hold the picture shown, silent, until resume(). */
  pause() {}
  resume() {}
  /** A film: on from second t. */
  seek(t) { void t; }
  /** A live channel held behind: on from live again. */
  toLive() {}
  /** Its pictures w×h from now on (the sheet's cell for it changed size). */
  resize(w, h) { this.info = { ...this.info, w, h }; }
  /** A picture of its present size can be taken now, or none is coming (it failed): nothing to wait for. */
  ready() { return true; }
  /** The next picture (a Buffer of w×h yuv420p) for sheet tick `tick`, or null when none is ready: the sheet then holds the last one. */
  takeFrame(tick) { void tick; return null; }
  /** A picture taken before is shown no longer: its memory may be used again. */
  release() {}
  /** The sound that goes with the picture just taken: `n` stereo samples (s16le), or null for silence. */
  takeSound() { return null; }
  // (`say`: the feed's own words for the tile, when it has them: a service's "Netflix moved to iPad".)
  _status(status, why = '', say = '') { if (this.status === status && !why && !say) return; this.status = status; this.emit('status', { status, why, say }); }
  // Its second t shown at sheet tick `tick`: a new anchor when that isn't where the last one says it would be.
  _shown(tick, t) {
    this.pos = t; this.shownTick = tick;
    const a = this.anchor;
    if (a && a.playing && a.tick != null && Math.abs(a.t + (tick - a.tick) / FPS - t) <= DRIFT) return;
    this._anchor({ tick, t, playing: true });
  }
  // Held where it is (paused, ended).
  _held() { this._anchor({ tick: this.shownTick, t: this.pos, playing: false }); }
  _anchor(a) { this.anchor = a; this.emit('anchor', a); }
}

/** A source read by ffmpeg. `argsFor({w, h, at, was})` (`was`: what the last ffmpeg said, when it failed): its command (lib/ffmpeg-args.js feedArgs), or {args, at, close} where
 * the source is started by its own means (`at`: the second it really starts at; `close`: what to let go with this ffmpeg),
 * or a promise of either; `sound`: whether it has any; `env`: more environment for its ffmpeg. `keep`: a source that
 * makes its pictures as time passes (a screen recorded) and can't be held back: past this many waiting, the oldest is let
 * go with its sound, so it is never shown later than that (0: none is let go, ffmpeg waits instead). */
export class FfmpegFeed extends Feed {
  constructor({ ffmpeg = 'ffmpeg', argsFor, sound = true, live = true, duration = 0, env = null, stallMs = STALL_MS, tries = TRIES, keep = 0 }) {
    super({ live, duration });
    Object.assign(this, { ffmpeg, argsFor, env, stallMs, tries, keep });
    this.info.sound = !!sound;
    this.proc = null; this.stopped = false; this.left = tries; this.gen = 0; this.opening = false; this.closeOpen = null;
    this.queue = []; this.pool = []; this.part = null; this.partAt = 0;
    this.sound = []; this.soundBytes = 0; this.owed = 0; this.out = null;
    this.filling = true; this.lastIn = 0; this.why = '';
    this.at = 0; this.base = null; this.k = 0; this.made = 0; this.dry = 0; // (where this ffmpeg began, its first picture's second, pictures taken and made since)
    this.paused = false; this.held = false; this.holdOne = false; this.eof = false; this.ended = false;
    this.stats = { frames: 0, taken: 0, starts: 0, soundDropped: 0, owedMax: 0, letGo: 0 };
  }

  start({ w, h, at = 0 } = {}) {
    if (this.stopped) return;
    this.info = { ...this.info, w, h };
    this.frameBytes = w * h * 3 / 2;
    this.out = Buffer.alloc(PER_FRAME * BYTES_PER_SAMPLE); // (its own memory, aligned: the sheet reads it as 16-bit numbers)
    this.pos = this.live ? 0 : Math.max(0, Number(at) || 0);
    this._spawn(this.pos);
    clearInterval(this.watch);
    this.watch = setInterval(() => this._check(), 1000);
    this.watch.unref?.();
  }

  stop() {
    this.stopped = true;
    clearInterval(this.watch); clearTimeout(this.again); clearTimeout(this.letGo);
    this._kill();
    this.queue = []; this.pool = []; this.sound = []; this.soundBytes = 0;
  }

  // Where the next ffmpeg starts: a live channel at live; a film just after the picture shown (or where it was to begin).
  _next() { return this.live ? 0 : this.k ? this.pos + 1 / FPS : this.at; }

  pause() {
    if (this.stopped || this.paused || this.ended || this.status === 'error') return;
    this.paused = this.held = true;
    this._held();
    this._status('paused');
    this._holdTimer();
  }
  // Held a while, its ffmpeg is let go (it waits on its pipe meanwhile, and its source with it).
  _holdTimer() {
    clearTimeout(this.letGo);
    this.letGo = setTimeout(() => { if (this.paused && !this.stopped) { this.holdOne = false; this._kill(); } }, this.live ? LIVE_HOLD_MS : FILM_HOLD_MS);
    this.letGo.unref?.();
  }

  resume() {
    if (this.stopped) return;
    if (this.status === 'error') { this.left = this.tries; this.paused = this.held = false; this._status('starting'); this._spawn(this._next()); return; } // (played again: tried again)
    if (this.ended) { this.ended = this.held = this.paused = false; this._status('playing'); this._spawn(0); return; } // (a film at its end: from the start)
    if (!this.paused) return;
    clearTimeout(this.letGo);
    this.paused = this.held = this.holdOne = false;
    if (!this.proc && !this.opening && !this.eof) this._spawn(this._next()); // (let go while paused)
    this._status('playing');
  }

  toLive() {
    if (this.stopped || !this.live || this.status === 'error') return false;
    if (this.held) this.holdOne = true;
    this._spawn(0);
    return true;
  }

  seek(t) {
    if (this.stopped || this.live || this.status === 'error') return false;
    const to = Math.max(0, Math.min(Number(t) || 0, this.duration ? Math.max(0, this.duration - 1) : Infinity));
    if (this.ended) { this.ended = this.held = this.paused = false; this._status('playing'); } // (moved back from its end: it plays)
    if (this.held) this.holdOne = true; // (paused: the picture there is shown, and it stays paused)
    this._spawn(to);
    return true;
  }

  resize(w, h) {
    if (w === this.info.w && h === this.info.h) return;
    this.info = { ...this.info, w, h };
    this.frameBytes = w * h * 3 / 2;
    this.queue = []; this.pool = []; this.part = null; // (the pictures already made are the old size)
    if (this.stopped || this.status === 'error') return; // (nothing runs: a play tries again, at the new size)
    // A held one shows the same picture at its new size (a film read again from the second it shows), and stays held.
    if (this.held) { this.holdOne = true; this._spawn(this.live ? 0 : this.k ? this.pos : this.at); return; }
    this._spawn(this._next());
  }

  ready() {
    if (this.stopped || this.status === 'error' || (this.held && !this.holdOne)) return true;
    return this.queue.length >= CUSHION || (this.queue.length > 0 && !this.proc && !this.opening);
  }

  get position() { return this.k ? this.pos : this.at; }

  _spawn(at) {
    this._kill();
    const gen = ++this.gen, was = this.why;
    this.queue = []; this.part = null; this.sound = []; this.soundBytes = 0; this.owed = 0; this.filling = true; // (a new start: nothing of the last one is kept)
    this.lastIn = Date.now(); this.why = ''; this.stats.starts++; this.eof = false;
    // (Its picture stops where it is until the new ffmpeg's first: said at once, so the screen doesn't run its time on.)
    if (this.k && !this.held && this.anchor && this.anchor.playing) this._held();
    this.at = this.live ? 0 : at; this.base = this.live ? null : this.at; this.k = 0; this.made = 0; this.dry = 0;
    if (this.paused) this._holdTimer();
    let r;
    try { r = this.argsFor({ ...this.info, at: this.at, was }); } catch (err) { this.why = err.message; return this._ended(null); }
    if (Array.isArray(r)) return this._run(gen, r, this.at, null);
    // (Found by its own means, which takes a moment: a Plex conversion asked for at this second.)
    this.opening = true;
    Promise.resolve(r).then((o) => {
      if (gen !== this.gen || this.stopped) { if (o && o.close) o.close(); return; }
      this.opening = false;
      if (Array.isArray(o)) this._run(gen, o, this.at, null); else this._run(gen, o.args, o.at, o.close || null);
    }, (err) => { if (gen !== this.gen) return; this.opening = false; this.why = err.message; this._ended(null); });
  }
  _run(gen, args, at, close) {
    // (Started a little before the second asked for, by its own means: Plex starts on a whole second, a Twitch broadcast at
    // the start of a piece. The pictures before it are let go as they come, their sound with them, so it goes on from there.)
    this.skip = 0;
    if (!this.live && Number.isFinite(at)) { const k = Math.round((this.at - at) * FPS); this.skip = k > 0 && k <= SKIP_MAX ? k : 0; this.at = this.base = at + this.skip / FPS; }
    this.closeOpen = close;
    let p;
    try { p = spawn(this.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe', this.info.sound ? 'pipe' : 'ignore'], windowsHide: true, ...(this.env ? { env: { ...process.env, ...this.env } } : {}) }); }
    catch (err) { this.why = err.message; this._letGoOpen(); return this._ended(null); }
    this.proc = p;
    p.stdout.on('data', (c) => this._picture(c, p));
    p.stderr.on('data', (d) => { this.why = (this.why + d).slice(-4000); });
    if (this.info.sound && p.stdio[3]) { p.stdio[3].on('data', (c) => this._sound(c, p)); p.stdio[3].on('error', () => {}); }
    p.on('error', (err) => { this.why = (this.why + err.message).slice(-4000); this._ended(p); });
    p.on('close', (code) => this._ended(p, code));
  }
  _kill() {
    this.gen++; this.opening = false;
    const p = this.proc; this.proc = null;
    if (p) { try { p.kill('SIGKILL'); } catch {} }
    this._letGoOpen();
  }
  _letGoOpen() { const c = this.closeOpen; this.closeOpen = null; if (c) { try { Promise.resolve(c()).catch(() => {}); } catch {} } }

  // ffmpeg stopped by itself. A film that has come to its end: what is made is shown, then it holds there (takeFrame).
  // Anything else (the channel ended, the source refused it, a film cut short): started again after a moment, from where
  // it was, while tries are left.
  _ended(p, code) {
    if (p && this.proc !== p) return; // (one that was replaced, or stopped)
    this.proc = null;
    this._letGoOpen();
    if (p && code === 0 && !this.live && (!this.duration || this.at + this.made / FPS >= this.duration - 5)) { this.eof = true; return; }
    this._retry();
  }
  _retry() {
    if (this.stopped) return;
    if (this.left-- <= 0) { this._status('error', this.why); return; }
    clearTimeout(this.again);
    this.again = setTimeout(() => { if (!this.stopped && !this.proc && !this.opening) this._spawn(this._next()); }, 1000);
  }
  // Nothing has come for a while, though ffmpeg runs: started again (it can sit for ever on a source that went quiet).
  _check() {
    if (this.stopped || this.status === 'error') return;
    if (this.opening) { if (Date.now() - this.lastIn > OPEN_MS) { this._kill(); this.why = this.why || 'The source didn’t answer.'; this._retry(); } return; }
    if (!this.proc || this.paused || this.eof) return;
    if (this.queue.length || Date.now() - this.lastIn < this.stallMs) return;
    this.why = this.why || 'The source sent nothing.';
    this._kill();
    this._retry();
  }

  // Pictures arrive in pieces of any size: put together whole, held up to QUEUE of them. Past that, ffmpeg's output is
  // paused until the sheet has taken some: it then waits, and so does its reading of the source.
  _picture(c, p) {
    if (this.proc !== p) return;
    this.lastIn = Date.now();
    for (let o = 0; o < c.length;) {
      if (!this.part) { this.part = this.pool.pop() || Buffer.allocUnsafe(this.frameBytes); this.partAt = 0; }
      const n = Math.min(c.length - o, this.frameBytes - this.partAt);
      c.copy(this.part, this.partAt, o, o + n);
      this.partAt += n; o += n;
      if (this.partAt !== this.frameBytes) continue;
      if (this.skip > 0) { this.skip--; this.owed += PER_FRAME * BYTES_PER_SAMPLE; this.partAt = 0; continue; } // (before its second: let go, the memory kept for the next)
      this.queue.push(this.part); this.part = null; this.stats.frames++; this.made++;
    }
    // (A screen recorded: the oldest waiting let go, its sound with it, where a picture held back would only be shown late.)
    while (this.keep && this.queue.length > this.keep) { const f = this.queue.shift(); if (this.pool.length < 4) this.pool.push(f); this._skipSound(); this.stats.letGo++; }
    if (this.left < this.tries && this.queue.length >= CUSHION) this.left = this.tries; // (it plays again: its tries start over)
    if (this.queue.length >= QUEUE) p.stdout.pause();
  }
  _sound(c, p) {
    if (this.proc !== p) return;
    this.sound.push(c); this.soundBytes += c.length;
    while (this.owed > 0 && this.soundBytes > 0) this.owed -= this._drop(Math.min(this.owed, this.soundBytes)); // (owed: let go as it comes)
    const max = SOUND_KEEP_S * RATE * BYTES_PER_SAMPLE;
    while (this.soundBytes > max && this.sound.length > 1) { const x = this.sound.shift(); this.soundBytes -= x.length; this.stats.soundDropped += x.length; }
  }

  takeFrame(tick = null) {
    const q = this.queue;
    if (this.held && !this.holdOne) return null; // (paused or ended: the sheet holds the picture shown, silent)
    const more = this.proc || this.opening;
    if (!q.length || (this.filling && q.length < CUSHION && more)) {
      if (!q.length && this.eof && !more) this._end(); // (a film's last picture was shown)
      else if (!q.length) this.filling = true; // (ran dry: it waits for a few before showing any again)
      // (Dry for more than a moment: its time stops here, and the screen is told. One picture late now and then is not news.)
      if (++this.dry === DRY_TICKS && this.anchor && this.anchor.playing && !this.held) this._held();
      return null;
    }
    this.filling = false; this.dry = 0;
    const f = q.shift();
    this.stats.taken++; this.k++;
    if (this.proc && this.proc.stdout.isPaused() && q.length < QUEUE / 2) this.proc.stdout.resume();
    if (this.base == null) this.base = tick == null ? 0 : tick / FPS; // (a live channel: on the sheet's clock from its first picture)
    const t = this.base + (this.k - 1) / FPS;
    if (this.holdOne) { this.holdOne = false; this.pos = t; this.shownTick = tick; this._skipSound(); this._held(); return f; } // (held: this one picture, silent)
    this._shown(tick, t);
    if (this.status === 'starting') this._status('playing');
    return f;
  }
  _end() {
    if (this.ended) return;
    this.ended = this.held = true; this.paused = false;
    clearTimeout(this.letGo);
    this._held();
    this._status('ended');
  }
  release(buf) { if (buf && buf.length === this.frameBytes && this.pool.length < 4) this.pool.push(buf); }
  /** What it last did, in words for the log (lib/multiview.js watchdog): never what its ffmpeg said (a source's address can be in it). */
  say() {
    return `${this.status}${this.paused ? ' (paused)' : this.held ? ' (held)' : ''}, ${this.queue.length} pictures ready, its ffmpeg ${this.proc ? 'running' : this.opening ? 'being started' : 'not running'}`
      + `${this.eof ? ' (at its end)' : ''}, the last from it ${((Date.now() - this.lastIn) / 1000).toFixed(1)} s ago, ${this.stats.taken} taken, ${this.stats.starts} started`;
  }

  takeSound(n = PER_FRAME) {
    if (!this.info.sound || this.held) return null;
    let want = n * BYTES_PER_SAMPLE;
    const out = want === this.out.length ? this.out : Buffer.alloc(want);
    // (What was owed is let go first: silence stood in for it already, and giving it now would put the sound behind.)
    while (this.owed > 0 && this.soundBytes > 0) this.owed -= this._drop(Math.min(this.owed, this.soundBytes));
    let at = 0;
    while (want > 0 && this.soundBytes > 0) {
      const x = this.sound[0], k = Math.min(want, x.length);
      x.copy(out, at, 0, k);
      at += k; want -= k; this.soundBytes -= k;
      if (k === x.length) this.sound.shift(); else this.sound[0] = x.subarray(k);
    }
    if (want > 0) { out.fill(0, at); this.owed += want; this.stats.owedMax = Math.max(this.stats.owedMax, this.owed); }
    return out;
  }
  // The sound of a picture shown without it (held): let go, so what comes after is still with its picture.
  _skipSound() { if (!this.info.sound) return; const k = PER_FRAME * BYTES_PER_SAMPLE, d = this._drop(Math.min(k, this.soundBytes)); this.owed += k - d; }
  _drop(k) {
    let left = k;
    while (left > 0 && this.sound.length) { const x = this.sound[0]; if (x.length <= left) { left -= x.length; this.sound.shift(); } else { this.sound[0] = x.subarray(left); left = 0; } }
    this.soundBytes -= k - left;
    return k - left;
  }
}
