// Can this screen take a game's picture and sound STRAIGHT from the game service, with no
// TesFlix server passing them on? A cloud game arrives over WebRTC, which a browser normally
// plays in a <video> (not allowed while driving). The way round it: ask the browser for the
// connection's compressed frames as they arrive and play them with TesFlix's own player
// (WebCodecs to the canvas, Web Audio), as everything else is played. This tries exactly
// that, with a connection from this page to itself: a moving test picture and a silent tone
// are sent, and what comes out the other end is counted and decoded.
// Result: { ok, how, video, audio, decoded, codec, opus, why }.
export async function directStreamCheck() {
  const out = { ok: false, how: '', video: 0, audio: 0, decoded: 0, codec: '', opus: false, why: '' };
  if (typeof RTCPeerConnection === 'undefined') return { ...out, why: 'no WebRTC' };
  const legacy = typeof RTCRtpReceiver !== 'undefined' && 'createEncodedStreams' in RTCRtpReceiver.prototype;
  const modern = typeof RTCRtpScriptTransform !== 'undefined';
  out.how = legacy ? 'encoded streams' : modern ? 'script transform' : '';
  if (!out.how) return { ...out, why: 'this browser doesn’t hand over a connection’s frames' };
  try { out.opus = (await AudioDecoder.isConfigSupported({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2 })).supported; } catch {}
  let a = null, b = null, ctx = null, timer = null, worker = null, dec = null;
  try {
    // What is sent: a canvas that changes every frame, and a tone nobody hears.
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
    const g = canvas.getContext('2d'); let n = 0;
    timer = setInterval(() => { g.fillStyle = `hsl(${(n * 7) % 360} 60% 40%)`; g.fillRect(0, 0, 640, 360); g.fillStyle = '#fff'; g.fillRect((n * 9) % 600, 150, 40, 40); n++; }, 33);
    const stream = canvas.captureStream(30);
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator(), dest = ctx.createMediaStreamDestination();
      osc.connect(dest); osc.start(); ctx.resume().catch(() => {});
      for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
    } catch {}
    a = new RTCPeerConnection();
    b = new RTCPeerConnection(legacy ? { encodedInsertableStreams: true } : {});
    // (each side's addresses are held until the other has heard the offer and the answer)
    const held = [[], []]; let joined = false;
    // A browser hides this device's address behind a made-up name (….local) that often can't be
    // looked up again, even by itself: the same port on this device's own loopback is given too.
    const give = (to, c) => { to.addIceCandidate(c).catch(() => {}); if (/ \S+\.local /.test(c.candidate)) to.addIceCandidate({ candidate: c.candidate.replace(/ \S+\.local /, ' 127.0.0.1 '), sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex }).catch(() => {}); };
    const pass = (to, c, k) => { if (joined) give(to, c); else held[k].push(c); };
    a.onicecandidate = (e) => { if (e.candidate) pass(b, e.candidate, 0); };
    b.onicecandidate = (e) => { if (e.candidate) pass(a, e.candidate, 1); };
    const frames = []; // the picture's first frames, to try decoding
    const take = (kind, f) => { if (kind === 'video') { out.video++; if (frames.length < 90) frames.push(f); } else out.audio++; };
    if (!legacy) { worker = new Worker(new URL('./rtcprobe-worker.js', import.meta.url)); worker.onmessage = (e) => take(e.data.kind, e.data); }
    b.ontrack = (e) => {
      const kind = e.track.kind;
      if (legacy) {
        const reader = e.receiver.createEncodedStreams().readable.getReader();
        (async () => { for (;;) { const { value, done } = await reader.read(); if (done) break; take(kind, { type: value.type || '', timestamp: value.timestamp || 0, data: value.data.slice(0) }); } })().catch(() => {});
      } else e.receiver.transform = new RTCRtpScriptTransform(worker, { kind });
    };
    for (const t of stream.getTracks()) a.addTrack(t, stream);
    // H.264 if this browser can send it (it is what a game service sends), so the frames can be put through our own decoder.
    try {
      const caps = RTCRtpSender.getCapabilities('video').codecs, h264 = caps.filter(c => /h264/i.test(c.mimeType));
      const tr = a.getTransceivers().find(t => t.sender.track && t.sender.track.kind === 'video');
      if (h264.length && tr && tr.setCodecPreferences) tr.setCodecPreferences(h264.concat(caps.filter(c => !/h264/i.test(c.mimeType))));
    } catch {}
    await a.setLocalDescription(await a.createOffer());
    await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer());
    await a.setRemoteDescription(b.localDescription);
    joined = true;
    for (const c of held[0]) give(b, c);
    for (const c of held[1]) give(a, c);
    out.codec = ((b.localDescription.sdp.match(/a=rtpmap:\d+ (H264|VP8|VP9|AV1)\//i) || [])[1] || '').toUpperCase();
    const until = Date.now() + 5000;
    while (Date.now() < until && !(out.video >= 45 && out.audio >= 20)) await new Promise(r => setTimeout(r, 100));
    if (!out.video) out.why = a.connectionState === 'connected' ? 'connected, but no frames were handed over' : `the test connection didn’t come up (${a.connectionState})`;
    // The frames, through the decoder the player uses.
    if (out.codec === 'H264' && frames.length && typeof VideoDecoder !== 'undefined') {
      try {
        dec = new VideoDecoder({ output: (f) => { out.decoded++; f.close(); }, error: () => {} });
        dec.configure({ codec: 'avc1.42e01f', optimizeForLatency: true });
        let started = false;
        for (const f of frames) { if (!started && f.type !== 'key') continue; started = true; dec.decode(new EncodedVideoChunk({ type: f.type === 'key' ? 'key' : 'delta', timestamp: Math.round(f.timestamp), data: f.data })); }
        await Promise.race([dec.flush().catch(() => {}), new Promise(r => setTimeout(r, 2000))]);
      } catch {}
    }
    out.ok = out.video > 0 && out.audio > 0 && out.opus && (out.codec !== 'H264' || out.decoded > 0);
    if (!out.ok && !out.why) out.why = !out.audio ? 'no sound frames' : !out.opus ? 'no Opus decoder' : 'the frames didn’t decode';
  } catch (err) { out.why = String(err && err.message || err).slice(0, 80); }
  clearInterval(timer);
  try { dec && dec.state !== 'closed' && dec.close(); } catch {}
  try { a && a.close(); b && b.close(); } catch {}
  try { worker && worker.terminate(); } catch {}
  try { ctx && ctx.close(); } catch {}
  return out;
}
