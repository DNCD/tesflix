// A multi-view's player (public/multiview.js): one stream from the server, a sheet of tiles (lib/multiview.js), shown as
// the tiles it holds, with the sound of one of them heard.
//
// The picture is the ordinary player's: one decoder, drawn each time the clock reaches a frame. Only the drawing differs:
// each tile's cell is cut out of the sheet and drawn where this screen shows that tile. The two are kept apart (the cells,
// where a tile is on the sheet, one packing an epoch; `shown`, where on this screen: public/mvview.js arrange).
//
// The sound: the stream has four tracks, one a tile. The first is the ordinary player's own and drives its clock. The
// other three are lanes of their own here, each decoded and lined up on that same clock (a piece of stream second `ts`
// plays at the clock's when(ts)), into a gain of its own. All four always play; hear() turns one up and the rest down, in
// 30 ms, so a switch needs nothing from the server and nothing decoded again.
//
// Following another screen's view (`follow`: a following screen, a watch-along device; public/mvmirror.js), it is that
// screen's tile heard that is heard, on the follow clock (player.js: trimmed a little fast or slow, moved with a 15 ms
// fade, to keep to the main screen's place). Four lanes lined up on a clock that trims and moves would each have to be
// trimmed and moved with it, so here the tile heard's track is the player's one sound, as a film's is, and the clock's
// trims and moves are the ordinary ones. Each of the four tracks is kept as it arrives, its last few seconds (`kept`), so
// hearing another tile needs nothing from the server either: silent, what is kept of its track is what the sound starts
// from when it is turned on; with sound, a decoder of its own is fed from what is kept until it has decoded past the place
// heard, then takes over there, the clock moved to that place with its fade (a cut, never a gap).
import { Player, audioContext, audioOut, copySound, soundLead } from './player.js';
import { W, H, cellOf, ease, epochAt, lerpRect } from './mvview.js';

const FADE = 0.03;   // a switch of sound (s)
const TURN = 16;     // pieces of sound handed to a lane's decoder each turn (as the player's own, a few at a time)
const KEPT_S = 4;    // following: each track's sound kept this far behind the place heard (s)
const SWAP_MS = 2000; // …another tile heard, its decoder given this long to get past the place heard before it takes over all the same
// How a dragged tile looks: its size (k, about its middle) and how solid (a). Over the Remove target it shrinks; removed, it
// falls away to nothing where it was let go.
const LOOKS = { '': { k: 1, a: 1 }, hot: { k: 0.55, a: 0.75 }, gone: { k: 0.05, a: 0 } };
// A change {from, to, at (performance.now), ms} easing on the app's curve: the share of it done now (all, with no time).
const doneOf = (e) => (e && e.ms > 0 ? ease((performance.now() - e.at) / e.ms) : 1);
const easing = (e) => !!e && e.ms > 0 && performance.now() - e.at < e.ms;
const lookNow = (e) => { const n = doneOf(e); return { k: e.from.k + (e.to.k - e.from.k) * n, a: e.from.a + (e.to.a - e.from.a) * n }; };
const shadeNow = (e) => (e ? e.from + (e.to - e.from) * doneOf(e) : 0);
const scaled = (r, k) => (k === 1 ? r : { x: r.x + (r.w * (1 - k)) / 2, y: r.y + (r.h * (1 - k)) / 2, w: r.w * k, h: r.h * k });

export class MultiPlayer extends Player {
  constructor(canvas, urlFor, opts = {}) {
    super(canvas, urlFor, opts);
    this.tiles = [];      // [{slot, title, status, message, ...}] (the server's state of the view)
    this.heard = 0;       // the slot heard
    this.muted = new Set(); // slots not heard even when chosen (a tile paused or moved, until the sheet has caught up)
    this.lanes = new Map(); // track id -> lane, for slots 1 to 3
    this.soundSlots = []; // the stream's sound tracks in order: slot k is soundSlots[k]
    this.mix = null;
    this.epochs = [];     // the sheet's packings (mvview.js epochAt)
    this.shown = [];      // where this screen draws each tile, in drawing order
    this.anim = null;     // a change of places easing: {from: Map slot -> rect, at, ms}
    this.drag = null;     // {slot, rect, look, fx}: a tile under the finger (fx: its look easing, LOOKS)
    this.out = null;      // {slot, rect, fx}: a tile removed by a drag, falling away where it was let go
    this.shade = null;    // {from, to, at, ms}: the dark at the foot while a tile is dragged, easing in or out (0 to 1)
    this.frozen = new Map(); // slot -> {frame, cell}: drawn from this copy, not the stream
    this.last = null; this.lastTs = 0; // a copy of the last frame drawn, and its time: drawn again between frames
    this.scale = 1;       // CSS px a sheet pixel (the heard tile's line is 3 CSS px)
    this.onTick = null;
    this.kept = new Map(); // following: track id -> {list, end}, each track's sound as it arrives
    this.cfgs = new Map(); // …track id -> its decoder's settings
    this.sTrack = null;    // …the track heard
    this.next = null;      // …another tile's track on its way in: {id, cfg, dec, ready, last, at}
    if (canvas) { canvas.width = W; canvas.height = H; this.ctx2d.fillStyle = '#000'; this.ctx2d.fillRect(0, 0, W, H); }
  }

  setTiles(tiles) { this.tiles = Array.isArray(tiles) ? tiles : []; this.dirty = true; }

  /** Hear tile `slot` (and no other). */
  hear(slot) { this.heard = slot; this.dirty = true; if (this.followFn) this._hearTrack(); this._gains(); }
  _level(k) { return k === this.heard && !(this.muted && this.muted.has(k)) ? 1 : 0; }
  _gains() {
    if (this.followFn) return this._vol();
    const ctx = audioContext(), now = ctx.currentTime;
    this.soundSlots.forEach((id, k) => {
      const g = k === 0 ? (this.clock && this.clock.gain) : (this.lanes.get(id) || {}).gain;
      if (!g) return;
      g.gain.cancelScheduledValues(now); g.gain.setValueAtTime(g.gain.value, now); g.gain.linearRampToValueAtTime(this._level(k), now + FADE);
    });
  }
  // The volume is the heard sound's: it is set after the four are mixed (the clock's own gain is the first tile's switch).
  // (Following: the one sound's, silent while the tile heard is held still.)
  setVolume(v) { this.volume = v; if (this.followFn) this._vol(); else if (this.mix) this.mix.gain.value = v; }
  _vol() { if (this.clock) this.clock.setVolume(this.muted.has(this.heard) ? 0 : this.volume); }

  // ---- The sound tracks ----
  _pickAudio(list) {
    this.soundSlots = list.filter(t => t.kind === 'audio' && t.supported).sort((a, b) => a.id - b.id).map(t => t.id);
    if (!this.followFn) return list.find(t => t.id === this.soundSlots[0]);
    for (const t of list) if (t.kind === 'audio' && t.supported) this.cfgs.set(t.id, { codec: t.codec, sampleRate: t.sampleRate, numberOfChannels: t.channels, description: t.description });
    return list.find(t => t.id === (this.soundSlots[this.heard] ?? this.soundSlots[0])); // (following: the tile heard's)
  }
  _startOf(start, headers) { const s = Number(headers.get('X-Start')); return headers.get('X-Start') !== null && Number.isFinite(s) ? s : start; } // (a view opened again long after: from where the server has it)
  async _configure(tracks, epoch) {
    await super._configure(tracks, epoch);
    // (Following: every track's sound comes to _otherSample, which keeps each and passes on the one heard.)
    if (this.followFn) { if (epoch === this.epoch) { this.sTrack = this.aTrack; this.aTrack = -1; this._vol(); } return; }
    if (epoch !== this.epoch || !this.hasAudio || !this.clock || !this.clock.gain) return;
    const ctx = audioContext();
    if (!this.mix) { this.mix = ctx.createGain(); this.mix.connect(audioOut()); }
    this.mix.gain.value = this.volume;
    // The first tile's sound: through its own switch, then the mix.
    try { this.clock.gain.disconnect(); } catch {}
    this.clock.gain.connect(this.mix);
    this.clock.gain.gain.value = this._level(0);
    for (const id of this.soundSlots.slice(1)) {
      const t = tracks.get(id), slot = this.soundSlots.indexOf(id);
      const cfg = { codec: t.codec, sampleRate: t.sampleRate, numberOfChannels: t.channels, description: t.description };
      const gain = ctx.createGain();
      gain.gain.value = this._level(slot);
      gain.connect(this.mix);
      const lane = { id, cfg, gain, q: [], qi: 0, ready: [], sources: new Set(), lastEnd: null, dec: null };
      try {
        lane.dec = new AudioDecoder({ output: (d) => this._laneTake(lane, d, epoch), error: () => { lane.dec = null; } });
        lane.dec.configure(cfg);
      } catch { lane.dec = null; }
      this.lanes.set(id, lane);
    }
  }
  _otherSample(s) {
    if (this.followFn) return this._followSample(s);
    const l = this.lanes.get(s.trackId); if (l && l.dec) l.q.push(s);
  }

  // ---- Following: the tile heard's track is the one sound ----
  // A piece of any track: kept; the one heard's goes on as the player's own sound goes (player.js _load).
  _followSample(s) {
    if (s.kind !== 'audio') return;
    let k = this.kept.get(s.trackId);
    if (!k) this.kept.set(s.trackId, k = { list: [], end: -Infinity });
    if (!(s.time > k.end)) return; // (a stream asked for again sends some twice)
    k.end = s.time; k.list.push(s);
    if (k.list.length % 64 === 0) { const from = this._place() - KEPT_S; let n = 0; while (n < k.list.length && k.list[n].time + k.list[n].duration < from) n++; if (n) k.list.splice(0, n); }
    if (s.trackId !== this.sTrack) return;
    if (this.akq) this._keepSound(s);
    else if (this.adec) { this.lastA = Math.max(this.lastA, s.time + s.duration); this.aq.push(s); }
  }
  _place() { return this.clock && this.clock.started ? this.clock.now() : this.target || 0; }
  // What is kept of track `id` from second `from` on.
  _keptFrom(id, from) { const k = this.kept.get(id); return k ? k.list.filter(s => s.time + s.duration >= from) : []; }
  _keptEnd(id) { const k = this.kept.get(id), l = k && k.list[k.list.length - 1]; return l ? l.time + l.duration : -Infinity; }
  // A decoder of `cfg`, its pieces to `take` (null where this browser has none).
  _decoder(cfg, take) {
    const epoch = this.epoch;
    let d = null;
    try {
      d = new AudioDecoder({ output: (x) => { if (epoch === this.epoch) take(x, d); else x.close(); },
        error: () => { if (epoch !== this.epoch) return; if (d === this.adec) this._fail(Object.assign(new Error('The video stopped. Try again.'), { fatal: false })); else if (this.next && this.next.dec === d) this.next = null; } });
      d.configure(cfg);
    } catch { return null; }
    return d;
  }
  // The tile heard changed: its track becomes the one heard.
  _hearTrack() {
    const id = this.soundSlots[this.heard] ?? this.soundSlots[0], cfg = this.cfgs.get(id);
    if (this.sTrack == null || id == null || !cfg) return; // (not set up yet: _pickAudio takes the tile heard)
    if (this.next) { const n = this.next; this.next = null; if (n.dec.state !== 'closed') { try { n.dec.close(); } catch {} } }
    if (id === this.sTrack) return;
    if (!this.adec) {
      // Silent: what is kept of it is what the sound starts from when it is turned on (player.js sound).
      this.sTrack = id;
      if (this.aKeep) this.aKeep = { ...this.aKeep, cfg };
      if (this.akq) { this.akq = this._keptFrom(id, this._place() - 2); this.akqi = 0; this.akqEnd = this.akq.length ? this.akq[this.akq.length - 1].time : -Infinity; }
      return;
    }
    if (this.soundIn || !this.clock || !this.clock.reanchor || !this.clock.started) {
      // Its sound on its way in, or nothing heard yet (nothing lined up): the new track's decoder in the old one's place.
      if (this.adec.state !== 'closed') { try { this.adec.close(); } catch {} }
      this.sTrack = id; this.acfg = cfg; this.pendingAudio = [];
      if (this.akq) { this.akq = this._keptFrom(id, this._place() - 0.2); this.akqi = 0; this.aq = []; } else { this.aq = this._keptFrom(id, this._place() - 0.2); }
      this.aqi = 0;
      this.adec = this._decoder(cfg, (d) => this._takeAudio(d));
      return;
    }
    // Heard, on the follow clock: its own decoder first, from just before the place heard.
    const n = { id, cfg, ready: [], last: this.currentTime - 0.1, at: performance.now(), dec: null };
    n.dec = this._decoder(cfg, (d, dec) => { if (this.next === n) this._nextTake(d); else if (this.adec === dec) this._takeAudio(d); else d.close(); });
    if (n.dec) this.next = n;
  }
  _nextTake(d) {
    try {
      const ts = d.timestamp / 1e6, dur = d.numberOfFrames / d.sampleRate;
      if (ts + dur < this.target + 0.001) return;
      const buf = audioContext().createBuffer(d.numberOfChannels, d.numberOfFrames, d.sampleRate);
      copySound(d, buf);
      this.next.ready.push({ ts, buf });
    } finally { d.close(); }
  }
  // Each turn: the new track decoded a little more; once past the place heard (or given long enough), it takes over there.
  _nextTurn() {
    const n = this.next, d = n.dec, c = this.clock;
    if (d.state !== 'configured' || !c || !c.reanchor) { this.next = null; return; }
    const list = (this.kept.get(n.id) || { list: [] }).list;
    for (let i = 0, k = 0; i < list.length && k < TURN && d.decodeQueueSize < 2 * TURN; i++) {
      const s = list[i];
      if (s.time <= n.last) continue;
      d.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(s.time * 1e6), duration: Math.round(s.duration * 1e6), data: s.data }));
      n.last = s.time; k++;
    }
    const media = c.now(), r = n.ready, end = r.length ? r[r.length - 1].ts + r[r.length - 1].buf.duration : -Infinity;
    if (!(end > media + 0.3 && r[0].ts <= media + 0.05) && performance.now() - n.at < SWAP_MS) return;
    // It takes over: what it decoded from the place heard on, the rest of what is kept after it, the clock moved there.
    this.next = null;
    if (this.adec && this.adec.state !== 'closed') { try { this.adec.close(); } catch {} }
    this.adec = d; this.acfg = n.cfg; this.sTrack = n.id;
    this.pendingAudio = r.filter(x => x.ts + x.buf.duration > media);
    this.aq = list.filter(s => s.time > n.last); this.aqi = 0;
    this.aback = [];
    this.lastA = this._keptEnd(n.id);
    c.reanchor(media);
    this._vol();
    this.fd = null; this.fAnchor = performance.now();
  }
  _soundSwap() { const was = this.clock; super._soundSwap(); if (this.followFn && this.clock !== was) this._vol(); }
  _laneTake(lane, d, epoch) {
    try {
      if (epoch !== this.epoch) return;
      const ts = d.timestamp / 1e6, dur = d.numberOfFrames / d.sampleRate;
      if (ts + dur < this.target + 0.001) return; // (before where this stream starts, as the player's own)
      const buf = audioContext().createBuffer(d.numberOfChannels, d.numberOfFrames, d.sampleRate);
      copySound(d, buf);
      lane.ready.push({ ts, buf });
    } finally { d.close(); }
  }
  // Each turn: a few more pieces of each lane decoded, and what is due within the lead lined up on the player's clock.
  _laneTurn() {
    const c = this.clock;
    for (const l of this.lanes.values()) {
      const d = l.dec;
      if (d && d.state === 'configured') {
        for (let n = 0; n < TURN && l.qi < l.q.length && d.decodeQueueSize < 2 * TURN; n++) {
          const s = l.q[l.qi++];
          d.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(s.time * 1e6), duration: Math.round(s.duration * 1e6), data: s.data }));
        }
        if (l.qi >= l.q.length) { l.q.length = 0; l.qi = 0; } else if (l.qi > 512) { l.q.splice(0, l.qi); l.qi = 0; }
      }
      if (!c || !c.started || !c.when) continue;
      const horizon = c.now() + soundLead(), now = c.ctx.currentTime;
      while (l.ready.length && l.ready[0].ts < horizon) {
        let { ts, buf } = l.ready.shift();
        if (l.lastEnd !== null && Math.abs(ts - l.lastEnd) < 0.012) ts = l.lastEnd; // (back to back, never a gap or an overlap of a rounding)
        l.lastEnd = ts + buf.duration;
        const when = c.when(ts);
        if (when + buf.duration <= now) continue;
        const src = c.ctx.createBufferSource();
        src.buffer = buf; src.connect(l.gain);
        src.onended = () => l.sources.delete(src);
        if (when >= now) src.start(when); else src.start(now, now - when);
        l.sources.add(src);
      }
    }
  }
  // A new stream (a reconnect, a close): the lanes go with the player's own sound, and are made again with it. (Following:
  // what was kept of each track, and a track on its way in.)
  _teardown() {
    super._teardown();
    if (this.kept) this.kept.clear();
    if (this.next) { const d = this.next.dec; this.next = null; if (d.state !== 'closed') { try { d.close(); } catch {} } }
    for (const l of (this.lanes || new Map()).values()) {
      for (const s of l.sources) { try { s.stop(); } catch {} }
      if (l.dec && l.dec.state !== 'closed') { try { l.dec.close(); } catch {} }
      try { l.gain.disconnect(); } catch {}
    }
    if (this.lanes) this.lanes.clear();
  }
  destroy() {
    super.destroy();
    if (this.mix) { try { this.mix.disconnect(); } catch {} this.mix = null; }
    if (this.last) { try { this.last.close(); } catch {} this.last = null; }
    for (const f of this.frozen.values()) { try { f.frame.close(); } catch {} }
    this.frozen.clear();
  }

  // ---- The picture ----
  // Each tile cut out of the sheet and drawn where this screen shows it. The cut is the frame's own epoch's (the packing
  // the server made it with: a frame of an older packing is cut the old way, so a change of layout is never cut wrong); the
  // place is this screen's (`shown`), which can lead it: a tile made large is drawn large at once, its small picture
  // stretched, until frames of the new packing come. The player's rule for a frame's hidden padding stands (the sheet's last
  // two rows are left out where it has some), and a cut stops a pixel short of an edge it shares with another tile: the
  // decoder's colour is smoothed over two pixels, so the neighbour's would bleed in.
  // Between frames the last one (a copy kept) is drawn again while anything moves: a change of layout easing, a tile
  // dragged. A tile frozen (paused or moved by the person, until the sheet catches up) is drawn from a copy of its own.
  _draw(frame) {
    if (!this.ctx2d) return;
    if (this.last) { try { this.last.close(); } catch {} }
    try { this.last = frame.clone(); } catch { this.last = null; }
    this.lastTs = frame.timestamp / 1e6;
    this.drew = true;
    this._compose(frame);
  }
  _compose(frame = this.last) {
    const g = this.ctx2d;
    if (!g) return;
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.dirty = false;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    const now = this._rectsNow(), ep = epochAt(this.epochs, this.lastTs);
    const order = this.shown.map(r => r.slot), dragged = this.drag && order.includes(this.drag.slot) ? this.drag.slot : null;
    if (dragged != null) order.push(order.splice(order.indexOf(dragged), 1)[0]); // (the tile being dragged, over the others)
    const tile = (slot, at, alpha = 1) => {
      const fz = this.frozen.get(slot), f = fz ? fz.frame : frame, c = fz ? fz.cell : cellOf(ep, slot);
      if (!f || !c || !(alpha > 0)) return;
      g.globalAlpha = alpha; this._cut(f, c, at); g.globalAlpha = 1;
    };
    const look = dragged != null ? lookNow(this.drag.fx) : null;
    for (const slot of order) {
      const at = now.get(slot);
      if (!at) continue;
      if (slot === dragged) this._shade(); // (the dark at the foot lies over the others, under the tile being dragged)
      tile(slot, at, slot === dragged ? look.a : 1);
    }
    if (dragged == null) this._shade();
    // A tile removed by a drag: it falls away where it was let go (its cell is still in the frames already here).
    if (this.out) {
      const o = this.out, l = lookNow(o.fx);
      if (!easing(o.fx)) this.out = null; else tile(o.slot, scaled(o.rect, l.k), l.a);
    }
    // The heard tile: a white line 3 px wide on the screen, just inside its edge (in the sheet's pixels, as scaled to fit).
    const h = now.get(this.heard);
    if (h && this.tiles.length > 1) {
      const lw = 3 / (this.scale || 1);
      g.globalAlpha = this.heard === dragged ? look.a : 1;
      g.strokeStyle = '#fff'; g.lineWidth = lw;
      g.strokeRect(h.x + lw / 2, h.y + lw / 2, h.w - lw, h.h - lw);
      g.globalAlpha = 1;
    }
    if (this.out || easing(this.shade) || (this.drag && easing(this.drag.fx))) this.dirty = true; // (drawn again next turn until each has finished)
    // A small copy for whoever asked (the small player, while the viewer itself is put away): the view as it is drawn here.
    const m = this.mirror;
    if (m && m.isConnected) { try { (m._ctx || (m._ctx = m.getContext('2d'))).drawImage(this.canvas, 0, 0, W, H, 0, 0, m.width, m.height); } catch {} }
  }
  _cut(frame, c, at) {
    const v = frame.visibleRect;
    const fw = frame.displayWidth - (v && frame.codedWidth > v.x + v.width ? 2 : 0);
    const fh = frame.displayHeight - (v && frame.codedHeight > v.y + v.height ? 2 : 0);
    const sw = frame.displayWidth, sh = frame.displayHeight; // (the sheet's own size, which the cells are in)
    const kx = sw / W, ky = sh / H;
    let x0 = c.x * kx, y0 = c.y * ky, x1 = (c.x + c.w) * kx, y1 = (c.y + c.h) * ky;
    if (x0 > 0) x0 += 1; if (y0 > 0) y0 += 1;
    if (x1 < sw) x1 -= 1; if (y1 < sh) y1 -= 1;
    x1 = Math.min(x1, fw); y1 = Math.min(y1, fh);
    if (x1 > x0 && y1 > y0) this.ctx2d.drawImage(frame, x0, y0, x1 - x0, y1 - y0, at.x, at.y, at.w, at.h);
  }
  // The dark at the foot of the screen while a tile is dragged (toward the Remove target: public/multiview.js).
  _shade() {
    const v = shadeNow(this.shade);
    if (!(v > 0)) return;
    const g = this.ctx2d, gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0.55, 'rgba(0,0,0,0)'); gr.addColorStop(1, `rgba(0,0,0,${(0.7 * v).toFixed(3)})`);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
  }
  // Where each tile is drawn at this moment: on its way from where it was while a change eases, under the finger while
  // dragged (at the size its look has reached, about its middle).
  _rectsNow() {
    const out = new Map(), a = this.anim;
    let k = 1;
    if (a) { k = ease((performance.now() - a.at) / a.ms); if (k >= 1) this.anim = null; }
    for (const r of this.shown) out.set(r.slot, a && a.from.has(r.slot) ? lerpRect(a.from.get(r.slot), r, k) : r);
    if (this.drag) out.set(this.drag.slot, scaled(this.drag.rect, lookNow(this.drag.fx).k));
    return out;
  }

  /** Where this screen shows each tile ([{slot, x, y, w, h}] in drawing order, mvview.js arrange): eased there over `ms`
   *  from where each is drawn now. */
  setShown(rects, ms = 0) {
    const from = this._rectsNow();
    this.shown = Array.isArray(rects) ? rects : [];
    this.drag = null;
    this.anim = ms > 0 && from.size ? { from, at: performance.now(), ms } : null;
    this.dirty = true;
  }
  /** The packings of the sheet, as the server keeps them ([{s, cells}], mvview.js mergeEpochs). */
  setEpochs(list) { this.epochs = Array.isArray(list) ? list : []; this.dirty = true; }
  /** Tile `slot` under the finger, drawn at `rect` (sheet pixels), looking `look` ('' or 'hot': over the Remove target),
   *  eased there over `ms`; null: let go. */
  setDrag(slot, rect, look = '', ms = 0) {
    if (!rect) { this.drag = null; this.dirty = true; return; }
    const was = this.drag && this.drag.slot === slot ? this.drag : null, to = LOOKS[look] || LOOKS[''];
    const fx = !was ? { from: to, to, at: 0, ms: 0 } : was.look !== look ? { from: lookNow(was.fx), to, at: performance.now(), ms } : was.fx;
    this.drag = { slot, rect, look, fx };
    this.dirty = true;
  }
  /** The tile being dragged was let go over the Remove target: it falls away there over `ms` (it is no longer shown). */
  dropOut(slot, ms = 0) {
    const d = this.drag;
    this.drag = null;
    this.out = d && d.slot === slot && ms > 0 ? { slot, rect: d.rect, fx: { from: lookNow(d.fx), to: LOOKS.gone, at: performance.now(), ms } } : null;
    this.dirty = true;
  }
  /** The dark at the foot of the screen, in (`on`) or out, over `ms`. */
  setShade(on, ms = 0) {
    const v = shadeNow(this.shade), to = on ? 1 : 0;
    if (this.shade && this.shade.to === to) return;
    this.shade = { from: v, to, at: performance.now(), ms };
    this.dirty = true;
  }
  /** Stop drawing tile `slot` from the stream (and stop hearing it): what it showed last stays, until thaw(). */
  freeze(slot) {
    if (this.frozen.has(slot)) return;
    const c = cellOf(epochAt(this.epochs, this.lastTs), slot);
    if (this.last && c) { try { this.frozen.set(slot, { frame: this.last.clone(), cell: c }); } catch {} }
    this.muteSlot(slot, true);
    this.dirty = true;
  }
  thaw(slot) {
    const f = this.frozen.get(slot);
    if (f) { try { f.frame.close(); } catch {} this.frozen.delete(slot); }
    this.muteSlot(slot, false);
    this.dirty = true;
  }
  muteSlot(slot, on) { if (on) this.muted.add(slot); else this.muted.delete(slot); this._gains(); }
  _tick() {
    this.drew = false;
    if (this.next && !this.destroyed) this._nextTurn();
    super._tick();
    if (this.destroyed) return;
    if (this.lanes.size) this._laneTurn();
    if (!this.drew && (this.dirty || this.anim) && this.last) this._compose(); // (nothing new from the stream: the last picture again)
    if (this.onTick) this.onTick();
  }
}
