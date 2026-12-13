// The game's audio player, on the browser's audio thread (an AudioWorklet).
// Decoded audio arrives from the page in bursts, whenever the network and the
// page get to it; this plays it out at a steady pace from a small buffer:
//
// - starts once ~60 ms is buffered; the target grows a little after each
//   underrun (up to 160 ms) and shrinks back slowly while things go well;
// - runs up to 0.5% fast or slow (1% after a burst) to hold its target, so the
//   console's clock and the car's never drift into a gap (not audible);
// - fades out when it runs dry and back in when audio returns, instead of
//   clicking; trims a buffer that got too deep after a burst.
//
// The page posts {pcm: [Float32Array, ...], rate} and gets {stats} back twice a second.

const CAP = 1 << 17; // ~2.7 s at 48 kHz, per channel
const MIN_TARGET = 0.04, START_TARGET = 0.06, MAX_TARGET = 0.16; // seconds
const FADE = 0.005; // seconds

class GameAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = [new Float32Array(CAP), new Float32Array(CAP)];
    this.written = 0; // samples written (input rate)
    this.pos = 0; // read position, fractional (input rate)
    this.inRate = sampleRate;
    this.target = START_TARGET;
    this.playing = false;
    this.gainIn = 0; // fade-in after a start or an underrun
    this.smooth = 0; // smoothed buffer level, seconds
    this.calm = 0; // seconds since the last underrun
    this.win = this.freshWindow();
    this.sinceReport = 0;
    this.port.onmessage = (e) => this.push(e.data);
  }

  freshWindow() { return { underruns: 0, trimmedMs: 0, levelMin: Infinity, levelMax: 0, levelSum: 0, blocks: 0, silentBlocks: 0 }; }

  push(m) {
    if (!m || !m.pcm || !m.pcm.length) return;
    if (m.rate) this.inRate = m.rate;
    const n = m.pcm[0].length, l = m.pcm[0], r = m.pcm[1] || l;
    for (let i = 0; i < n; i++) {
      const k = (this.written + i) & (CAP - 1);
      this.buf[0][k] = l[i];
      this.buf[1][k] = r[i];
    }
    this.written += n;
    if (this.written - this.pos > CAP - 256) this.pos = this.written - (CAP - 256); // never read overwritten audio
  }

  process(_inputs, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0], n = L.length;
    const level = (this.written - this.pos) / this.inRate; // seconds buffered
    this.smooth += (level - this.smooth) * 0.02;
    const w = this.win;
    w.levelMin = Math.min(w.levelMin, level); w.levelMax = Math.max(w.levelMax, level); w.levelSum += level; w.blocks++;

    if (!this.playing) {
      if (level >= this.target) { this.playing = true; this.gainIn = 0; this.smooth = level; }
      else { L.fill(0); if (R !== L) R.fill(0); w.silentBlocks++; this.report(n); return true; }
    }
    // Too deep after a burst: drop back to the target (a short dip, not a skip you hear for long).
    if (level > this.target + 0.25) {
      const drop = (level - this.target) * this.inRate;
      this.pos += drop; w.trimmedMs += drop / this.inRate * 1000; this.gainIn = 0; this.smooth = this.target;
    }
    // Speed: up to ±0.5% to hold the target (±1% while more than 40 ms off, to work off a
    // burst sooner); the base ratio converts the console's rate to the car's.
    const err = this.smooth - this.target, lim = Math.abs(err) > 0.04 ? 0.01 : 0.005;
    const adjust = 1 + Math.max(-lim, Math.min(lim, err * 0.15));
    const step = (this.inRate / sampleRate) * adjust;
    this.adjust = adjust;
    const fadeN = FADE * this.inRate, inStep = 1 / (FADE * sampleRate);
    for (let i = 0; i < n; i++) {
      const left = this.written - this.pos;
      if (left < 2) { // ran dry: silence until the buffer refills
        L.fill(0, i); if (R !== L) R.fill(0, i);
        this.playing = false; w.underruns++; this.calm = 0;
        this.target = Math.min(MAX_TARGET, this.target + 0.02);
        break;
      }
      const p = Math.floor(this.pos), f = this.pos - p, a = p & (CAP - 1), b = (p + 1) & (CAP - 1);
      const g = Math.min(this.gainIn, left < fadeN ? left / fadeN : 1); // fade out as it runs dry
      L[i] = (this.buf[0][a] * (1 - f) + this.buf[0][b] * f) * g;
      if (R !== L) R[i] = (this.buf[1][a] * (1 - f) + this.buf[1][b] * f) * g;
      if (this.gainIn < 1) this.gainIn = Math.min(1, this.gainIn + inStep);
      this.pos += step;
    }
    // A long calm spell: ask for less delay again.
    this.calm += n / sampleRate;
    if (this.calm > 10) { this.calm = 0; this.target = Math.max(MIN_TARGET, this.target - 0.005); }
    this.report(n);
    return true;
  }

  report(n) {
    this.sinceReport += n;
    if (this.sinceReport < sampleRate / 2) return;
    this.sinceReport = 0;
    const w = this.win;
    this.port.postMessage({ stats: {
      underruns: w.underruns, trimmedMs: Math.round(w.trimmedMs), silentBlocks: w.silentBlocks,
      levelMs: Math.round(w.levelSum / Math.max(1, w.blocks) * 1000), levelMinMs: Math.round((w.levelMin === Infinity ? 0 : w.levelMin) * 1000), levelMaxMs: Math.round(w.levelMax * 1000),
      targetMs: Math.round(this.target * 1000), speedPpm: Math.round(((this.adjust || 1) - 1) * 1e6),
    } });
    this.win = this.freshWindow();
  }
}

registerProcessor('tc-game-audio', GameAudio);
