// The live picture of a person's Netflix (a Chrome on the server: lib/netflix.js), drawn on a
// canvas, with taps, the wheel and typing passed on. Used by Netflix's, the web services' and
// Apple TV's pages (netflix.js, web.js, appletv.js): their own page, and a sign-in step TesFlix's
// own form can't show (signin-form.js).
/** attach({pic, type, url, taps, sound, onFirst, onClose, onPage}) → {send, close}. `pic` a canvas, `type` a text input (or null), `taps` for a phone, `sound` to hear it too. */
import { audioContext, audioOut } from './player.js';
import { boxOf } from './signin-form.js';
// When there is sound the picture is held back by as long as the sound takes to be heard (see hold() below), so the two meet.
export function attach({ pic, type, url, taps, sound, fill, onFirst, onClose, onPage, onMessage }) {
  const ctx = pic.getContext('2d');
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  const hear = sound && typeof AudioDecoder === 'function' ? soundPlayer() : null;
  // The page is asked to be the shape of the place it is shown in, so it fills it (asked again if that changes).
  const want = () => { const r = pic.getBoundingClientRect(); if (!(r.width > 200 && r.height > 150)) return null; const w = Math.round(Math.max(960, Math.min(1600, r.width))); return { t: 'fit', w, h: Math.round(w * r.height / r.width), px: Math.round(r.width * (window.devicePixelRatio || 1)) }; };
  let asked = '';
  const askFit = () => { if (!fill) return; const f = want(), s = JSON.stringify(f); if (f && s !== asked) { asked = s; send(f); } };
  let refit = null;
  const onResize = () => { clearTimeout(refit); refit = setTimeout(askFit, 300); };
  if (fill) addEventListener('resize', onResize);
  ws.onopen = () => { if (hear) send({ t: 'sound' }); askFit(); };
  const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  let drawing = false, first = true;
  // Netflix's text boxes (told by the server). `type` is a see-through box of ours laid exactly
  // over the one touched, so the keyboard opens there and what is typed shows in Netflix's own box.
  let boxes = [], on = null, touchedAt = 0;
  const hit = (p) => boxes.find(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) || null;
  function place() {
    if (!type || !on) return;
    const b = boxes.find(x => Math.abs(x.x - on.x) < 40 && Math.abs(x.y - on.y) < 40 && x.k === on.k) // (the same box, if the page moved it a little)
      || boxes.find(x => Math.abs(x.x - on.x) < 120 && Math.abs(x.y - on.y) < 120); // (or said to be of another kind, or moved further, as it took the focus)
    // (Just touched: the page redraws its box as it takes the focus, and for a moment the server may tell of none. The keyboard is not closed for that.)
    if (!b) { if (Date.now() - touchedAt < 2000) return; on = null; type.blur(); type.hidden = true; return; }
    on = b;
    Object.assign(type.style, { left: `${b.x / pic.width * 100}%`, top: `${b.y / pic.height * 100}%`, width: `${b.w / pic.width * 100}%`, height: `${b.h / pic.height * 100}%` });
  }
  function touch(p) {
    if (!type) return;
    on = hit(p);
    if (!on) { type.blur(); type.hidden = true; return; }
    touchedAt = Date.now();
    // (Made like the box touched: a phone offers its keyboard, and its saved passwords or a code from a message for it. signin-form.js BOX)
    const k = boxOf(on.k);
    type.hidden = false; type.type = k.type; type.inputMode = k.inputMode; type.autocomplete = k.autocomplete; type.value = '';
    place();
    type.focus({ preventScroll: false });
  }
  ws.onmessage = async (e) => {
    if (typeof e.data === 'string') { let m; try { m = JSON.parse(e.data); } catch { return; } if (onMessage) onMessage(m); if (m.t === 'size') { pic.width = m.w; pic.height = m.h; } if (m.t === 'page' && onPage) onPage(!!m.watch); if (m.t === 'boxes') { boxes = Array.isArray(m.list) ? m.list : []; place(); } if (m.t === 'error' && onClose) onClose(m.reason); return; }
    const u8 = new Uint8Array(e.data);
    if (!(u8[0] === 0xFF && u8[1] === 0xD8)) { if (hear) hear.take(u8); return; } // (not a JPEG picture: a piece of the sound)
    if (drawing) return; // (a picture still being made ready: this one is let go)
    drawing = true;
    try {
      const bmp = await createImageBitmap(new Blob([u8], { type: 'image/jpeg' }));
      const show = () => { try { ctx.drawImage(bmp, 0, 0, pic.width, pic.height); bmp.close(); } catch {} if (first) { first = false; if (onFirst) onFirst(); } };
      if (hear && hear.on()) setTimeout(show, hear.hold()); else show();
    } catch {}
    drawing = false;
  };
  ws.onclose = () => { if (onClose) onClose(''); };
  // Where on Netflix's screen a touch on the picture is.
  const at = (e) => { const r = pic.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * pic.width, y: (e.clientY - r.top) / r.height * pic.height }; };
  let held = false, from = null;
  if (taps) {
    // A phone: the picture is bigger than the screen and is slid about with a finger, so only
    // a touch that ends where it began is passed on, as a press and a release together.
    pic.addEventListener('pointerdown', (e) => { from = { x: e.clientX, y: e.clientY }; });
    pic.addEventListener('pointerup', (e) => { if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 10) { const p = at(e); send({ t: 'down', ...p }); send({ t: 'up', ...p }); } from = null; });
    pic.addEventListener('pointercancel', () => { from = null; });
  } else {
    pic.addEventListener('pointerdown', (e) => { held = true; try { pic.setPointerCapture(e.pointerId); } catch {} send({ t: 'down', ...at(e) }); e.preventDefault(); });
    pic.addEventListener('pointermove', (e) => { if (held || e.pointerType === 'mouse') send({ t: 'move', held, ...at(e) }); });
    pic.addEventListener('pointerup', (e) => { if (!held) return; held = false; const p = at(e); send({ t: 'up', ...p }); if (e.pointerType !== 'touch') touch(p); }); // (a finger's is the touch's own event, below)
    pic.addEventListener('pointercancel', (e) => { if (held) { held = false; send({ t: 'up', ...at(e) }); } });
    // A phone's keyboard opens only for a box given the focus as the finger lifts, in the touch's own event: the pointer's
    // came just before it and an iPhone took no notice (Apple's sign-in, 2026-12-12: its box was focused, no keyboard came).
    // (Its default is stopped: the click a phone makes up after a touch would land on the picture, which takes the focus, and the keyboard would close at once.)
    pic.addEventListener('touchend', (e) => { const t = e.changedTouches && e.changedTouches[0]; if (!t || !type) return; touch(at(t)); if (on && e.cancelable) e.preventDefault(); });
  }
  pic.addEventListener('wheel', (e) => { send({ t: 'wheel', dy: e.deltaY, ...at(e) }); e.preventDefault(); }, { passive: false });
  if (type) {
    // Typing: each thing typed goes on at once and the box is emptied, so nothing typed stays on the page.
    type.addEventListener('input', () => { if (type.value) { send({ t: 'text', s: type.value }); type.value = ''; } });
    type.addEventListener('keydown', (e) => { if (['Enter', 'Backspace', 'Tab', 'Escape'].includes(e.key) && !type.value) { send({ t: 'key', k: e.key }); e.preventDefault(); } });
  }
  return { send, close: () => { ws.onclose = null; clearTimeout(refit); removeEventListener('resize', onResize); if (hear) hear.close(); try { ws.close(); } catch {} } };
}
// The sound: AAC as it comes (ADTS: each piece starts with its own 7-byte header saying how long
// it is), decoded and played at once, a tenth of a second ahead to ride out uneven arrival.
function soundPlayer() {
  const ac = audioContext();
  let left = new Uint8Array(0), n = 0, next = 0, dead = false, heard = 0, lead = 0.1;
  const dec = new AudioDecoder({
    output: (d) => {
      try {
        const buf = ac.createBuffer(d.numberOfChannels, d.numberOfFrames, d.sampleRate);
        for (let c = 0; c < d.numberOfChannels; c++) d.copyTo(buf.getChannelData(c), { planeIndex: c, format: 'f32-planar' });
        d.close();
        if (dead) return;
        if (ac.state !== 'running') { ac.resume().catch(() => {}); return; } // (no tap yet, or a player paused it: nothing is queued up meanwhile)
        const now = ac.currentTime;
        if (next < now + 0.02 || next > now + 0.6) next = now + 0.1; // (fell behind, or piled up: start again close to now)
        // Kept a tenth of a second ahead: played a touch faster when more than that is waiting
        // and a touch slower when less (the server's clock and this one never quite agree), so
        // it neither falls behind the picture nor runs dry.
        const rate = Math.max(0.94, Math.min(1.12, 1 + (next - now - 0.1)));
        const src = ac.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate; src.connect(audioOut()); src.start(next);
        lead += (next - now - lead) * 0.05; // (how far ahead the sound is queued, smoothed)
        next += buf.duration / rate; heard = performance.now();
      } catch {}
    },
    error: () => { dead = true; },
  });
  try { dec.configure({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2 }); } catch { dead = true; }
  return {
    on: () => !dead && performance.now() - heard < 1000,
    // How long the picture waits, in ms: what is queued ahead, what the sound card adds, and the
    // 70 ms by which the sound's own way here was measured to be longer than the picture's (flash-and-beep page).
    hold: () => Math.max(0, Math.min(400, Math.round((lead + (ac.outputLatency || 0)) * 1000 + 70))),
    take(u8) {
      if (dead) return;
      const all = new Uint8Array(left.length + u8.length); all.set(left); all.set(u8, left.length);
      let i = 0;
      while (i + 7 <= all.length) {
        if (!(all[i] === 0xFF && (all[i + 1] & 0xF6) === 0xF0)) { i++; continue; } // (not the start of a piece: look on)
        const len = ((all[i + 3] & 3) << 11) | (all[i + 4] << 3) | (all[i + 5] >> 5);
        if (len < 7) { i++; continue; }
        if (i + len > all.length) break;
        try { if (dec.decodeQueueSize < 50) dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(n++ * 1024 / 48000 * 1e6), data: all.subarray(i, i + len) })); } catch { dead = true; return; }
        i += len;
      }
      left = all.slice(i);
    },
    close() { dead = true; try { dec.close(); } catch {} },
  };
}
export const viewUrl = (code) => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/netflix/view${code ? `?c=${encodeURIComponent(code)}` : ''}`;
