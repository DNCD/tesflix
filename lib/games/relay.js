// What the PlayStation and PC streams share: the helpers (tc-chiaki, tc-moonlight)
// speak the same framing on stdout and stdin, [type u8][length u32 BE][payload]:
//   out: 1 video [flags][Annex B access unit], 2 audio (one Opus packet), 3 event JSON
//   in:  1 pad (16 bytes), 2 command text
// The car's WebSocket gets [type][payload] for video and audio, and the events as text.

import { adaptWatch, rungsUnder, ratesUnder } from './adapt.js';
import { startTranscoder } from './transcode.js';

// What a helper may say of the way between this server and the service, as numbers only (a helper's event is passed
// into the session's log): its round trip and how much that varies, loss and jitter of the picture's packets, the rate,
// resends and whole pictures asked for, and the helper's own time on a picture (its first packet to whole, whole to passed on).
export const SVC_FIELDS = ['rttMs', 'rttVarMs', 'lostPct', 'jitterMs', 'kbps', 'nacks', 'plis', 'assembleMs', 'heldMs', 'heldFrames'];
export function svcFigures(o) {
  const out = {};
  for (const k of SVC_FIELDS) { const v = o && o[k]; if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e7) out[k] = Math.round(v * 10) / 10; }
  return out;
}

// A hardware encoder that wouldn't start is not tried again (until the server restarts).
let softOnly = false;

/** Write one frame to a helper's stdin. */
export function sendFrame(proc, type, payload) {
  if (!proc.stdin.writable) return;
  const head = Buffer.alloc(5);
  head[0] = type;
  head.writeUInt32BE(payload.length, 1);
  try { proc.stdin.write(Buffer.concat([head, payload])); } catch {}
}

/** A stdout parser: feed it chunks, it calls onFrame(type, payload) per whole frame. */
export function frameParser(onFrame) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 5) {
      const len = buf.readUInt32BE(1);
      if (buf.length < 5 + len) break;
      const type = buf[0];
      const payload = buf.subarray(5, 5 + len);
      buf = buf.subarray(5 + len);
      onFrame(type, payload);
    }
  };
}

// Annex B: does this access unit start a new picture the decoder can begin at?
export function isKeyframe(au, hevc) {
  for (let i = 0; i + 4 < au.length && i < 4096; i++) {
    if (au[i] === 0 && au[i + 1] === 0 && (au[i + 2] === 1 || (au[i + 2] === 0 && au[i + 3] === 1))) {
      const n = au[i + 2] === 1 ? i + 3 : i + 4;
      if (hevc) { const t = (au[n] >> 1) & 0x3f; if (t >= 16 && t <= 21) return true; if (t === 32 || t === 33 || t === 34) continue; }
      else { const t = au[n] & 0x1f; if (t === 5 || t === 7) return true; }
    }
  }
  return false;
}

// Is the connection keeping up? Fed once per 2 s window with how many video frames had to
// be dropped; answers true when 3 of the last 5 windows dropped some (not in the first
// 10 s, when a stream is still settling, and at most once every 30 s).
export function slowWatch(now = Date.now()) {
  const began = now;
  let hist = [], toldAt = -Infinity;
  return (skipped, at = Date.now()) => {
    hist.push(skipped > 0);
    if (hist.length > 5) hist.shift();
    if (at - began < 10000 || at - toldAt < 30000 || hist.filter(Boolean).length < 3) return false;
    toldAt = at; hist = [];
    return true;
  };
}

// The NAL unit types at the front of an Annex B access unit.
function nalTypes(au, hevc) {
  const out = [];
  for (let i = 0; i + 3 < au.length && i < 4096 && out.length < 32; i++) {
    if (au[i] === 0 && au[i + 1] === 0 && au[i + 2] === 1) { out.push(hevc ? (au[i + 3] >> 1) & 0x3f : au[i + 3] & 0x1f); i += 2; }
  }
  return out;
}
const isParam = (t, hevc) => (hevc ? t >= 32 && t <= 34 : t === 7 || t === 8);
const isPicture = (t, hevc) => (hevc ? t < 32 : t >= 1 && t <= 5);

/**
 * Pass a helper's stdout to the car. Too much waiting to be sent (a slow
 * network): drop video until the next keyframe rather than fall further behind.
 * opts: {tel, hevc() -> bool, onEvent(text) -> true to swallow it,
 *        adapt: the picture follows the vehicle's connection (Auto quality), without connecting again:
 *          {height, fps, kbps} of the source: this server makes smaller pictures of it (transcode.js), or
 *          {kbps, setKbps(kbps), on()}: the service is asked for less, and makes the picture itself (Xbox); `on`: whether
 *          to fit it just now (a fixed quality chosen during the game: not, until Auto is chosen again)}
 * Returns {win, done(), pong(n)}: win is the current 2 s telemetry window (callers add
 * their own counters), done() stops the window timer and logs the last one, pong(n) answers
 * the page's {"cmd":"ping","n":n} (public/game.js: the round trip to this server), best() goes back to the source's own.
 * A helper's {"t":"svc",...} event (the way between this server and the service: its round trip and
 * loss, tc-xcloud.mjs, tc-moonlight.c, tc-chiaki.c) is kept for the session's log, not passed on.
 */
export function relayToCar(proc, ws, { tel, hevc, onEvent, adapt }) {
  // What the server sent in each 2 s window (written to the session's telemetry).
  const win = { vSent: 0, vBytes: 0, vSkipped: 0, keyframes: 0, aSent: 0, aBytes: 0, backlogMax: 0, idrAsked: 0, carIdr: 0 };
  let svc = null, svcAt = 0, winAt = Date.now();
  // Without `adapt` the car is told when the connection can't keep up (it connects again a step lower).
  const slow = slowWatch();
  const line = () => {
    const now = Date.now();
    const o = { t: 'server', ...win, backlogMs: backlogMs(win.backlogMax, win.vBytes + win.aBytes, now - winAt), ...(adapt ? { level: cur.level } : {}), ...(svc && now - svcAt < 5000 ? { svc } : {}) };
    winAt = now;
    return o;
  };
  const winTimer = setInterval(() => {
    tel.log(line());
    if (!adapt && slow(win.vSkipped) && ws.readyState === 1) { tel.log({ t: 'event', ev: 'slow' }); ws.send(JSON.stringify({ t: 'slow' })); }
    for (const k in win) win[k] = 0;
  }, 2000);

  // ---- the picture's level (adapt) ----
  const levels = !adapt ? [] : [{ kbps: adapt.kbps, height: adapt.height, fps: adapt.fps }, ...(adapt.setKbps ? ratesUnder(adapt.kbps) : rungsUnder(adapt))];
  const watch = levels.length > 1 ? adaptWatch(levels) : null;
  let cur = { level: 0, tx: null }, next = null, sentSince = 0, srcParams = null, txCodec = false, nextTimer = null;
  const tell = (why) => {
    const l = levels[cur.level];
    tel.log({ t: 'event', ev: 'quality', level: cur.level, height: l.height, fps: l.fps, kbps: l.kbps, why, carries: watch.cap() || undefined });
    if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'quality', level: cur.level, height: l.height || 0, fps: l.fps || 0, kbps: l.kbps }));
  };
  const out = (payload, key) => { // one picture to the vehicle: [flags][access unit]
    if (ws.readyState !== 1) return;
    if (key) win.keyframes++;
    win.vSent++; win.vBytes += payload.length; sentSince += payload.length;
    ws.send(Buffer.concat([Buffer.from([1]), payload]), { binary: true });
    if (ws.bufferedAmount > win.backlogMax) win.backlogMax = ws.bufferedAmount;
  };
  const codecTo = (h265) => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'video', codec: h265 ? 'h265' : 'h264' })); };
  const dropNext = () => { clearTimeout(nextTimer); if (next && next.tx) next.tx.stop(); next = null; };
  // A smaller picture made here: started now, fed from the source's next keyframe, and
  // shown from its own first picture (the vehicle sees the old one until then).
  function goTo(level, why, encoder) {
    dropNext();
    if (adapt.setKbps) { // (the service makes it: only the rate asked of it changes)
      adapt.setKbps(levels[level].kbps);
      cur = { level, tx: null }; tell(why); watch.changed(level);
      return;
    }
    const me = { level, tx: null, fed: false, why };
    if (level > 0) {
      me.tx = startTranscoder({
        from: { codec: hevc() ? 'h265' : 'h264', height: adapt.height, fps: adapt.fps }, to: levels[level], ...(encoder ? { encoder } : {}),
        onFrame: (au, key) => {
          if (next === me) { // its first picture: from here on the vehicle gets this one
            if (!key) return;
            clearTimeout(nextTimer);
            if (cur.tx) cur.tx.stop();
            cur = me; next = null;
            if (hevc() && !txCodec) codecTo(false);
            txCodec = true;
            tell(why); watch.changed(level);
          }
          if (cur === me) out(Buffer.concat([Buffer.from([0]), au]), key);
        },
        onExit: (early, err) => {
          tel.log({ t: 'event', ev: 'transcoder ended', level, early, encoder: me.tx.encoder, err });
          if (next === me) {
            next = null; clearTimeout(nextTimer);
            // An encoder this machine can't run: the plain one, from here on.
            if (early && me.tx.encoder !== 'libx264') { softOnly = true; return goTo(level, why, 'libx264'); }
            watch.failed();
          } else if (cur === me) goTo(0, 'the smaller picture stopped'); // back to the source's own
        },
      });
      // No picture from it in 4 s: given up (the vehicle still has the old one).
      nextTimer = setTimeout(() => { if (next === me) { tel.log({ t: 'event', ev: 'transcoder gave nothing', level }); dropNext(); watch.failed(); } }, 4000);
    }
    next = me;
    win.idrAsked++; sendFrame(proc, 2, Buffer.from('idr'));
  }
  const adaptTimer = !watch ? null : setInterval(() => {
    if (ws.readyState !== 1 || (adapt.on && !adapt.on())) return;
    const to = watch(ws.bufferedAmount, sentSince);
    sentSince = 0;
    if (to != null) goTo(to, to > cur.level ? 'the connection fell behind' : 'the connection has room', softOnly ? 'libx264' : undefined);
  }, 100);

  let skipping = false;
  proc.stdout.on('data', frameParser((type, payload) => {
    if (ws.readyState !== 1) return;
    if (type === 3) {
      const text = payload.toString('utf8');
      if (/^\{"t":"svc"/.test(text)) { // (every 2 s: into the server line and the route delay, not a line of its own)
        try { svc = svcFigures(JSON.parse(text)); svcAt = Date.now(); if (tel.service) tel.service(svc); } catch {}
        return;
      }
      if (!/"t":"rumble"/.test(text)) { try { tel.log({ t: 'event', ...JSON.parse(text) }); } catch {} }
      if (onEvent && onEvent(text)) return;
      ws.send(text);
      return;
    }
    if (type === 2) {
      win.aSent++; win.aBytes += payload.length; sentSince += payload.length;
      ws.send(Buffer.concat([Buffer.from([type]), payload]), { binary: true });
      return;
    }
    if (type !== 1) return;
    const h = hevc(), au = payload.subarray(1);
    const key = isKeyframe(au, h);
    let types = null;
    if (watch && key) {
      types = nalTypes(au, h);
      // A console sends its parameter sets once, by themselves: kept, for a picture begun later.
      if (types.some(t => isParam(t, h)) && !types.some(t => isPicture(t, h))) srcParams = Buffer.from(au);
    }
    // A change waiting for the source's keyframe begins with it.
    if (next && !next.fed && key) {
      next.fed = true;
      if (next.tx) { if (srcParams && !types.some(t => isParam(t, h))) next.tx.write(srcParams); }
      else { // back to the picture as it comes
        if (cur.tx) cur.tx.stop();
        const why = next.why;
        cur = next; next = null;
        if (txCodec) { txCodec = false; if (h) codecTo(true); if (srcParams && !types.some(t => isParam(t, h))) out(Buffer.concat([Buffer.from([0]), srcParams]), false); }
        skipping = false;
        tell(why); watch.changed(0);
      }
    }
    if (next && next.fed && next.tx) next.tx.write(au);
    // Too much waiting: nothing more until the source's next keyframe. (How much is too much follows the picture's rate: about 0.8 s of it.)
    const limit = watch ? Math.max(200e3, Math.min(1.5e6, levels[cur.level].kbps * 100)) : 1.5e6;
    if (ws.bufferedAmount > limit && !key) { win.vSkipped++; if (!skipping) { skipping = true; win.idrAsked++; sendFrame(proc, 2, Buffer.from('idr')); } return; }
    if (key) skipping = false;
    else if (skipping) { win.vSkipped++; return; }
    // A smaller picture is on its way: the larger one is held back meanwhile, or it only adds to the wait.
    if (next && next.level > cur.level && !adapt.setKbps) { win.vSkipped++; return; }
    if (cur.tx) cur.tx.write(au);
    else out(payload, key);
  }));
  return {
    win,
    best() { if (watch && cur.level > 0) goTo(0, 'a fixed quality was chosen'); },
    done() { clearInterval(winTimer); clearInterval(adaptTimer); dropNext(); if (cur.tx) cur.tx.stop(); tel.log(line()); },
    // Sent at once, so it waits behind whatever is already queued for the vehicle: its round trip includes the backlog.
    pong(n) { if (ws.readyState === 1 && Number.isInteger(n) && n >= 0 && n < 1e7) { try { ws.send(JSON.stringify({ t: 'pong', n })); } catch {} } },
  };
}

/** About how long the socket's worst backlog of the window would take to go, at the rate the window sent (ms; null when nothing was sent). */
export function backlogMs(backlogBytes, sentBytes, windowMs) {
  if (!sentBytes || !windowMs) return backlogBytes ? null : 0;
  return Math.round(backlogBytes / (sentBytes / windowMs));
}
