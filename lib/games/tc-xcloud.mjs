// tc-xcloud: the Xbox stream helper, for Cloud Gaming and for a person's own console (Remote Play). Run by lib/games/xbox.js as its own
// process, it speaks the framing the PlayStation and PC helpers speak (relay.js):
//   stdout  [type u8][length u32 BE][payload]
//           1 video  [flags u8: 1 = frames were lost][H.264 access unit, Annex B]
//           2 audio  one Opus packet (48 kHz stereo)
//           3 event  JSON: {"t":"video",...} {"t":"audio",...} {"t":"connected"}
//                    {"t":"rumble","l":0,"r":0,"lt":0,"rt":0} {"t":"quit","error":true,"reason":"..."}
//                    {"t":"svc",...} every 2 s: the way to the service (svcFromStats, below; relay.js keeps it for the log)
//   stdin   1 pad    16 bytes: buttons u32 (the car's PlayStation-layout bits), l2 u8, r2 u8,
//                    lx ly rx ry i16, little-endian (y down is positive)
//           2 command text: the first is "start <json>" {base, token, path, width, height, kbps},
//                    (home: a console of the person's own, reached across home routers), then "idr", "home", "stop"
// The session (asking for it, claiming it) is xbox.js's job; this connects to it by WebRTC
// (the `werift` package), turns the H.264 packets back into whole frames, and sends the
// controller on the service's input channel.
import { frameParser } from './relay.js';

const out = (type, ...parts) => {
  const len = parts.reduce((n, p) => n + p.length, 0), head = Buffer.alloc(5);
  head[0] = type; head.writeUInt32BE(len, 1);
  process.stdout.write(Buffer.concat([head, ...parts]));
};
const event = (o) => out(3, Buffer.from(JSON.stringify(o)));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let ended = false;
function quit(reason, error = true) {
  if (ended) return; ended = true;
  event({ t: 'quit', error, reason });
  setTimeout(() => process.exit(error ? 1 : 0), 150);
}

// ---- H.264 over RTP (RFC 6184) back into access units ------------------------------------
// onFrame(au, lost, stamp, firstAt): firstAt is when the picture's first packet came (the `at` passed with it), so the
// time a whole picture takes to arrive can be told.
const START = Buffer.from([0, 0, 0, 1]);
export function depacketizer(onFrame) {
  let parts = [], ts = null, lastSeq = null, broken = false, lost = false, fu = false, firstAt = 0;
  const flush = (stamp) => {
    if (parts.length && !broken) { onFrame(Buffer.concat(parts), lost, stamp, firstAt); lost = false; } else if (parts.length || broken) lost = true;
    parts = []; broken = false; fu = false;
  };
  return (seq, timestamp, marker, p, at = 0) => {
    const fresh = ts === null || timestamp !== ts; // (a new picture's first packet)
    if (ts !== null && timestamp !== ts) flush(ts); // (the last packet of the frame before never came)
    if (fresh) firstAt = at;
    if (lastSeq !== null && seq !== ((lastSeq + 1) & 0xffff)) broken = parts.length > 0 || fu || broken, lost = true;
    lastSeq = seq; ts = timestamp;
    if (p.length < 2) return;
    const type = p[0] & 0x1f;
    if (type >= 1 && type <= 23) parts.push(START, p);
    else if (type === 24) { // STAP-A: several small units in one packet
      for (let i = 1; i + 2 <= p.length;) { const n = p.readUInt16BE(i); i += 2; if (i + n > p.length) break; parts.push(START, p.subarray(i, i + n)); i += n; }
    } else if (type === 28) { // FU-A: one unit over several packets
      const start = p[1] & 0x80, end = p[1] & 0x40;
      if (start) { parts.push(START, Buffer.from([(p[0] & 0xe0) | (p[1] & 0x1f)]), p.subarray(2)); fu = true; }
      else if (fu) parts.push(p.subarray(2));
      else broken = true; // its beginning was lost
      if (end) fu = false;
    }
    if (marker) { flush(timestamp); ts = null; }
  };
}

// ---- The controller, as the service's input channel takes it --------------------------------
const PS = { cross: 1 << 0, circle: 1 << 1, square: 1 << 2, triangle: 1 << 3, left: 1 << 4, right: 1 << 5, up: 1 << 6, down: 1 << 7, l1: 1 << 8, r1: 1 << 9, l3: 1 << 10, r3: 1 << 11, options: 1 << 12, create: 1 << 13, touchpad: 1 << 14, ps: 1 << 15 };
const XB = { nexus: 2, menu: 4, view: 8, a: 16, b: 32, x: 64, y: 128, up: 256, down: 512, left: 1024, right: 2048, lb: 4096, rb: 8192, ls: 16384, rs: 32768 };
const MAP = [[PS.cross, XB.a], [PS.circle, XB.b], [PS.square, XB.x], [PS.triangle, XB.y], [PS.up, XB.up], [PS.down, XB.down], [PS.left, XB.left], [PS.right, XB.right],
  [PS.l1, XB.lb], [PS.r1, XB.rb], [PS.l3, XB.ls], [PS.r3, XB.rs], [PS.options, XB.menu], [PS.create, XB.view], [PS.touchpad, XB.view], [PS.ps, XB.nexus]];
/** The car's 16-byte pad state as one 23-byte gamepad report of the service's. */
export function padReport(pad, extra = 0, home = false) {
  const b = pad.readUInt32LE(0);
  let mask = extra; for (const [from, to] of MAP) if (b & from) mask |= to;
  const o = Buffer.alloc(23);
  o[0] = 0;                                   // which controller
  o.writeUInt16LE(mask, 1);
  o.writeInt16LE(pad.readInt16LE(6), 3);      // left stick x
  o.writeInt16LE(flip(pad.readInt16LE(8)), 5); // left stick y (up is positive for Xbox)
  o.writeInt16LE(pad.readInt16LE(10), 7);
  o.writeInt16LE(flip(pad.readInt16LE(12)), 9);
  o.writeUInt16LE(pad[4] * 257, 11);          // left trigger, 0..65535
  o.writeUInt16LE(pad[5] * 257, 13);
  // What kind of controller it is. A console is sent what Microsoft's own page sends one.
  o.writeUInt32LE(home ? 4096 : 0, 15);       // "physical physicality"
  o.writeUInt32LE(home ? 0 : 1, 19);          // "virtual physicality": 1, or the cloud takes it for no controller
  return o;
}
const flip = (v) => Math.max(-32767, Math.min(32767, -v));
const REPORT = { metadata: 1, gamepad: 2, clientMetadata: 8, vibration: 128 };
/** A vibration report from the service's input channel as {l, r, lt, rt, ms}: the two main motors and the
 *  triggers' 0..255, and for how long. null when it isn't one. (13 bytes: type u16, kind, controller, four
 *  motors in percent (left, right, left trigger, right trigger), duration u16, delay u16, repeats.) */
export function rumbleReport(m) {
  if (!m || m.length < 13 || m.readUInt16LE(0) !== REPORT.vibration) return null;
  const pc = (v) => Math.round(Math.min(100, v) * 255 / 100);
  const ms = Math.min(5000, (m.readUInt16LE(8) || 0) * ((m[12] || 0) + 1));
  return { l: pc(m[4]), r: pc(m[5]), lt: pc(m[6]), rt: pc(m[7]), ms };
}
function inputPacket(seq, sections) {
  let type = 0; for (const s of sections) type |= s.type;
  const head = Buffer.alloc(14);
  head.writeUInt16LE(type, 0); head.writeUInt32LE(seq >>> 0, 2); head.writeDoubleLE(performance.now(), 6);
  return Buffer.concat([head, ...sections.sort((a, b) => a.type - b.type).map(s => s.body)]);
}

// ---- The cloud's side of each frame, and its newer input -------------------------------------------
/** A frame-times section as the cloud takes it: a count, then per frame seven u32, all but the first in tenths of a
 *  millisecond: the frame's key (its RTP time), its first packet, whole, decoded, shown, this report's sending, and now.
 *  frames: [{key, first, whole, decoded, shown}] in ms of performance.now(). */
export function frameTimesBody(frames, sentAt, now) {
  const tenths = (ms) => Math.round(ms * 10) >>> 0;
  const body = Buffer.alloc(1 + frames.length * 28); body[0] = frames.length;
  frames.forEach((f, i) => {
    const o = 1 + i * 28;
    body.writeUInt32LE(f.key >>> 0, o);
    [f.first, f.whole, f.decoded, f.shown, sentAt, now].forEach((v, k) => body.writeUInt32LE(tenths(v), o + 4 + k * 4));
  });
  return body;
}
// Each button's place in the newer report, by its bit in the older one.
const COUNTED = [[XB.up, 0], [XB.down, 1], [XB.left, 2], [XB.right, 3], [XB.menu, 4], [XB.view, 5], [XB.ls, 6], [XB.rs, 7], [XB.lb, 8], [XB.rb, 9], [XB.nexus, 10], [XB.a, 12], [XB.b, 13], [XB.x, 14], [XB.y, 15]];
/** The controller as the cloud's newer input keeps it: per button a count of its presses and releases (a byte each),
 *  then triggers, sticks and the two "physicality" words. `prev` is the state before (null: none yet); the counts
 *  carry on from it. pad: the vehicle's 16 bytes; extra: buttons to hold as well (Xbox bits). */
export function gamepadState(prev, pad, extra = 0) {
  const b = pad.readUInt32LE(0);
  let mask = extra; for (const [from, to] of MAP) if (b & from) mask |= to;
  const counts = Uint8Array.from(prev ? prev.counts : new Uint8Array(16));
  const was = prev ? prev.mask : 0;
  for (const [bit, at] of COUNTED) if ((mask & bit) !== (was & bit)) counts[at] = (counts[at] + 1) & 0xff;
  return { mask, counts, lt: pad[4] * 257, rt: pad[5] * 257, lx: pad.readInt16LE(6), ly: flip(pad.readInt16LE(8)), rx: pad.readInt16LE(10), ry: flip(pad.readInt16LE(12)), physical: 0, virtual: 1 };
}
export const sameGamepad = (a, b) => !!a && !!b && a.lt === b.lt && a.rt === b.rt && a.lx === b.lx && a.ly === b.ly && a.rx === b.rx && a.ry === b.ry && a.counts.every((v, i) => v === b.counts[i]);
/** One report of the newer input (type 512): input frame `frameId` with the controller `g` (null: none), for channel
 *  version `version` (9 or 10: 10 adds the lock keys' byte). Header: type u16, token u32, time f64 (ms). */
export function unreliableReport(version, token, frameId, g, at = performance.now()) {
  const head = Buffer.alloc(14); head.writeUInt16LE(512, 0); head.writeUInt32LE(token >>> 0, 2); head.writeDoubleLE(at, 6);
  const body = Buffer.alloc(4 + 1 + (g ? 37 : 0) + 3 + (version >= 10 ? 1 : 0) + 1);
  let o = body.writeUInt32LE(frameId >>> 0, 0);
  body[o++] = g ? 1 : 0;
  if (g) {
    body[o++] = 0; // (which controller)
    for (let i = 0; i < 16; i++) body[o++] = g.counts[i];
    o = body.writeUInt16LE(g.lt, o); o = body.writeUInt16LE(g.rt, o);
    o = body.writeInt16LE(g.lx, o); o = body.writeInt16LE(g.ly, o); o = body.writeInt16LE(g.rx, o); o = body.writeInt16LE(g.ry, o);
    o = body.writeUInt32LE(g.physical >>> 0, o); o = body.writeUInt32LE(g.virtual >>> 0, o);
  }
  // No pointers, keyboard or mouse (and, from version 10, no lock keys), then the closing byte: all zero already.
  return Buffer.concat([head, body]);
}
/** What the service sent on an input channel, read: {type, height, width} for its screen size (16), {type, frameId}
 *  for an input frame it has taken (1024), else {type}. null when too short. Its type is a u16 from version 8. */
export function readInputReport(m, version = 8) {
  if (!m || m.length < (version >= 8 ? 2 : 1)) return null;
  const type = version >= 8 ? m.readUInt16LE(0) : m[0], at = version >= 8 ? 2 : 1;
  if (type & 16) return m.length >= at + 8 ? { type, height: m.readUInt32LE(at), width: m.readUInt32LE(at + 4) } : null;
  if (type & 1024) return m.length >= at + 4 ? { type, frameId: m.readUInt32LE(at) } : null;
  return { type };
}
// The message channel's targets Microsoft's player has a handler for. Anything else is answered "Unhandled", as it
// answers; a request (a transaction) for one of these that this player can't show is declined.
const HANDLED = ['/streaming/systemUi/messages', '/streaming/properties/titleinfo', '/streaming/touchcontrols', '/streaming/prototypes/stateshare', '/streaming/sessionLifetimeManagement/serverInitiatedDisconnect'];
/** The answer owed to one message from the service on the message channel, or null when none is owed. */
export function messageReply(j) {
  if (!j || typeof j.id !== 'string' || (j.type !== 'Message' && j.type !== 'TransactionStart')) return null;
  const target = String(j.target || '');
  if (!HANDLED.some(s => target === s || target.startsWith(s + '/'))) return { id: j.id, type: 'Unhandled', target, cv: '' };
  if (j.type === 'Message') return null;
  if (target === '/streaming/sessionLifetimeManagement/serverInitiatedDisconnect') return { type: 'TransactionComplete', content: '', id: j.id, cv: '' };
  return { type: 'ReceiverCancel', id: j.id, cv: '' };
}
/** The picture's size as the cloud is told it: millimetres at a desktop's 96 dots an inch, and pixels. */
export function screenSize(width, height) {
  const mm = (px) => Math.trunc(px / (96 / 2.54) * 10);
  return { horizontal: mm(width), vertical: mm(height), preferredWidth: width, preferredHeight: height, safeAreaLeft: 0, safeAreaTop: 0, safeAreaRight: width, safeAreaBottom: height, supportsCustomResolution: true };
}

// ---- The way to the service, for the session's log -------------------------------------------
/**
 * From werift's getStats() (a Map of RTCStats): the round trip on the chosen pair (werift's own STUN checks, every few
 * seconds), and since `prev` (the last call's `totals`; null: since the start) the picture's loss in percent, its rate,
 * the resends (NACKs) and whole pictures (PLIs) this side asked for; the packets' jitter as it stands. `ms`: the period.
 * Numbers only: never an address (the candidates' are in the same report, and are not read).
 */
export function svcFromStats(report, prev, ms) {
  let rtt = null, anyRtt = null, v = null;
  report.forEach((r) => {
    if (r.type === 'candidate-pair' && typeof r.currentRoundTripTime === 'number') { if (r.nominated) rtt = r.currentRoundTripTime; else if (anyRtt == null && r.state === 'succeeded') anyRtt = r.currentRoundTripTime; }
    if (r.type === 'inbound-rtp' && r.kind === 'video') v = r;
  });
  rtt = rtt ?? anyRtt;
  const totals = v ? { got: v.packetsReceived || 0, lost: Math.max(0, v.packetsLost || 0), bytes: v.bytesReceived || 0, nacks: v.nackCount || 0, plis: v.pliCount || 0 } : null;
  const p = prev || { got: 0, lost: 0, bytes: 0, nacks: 0, plis: 0 }, d = (k) => (totals ? Math.max(0, totals[k] - p[k]) : 0);
  const out = { t: 'svc' };
  if (rtt != null) out.rttMs = Math.round(rtt * 1000 * 10) / 10;
  if (totals) {
    if (d('got') + d('lost') > 0) out.lostPct = Math.round((d('lost') / (d('got') + d('lost'))) * 1000) / 10;
    if (ms > 0) out.kbps = Math.round((d('bytes') * 8) / ms);
    out.nacks = d('nacks'); out.plis = d('plis');
    if (typeof v.jitter === 'number') out.jitterMs = Math.round(v.jitter * 1000 * 10) / 10;
  }
  return { out, totals: totals || prev };
}

// ---- The stream ------------------------------------------------------------------------------
async function run(cfg) {
  const W = await import('werift').catch(() => null);
  if (!W) return quit('Xbox Cloud Gaming isn’t in this build');
  const api = async (path, { method = 'GET', body } = {}) => {
    const r = await fetch(`${cfg.base}${cfg.path}${path}`, { method, headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json', 'x-gssv-client': 'XboxComBrowser' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
    return { ok: r.ok, status: r.status, j, text };
  };
  const cloud = !cfg.home;
  const say = (s) => { if (process.env.XC_DEBUG) process.stderr.write(s + String.fromCharCode(10)); };
  // The cloud: first the session's configuration, as Microsoft's player reads it. Its overrides say whether to use the
  // newer input channels and the statistics channel; it also says how often to tell the service we're still here.
  let overrides = {}, pulseS = 30;
  if (cloud) {
    const c = await api('/configuration').catch(() => null);
    let o = c && c.j && c.j.clientStreamingConfigOverrides;
    if (typeof o === 'string') { try { o = JSON.parse(o); } catch { o = null; } }
    overrides = o && typeof o === 'object' ? o : {};
    if (c && c.j && Number(c.j.keepAlivePulseInSeconds) > 0) pulseS = Math.max(10, Math.min(300, Number(c.j.keepAlivePulseInSeconds)));
    say(`CONFIG ${c ? c.status : 'failed'} keepAlivePulseInSeconds=${c && c.j ? c.j.keepAlivePulseInSeconds : ''} keys=${c && c.j ? Object.keys(c.j).join(',') : ''} overrides=${JSON.stringify(overrides).slice(0, 2000)}`);
  }
  const inCfg = overrides.inputConfiguration || {}, statsCfg = overrides.statisticsConfiguration || {};
  const useQos = statsCfg.useQosChannel === true, inputMax = Number(inCfg.inputChannelMaxVersion ?? 10);
  // A console is behind its home's router: both sides learn their public address from this, as Microsoft's own page does.
  const pc = new W.RTCPeerConnection({ iceServers: cfg.home ? [{ urls: 'stun:relay.communication.microsoft.com:3478' }] : [], codecs: {
    video: [new W.RTCRtpCodecParameters({ mimeType: 'video/H264', clockRate: 90000, rtcpFeedback: [W.useNACK(), W.usePLI(), W.useREMB()], parameters: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=4d0033' })],
    audio: [new W.RTCRtpCodecParameters({ mimeType: 'audio/opus', clockRate: 48000, channels: 2 })] } });
  const ch = {};
  const chan = (name, protocol, more = {}) => {
    ch[name] = pc.createDataChannel(name, { ordered: true, protocol, ...more });
    if (cloud) ch[name].stateChanged.subscribe((st) => say(`CHAN ${name} ${st}`));
    return ch[name];
  };
  const open = (name) => ch[name] && ch[name].readyState === 'open';

  // Frames: sent on as they complete; their times go back to the service, which sizes the picture by them.
  const timings = [];
  let frames = 0, askKey = () => {}, toldVideo = false, videoSsrc = 0, videoReceiver = null, assembled = 0, assembledN = 0;
  const depack = depacketizer((au, lost, stamp, firstAt) => {
    frames++;
    if (!toldVideo) { toldVideo = true; event({ t: 'video', codec: 'h264', width: cfg.width, height: cfg.height, fps: 60 }); greet(); }
    out(1, Buffer.from([lost ? 1 : 0]), au);
    if (lost) askKey();
    const now = performance.now();
    if (firstAt) { assembled += now - firstAt; assembledN++; } // (its first packet to whole and passed on)
    if (timings.length < 30) timings.push({ key: stamp, at: now, first: firstAt || now });
  });
  pc.addTransceiver('audio', { direction: 'sendrecv' }).onTrack.subscribe((track) => {
    let told = false;
    track.onReceiveRtp.subscribe((rtp) => { if (!told) { told = true; event({ t: 'audio', channels: 2, rate: 48000, frame: 960 }); } if (rtp.payload.length) out(2, rtp.payload); });
  });
  const vt = pc.addTransceiver('video', { direction: 'recvonly' });
  videoReceiver = vt.receiver;
  const dbg = { packets: 0, bytes: 0, types: {}, markers: 0, stamps: new Set(), pad: 0, ext: 0 };
  if (process.env.XC_DEBUG) setInterval(() => { process.stderr.write(`RTP ${JSON.stringify({ ...dbg, stamps: dbg.stamps.size, frames, ...(cloud ? { inputs: seen, padFrame, ackedFrame } : {}) })}` + String.fromCharCode(10)); dbg.stamps.clear(); }, 5000);
  vt.onTrack.subscribe((track) => track.onReceiveRtp.subscribe((rtp) => { dbg.packets++; dbg.bytes += rtp.payload.length; const ty = rtp.payload.length ? rtp.payload[0] & 0x1f : -1; dbg.types[ty] = (dbg.types[ty] || 0) + 1; if (rtp.header.marker) dbg.markers++; dbg.stamps.add(rtp.header.timestamp); if (rtp.header.padding) dbg.pad++; if (rtp.header.extension) dbg.ext++; videoSsrc = rtp.header.ssrc; depack(rtp.header.sequenceNumber, rtp.header.timestamp, rtp.header.marker, rtp.payload, performance.now()); }));
  // Every 2 s, the way to the service for the session's log (relay.js): werift's own figures, and the average time a
  // picture took from its first packet to whole. (It never carries an address.)
  let svcPrev = null, svcAt = performance.now();
  const svcTimer = setInterval(() => {
    if (pc.connectionState !== 'connected') return;
    const at = performance.now();
    pc.getStats().then((report) => {
      const { out: o, totals } = svcFromStats(report, svcPrev, at - svcAt);
      svcPrev = totals; svcAt = at;
      if (assembledN) o.assembleMs = Math.round((assembled / assembledN) * 10) / 10;
      assembled = 0; assembledN = 0;
      event(o);
    }).catch(() => {});
  }, 2000);
  svcTimer.unref && svcTimer.unref();

  // Input: the controller's state whenever it changes, and each frame's times, at most 125 times a second.
  let seq = 1, pad = null, padDirty = false, homeUntil = 0, homeWas = false, padSeen = false; // (the first button press is noted in the session's log)
  // The cloud agrees the input channels' versions in its answer (below). With the newer model (the configuration's
  // useUnreliableInput, and both newer channels agreed) what this player is goes on "reliableinput", and the frames'
  // times and the controller on "unreliableinput"; otherwise everything goes on "input", as for a console.
  let agreed = null, newer = false, inVer = 8;
  const metaTo = () => (newer ? 'unreliableinput' : 'input');
  // The first thing said is what this player is, as soon as the channel opens (how many fingers the screen takes: none).
  let introduced = false;
  const introduce = () => {
    const to = newer ? 'reliableinput' : 'input';
    if (introduced || !open(to) || (cloud && !agreed)) return;
    introduced = true;
    ch[to].send(inputPacket(seq++, [{ type: REPORT.clientMetadata, body: Buffer.from([0]) }]));
  };
  if (cloud) {
    chan('unreliableinput', '2.0', { ordered: false, maxRetransmits: 0 });
    chan('reliableinput', '2.0').stateChanged.subscribe((st) => { if (st === 'open') introduce(); });
  }
  chan('input', '1.0').stateChanged.subscribe((st) => { if (st === 'open') introduce(); });
  if (cloud) chan('chat', 'chatV1');
  // The newer model's controller: each change is an input frame of its own, said again every 16 ms until the service
  // says it has it (or a later one).
  let pads = null, padFrame = 0, ackedFrame = 0, sentFrame = 0, sentAt = 0, greeted = false;
  const sendNewer = (homeBtn) => {
    if (!greeted || !pad || !open('unreliableinput')) return;
    if (padDirty) {
      padDirty = false;
      const g = gamepadState(pads, pad, homeBtn ? XB.nexus : 0);
      if (!pads || !sameGamepad(g, pads)) { pads = g; padFrame++; }
    }
    if (!pads || padFrame <= ackedFrame) return;
    const now = performance.now();
    if (sentFrame === padFrame && now - sentAt < 16) return;
    try { ch.unreliableinput.send(unreliableReport(inVer, seq++, padFrame, pads)); sentFrame = padFrame; sentAt = now; } catch {}
  };
  // Vibration comes back on this channel (the cloud's newer model: either newer one). It is given a length; the vehicle
  // keeps one going until told to stop. The cloud also says the picture's size, and which input frames it has.
  let rumbleOff = null;
  const seen = {};
  const onInput = (name) => (m) => {
    if (typeof m === 'string') return;
    const b = Buffer.from(m);
    const r = rumbleReport(b);
    if (r) {
      clearTimeout(rumbleOff);
      event({ t: 'rumble', l: r.l, r: r.r, lt: r.lt, rt: r.rt });
      if ((r.l || r.r || r.lt || r.rt) && r.ms) rumbleOff = setTimeout(() => event({ t: 'rumble', l: 0, r: 0, lt: 0, rt: 0 }), r.ms);
      return;
    }
    if (!cloud) return;
    const rep = readInputReport(b, 8);
    if (rep && rep.frameId !== undefined && rep.frameId > ackedFrame) ackedFrame = Math.min(rep.frameId, padFrame);
    const k = `${name}:${rep ? rep.type : '?'}`; seen[k] = (seen[k] || 0) + 1;
    if (seen[k] <= 3) say(`IN ${k} ${b.length} ${b.subarray(0, 24).toString('hex')}`);
  };
  ch.input.onMessage.subscribe(onInput('input'));
  if (cloud) { ch.reliableinput.onMessage.subscribe(onInput('reliableinput')); ch.unreliableinput.onMessage.subscribe(onInput('unreliableinput')); }
  const pump = setInterval(() => {
    const to = cloud ? metaTo() : 'input';
    if (!open(to) || !introduced) return;
    const sections = [];
    if (timings.length) {
      let body;
      if (cloud) { // (the vehicle decodes and shows it: here a frame is as far as it gets when whole)
        const now = performance.now();
        body = frameTimesBody(timings.map(f => ({ key: f.key, first: f.first, whole: f.at, decoded: f.at, shown: f.at })), now, now);
      } else {
        body = Buffer.alloc(1 + timings.length * 28); body[0] = timings.length;
        timings.forEach((f, i) => { const o = 1 + i * 28; const t = Math.round(f.at * 10) >>> 0;
          body.writeUInt32LE(f.key >>> 0, o); body.writeUInt32LE(t, o + 4); body.writeUInt32LE(t, o + 8); body.writeUInt32LE(t, o + 12); body.writeUInt32LE(t, o + 16); body.writeUInt32LE(t, o + 20); body.writeUInt32LE(Math.round(performance.now() * 10) >>> 0, o + 24); });
      }
      timings.length = 0;
      sections.push({ type: REPORT.metadata, body });
    }
    const home = Date.now() < homeUntil; // (the Xbox button from TesFlix's menu: held for a quarter of a second)
    if (home !== homeWas) { homeWas = home; padDirty = true; if (!pad) pad = Buffer.alloc(16); }
    if (newer) sendNewer(home);
    else if (pad && padDirty) { padDirty = false; sections.push({ type: REPORT.gamepad, body: Buffer.concat([Buffer.from([1]), padReport(pad, home ? XB.nexus : 0, !!cfg.home)]) }); }
    if (sections.length) { try { ch[to].send(inputPacket(seq++, sections)); } catch {} }
  }, 8);

  // Control: who we are, that a controller is plugged in, and asking for a fresh whole picture.
  chan('control', 'controlV1').stateChanged.subscribe((st) => {
    if (st !== 'open') return;
    // A console is told these after the message channel's handshake, in the order Microsoft's own page
    // uses (below). Told here, at once, it takes the picture's session and nothing from the controller.
    if (cfg.home) return;
    greet();
  });
  // The cloud is told once the picture has begun, as Microsoft's player does: who we are, that a controller is
  // plugged in, and that the picture's size is left to it.
  function greet() {
    if (greeted || !cloud || !frames || !open('control')) return;
    greeted = true;
    ch.control.send(JSON.stringify({ message: 'authorizationRequest', accessKey: '4BDB3609-C1F1-4195-9B37-FEFF45DA8B8E' }));
    ch.control.send(JSON.stringify({ message: 'gamepadChanged', gamepadIndex: 0, wasAdded: true }));
    ch.control.send(JSON.stringify({ message: 'userRequestedResolutionUpdate', resolutionAlias: 'Auto' }));
  }
  if (process.env.XC_DEBUG) { ch.control.onMessage.subscribe((m) => process.stderr.write(`CTL ${typeof m === 'string' ? m.slice(0, 500) : 'binary ' + m.length}` + String.fromCharCode(10))); ch.input.onMessage.subscribe((m) => process.stderr.write(`INP ${typeof m === 'string' ? m.slice(0, 200) : 'binary ' + m.length + ' ' + Buffer.from(m).subarray(0, 24).toString('hex')}` + String.fromCharCode(10))); }
  let lastKeyAsk = 0;
  askKey = () => {
    if (Date.now() - lastKeyAsk < 500) return; lastKeyAsk = Date.now();
    try { if (open('control')) ch.control.send(JSON.stringify({ message: 'videoKeyframeRequested', ifrRequested: true })); } catch {}
    try { if (videoSsrc && videoReceiver && videoReceiver.sendRtcpPLI) videoReceiver.sendRtcpPLI(videoSsrc); } catch {}
  };

  // Message: a handshake, then what this player is (its screen), which the service waits for.
  const uuid = () => crypto.randomUUID();
  const tell = (target, content) => ch.message.send(JSON.stringify({ type: 'Message', content: JSON.stringify(content), id: uuid(), target, cv: '' }));
  chan('message', 'messageV1').stateChanged.subscribe((st) => { if (st === 'open') ch.message.send(JSON.stringify({ type: 'Handshake', version: 'messageV1', id: 'be0bfc6d-1e83-4c8a-90ed-fa8601c5a179', cv: '' })); });
  ch.message.onMessage.subscribe((m) => {
    let j; try { j = JSON.parse(String(m)); } catch { return; }
    if (process.env.XC_DEBUG) process.stderr.write(`MSG ${j.type || ''} ${j.target || ''} ${String(j.content ?? j.version ?? '').slice(0, 400)}` + String.fromCharCode(10));
    if (cloud) { // (answered as Microsoft's player answers: below)
      const reply = messageReply(j);
      if (reply) { try { ch.message.send(JSON.stringify(reply)); } catch {} say(`MSG-REPLY ${reply.type} ${j.target || ''}`); }
    }
    if (j.type !== 'HandshakeAck') return;
    if (cloud) {
      // In the order Microsoft's player says them; the title is then told it may run freely ("constrain": false).
      tell('/streaming/systemUi/configuration', { version: [0, 2, 0], systemUis: [10, 19, 31, 32, 42, -44, 40, 41, -43, 33, 8, 13, 0, 4, 15, 27] });
      tell('/streaming/properties/clientappinstallidchanged', { clientAppInstallId: '4b8f472d-2c82-40e8-895d-fcd906a6841c' });
      tell('/streaming/characteristics/orientationchanged', { orientation: 0 });
      tell('/streaming/characteristics/touchinputenabledchanged', { touchInputEnabled: false });
      tell('/streaming/characteristics/dimensionschanged', screenSize(cfg.width, cfg.height));
      tell('/streaming/characteristics/clientdevicecapabilities', {});
      ch.message.send(JSON.stringify({ content: JSON.stringify({ constrain: false }), id: uuid(), target: '/streaming/title/constrain', type: 'TransactionStart', cv: '' }));
      return;
    }
    if (cfg.home) {
      ch.control.send(JSON.stringify({ message: 'gamepadChanged', gamepadIndex: 0, wasAdded: true }));
      ch.control.send(JSON.stringify({ message: 'authorizationRequest', accessKey: '4BDB3609-C1F1-4195-9B37-FEFF45DA8B8E' }));
    }
    tell('/streaming/systemUi/configuration', { version: [0, 1, 0], systemUis: [10, 19, 31, 27, 32, -41] });
    tell('/streaming/properties/clientappinstallidchanged', { clientAppInstallId: '4b8f472d-2c82-40e8-895d-fcd906a6841c' });
    tell('/streaming/characteristics/orientationchanged', { orientation: 0 });
    tell('/streaming/characteristics/touchinputenabledchanged', { touchInputEnabled: false });
    tell('/streaming/characteristics/clientdevicecapabilities', {});
    if (cfg.home) ch.message.send(JSON.stringify({ content: JSON.stringify({ constrain: false }), id: uuid(), target: '/streaming/title/constrain', type: 'TransactionStart', cv: '' }));
    tell('/streaming/characteristics/dimensionschanged', { horizontal: cfg.width, vertical: cfg.height, preferredWidth: cfg.width, preferredHeight: cfg.height, safeAreaLeft: 0, safeAreaTop: 0, safeAreaRight: cfg.width, safeAreaBottom: cfg.height, supportsCustomResolution: true });
  });
  if (!cloud) chan('chat', 'chatV1');
  // Statistics (when the configuration asks for the channel): the service says what it would take, and is told this
  // player sends none of them.
  if (cloud && useQos) {
    let configured = false;
    chan('qos', 'qosV1').onMessage.subscribe((m) => {
      say(`QOS ${String(m).slice(0, 300)}`);
      let j; try { j = JSON.parse(String(m)); } catch { return; }
      if (configured || !j || j.type !== 'configuration') return;
      configured = true;
      try { ch.qos.send(JSON.stringify({ type: 'configuration', events: {} })); } catch {}
    });
  }

  pc.connectionStateChange.subscribe((st) => {
    if (st === 'connected') event({ t: 'connected' });
    if (st === 'failed' || st === 'disconnected' || st === 'closed') quit(st === 'closed' ? 'The game stream ended.' : 'The connection to Xbox was lost', st !== 'closed');
  });
  const mine = [];
  pc.onIceCandidate.subscribe((c) => { if (c && c.candidate) mine.push({ candidate: c.candidate, sdpMLineIndex: c.sdpMLineIndex ?? 0, sdpMid: c.sdpMid ?? '0' }); });

  await pc.setLocalDescription(await pc.createOffer());
  // What this player can speak on each channel. The cloud is offered what Microsoft's player offers it.
  const v = (minVersion, maxVersion) => ({ minVersion, maxVersion });
  const configuration = cloud
    ? { chatStream: v(1, 1), control: v(1, 3), input: v(1, inputMax), unreliableinput: v(9, inputMax), useUnreliableInput: inCfg.useUnreliableInput, reliableinput: v(9, inputMax), message: v(1, 1), ...(useQos ? { qos: v(1, 1) } : {}),
      chatConfiguration: { bytesPerSample: 2, format: { codec: 'opus', container: 'webm' }, numChannels: 1, sampleFrequencyHz: 24000 }, chat: v(1, 1), isDataChannelOnly: false }
    : { chatConfiguration: { bytesPerSample: 2, expectedClipDurationMs: 20, format: { codec: 'opus', container: 'webm' }, numChannels: 1, sampleFrequencyHz: 24000 }, chat: { minVersion: 1, maxVersion: 1 }, control: { minVersion: 1, maxVersion: 3 }, input: { minVersion: 1, maxVersion: 8 }, message: { minVersion: 1, maxVersion: 1 } };
  const sent = await api('/sdp', { method: 'POST', body: { messageType: 'offer', sdp: pc.localDescription.sdp, configuration } });
  if (!sent.ok) return quit(`Xbox refused the connection (${sent.status})`);
  const exchanged = async (path) => { for (let i = 0; i < 40; i++) { const r = await api(path); if (r.status === 200 && r.j && r.j.exchangeResponse) return JSON.parse(r.j.exchangeResponse); await sleep(400); } return null; };
  const answer = await exchanged('/sdp');
  if (!answer || !answer.sdp) return quit(cfg.home ? 'Your Xbox didn’t answer the connection' : 'Xbox didn’t answer the connection');
  if (cloud) {
    agreed = answer;
    newer = inCfg.useUnreliableInput === true && !!answer.unreliableinput && !!answer.reliableinput;
    inVer = Number(newer ? answer.unreliableinput : answer.input) || 8;
    say(`AGREED ${JSON.stringify({ ...answer, sdp: undefined })} model=${newer ? 'newer' : 'input'} version=${inVer}`);
  }
  if (process.env.XC_DEBUG) process.stderr.write('ANSWER ' + answer.sdp.split(String.fromCharCode(10)).map(l => l.trim()).filter(l => /^m=|rtcp-fb|extmap|rtpmap|fmtp|ssrc-group|a=rtcp/.test(l)).join(' | ') + String.fromCharCode(10) + 'OFFER ' + pc.localDescription.sdp.split(String.fromCharCode(10)).map(l => l.trim()).filter(l => /^m=|rtcp-fb|extmap/.test(l)).join(' | ') + String.fromCharCode(10));
  await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
  await sleep(1200); // (our own addresses are gathered by now)
  await api('/ice', { method: 'POST', body: { messageType: 'iceCandidate', candidate: JSON.stringify(mine) } });
  const theirs = await exchanged('/ice');
  for (const x of Array.isArray(theirs) ? theirs : []) {
    // As the service writes them (a leading "a=", capitals, a trailing space) the library can't read them.
    const line = String(x.candidate || '').replace(/^a=/, '').trim().replace(/ UDP /, ' udp ').replace(/ TCP /, ' tcp ');
    if (/^candidate:/.test(line)) await pc.addIceCandidate({ candidate: line, sdpMLineIndex: x.sdpMLineIndex ?? 0, sdpMid: x.sdpMid ?? '0' }).catch(() => {});
  }
  // The service sends as much picture as it is told can be received (a "REMB" report, which a
  // browser works out by itself): without one it stays at a few kilobits. Once a second.
  // (the number follows the vehicle's connection on Auto quality: the "kbps" command, below)
  let kbps = Math.max(1000, Math.min(Number(cfg.kbps) || 12000, 30000));
  const remb = setInterval(() => {
    if (!videoSsrc || !videoReceiver || pc.connectionState !== 'connected') return;
    try {
      const feedback = new W.ReceiverEstimatedMaxBitrate({ senderSsrc: videoReceiver.rtcpSsrc, mediaSsrc: 0, brExp: 6, brMantissa: Math.round(kbps * 1000 / 64), ssrcNum: 1, ssrcFeedbacks: [videoSsrc] });
      videoReceiver.dtlsTransport.sendRtcp([new W.RtcpPayloadSpecificFeedback({ feedback })]);
    } catch (e) { if (process.env.XC_DEBUG) process.stderr.write(`REMB ${e.message}` + String.fromCharCode(10)); }
  }, 1000);
  // Told every half minute (the cloud: as often as its configuration says) that we're still here, or the service ends the session.
  const alive = setInterval(() => { api('/keepalive', { method: 'POST' }).then((r) => { if (process.env.XC_DEBUG) process.stderr.write(`ALIVE ${r.status} ${cloud ? r.text.slice(0, 200) : ''}` + String.fromCharCode(10)); }).catch(() => {}); }, (cloud ? pulseS : 30) * 1000);
  // No picture within 25 s of asking: give up rather than sit on a black screen.
  setTimeout(() => { if (!frames) quit(cfg.home ? 'Your Xbox couldn’t be reached. Away from its own network, its router has to allow it (NAT type, in the console’s network settings).' : 'Xbox sent no picture'); }, 25000);

  process.stdin.on('data', frameParser((type, payload) => {
    if (type === 1 && payload.length >= 14) { if (!pad || !pad.equals(payload)) { pad = Buffer.from(payload); padDirty = true; if (pad.readUInt32LE(0) && !padSeen) { padSeen = true; event({ t: 'pad', seen: true, inputOpen: open('input') }); } } }
    else if (type === 2) {
      const cmd = payload.toString('utf8');
      if (cmd === 'idr') askKey();
      else if (cmd.startsWith('kbps ')) kbps = Math.max(1000, Math.min(Number(cmd.slice(5)) || kbps, 30000));
      else if (cmd === 'home') homeUntil = Date.now() + 250;
      else if (cmd === 'stop') { clearInterval(alive); clearInterval(pump); try { pc.close(); } catch {} quit('The game stream ended.', false); }
    }
  }));
  process.stdin.on('end', () => { try { pc.close(); } catch {} quit('The game stream ended.', false); });
}

// The first command on stdin starts it (it carries the session's token, which never goes in the arguments).
if (process.argv[1] && /tc-xcloud\.mjs$/.test(process.argv[1])) {
  process.on('uncaughtException', (e) => quit(e.message));
  process.on('unhandledRejection', (e) => quit(String((e && e.message) || e)));
  let started = false;
  const first = frameParser((type, payload) => {
    if (started || type !== 2) return;
    const text = payload.toString('utf8');
    if (!text.startsWith('start ')) return;
    started = true;
    process.stdin.removeListener('data', first);
    run(JSON.parse(text.slice(6))).catch((e) => quit(e.message));
  });
  process.stdin.on('data', first);
}
