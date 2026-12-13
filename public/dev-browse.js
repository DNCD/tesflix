// The trial browser's page (lib/devbrowse.js; dev mode only, opened by its address /dev/browse). A Chrome on the server
// is drawn on the canvas and steered by touch. The picture never goes through a <video> (the vehicle blanks those while
// it moves):
//   WebRTC, track   the connection's picture track read frame by frame (MediaStreamTrackProcessor) onto the canvas;
//   WebRTC, frames  where that is missing, the connection's compressed frames taken as they arrive and decoded here
//                   (WebCodecs), as the game player does;
//   socket          the server's frames over this page's WebSocket, decoded the same way (the spike's carrying).
// Sound is always Opus decoded here and played by the game player's own audio worklet (public/game-audio.js): Web Audio
// is how the app plays every sound in the vehicle, and its WebRTC audio output has been heard broken there before.
// With ?sound=video the arrangement from the first proof of concept is used instead: a hidden <video> given
// both the picture and the sound tracks, which plays the sound.
// Other addresses: ?via=socket starts on the socket, ?input=socket sends touch over the socket even with WebRTC, ?picture=frames forces the decoder path, ?start=<address or words>
// opens there, ?mobile=1 lays pages out as on a phone, ?playout=normal lets Chrome's jitter buffer hold frames as usual
// (the server otherwise asks for none).
const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const canvas = $('view'), stage = $('stage'), addr = $('addr'), typeBox = $('type');
const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
let via = q.get('via') === 'socket' ? 'ws' : 'webrtc';
let ws = null, pc = null, dc = null, view = { w: 0, h: 0 }, udpPort = 0, path = '', soundPath = '', ice = '', switching = false, gone = false, udpTimer = null, worker = null;
const st = { frames: 0, framesAll: 0, bytes: 0, dropped: 0, audioPkts: 0, audioAll: 0, taps: [], missed: 0, pings: [], srv: null, prev: null, firstAt: 0 };
const send = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
// Touch and typing go over the WebRTC data channel once it is open (the same road as the picture), else the socket
// (always the socket with ?input=socket, to tell the two roads' delays apart).
const inputBySocket = q.get('input') === 'socket';
const input = (m) => { if (!inputBySocket && dc && dc.readyState === 'open') { try { dc.send(JSON.stringify(m)); return; } catch {} } send(m); };

// ---- Saying what is happening ------------------------------------------------------------------------------------------
function note(text, socketButton = false) {
  $('note').hidden = !text;
  $('note-text').textContent = text || '';
  $('note-socket').hidden = !socketButton || via === 'ws';
}
$('note-socket').addEventListener('click', () => switchTo('ws'));

// ---- The connection to the server -----------------------------------------------------------------------------------------
function connect() {
  switching = false;
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/dev/browse/ws`);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => {
    const r = stage.getBoundingClientRect();
    send({ t: 'hello', w: Math.round(r.width), h: Math.round(r.height), mode: via, start: q.get('start') || '', mobile: q.get('mobile') === '1', playout: q.get('playout') || '', frames: via === 'webrtc' && wantFrames });
    note('Starting the browser on the server…');
  };
  ws.onmessage = (e) => { if (typeof e.data === 'string') onText(e.data); else onBinary(new Uint8Array(e.data)); };
  ws.onclose = () => {
    closeRtc();
    if (switching || gone) return;
    note('The connection to the server was lost. Connecting again…');
    setTimeout(connect, 2000);
  };
  $('via').textContent = via === 'ws' ? 'Use WebRTC' : 'Use socket';
}
function switchTo(v) {
  via = v;
  const u = new URL(location.href); if (v === 'ws') u.searchParams.set('via', 'socket'); else u.searchParams.delete('via'); history.replaceState(null, '', u);
  switching = true;
  try { ws.close(); } catch {}
  closeRtc();
  resetDecoders();
  setTimeout(connect, 150);
}
$('via').addEventListener('click', () => switchTo(via === 'ws' ? 'webrtc' : 'ws'));

function onText(data) {
  let m; try { m = JSON.parse(data); } catch { return; }
  if (m.t === 'starting') note('Starting the browser on the server…');
  else if (m.t === 'ready') {
    view = { w: m.w, h: m.h }; udpPort = m.udpPort;
    if (canvas.width !== m.w || canvas.height !== m.h) { canvas.width = m.w; canvas.height = m.h; }
    path = via === 'ws' ? 'socket' : ''; soundPath = via === 'ws' ? 'socket' : '';
    note(via === 'ws' ? 'Waiting for the picture…' : 'Connecting over UDP…');
    st.firstAt = 0;
  } else if (m.t === 'offer') rtcOffer(m.sdp).catch((err) => note(`WebRTC couldn’t start here (${err.message}).`, true));
  else if (m.t === 'rtc-failed') note(m.reason, true);
  else if (m.t === 'busy') { note(m.reason); via = 'ws'; $('via').textContent = 'Use WebRTC'; }
  else if (m.t === 'url') { if (document.activeElement !== addr) addr.value = m.url || ''; $('back').disabled = !m.back; $('fwd').disabled = !m.fwd; }
  else if (m.t === 'focus') { if (m.on) showType(m); else hideType(); }
  else if (m.t === 'srv') st.srv = m;
  else if (m.t === 'pong') { st.pings.push(performance.now() - m.c); if (st.pings.length > 5) st.pings.shift(); }
  else if (m.t === 'refused') { note(m.reason); setTimeout(() => note(''), 4000); }
  else if (m.t === 'error') note(m.reason);
  else if (m.t === 'gone') { gone = true; note(m.reason); }
}

// ---- Drawing, and the tap-to-picture marker -------------------------------------------------------------------------------
// A touch asks the server to flash a magenta square over the top left corner of its page; the time from the touch to the
// first frame drawn here with the square in it is the tap delay, all on this page's own clock.
let tap = null, lastMark = 0;
const mk = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(4, 4) : Object.assign(document.createElement('canvas'), { width: 4, height: 4 });
const mctx = mk.getContext('2d', { willReadFrequently: true });
function draw(src, sw, sh) {
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  st.frames++; st.framesAll++;
  if (!st.firstAt) { st.firstAt = performance.now(); note(''); }
  if (tap) {
    const k = sw / (view.w || sw);
    mctx.drawImage(src, Math.max(0, 6 * k), Math.max(0, 6 * k), 4 * k, 4 * k, 0, 0, 4, 4);
    const d = mctx.getImageData(0, 0, 4, 4).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    r /= 16; g /= 16; b /= 16;
    const now = performance.now();
    if (r > 170 && b > 170 && g < 110) { st.taps.push(now - tap.t0); if (st.taps.length > 50) st.taps.shift(); tap = null; lastMark = now; }
    else if (now - tap.t0 > 8000) { st.missed++; tap = null; }
  }
}

// ---- WebRTC ----------------------------------------------------------------------------------------------------------
const hasScript = typeof RTCRtpScriptTransform === 'function';
const hasLegacy = typeof RTCRtpReceiver !== 'undefined' && 'createEncodedStreams' in RTCRtpReceiver.prototype;
const hasTrack = typeof MediaStreamTrackProcessor === 'function';
const wantFrames = q.get('picture') === 'frames' || !hasTrack;
const soundByVideo = q.get('sound') === 'video' || (!hasScript && !hasLegacy);
let vTrack = null, aTrack = null, soundEl = null;
const takers = { video: null, audio: null };
function workerFor() {
  if (!worker) { worker = new Worker('/dev-browse-worker.js'); worker.onmessage = (e) => { const f = e.data; const fn = takers[f.kind]; if (fn) fn(f); }; }
  return worker;
}
/** The receiver's compressed frames, to `fn` ({data, type}), as they arrive. */
function framesOf(receiver, kind, legacy, fn) {
  takers[kind] = fn;
  if (!legacy) { receiver.transform = new RTCRtpScriptTransform(workerFor(), { kind }); return; }
  const rd = receiver.createEncodedStreams().readable.getReader();
  (async () => { for (;;) { const { value, done } = await rd.read(); if (done) return; fn({ data: value.data, type: value.type || '' }); } })().catch(() => {});
}
const passOn = (receiver) => { const s = receiver.createEncodedStreams(); s.readable.pipeTo(s.writable).catch(() => {}); };
async function rtcOffer(sdp) {
  closeRtc();
  const legacy = !hasScript && hasLegacy && (wantFrames || !soundByVideo);
  pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle', ...(legacy ? { encodedInsertableStreams: true } : {}) });
  pc.ontrack = (e) => {
    const r = e.receiver;
    if (e.track.kind === 'video') {
      vTrack = e.track;
      try { r.jitterBufferTarget = 0; } catch {}
      try { r.playoutDelayHint = 0; } catch {}
      if (!wantFrames) { path = 'track'; if (legacy) passOn(r); pump(e.track); }
      else if (hasScript || hasLegacy) { path = 'frames'; framesOf(r, 'video', legacy, (f) => decodeVideo(f.data, f.type === 'key')); }
      else note('This browser can’t draw the picture.', true);
    } else {
      aTrack = e.track;
      try { r.playoutDelayHint = 0; } catch {}
      if (!soundByVideo) { soundPath = 'frames'; framesOf(r, 'audio', legacy, (f) => decodeAudio(f.data)); }
      else { soundPath = 'video'; if (legacy) passOn(r); }
    }
    if (soundPath === 'video' && vTrack && aTrack && !soundEl) {
      soundEl = document.createElement('video');
      soundEl.className = 'probe'; soundEl.playsInline = true; soundEl.autoplay = true;
      soundEl.srcObject = new MediaStream([vTrack, aTrack]);
      document.body.append(soundEl);
      soundEl.play().catch(() => {});
    }
  };
  pc.ondatachannel = (e) => { dc = e.channel; };
  pc.onicecandidate = (e) => { if (e.candidate && e.candidate.candidate) send({ t: 'cand', c: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    ice = pc ? pc.connectionState : '';
    if (ice === 'connected') { clearTimeout(udpTimer); if (!st.firstAt) note('Waiting for the picture…'); }
    if (ice === 'failed') note(`The UDP connection failed. The server’s UDP port ${udpPort} isn’t reachable from here.`, true);
  };
  await pc.setRemoteDescription({ type: 'offer', sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  send({ t: 'answer', sdp: pc.localDescription.sdp });
  clearTimeout(udpTimer);
  udpTimer = setTimeout(() => { if (pc && pc.connectionState !== 'connected') note(`No UDP connection after 6 seconds: the server’s UDP port ${udpPort} isn’t reachable from here.`, true); }, 6000);
}
function closeRtc() {
  clearTimeout(udpTimer);
  try { pc && pc.close(); } catch {}
  pc = null; dc = null; vTrack = null; aTrack = null; ice = '';
  if (soundEl) { soundEl.srcObject = null; soundEl.remove(); soundEl = null; }
  takers.video = takers.audio = null;
}
async function pump(track) {
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
  for (;;) {
    const { value: f, done } = await reader.read();
    if (done) return;
    try { draw(f, f.displayWidth, f.displayHeight); } finally { f.close(); }
  }
}

// ---- Decoding here (the socket, and WebRTC's frames path) -----------------------------------------------------------------
let dec = null, codec = '', needKey = true, vts = 0, lastKeyAsk = 0;
let actx = null, adec = null, node = null, nodeReady = false, held = [], ats = 0;
function avc(au) {
  for (let i = 0; i + 8 < au.length; i++) if (au[i] === 0 && au[i + 1] === 0 && au[i + 2] === 1 && (au[i + 3] & 0x1f) === 7) {
    const h = (x) => x.toString(16).padStart(2, '0'); return `avc1.${h(au[i + 4])}${h(au[i + 5])}${h(au[i + 6])}`;
  }
  return 'avc1.42e01f';
}
const askKey = () => { needKey = true; if (performance.now() - lastKeyAsk > 500) { lastKeyAsk = performance.now(); send({ t: 'key-frame' }); } };
function resetDecoders() {
  try { dec && dec.state !== 'closed' && dec.close(); } catch {}
  dec = null; codec = ''; needKey = true;
}
function decodeVideo(data, key) {
  const au = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (needKey && !key) return askKey();
  if (!key && dec && dec.decodeQueueSize > 3) { st.dropped++; return askKey(); }
  try {
    if (key && (!dec || dec.state !== 'configured' || avc(au) !== codec)) {
      try { dec && dec.close(); } catch {}
      codec = avc(au);
      dec = new VideoDecoder({ output: (f) => { try { draw(f, f.displayWidth, f.displayHeight); } finally { f.close(); } }, error: () => { dec = null; askKey(); } });
      dec.configure({ codec, optimizeForLatency: true });
    }
    dec.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: (vts += 16667), data: au }));
    needKey = false;
  } catch { dec = null; askKey(); }
}
function setupAudio() {
  if (adec || typeof AudioDecoder !== 'function') return;
  actx = actx || new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
  if (!node && actx.audioWorklet) {
    node = 'loading';
    actx.audioWorklet.addModule('/game-audio.js').then(() => {
      node = new AudioWorkletNode(actx, 'tc-game-audio', { numberOfInputs: 0, outputChannelCount: [2] });
      node.connect(actx.destination);
      nodeReady = true;
      for (const m of held) node.port.postMessage(m, m.pcm.map(a => a.buffer));
      held = [];
    }).catch(() => { node = null; });
  }
  adec = new AudioDecoder({
    output: (d) => {
      try {
        const n = d.numberOfFrames, pcm = [];
        for (let c = 0; c < Math.min(2, d.numberOfChannels); c++) { const a = new Float32Array(n); d.copyTo(a, { planeIndex: c, format: 'f32-planar' }); pcm.push(a); }
        const m = { pcm, rate: d.sampleRate };
        if (nodeReady) node.port.postMessage(m, pcm.map(a => a.buffer)); else if (held.push(m) > 50) held.shift();
      } finally { d.close(); }
    },
    error: () => { adec = null; },
  });
  adec.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2 });
}
function decodeAudio(data) {
  st.audioPkts++; st.audioAll++;
  if (!adec) setupAudio();
  if (!adec || adec.state !== 'configured') return;
  try { adec.decode(new EncodedAudioChunk({ type: 'key', timestamp: (ats += 20000), data: data instanceof Uint8Array ? data : new Uint8Array(data) })); } catch {}
}
const unlockAudio = () => { try { if (actx && actx.state !== 'running') actx.resume(); } catch {} try { if (soundEl && soundEl.paused) soundEl.play().catch(() => {}); } catch {} };
function onBinary(b) {
  st.bytes += b.length;
  if (b[0] === 1) decodeVideo(b.subarray(10), b[1] === 1);
  else if (b[0] === 2) decodeAudio(b.subarray(10));
}

// ---- Touch ------------------------------------------------------------------------------------------------------------
const fingers = new Map(); // id -> [x, y] on the server's page
function at(t) {
  const r = canvas.getBoundingClientRect();
  return [Math.round((t.clientX - r.left) * view.w / r.width), Math.round((t.clientY - r.top) * view.h / r.height)];
}
const pts = () => [...fingers].map(([id, [x, y]]) => [id, x, y]);
function touch(type, changed, first) {
  if (!view.w) return;
  const m = { t: 'touch', type, pts: pts() };
  // A fresh touch is timed, unless the last square may still be showing or one is being timed.
  if (first && !tap && performance.now() - lastMark > 500) { m.mark = 1; tap = { t0: performance.now() }; }
  input(m);
}
canvas.addEventListener('touchstart', (e) => {
  e.preventDefault(); unlockAudio();
  const first = fingers.size === 0;
  for (const t of e.changedTouches) fingers.set(t.identifier % 1000, at(t));
  touch('start', e.changedTouches, first);
}, { passive: false });
canvas.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of e.changedTouches) fingers.set(t.identifier % 1000, at(t)); touch('move'); }, { passive: false });
const lift = (type) => (e) => { e.preventDefault(); for (const t of e.changedTouches) fingers.delete(t.identifier % 1000); touch(type); };
canvas.addEventListener('touchend', lift('end'), { passive: false });
canvas.addEventListener('touchcancel', lift('cancel'), { passive: false });
// A mouse (a computer, for trying it out) steers as one finger.
let mouseDown = false;
canvas.addEventListener('mousedown', (e) => { unlockAudio(); mouseDown = true; fingers.set(0, at(e)); touch('start', null, true); });
window.addEventListener('mousemove', (e) => { if (!mouseDown) return; fingers.set(0, at(e)); touch('move'); });
window.addEventListener('mouseup', () => { if (!mouseDown) return; mouseDown = false; fingers.delete(0); touch('end'); });

// ---- Typing: a real field here while one has focus there, so the vehicle's own keyboard comes up ----------------------------
let composing = false;
function showType(f) {
  typeBox.hidden = false;
  typeBox.type = f.type === 'password' ? 'password' : f.type === 'email' ? 'email' : f.type === 'search' ? 'search' : f.type === 'url' ? 'url' : f.type === 'tel' ? 'tel' : f.type === 'number' ? 'number' : 'text';
  typeBox.inputMode = f.mode || ''; typeBox.enterKeyHint = f.hint || '';
  typeBox.value = '';
  try { typeBox.focus({ preventScroll: true }); } catch {}
}
function hideType() { if (document.activeElement === typeBox) typeBox.blur(); typeBox.hidden = true; }
typeBox.addEventListener('compositionstart', () => { composing = true; });
typeBox.addEventListener('compositionend', (e) => { composing = false; if (e.data) input({ t: 'text', s: e.data }); typeBox.value = ''; });
typeBox.addEventListener('input', (e) => {
  if (composing || e.isComposing) return;
  const it = e.inputType || '';
  if (/^insert(Text|ReplacementText|FromPaste|FromDrop)$/.test(it)) { const s = e.data != null ? e.data : typeBox.value; if (s) input({ t: 'text', s }); }
  else if (it === 'deleteContentBackward') input({ t: 'key', key: 'Backspace' });
  else if (it === 'deleteContentForward') input({ t: 'key', key: 'Delete' });
  else if (it === 'insertLineBreak' || it === 'insertParagraph') input({ t: 'key', key: 'Enter' });
  typeBox.value = '';
});
typeBox.addEventListener('keydown', (e) => {
  if (['Enter', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) || (e.key === 'Backspace' && !typeBox.value)) { e.preventDefault(); input({ t: 'key', key: e.key }); }
});

// ---- The strip ----------------------------------------------------------------------------------------------------------
$('back').addEventListener('click', () => send({ t: 'back' }));
$('fwd').addEventListener('click', () => send({ t: 'forward' }));
$('reload').addEventListener('click', () => send({ t: 'reload' }));
addr.addEventListener('focus', () => addr.select());
$('go').addEventListener('submit', (e) => { e.preventDefault(); if (addr.value.trim()) send({ t: 'go', q: addr.value }); addr.blur(); });

// ---- Figures: on screen every second, to the server every 5 s ---------------------------------------------------------------
// Is the vehicle in Drive? A guess: a 2 px <video> of a still, quiet stream made here; the vehicle stops drawing <video>
// while it moves, so if this one stops having frames drawn while the canvas still gets them, it is likely moving.
let probeSeen = 0, probe = null;
if ('requestVideoFrameCallback' in HTMLVideoElement.prototype && HTMLCanvasElement.prototype.captureStream) {
  const c = document.createElement('canvas'); c.width = c.height = 2;
  const g = c.getContext('2d'); let n = 0;
  setInterval(() => { g.fillStyle = n++ % 2 ? '#010101' : '#020202'; g.fillRect(0, 0, 2, 2); }, 250);
  probe = document.createElement('video'); probe.muted = true; probe.playsInline = true; probe.className = 'probe';
  probe.srcObject = c.captureStream(4); document.body.append(probe); probe.play().catch(() => {});
  const cb = () => { probeSeen++; probe.requestVideoFrameCallback(cb); };
  probe.requestVideoFrameCallback(cb);
}
const quant = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]); };
async function rtcNumbers() {
  if (!pc) return null;
  let bytes = 0, lost = 0, recv = 0, fd = 0, rtt = null, jit = null, pair = '';
  const r = await pc.getStats();
  r.forEach((x) => {
    if (x.type === 'inbound-rtp') { bytes += x.bytesReceived || 0; lost += Math.max(0, x.packetsLost || 0); recv += x.packetsReceived || 0; if (x.kind === 'video') { fd = x.framesDropped || 0; if (x.jitter != null) jit = x.jitter * 1000; } }
    if (x.type === 'transport' && x.selectedCandidatePairId) pair = x.selectedCandidatePairId;
  });
  const p = pair && r.get(pair);
  if (p && p.currentRoundTripTime != null) rtt = p.currentRoundTripTime * 1000;
  else r.forEach((x) => { if (x.type === 'candidate-pair' && x.nominated && x.currentRoundTripTime != null) rtt = x.currentRoundTripTime * 1000; });
  return { bytes, lost, recv, fd, rtt, jit };
}
let last = { at: performance.now(), frames: 0, bytes: 0, lost: 0, recv: 0, fd: 0, dropped: 0 }, sum = null;
const freshSum = () => ({ secs: 0, frames: 0, bytes: 0, lost: 0, recv: 0, fd: 0, dropped: 0, audio: 0, rtts: [], probe: 0 });
sum = freshSum();
let snap = {};
setInterval(async () => {
  if (ws && ws.readyState === 1 && via === 'ws') send({ t: 'ping', c: performance.now() });
  const now = performance.now(), dt = (now - last.at) / 1000;
  const n = via === 'webrtc' ? await rtcNumbers().catch(() => null) : null;
  const bytes = n ? n.bytes : st.bytes, lost = n ? n.lost : 0, recv = n ? n.recv : 0, fd = n ? n.fd : 0;
  const d = { frames: st.frames, bytes: Math.max(0, bytes - last.bytes), lost: Math.max(0, lost - last.lost), recv: Math.max(0, recv - last.recv), fd: Math.max(0, fd - last.fd), dropped: st.dropped - last.dropped };
  last = { at: now, frames: 0, bytes, lost, recv, fd, dropped: st.dropped };
  st.frames = 0;
  const rtt = n ? n.rtt : quant(st.pings, 0.5);
  const s = st.srv || {};
  const kbps = Math.round(d.bytes * 8 / dt / 1000);
  snap = {
    kind: via, path, sound: soundPath, ice, fps: Math.round(d.frames / dt), kbps, rttMs: rtt != null ? Math.round(rtt) : null,
    lostPct: d.lost + d.recv ? Math.round(d.lost / (d.lost + d.recv) * 1000) / 10 : (n ? 0 : null), dropped: d.fd + d.dropped,
    tapMed: quant(st.taps, 0.5), tapP95: quant(st.taps, 0.95), taps: st.taps.length, missed: st.missed,
    backlogKB: via === 'ws' && s.backlog != null ? Math.round(s.backlog / 1024) : null, backlogMs: via === 'ws' && s.backlog != null && kbps > 0 ? Math.round(s.backlog * 8 / kbps) : null,
    w: view.w, h: view.h, est: s.est, rung: s.rung, rungFps: s.fps, restarts: s.restarts, nacks: s.nacks, srvDrops: s.drops, switches: s.switches, inflightMs: s.inflightMs, jitterMs: n && n.jit != null ? Math.round(n.jit) : null,
  };
  sum.secs += dt; sum.frames += d.frames; sum.bytes += d.bytes; sum.lost += d.lost; sum.recv += d.recv; sum.fd += d.fd; sum.dropped += d.dropped; sum.audio += st.audioPkts; st.audioPkts = 0;
  if (rtt != null) sum.rtts.push(rtt);
  const label = via === 'ws' ? 'Socket' : path === 'frames' ? 'WebRTC frames' : 'WebRTC track';
  const parts = [label, `${snap.fps} fps`, `${(kbps / 1000).toFixed(1)} Mb/s`, snap.rttMs != null ? `${snap.rttMs} ms` : '– ms', snap.lostPct != null ? `lost ${snap.lostPct}%` : 'lost –', `dropped ${snap.dropped}`,
    snap.tapMed != null ? `tap ${snap.tapMed}/${snap.tapP95} ms` : 'tap –'];
  if (via === 'ws' && snap.backlogMs != null) parts.push(`backlog ${snap.backlogMs} ms`);
  $('stats').textContent = parts.join(' · ');
}, 1000);
setInterval(() => {
  if (!view.w || sum.secs < 1) return;
  const drive = probe ? (probeSeen === 0 && sum.frames > 0) : null;
  probeSeen = 0;
  const kbps = Math.round(sum.bytes * 8 / sum.secs / 1000);
  const body = { ...snap, fps: Math.round(sum.frames / sum.secs * 10) / 10, kbps, lost: sum.lost, lostPct: sum.lost + sum.recv ? Math.round(sum.lost / (sum.lost + sum.recv) * 1000) / 10 : snap.lostPct,
    dropped: sum.fd + sum.dropped, rttMs: quant(sum.rtts, 0.5), audioPkts: sum.audio, drive };
  sum = freshSum();
  fetch('/api/dev/browse/stats', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
}, 5000);

// For a test driving this page: what it has drawn and measured.
window.devBrowse = { rtc: async () => { if (!pc) return null; const o = []; (await pc.getStats()).forEach((x) => { if (x.type === 'inbound-rtp' && x.kind === 'video') o.push({ recv: x.packetsReceived, lost: x.packetsLost, nack: x.nackCount, pli: x.pliCount, fir: x.firCount, fRecv: x.framesReceived, fDec: x.framesDecoded, fDrop: x.framesDropped, freeze: x.freezeCount, kf: x.keyFramesDecoded, dec: x.decoderImplementation, jb: x.jitterBufferDelay && x.jitterBufferEmittedCount ? Math.round(x.jitterBufferDelay / x.jitterBufferEmittedCount * 1000) : null, w: x.frameWidth }); }); return o; }, snap: () => snap, taps: () => st.taps.slice(), state: () => ({ via, path, soundPath, ice, frames: st.framesAll, audio: st.audioAll, missed: st.missed, pending: !!tap, view }) };
connect();
