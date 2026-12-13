// tc-xcloud: the Xbox stream helper, for Cloud Gaming and for a person's own console (Remote Play). Run by lib/games/xbox.js as its own
// process, it speaks the framing the PlayStation and PC helpers speak (relay.js):
//   stdout  [type u8][length u32 BE][payload]
//           1 video  [flags u8: 1 = frames were lost][H.264 access unit, Annex B]
//           2 audio  one Opus packet (48 kHz stereo)
//           3 event  JSON: {"t":"video",...} {"t":"audio",...} {"t":"connected"}
//                    {"t":"rumble","l":0,"r":0} {"t":"quit","error":true,"reason":"..."}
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
/** A vibration report from the service's input channel as {l, r, ms}: the two main motors 0..255 and
 *  for how long. null when it isn't one. (13 bytes: type u16, kind, controller, four motors in
 *  percent, duration u16, delay u16, repeats; the triggers' motors have nowhere to go.) */
export function rumbleReport(m) {
  if (!m || m.length < 13 || m.readUInt16LE(0) !== REPORT.vibration) return null;
  const pc = (v) => Math.round(Math.min(100, v) * 255 / 100);
  const ms = Math.min(5000, (m.readUInt16LE(8) || 0) * ((m[12] || 0) + 1));
  return { l: pc(m[4]), r: pc(m[5]), ms };
}
function inputPacket(seq, sections) {
  let type = 0; for (const s of sections) type |= s.type;
  const head = Buffer.alloc(14);
  head.writeUInt16LE(type, 0); head.writeUInt32LE(seq >>> 0, 2); head.writeDoubleLE(performance.now(), 6);
  return Buffer.concat([head, ...sections.sort((a, b) => a.type - b.type).map(s => s.body)]);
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
  // A console is behind its home's router: both sides learn their public address from this, as Microsoft's own page does.
  const pc = new W.RTCPeerConnection({ iceServers: cfg.home ? [{ urls: 'stun:relay.communication.microsoft.com:3478' }] : [], codecs: {
    video: [new W.RTCRtpCodecParameters({ mimeType: 'video/H264', clockRate: 90000, rtcpFeedback: [W.useNACK(), W.usePLI(), W.useREMB()], parameters: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=4d0033' })],
    audio: [new W.RTCRtpCodecParameters({ mimeType: 'audio/opus', clockRate: 48000, channels: 2 })] } });
  const ch = {};
  const chan = (name, protocol) => { ch[name] = pc.createDataChannel(name, { ordered: true, protocol }); return ch[name]; };
  const open = (name) => ch[name] && ch[name].readyState === 'open';

  // Frames: sent on as they complete; their times go back to the service, which sizes the picture by them.
  const timings = [];
  let frames = 0, askKey = () => {}, toldVideo = false, videoSsrc = 0, videoReceiver = null, assembled = 0, assembledN = 0;
  const depack = depacketizer((au, lost, stamp, firstAt) => {
    frames++;
    if (!toldVideo) { toldVideo = true; event({ t: 'video', codec: 'h264', width: cfg.width, height: cfg.height, fps: 60 }); }
    out(1, Buffer.from([lost ? 1 : 0]), au);
    if (lost) askKey();
    const now = performance.now();
    if (firstAt) { assembled += now - firstAt; assembledN++; } // (its first packet to whole and passed on)
    if (timings.length < 30) timings.push({ key: stamp, at: now });
  });
  pc.addTransceiver('audio', { direction: 'sendrecv' }).onTrack.subscribe((track) => {
    let told = false;
    track.onReceiveRtp.subscribe((rtp) => { if (!told) { told = true; event({ t: 'audio', channels: 2, rate: 48000, frame: 960 }); } if (rtp.payload.length) out(2, rtp.payload); });
  });
  const vt = pc.addTransceiver('video', { direction: 'recvonly' });
  videoReceiver = vt.receiver;
  const dbg = { packets: 0, bytes: 0, types: {}, markers: 0, stamps: new Set(), pad: 0, ext: 0 };
  if (process.env.XC_DEBUG) setInterval(() => { process.stderr.write(`RTP ${JSON.stringify({ ...dbg, stamps: dbg.stamps.size, frames })}` + String.fromCharCode(10)); dbg.stamps.clear(); }, 5000);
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
  let seq = cfg.home ? 1 : 0, pad = null, padDirty = false, homeUntil = 0, homeWas = false, padSeen = false; // (the first button press is noted in the session's log)
  // The first thing said on it is what this player is, as soon as the channel opens.
  let introduced = false;
  const introduce = () => {
    if (introduced || !open('input')) return;
    introduced = true;
    ch.input.send(inputPacket(seq++, [{ type: REPORT.clientMetadata, body: Buffer.from([cfg.home ? 0 : 1]) }])); // (how many fingers the screen takes: a console is sent none)
  };
  chan('input', '1.0').stateChanged.subscribe((st) => { if (st === 'open') introduce(); });
  // Vibration comes back on this channel. It is given a length; the car keeps one going until told to stop.
  let rumbleOff = null;
  ch.input.onMessage.subscribe((m) => {
    const r = typeof m === 'string' ? null : rumbleReport(Buffer.from(m));
    if (!r) return;
    clearTimeout(rumbleOff);
    event({ t: 'rumble', l: r.l, r: r.r });
    if ((r.l || r.r) && r.ms) rumbleOff = setTimeout(() => event({ t: 'rumble', l: 0, r: 0 }), r.ms);
  });
  const pump = setInterval(() => {
    if (!open('input') || !introduced) return;
    const sections = [];
    if (timings.length) {
      const body = Buffer.alloc(1 + timings.length * 28); body[0] = timings.length;
      timings.forEach((f, i) => { const o = 1 + i * 28; const t = Math.round(f.at * (cfg.home ? 10 : 1)) >>> 0;
        body.writeUInt32LE(f.key >>> 0, o); body.writeUInt32LE(t, o + 4); body.writeUInt32LE(t, o + 8); body.writeUInt32LE(t, o + 12); body.writeUInt32LE(t, o + 16); body.writeUInt32LE(cfg.home ? t : 0, o + 20); body.writeUInt32LE(Math.round(performance.now() * (cfg.home ? 10 : 1)) >>> 0, o + 24); });
      timings.length = 0;
      sections.push({ type: REPORT.metadata, body });
    }
    const home = Date.now() < homeUntil; // (the Xbox button from TesFlix's menu: held for a quarter of a second)
    if (home !== homeWas) { homeWas = home; padDirty = true; if (!pad) pad = Buffer.alloc(16); }
    if (pad && padDirty) { padDirty = false; sections.push({ type: REPORT.gamepad, body: Buffer.concat([Buffer.from([1]), padReport(pad, home ? XB.nexus : 0, !!cfg.home)]) }); }
    if (sections.length) { try { ch.input.send(inputPacket(seq++, sections)); } catch {} }
  }, 8);

  // Control: who we are, that a controller is plugged in, and asking for a fresh whole picture.
  chan('control', 'controlV1').stateChanged.subscribe((st) => {
    if (st !== 'open') return;
    // A console is told these after the message channel's handshake, in the order Microsoft's own page
    // uses (below). Told here, at once, it takes the picture's session and nothing from the controller.
    if (cfg.home) return;
    ch.control.send(JSON.stringify({ message: 'authorizationRequest', accessKey: '4BDB3609-C1F1-4195-9B37-FEFF45DA8B8E' }));
    ch.control.send(JSON.stringify({ message: 'gamepadChanged', gamepadIndex: 0, wasAdded: true }));
  });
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
    if (process.env.XC_DEBUG) process.stderr.write(`MSG ${String(m).slice(0, 700)}` + String.fromCharCode(10));
    if (j.type !== 'HandshakeAck') return;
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
  chan('chat', 'chatV1');

  pc.connectionStateChange.subscribe((st) => {
    if (st === 'connected') event({ t: 'connected' });
    if (st === 'failed' || st === 'disconnected' || st === 'closed') quit(st === 'closed' ? 'The game stream ended.' : 'The connection to Xbox was lost', st !== 'closed');
  });
  const mine = [];
  pc.onIceCandidate.subscribe((c) => { if (c && c.candidate) mine.push({ candidate: c.candidate, sdpMLineIndex: c.sdpMLineIndex ?? 0, sdpMid: c.sdpMid ?? '0' }); });

  await pc.setLocalDescription(await pc.createOffer());
  const sent = await api('/sdp', { method: 'POST', body: { messageType: 'offer', sdp: pc.localDescription.sdp, configuration: { chatConfiguration: { bytesPerSample: 2, expectedClipDurationMs: 20, format: { codec: 'opus', container: 'webm' }, numChannels: 1, sampleFrequencyHz: 24000 }, chat: { minVersion: 1, maxVersion: 1 }, control: { minVersion: 1, maxVersion: 3 }, input: { minVersion: 1, maxVersion: 8 }, message: { minVersion: 1, maxVersion: 1 } } } });
  if (!sent.ok) return quit(`Xbox refused the connection (${sent.status})`);
  const exchanged = async (path) => { for (let i = 0; i < 40; i++) { const r = await api(path); if (r.status === 200 && r.j && r.j.exchangeResponse) return JSON.parse(r.j.exchangeResponse); await sleep(400); } return null; };
  const answer = await exchanged('/sdp');
  if (!answer || !answer.sdp) return quit(cfg.home ? 'Your Xbox didn’t answer the connection' : 'Xbox didn’t answer the connection');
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
  // Told every half minute that we're still here, or the service ends the session.
  const alive = setInterval(() => { api('/keepalive', { method: 'POST' }).then((r) => { if (process.env.XC_DEBUG) process.stderr.write(`ALIVE ${r.status}` + String.fromCharCode(10)); }).catch(() => {}); }, 30000);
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
