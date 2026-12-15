// The sheet of a multi-view: every tile's picture packed into one, and every tile's sound in a track of its own, made 30
// times a second and handed to one encoder (lib/multiview.js). It needs nothing of the app's (only its feeds and an
// encoder command), so it could move to a worker thread of its own.
//
// Why here and not in ffmpeg (xstack): one source that stalls holds all of ffmpeg's up, and its tiles can't change while
// it runs. Here each tile is read by its own ffmpeg (lib/multiview/feed.js); a tile with nothing new keeps its last
// picture and is silent, and the sheet goes on.
//
// The sheet's clock is the wall clock: tick n is due at n/30 s after the start, and is picture n of the stream (S = n/30).
// A turn that comes late makes every tick it missed, in order: a raw picture has no time of its own, so one skipped would
// put everything after it out of place. Only an encoder that can't keep up holds the clock back (`held`).
//
// The cells change (another shape, a tile made large, one added or taken away) only between two pictures, and only when
// every tile whose cell changed size has a picture of the new size ready (setCells): until then the old cells go on, so
// no picture is ever made of some tiles at their old size and some at their new. The tick it changed at is said
// (`onApplied`): the player cuts every picture from that one on the new way.
//
// The pictures and the sound go to the encoder by two pipes, and an encoder that falls behind on the pictures holds the
// clock (BACKLOG). ffmpeg 7 can then wait on one input for the other: it took no picture, because it wanted sound first,
// and the sound for the next picture comes only with that picture. Every pipe stood still and the sheet stopped for good
// (seen on Windows with ffmpeg 7.1, under load, in a few seconds to a minute or two; never with the image's 5.1). So a hold
// in which the encoder takes no picture for NUDGE_MS and has taken every bit of sound it was given makes one more tick
// all the same, its sound with it, up to NUDGE_MAX past the backlog: the sound it waits for comes, and it takes its
// pictures again.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { performance } from 'node:perf_hooks';

const FPS = 30, PERIOD = 1000 / FPS, PER_FRAME = 1600, CH = 8; // (four stereo pairs: tile k in channels 2k and 2k+1)
const BACKLOG = 6;    // pictures waiting to go into the encoder before the clock waits for it (each is 3 MB at 1080p)
const NUDGE_MS = 250; // held this long with no picture taken and all the sound taken: one more tick (above)
const NUDGE_MAX = 6;  // …at most this many past the backlog (an encoder stuck for another reason: lib/multiview.js watchdog)

export class Sheet extends EventEmitter {
  /** w×h: the sheet; cells: [{slot, x, y, w, h}] (public/mvlayout.js pack); args: the encoder's command (sheetArgs). */
  constructor({ w, h, cells, ffmpeg = 'ffmpeg', args }) {
    super();
    Object.assign(this, { w, h, ffmpeg, args });
    this.cells = new Map(cells.map(c => [c.slot, c]));
    this.tiles = new Map(); // slot -> {feed, shown}
    this.pool = []; this.apool = [];
    this.tick = 0; this.t0 = 0; this.stopped = false; this.enc = null; this.pending = null; this.gen = 0;
    this.turnAt = 0; this.heldAt = 0; this.outAt = 0; // (when the loop last turned, since when it has waited for the encoder, when the encoder last gave something: say)
    this.stats = { ticks: 0, late: 0, lateMax: 0, composeMs: 0, held: 0, bytes: 0, startedAt: 0, firstOutMs: 0, switches: 0, nudged: 0 };
  }

  /** Tile `slot` comes from `feed` (null: black and silent). */
  setFeed(slot, feed) {
    const t = this.tiles.get(slot);
    if (t && t.feed === feed) return;
    if (t && t.shown && t.feed) t.feed.release(t.shown);
    if (feed) this.tiles.set(slot, { feed, shown: null, sw: 0, sh: 0 }); else this.tiles.delete(slot);
  }
  /** The cells in use now (slot -> {slot, x, y, w, h}). */
  get layout() { return [...this.cells.values()]; }
  /** The cells from the first tick at which `ready()` says yes (every tile whose cell changed size has a picture of that
   * size), or `limitMs` has passed (those that haven't are black until they have one); then `onApplied(tick)`. A newer
   * call takes the place of one still waiting (its onApplied is never called). */
  setCells(cells, { ready = () => true, limitMs = 4000, onApplied = () => {} } = {}) {
    this.pending = { cells: new Map(cells.map(c => [c.slot, c])), ready, until: performance.now() + limitMs, onApplied };
  }
  /** Where the sheet is now, in its own seconds. */
  get now() { return this.tick / FPS; }

  start() {
    const p = spawn(this.ffmpeg, this.args, { stdio: ['pipe', 'pipe', 'pipe', 'pipe'], windowsHide: true });
    this.enc = p;
    let why = '';
    p.stdout.on('data', (c) => { this.outAt = performance.now(); if (!this.stats.bytes) this.stats.firstOutMs = Math.round(this.outAt - this.t0); this.stats.bytes += c.length; this.emit('data', c); });
    p.stderr.on('data', (d) => { why = (why + d).slice(-2000); });
    for (const s of [p.stdin, p.stdio[3]]) s.on('error', () => {}); // (the encoder gone: its close says so)
    p.on('error', (err) => { why = err.message; });
    p.on('close', (code) => { this.enc = null; const was = this.stopped; this._halt(); this.emit('close', { code, why: was ? '' : why.trim().split('\n').slice(-2).join(' | ') }); });
    this.t0 = this.outAt = performance.now(); this.stats.startedAt = Date.now();
    this._loop();
  }
  stop() { this.stopped = true; this._halt(); const p = this.enc; this.enc = null; if (p) { try { p.kill('SIGKILL'); } catch {} } }
  /** What the loop and its encoder last did, in words for the log (lib/multiview.js watchdog). */
  say(now = performance.now()) {
    const ago = (t) => `${((now - t) / 1000).toFixed(1)} s ago`, enc = this.enc;
    return `tick ${this.tick} (${(this.tick / FPS).toFixed(1)} s), its last turn ${ago(this.turnAt)}${this.heldAt ? `, waiting since ${ago(this.heldAt)} for the encoder to take its pictures` : ''}`
      + `${enc ? `, ${(enc.stdin.writableLength / 1e6).toFixed(1)} MB of pictures and ${Math.round(enc.stdio[3].writableLength / 1e3)} kB of sound not yet taken by it` : ', no encoder'}`
      + `, its last output ${ago(this.outAt)}, ${Math.round(this.stats.held / 1000)} s held in all, ${this.stats.nudged} ticks made to give it sound`;
  }
  _halt() { this.stopped = true; clearTimeout(this.timer); clearInterval(this.look); for (const t of this.tiles.values()) if (t.shown && t.feed) t.feed.release(t.shown); this.tiles.clear(); }

  _loop() {
    if (this.stopped || !this.enc) return;
    const enc = this.enc;
    this.turnAt = performance.now();
    // An encoder that has fallen this far behind: the clock waits for it (and is moved on by as long), rather than pile up.
    // Meanwhile one that takes no picture and has all its sound is given another tick (NUDGE_MS, above). (The one way this
    // loop stops while its encoder runs: an encoder that never takes its pictures again. lib/multiview.js watchdog ends it.)
    const frame = this.w * this.h * 1.5;
    if (enc.stdin.writableLength > BACKLOG * frame) {
      const from = this.heldAt = performance.now();
      let was = enc.stdin.writableLength, still = from;
      this.look = setInterval(() => {
        const t = performance.now(), len = enc.stdin.writableLength;
        if (len !== was) { was = len; still = t; return; }
        if (this.stopped || t - still < NUDGE_MS || enc.stdio[3].writableLength > 0 || len > (BACKLOG + NUDGE_MAX) * frame) return;
        this.stats.nudged++;
        this._one(enc);
        was = enc.stdin.writableLength; still = t;
      }, NUDGE_MS / 5);
      enc.stdin.once('drain', () => { clearInterval(this.look); const d = performance.now() - from; this.heldAt = 0; this.t0 += d; this.stats.held += d; this._loop(); });
      return;
    }
    const now = performance.now();
    for (let n = 0; now >= this.t0 + this.tick * PERIOD && n < FPS; n++) {
      const late = now - (this.t0 + this.tick * PERIOD);
      if (late > PERIOD) { this.stats.late++; this.stats.lateMax = Math.max(this.stats.lateMax, Math.round(late)); }
      this._one(enc);
      if (enc.stdin.writableLength > BACKLOG * frame) break;
    }
    this.timer = setTimeout(() => this._loop(), Math.max(1, this.t0 + this.tick * PERIOD - performance.now()));
  }

  // One tick: each tile's next picture (or the one it showed last) copied into its cell, row by row, and its sound into its pair
  // of channels; a cell with nothing is black, a tile with nothing new is silent.
  _one(enc) {
    const c0 = performance.now(), W = this.w, H = this.h, size = W * H * 3 / 2;
    const p = this.pending;
    if (p) {
      let go = c0 >= p.until;
      if (!go) try { go = !!p.ready(); } catch { go = true; }
      if (go) {
        this.pending = null; this.cells = p.cells; this.gen++; this.stats.switches++;
        try { p.onApplied(this.tick); } catch {}
      }
    }
    // (A picture's memory is used again for a later one: each cell is drawn over, and what no cell covers stays black. Kept
    // from before the cells changed, it is all blacked first: a part a cell covered then may be covered by none now.)
    let [pic, gen] = this.pool.pop() || [null, -1];
    if (!pic) pic = Buffer.allocUnsafe(size);
    if (gen !== this.gen) black(pic, W, H, { x: 0, y: 0, w: W, h: H });
    const snd = this.apool.pop() || Buffer.alloc(PER_FRAME * CH * 2);
    snd.fill(0);
    const out = new Int16Array(snd.buffer, snd.byteOffset, PER_FRAME * CH);
    for (const [slot, cell] of this.cells) {
      const t = this.tiles.get(slot);
      if (t) {
        // (Only a picture of this cell's size: a tile whose cell is about to change size has its new size's pictures waiting.)
        const f = t.feed.info.w === cell.w && t.feed.info.h === cell.h ? t.feed.takeFrame(this.tick) : null;
        if (f) {
          if (t.shown) t.feed.release(t.shown);
          t.shown = f; t.sw = cell.w; t.sh = cell.h;
          const s = t.feed.takeSound(PER_FRAME);
          if (s) { const a = new Int16Array(s.buffer, s.byteOffset, PER_FRAME * 2), k = slot * 2; for (let i = 0, j = k; i < PER_FRAME; i++, j += CH) { out[j] = a[2 * i]; out[j + 1] = a[2 * i + 1]; } }
        }
      }
      if (t && t.shown && t.sw === cell.w && t.sh === cell.h) copy(pic, W, H, t.shown, cell); else black(pic, W, H, cell);
    }
    this.tick++; this.stats.ticks++;
    this.stats.composeMs += performance.now() - c0;
    const g = this.gen;
    enc.stdin.write(pic, () => { if (this.pool.length < BACKLOG + 2) this.pool.push([pic, g]); });
    enc.stdio[3].write(snd, () => { if (this.apool.length < BACKLOG + 2) this.apool.push(snd); });
  }
}

// yuv420p: the brightness plane (W×H), then the two colour planes at half size each way.
function copy(dst, W, H, src, c) {
  const { x, y, w, h } = c;
  for (let r = 0; r < h; r++) src.copy(dst, (y + r) * W + x, r * w, r * w + w);
  const hw = w >> 1, hh = h >> 1, HW = W >> 1, u0 = W * H, v0 = u0 + (W * H >> 2), su = w * h, sv = su + (w * h >> 2);
  for (let r = 0; r < hh; r++) {
    const d = ((y >> 1) + r) * HW + (x >> 1);
    src.copy(dst, u0 + d, su + r * hw, su + r * hw + hw);
    src.copy(dst, v0 + d, sv + r * hw, sv + r * hw + hw);
  }
}
function black(dst, W, H, c) {
  const { x, y, w, h } = c;
  for (let r = 0; r < h; r++) dst.fill(16, (y + r) * W + x, (y + r) * W + x + w);
  const hw = w >> 1, HW = W >> 1, u0 = W * H, v0 = u0 + (W * H >> 2);
  for (let r = 0; r < h >> 1; r++) { const d = ((y >> 1) + r) * HW + (x >> 1); dst.fill(128, u0 + d, u0 + d + hw); dst.fill(128, v0 + d, v0 + d + hw); }
}
