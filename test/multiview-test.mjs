// Multi-view (lib/multiview.js): the sheet's three layouts, its ffmpeg commands, a real sheet made from four test feeds and
// read back as the vehicle reads it, a feed killed while it runs, a flash and its beep still together at the far end, a
// film's feed moved, paused, resized and run to its end, and views played through the server's own routes: tiles added
// and taken away, a film paused and moved, the shape changed, each read back picture by picture.
// Usage: node test/multiview-test.mjs   (part of npm test; the ffmpeg parts need ffmpeg, FFMPEG_PATH or on PATH)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { pack, cellAt, SLOTS, SHEET, SHAPES } from '../public/mvlayout.js';
import { ENCODERS, buildArgs, inputArgs, feedArgs, sheetArgs, screenArgs } from '../lib/ffmpeg-args.js';
import { FfmpegFeed } from '../lib/multiview/feed.js';
import { Sheet } from '../lib/multiview/compose.js';
import { Fmp4Demuxer } from '../public/fmp4.js';

let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const has = (a, seq) => a.some((_, i) => seq.every((x, j) => a[i + j] === x)); // (seq is in a, in a row)

// ---- The layouts ----
// What each shape must be, written out from what the screen is promised (public/mvlayout.js), not from pack itself.
function expected(shape, large, used) {
  if (shape === 'grid') return used.map(slot => ({ slot, x: (slot % 2) * 960, y: Math.floor(slot / 2) * 540, w: 960, h: 540 }));
  const [B, S] = shape === 'side' ? [[1280, 720], [640, 360]] : [[1440, 810], [480, 270]];
  const big = used.includes(large) ? large : used[0];
  let k = 0;
  return used.map(slot => (slot === big ? { slot, x: 0, y: 0, w: B[0], h: B[1] } : { slot, x: B[0], y: S[1] * k++, w: S[0], h: S[1] }));
}
const subsets = [...Array(15).keys()].map(m => [0, 1, 2, 3].filter(i => (m + 1) & (1 << i))); // (every non-empty set of slots)
{
  let n = 0, bad = [];
  for (const shape of SHAPES) for (const used of subsets) for (const large of [null, ...used, 7]) {
    const L = pack(shape, large, used), c = L.cells; n++;
    const inside = c.every(r => r.x >= 0 && r.y >= 0 && r.x + r.w <= L.w && r.y + r.h <= L.h && r.w > 0 && r.h > 0);
    const even = c.every(r => [r.x, r.y, r.w, r.h].every(v => v % 2 === 0));
    const apart = c.every((a, i) => c.every((b, j) => i === j || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y));
    const right = JSON.stringify(c) === JSON.stringify(expected(shape, large, used)) && L.large === (used.includes(large) ? large : used[0]) && L.shape === shape;
    if (!(L.w === 1920 && L.h === 1080 && inside && even && apart && right)) bad.push(`${shape} ${used} large ${large}: ${JSON.stringify(c)}`);
  }
  ok(!bad.length, `pack: ${n} layouts (${SHAPES.join(', ')}; every set of 1 to 4 slots; each large one, none, and one not there) inside the 1920×1080 sheet, on even pixels, none overlapping, each cell as promised${bad.length ? ` (WRONG: ${bad.slice(0, 3).join(' / ')})` : ''}`);
  const side = pack('side', 2, 4), over = pack('over', 3, [0, 3]);
  ok(side.cells.map(c => `${c.slot}:${c.x},${c.y} ${c.w}×${c.h}`).join(' ') === '0:1280,0 640×360 1:1280,360 640×360 2:0,0 1280×720 3:1280,720 640×360', `side, slot 2 large: ${side.cells.map(c => `${c.slot}:${c.x},${c.y} ${c.w}×${c.h}`).join(' ')}`);
  ok(over.cells.map(c => `${c.slot}:${c.x},${c.y} ${c.w}×${c.h}`).join(' ') === '0:1440,0 480×270 3:0,0 1440×810', `over, slot 3 large with slot 0: ${over.cells.map(c => `${c.slot}:${c.x},${c.y} ${c.w}×${c.h}`).join(' ')}`);
}
{
  const all = pack('grid', null, SLOTS), some = pack('grid', null, [3, 1]);
  ok(some.cells.map(c => c.slot).join() === '1,3' && some.cells.every(c => JSON.stringify(c) === JSON.stringify(all.cells[c.slot])), 'a slot keeps its grid cell however many are in use (slots 1 and 3 alone are where they are among four)');
  ok(all.cells.every(c => c.w === 960 && c.h === 540) && SHEET.w === 1920 && SLOTS === 4 && pack('grid', null, 0).cells.length === 0, 'four 960×540 cells; none with no tile');
  let refused = null; try { pack('mosaic', 0, 2); } catch (err) { refused = err; }
  ok(refused && refused.status === 400, 'a shape there is not is refused');
  ok(cellAt(all, 1000, 600).slot === 3 && cellAt(all, 10, 10).slot === 0 && cellAt(all, 959, 539).slot === 0 && cellAt(all, 960, 539).slot === 1 && cellAt(all, 1920, 10) === null && cellAt(pack('over', 1, 4), 1500, 300).slot === 2, 'the cell under a point (the tap that hears a tile)');
}

// ---- The commands ----
{
  const src = { input: 'http://127.0.0.1:9/live.m3u8', inputHls: true, live: true, headers: 'A: b\r\n' };
  const ia = inputArgs(src), ba = buildArgs(src);
  ok(ia.at(-2) === '-i' && ia.at(-1) === src.input && has(ia, ['-reconnect_streamed', '1']) && has(ia, ['-headers', 'A: b\r\n']) && has(ba, ia), 'inputArgs: the input part of buildArgs, its reconnects and headers with it');
  const fa = feedArgs({ ...src, w: 960, h: 540 }), vf = fa[fa.indexOf('-vf') + 1];
  ok(has(fa, ia) && has(fa, ['-map', '0:V:0']) && has(fa, ['-f', 'rawvideo', 'pipe:1']) && has(fa, ['-f', 's16le', 'pipe:3']) && has(fa, ['-ar', '48000']) && !fa.includes('-re'),
    'feedArgs: the source, its picture raw on stdout and its sound as 48 kHz stereo on fd 3, unpaced (no -re)');
  ok(/scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:/.test(vf) && /fps=30:start_time=0,format=yuv420p$/.test(vf) && fa.some(x => x.startsWith('aresample=async=1000:first_pts=0:')), `…fitted to its cell, 30 a second from 0, sound from 0 too (${vf})`);
  const quiet = feedArgs({ ...src, w: 640, h: 360, sound: false, deinterlace: true });
  ok(!quiet.includes('pipe:3') && /^yadif=deint=interlaced,/.test(quiet[quiet.indexOf('-vf') + 1]), 'a source with no sound: no second output; interlaced: a deinterlacer first');
  const lav = feedArgs({ input: 'testsrc2', inputFormat: 'lavfi', extraInputs: [{ input: 'sine', inputFormat: 'lavfi' }], w: 960, h: 540 });
  ok(has(lav, ['-map', '1:a:0']), 'a separate sound input is the one heard');
  let odd = null; try { feedArgs({ ...src, w: 961, h: 540 }); } catch (err) { odd = err; }
  ok(!!odd, 'an odd size is refused (the colour is at half size)');
  const film = { input: 'http://127.0.0.1:9/film.mkv', live: false, extraInputs: [{ input: 'http://127.0.0.1:9/sound.m4a' }], w: 640, h: 360 };
  const f12 = feedArgs({ ...film, start: 12.5 });
  ok(f12.filter(x => x === '-ss').length === 2 && has(f12, ['-ss', '12.499']) && f12.indexOf('-ss') < f12.indexOf('-i') && !feedArgs({ ...src, start: 12.5, w: 640, h: 360 }).includes('-ss') && !feedArgs({ ...film, start: 12.5, restamp: true }).includes('-ss'),
    'a film from a second: sought before each of its inputs (as buildArgs does); a live channel, or one started there by its own means, not');
  const sa = sheetArgs({ w: 1920, h: 1080 });
  ok(has(sa, ['-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', '1920x1080', '-r', '30', '-i', 'pipe:0']) && has(sa, ['-f', 's16le', '-ar', '48000', '-ac', '8', '-i', 'pipe:3']), 'sheetArgs: the sheet raw on stdin, the four sounds as 8 channels on fd 3');
  ok([0, 1, 2, 3].every(i => has(sa, ['-map', `[a${i}]`])) && sa[sa.indexOf('-filter_complex') + 1].includes('pan=stereo|c0=c6|c1=c7[a3]'), '…split back into four stereo tracks, always four');
  ok(has(sa, ['-g', '60', '-bf', '0']) && has(sa, ['-frag_duration', '250000']) && sa.includes('+frag_keyframe+empty_moov+default_base_moof+frag_discont') && has(sa, ['-c:a', 'aac']), '…a keyframe every 2 s, no B-frames, a fragment each quarter second');
  ok(ENCODERS.every(e => has(sheetArgs({ w: 1920, h: 1080, encoder: e }), ['-c:v', e]) && has(sheetArgs({ w: 1920, h: 1080, encoder: e }), ['-bf', '0'])), `…with each encoder (${ENCODERS.join(', ')}), never B-frames`);
  const sc = screenArgs({ display: ':93', sink: 'tesflix_b3', w: 960, h: 540, wall0: 1765800000.5, size: { w: 1920, h: 1080 } }), svf = sc[sc.indexOf('-vf') + 1], saf = sc[sc.indexOf('-af') + 1];
  ok(has(sc, ['-f', 'x11grab', '-framerate', '30', '-video_size', '1920x1080', '-draw_mouse', '0', '-i', ':93']) && has(sc, ['-f', 'pulse', '-i', 'tesflix_b3.monitor']) && sc.includes('-copyts'),
    'screenArgs: a hidden Chrome’s pretend screen (x11grab, its whole 1920×1080, no pointer) and its sound card’s recording side, on their own clocks (-copyts)');
  ok(/^setpts=\(T-1765800000\.500\)\/TB,scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:/.test(svf) && /fps=30:start_time=0,format=yuv420p$/.test(svf) && saf === 'asetpts=(T-1765800000.500)/TB,aresample=async=1000:first_pts=0',
    `…both counted from the one wall-clock moment, the picture fitted to its cell 30 a second from it, the sound from it too (${svf} | ${saf})`);
  ok(has(sc, ['-map', '0:v:0']) && has(sc, ['-f', 'rawvideo', 'pipe:1']) && has(sc, ['-map', '1:a:0']) && has(sc, ['-ac', '2', '-ar', '48000']) && has(sc, ['-f', 's16le', 'pipe:3']) && !sc.some(x => /^-c:v$|libx264|aac/.test(x)),
    '…in feedArgs’ shape (raw pictures on stdout, 48 kHz stereo on fd 3), with no encoder of its own');
  let badScreen = 0; for (const o of [{ display: '93', sink: 'a' }, { display: ':1;x', sink: 'a' }, { display: ':1', sink: 'a b' }, { display: ':1', sink: 'a', w: 961 }]) { try { screenArgs({ w: 960, h: 540, wall0: 1, ...o }); } catch { badScreen++; } }
  ok(badScreen === 4, 'screenArgs refuses a screen or sound card not named as lib/browser.js names them, and an odd size');
}
// ---- Each hidden Chrome's service: one preamble for its recording and its tile, the tile spared what ends a recording ----
{
  const src = (f) => fs.readFileSync(new URL(`../lib/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // (as checked out: either line ending)
  // (A function's text: from its first line to the next line that closes at its own indent.)
  const fn = (text, head) => { const i = text.indexOf(head); if (i < 0) return ''; const ind = /^ */.exec(text.slice(text.lastIndexOf('\n', i) + 1))[0]; const j = text.indexOf(`\n${ind}}\n`, i); return text.slice(i, j < 0 ? undefined : j); };
  const svcs = [['webvideo.js', '  async function streamFilm(', '  async function hold('], ['netflix.js', 'export async function streamFilm(', 'export async function hold('],
    ['appletv.js', 'export async function stream(', 'export async function hold('], ['primeplay.js', 'export async function stream(', 'export async function hold('], ['ytvplay.js', 'export async function stream(', 'export async function hold(']];
  const bad = [];
  for (const [f, rec, hold] of svcs) {
    const t = src(f), r = fn(t, rec), h = fn(t, hold), p = fn(t, f === 'webvideo.js' ? '  async function prepare(' : 'async function prepare(');
    if (!r || !h || !p) { bad.push(`${f}: missing`); continue; }
    if (!/await prepare\(it, \{/.test(r) || !/await prepare\(it, \{ tile: true/.test(h)) bad.push(`${f}: not both through prepare`);
    if ([r, h].some(x => /it\.endFilm = |it\.filming = true|expression: (NF\.)?STAGE_ON\b|if \(it\.endFilm\) it\.endFilm\(\)/.test(x))) bad.push(`${f}: a preamble of its own`);
    if (!/it\.endFilm = cut/.test(p) || !/it\.filming = true/.test(p) || !/if \(it\.endFilm\) it\.endFilm\(\)/.test(p) || !/if \(!rec\.tile && it\.tile\) throw inTile\(\)/.test(p)) bad.push(`${f}: prepare short`);
  }
  ok(!bad.length, `Netflix, the web services (Disney+, HBO Max, Paramount+, Hulu, Crunchyroll), Apple TV, Prime Video and YouTube TV: each one's recording for a screen and its tile's hold share one preamble (prepare: the recording before ended, staged, kept so), and a recording for a screen is refused while a tile has the tab${bad.length ? ` (WRONG: ${bad.join('; ')})` : ''}`);
  const views = ['webvideo.js', 'netflix.js', 'appletv.js'].map(f => { const v = fn(src(f), f === 'webvideo.js' ? '  async function view(' : 'export async function view('); return v.indexOf('if (it.tile) throw') > 0 && v.indexOf('if (it.tile) throw') < v.indexOf('it.viewers.add(ws)'); });
  ok(views.every(Boolean), `a live picture of a service (Netflix's, Apple TV's, a web service's) is refused while a tile has its tab, before it is brought up (${views})`);
  ok(/if \(!on && it\.endFilm && !it\.tile\) it\.endFilm\(\)/.test(src('seek.js')) && /if \(!on && it\.endFilm && !it\.tile\) it\.endFilm\(\)/.test(src('netflix.js')), 'pausing ends a recording for a screen, never a tile’s (seek.js play, Netflix’s playPause)');

}

// ---- A real sheet ----
const FF = process.env.FFMPEG_PATH || 'ffmpeg';
const haveFf = (() => { try { return spawnSync(FF, ['-hide_banner', '-version']).status === 0; } catch { return false; } })();
const lavfi = (n) => ({ input: 'testsrc2=size=1280x720:rate=30', inputFormat: 'lavfi', live: true, extraInputs: [{ input: `sine=frequency=${220 + 110 * n}:sample_rate=48000`, inputFormat: 'lavfi' }] });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-mv-'));

/** A sheet of `sources` (by slot) run for `secs`, `during(feeds, sheet)` at its middle: what came out, read as the vehicle reads it. */
async function sheetRun(sources, secs, during) {
  const L = pack('grid', null, SLOTS);
  const sheet = new Sheet({ w: L.w, h: L.h, cells: L.cells, ffmpeg: FF, args: sheetArgs({ w: L.w, h: L.h }) });
  const feeds = sources.map(s => s && new FfmpegFeed({ ffmpeg: FF, argsFor: ({ w, h }) => feedArgs({ ...s, w, h }) }));
  const chunks = [];
  sheet.on('data', c => chunks.push(c));
  sheet.start();
  feeds.forEach((f, slot) => { if (f) { f.start({ w: 960, h: 540 }); sheet.setFeed(slot, f); } });
  if (during) { await wait(secs * 500); await during(feeds, sheet); await wait(secs * 500); } else await wait(secs * 1000);
  const ticks = sheet.stats.ticks;
  sheet.stop(); feeds.forEach(f => f && f.stop());
  return { ...demux(Buffer.concat(chunks)), ticks, stats: sheet.stats, feeds };
}
function demux(bytes) {
  const d = new Fmp4Demuxer(), r = d.push(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  const tracks = [...(r.tracks || d.tracks || new Map()).values()];
  const audio = tracks.filter(t => t.kind === 'audio').sort((x, y) => x.id - y.id);
  return { bytes, tracks, v: r.samples.filter(s => s.kind === 'video'), a: (id) => r.samples.filter(s => s.trackId === id), audio };
}
const steady = (vs) => vs.every((s, i) => i === 0 || Math.abs(s.time - vs[i - 1].time - 1 / 30) < 0.002);
// The stream's pictures, each cut and shrunk by `vf` to gray w×h, one Buffer a picture (in stream order, as its samples are).
function pictures(bytes, vf, w, h) {
  const f = path.join(tmp, `p${Date.now()}.mp4`);
  fs.writeFileSync(f, bytes);
  const out = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-i', f, '-map', '0:v:0', '-fps_mode', 'passthrough', '-vf', `${vf},format=gray`, '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 2 ** 30 }).stdout;
  fs.rmSync(f, { force: true });
  return Array.from({ length: Math.floor(out.length / (w * h)) }, (_, k) => out.subarray(k * w * h, (k + 1) * w * h));
}
// Sound track k of the stream, mono s16 at 48 kHz.
function soundOf(bytes, k) {
  const f = path.join(tmp, `a${Date.now()}.mp4`);
  fs.writeFileSync(f, bytes);
  const out = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-i', f, '-map', `0:a:${k}`, '-ac', '1', '-f', 's16le', 'pipe:1'], { maxBuffer: 2 ** 30 }).stdout;
  fs.rmSync(f, { force: true });
  return new Int16Array(out.buffer, out.byteOffset, out.length >> 1);
}
const loudest = (x, from = 0, to = x.length) => { let m = 0; for (let i = Math.max(0, Math.floor(from)); i < Math.min(x.length, to); i++) m = Math.max(m, Math.abs(x[i])); return m; };
// The test film's picture number: twelve stripes, a bit each, the lowest at the left (lib/multiview.js testFeed), read on row y of a gray w-wide picture.
const numberIn = (g, w, y, x0 = 0, ww = w) => { let n = 0; for (let i = 0; i < 12; i++) if (g[y * w + x0 + Math.floor((i + 0.5) * ww / 12)] > 128) n |= 1 << i; return n; };
const LUM = "if(bitand(N,pow(2,floor(X*12/W))),235,16)";
const MOCK_PORT = '32598', MOCK = `http://127.0.0.1:${MOCK_PORT}`; // (the Plex stand-in, its own port: test/mock-plex.mjs)

if (!haveFf) console.log(`skip: no ffmpeg found (${FF}): the sheet, the feeds, and the views through the routes need it`);
else {
  {
    const r = await sheetRun([0, 1, 2, 3].map(lavfi), 6);
    const v = r.tracks.filter(t => t.kind === 'video'), a = r.audio;
    ok(v.length === 1 && v[0].codec.startsWith('avc1.') && v[0].width === 1920 && v[0].height === 1080, `one picture: ${v.map(t => `${t.codec} ${t.width}×${t.height}`).join()}`);
    ok(a.length === 4 && a.every(t => t.codec === 'mp4a.40.2' && t.channels === 2 && t.sampleRate === 48000), `four sounds, AAC stereo 48 kHz (${a.length})`);
    const end = r.v.at(-1).time + 1 / 30, ms = r.stats.composeMs / r.stats.ticks;
    ok(steady(r.v) && r.v[0].time === 0 && r.v[0].key && r.ticks - r.v.length < 60, `${r.v.length} pictures out of ${r.ticks} ticks in 6 s, one every 1/30 s from 0 (the encoder ${((r.ticks - r.v.length) / 30).toFixed(2)} s behind)`);
    ok(a.every(t => { const s = r.a(t.id), e = s.at(-1).time + s.at(-1).duration; return Math.abs(e - end) < 0.5 && s[0].time < 0.001; }), '…each sound from its start to where the picture is');
    ok(r.stats.late <= 3, `the clock kept up: ${r.stats.late} late ticks (the latest ${r.stats.lateMax} ms), ${ms.toFixed(2)} ms a picture to put together, first bytes after ${r.stats.firstOutMs} ms`);
    console.log(`     measured: ${ms.toFixed(2)} ms/frame, ${r.stats.late} late ticks (max ${r.stats.lateMax} ms), first output ${r.stats.firstOutMs} ms, ${(r.bytes.length * 8 / 6 / 1e6).toFixed(1)} Mb/s`);
  }
  {
    let killedAt = 0;
    const r = await sheetRun([0, 1, 2, 3].map(lavfi), 6, (feeds, sheet) => { killedAt = sheet.now; feeds[1].proc.kill('SIGKILL'); });
    ok(steady(r.v) && r.ticks - r.v.length < 60, `a feed killed at ${killedAt.toFixed(1)} s: the sheet goes on, a picture every 1/30 s (${r.v.length} out of ${r.ticks} ticks)`);
    ok(r.feeds[1].stats.starts === 2 && r.feeds[1].status === 'playing', `…its ffmpeg started again (${r.feeds[1].stats.starts} starts), the tile playing`);
    ok([0, 2, 3].every(k => r.feeds[k].stats.taken >= r.ticks - 12), `…the other tiles took a picture each tick (${[0, 2, 3].map(k => r.feeds[k].stats.taken).join(', ')} of ${r.ticks})`);
    const unbroken = (s) => s.length > 200 && s.every((x, i) => i === 0 || Math.abs(x.time - s[i - 1].time - s[i - 1].duration) < 1e-6);
    ok(r.audio.every(t => unbroken(r.a(t.id))), '…and every sound track runs on unbroken (the killed tile’s silent meanwhile)');
  }
  {
    // A flash of white and a beep together, a tenth of a second at the start of every second, as the third tile (slot 2: the
    // bottom left cell, the third sound track). At the far end, each flash's first picture and its beep's first sound are
    // found, each by its own time in the stream, as the vehicle's player times them.
    const src = { input: "color=c=black:s=640x360:r=30,format=yuv420p,geq=lum='if(lt(mod(T,1),0.1),235,16)':cb=128:cr=128", inputFormat: 'lavfi', live: true,
      extraInputs: [{ input: "aevalsrc=exprs='if(lt(mod(t,1),0.1),0.8*sin(2*PI*1000*t),0)':s=48000", inputFormat: 'lavfi' }] };
    const r = await sheetRun([null, null, src, null], 6);
    const pic = pictures(r.bytes, 'crop=960:540:0:540,scale=8:8', 8, 8);
    const a0 = r.a(r.audio[2].id)[0].time, pcm = soundOf(r.bytes, 2), others = [0, 1, 3].map(k => loudest(soundOf(r.bytes, k)));
    const flashes = [];
    for (let k = 0, was = false; k < pic.length && k < r.v.length; k++) { let s = 0; for (let i = 0; i < 64; i++) s += pic[k][i]; const on = s / 64 > 128; if (on && !was) flashes.push(r.v[k].time); was = on; }
    const beeps = [];
    for (let i = 0, quietFor = 1e9; i < pcm.length; i++) { if (Math.abs(pcm[i]) > 3000) { if (quietFor > 4800) beeps.push(a0 + i / 48000); quietFor = 0; } else quietFor++; }
    const pairs = flashes.map(t => { const b = beeps.reduce((m, y) => Math.abs(y - t) < Math.abs(m - t) ? y : m, Infinity); return (b - t) * 1000; });
    const worst = Math.max(...pairs.map(Math.abs));
    ok(loudest(pcm) > 15000 && others.every(m => m < 50), `the beep is in the third sound track alone (the others' loudest ${others.join(', ')} of 32767)`);
    ok(flashes.length >= 3 && pairs.length === flashes.length && worst < 40, `a flash and its beep stay together through the sheet: ${flashes.length} flashes, the sound ${pairs.map(p => `${p >= 0 ? '+' : ''}${p.toFixed(0)}`).join(', ')} ms from its picture (worst ${worst.toFixed(0)} ms)`);
  }
  {
    // A source that refuses (404), and one that answers nothing at all: each is started again a few times, then its tile
    // says what the source answered, by its status and host only (lib/ffmpeg-args.js upstreamOf).
    const http = await import('node:http');
    const srv = http.createServer((q, res) => { if (q.url.startsWith('/gone')) { res.writeHead(404); res.end(); } /* (/quiet: never answered) */ });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const at = `http://127.0.0.1:${srv.address().port}`;
    const { upstreamOf } = await import('../lib/ffmpeg-args.js');
    const feedOf = (input, o) => new FfmpegFeed({ ffmpeg: FF, ...o, argsFor: ({ w, h }) => feedArgs({ input, inputHls: true, live: true, w, h }) });
    const ended = (f, ms) => new Promise(r => { const t = setTimeout(() => r(null), ms); f.on('status', s => { if (s.status === 'error') { clearTimeout(t); r(s); } }); });
    const gone = feedOf(`${at}/gone.m3u8`, { tries: 2 }), t0 = Date.now();
    gone.start({ w: 960, h: 540 });
    const g = await ended(gone, 15000);
    ok(g && gone.stats.starts === 3 && upstreamOf(g.why).said === '404 from the relay', `a source answering 404: started ${gone.stats.starts} times, then its tile in error, saying “${g && upstreamOf(g.why).said}” (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    gone.stop();
    const quiet = feedOf(`${at}/quiet.m3u8`, { tries: 1, stallMs: 1500 }), t1 = Date.now();
    quiet.start({ w: 960, h: 540 });
    const q = await ended(quiet, 15000);
    ok(q && quiet.stats.starts === 2 && !quiet.proc, `a source that sends nothing: started again after ${(1.5).toFixed(1)} s of nothing, then in error (${((Date.now() - t1) / 1000).toFixed(1)} s, ${quiet.stats.starts} starts, no ffmpeg left)`);
    quiet.stop();
    srv.closeAllConnections(); srv.close();
  }
  // (The Plex stand-in makes its films as it starts: begun now, ready by the time the routes are tried.)
  const { spawn } = await import('node:child_process');
  const mock = spawn(process.execPath, [fileURLToPath(new URL('mock-plex.mjs', import.meta.url)), MOCK_PORT], { stdio: 'ignore' });
  await filmFeed();
  try { await throughRoutes(); } finally { try { mock.kill(); } catch {} }
  await screenTile();
}

// ---- A film's feed, alone: moved, paused, made another size, run to its end ----
// A 20 s file whose every picture shows its own number (twelve stripes, a bit each), read as a film tile reads one (-ss
// before the input), its pictures taken one a tick as the sheet takes them.
async function filmFeed() {
  const file = path.join(tmp, 'film.mp4');
  const made = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=192x108:r=30:d=20,format=yuv420p,geq=lum='${LUM}':cb=128:cr=128`,
    '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=20', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
  if (made.status !== 0) { ok(false, `a film to read: ${String(made.stderr).slice(0, 200)}`); return; }
  const anchors = [], statuses = [];
  const f = new FfmpegFeed({ ffmpeg: FF, live: false, duration: 20, argsFor: ({ w, h, at }) => feedArgs({ input: file, localFiles: true, live: false, start: at, w, h }) });
  f.on('anchor', a => anchors.push(a)); f.on('status', s => statuses.push(s.status));
  let tick = 0;
  const shown = []; // {tick, n, w}
  const run = async (ms, until = () => false) => {
    const t0 = performance.now();
    while (performance.now() - t0 < ms && !until()) {
      const p = f.takeFrame(tick);
      if (p) { const w = f.info.w, h = f.info.h; shown.push({ tick, n: numberIn(p, w, h >> 1), w, at: performance.now() }); f.takeSound(); f.release(p); }
      tick++;
      await wait(1000 / 30);
    }
  };
  const after = (t) => shown.filter(x => x.tick >= t);
  f.start({ w: 320, h: 180, at: 3 });
  await run(1500);
  const first = shown[0];
  ok(first && first.n === 90 && anchors[0] && anchors[0].t === 3 && anchors[0].tick === first.tick && anchors[0].playing && shown.every((x, i) => i === 0 || x.n - shown[i - 1].n === x.tick - shown[i - 1].tick),
    `a film started at 3 s: its first picture is number 90, its anchor (3 s at tick ${anchors[0] && anchors[0].tick}), then one a tick (${shown.length} pictures, the last ${shown.at(-1) && shown.at(-1).n})`);
  let t = tick, ms0 = performance.now();
  const nBefore = shown.at(-1).n;
  f.seek(12);
  await run(3000, () => after(t).length > 30);
  const moved = after(t), lagMs = moved[0] ? moved[0].at - ms0 : NaN, a12 = anchors.find(a => a.t === 12 && a.playing);
  const held = anchors.findLast(a => !a.playing && a.tick != null && a.tick < (moved[0] || {}).tick);
  ok(moved[0] && moved[0].n === 360 && a12 && a12.tick === moved[0].tick && held && Math.round(held.t * 30) === nBefore && moved.every((x, i) => i === 0 || x.n - moved[i - 1].n === x.tick - moved[i - 1].tick),
    `seek to 12 s: held where it was meanwhile (said so), then picture 360 at the new anchor's tick, ${lagMs.toFixed(0)} ms after the seek, then one a tick`);
  t = tick;
  const n0 = shown.at(-1).n;
  f.pause();
  await run(1000);
  const pausedA = anchors.at(-1);
  ok(after(t).length === 0 && statuses.at(-1) === 'paused' && pausedA && !pausedA.playing && Math.round(pausedA.t * 30) === n0 && f.takeSound() === null, `paused: no picture taken for 1 s (the last held, ${n0}), its anchor held there, no sound`);
  f.resize(480, 270);
  await run(2000, () => after(t).length > 0);
  await run(500);
  const big = after(t);
  ok(big.length === 1 && big[0].n === n0 && big[0].w === 480 && f.status === 'paused', `paused and made 480×270: one picture of the new size, the same one (${big.map(x => x.n)}), still paused`);
  t = tick;
  f.resume();
  await run(800);
  const on = after(t);
  ok(on[0] && on[0].n === n0 + 1 && anchors.at(-1).playing && on.every((x, i) => i === 0 || x.n - on[i - 1].n === x.tick - on[i - 1].tick), `played again: on from the next picture (${on[0] && on[0].n}), one a tick`);
  t = tick;
  f.seek(19);
  await run(4000, () => f.status === 'ended');
  await run(300);
  const last = after(t), endA = anchors.at(-1);
  ok(f.status === 'ended' && last.at(-1) && last.at(-1).n === 599 && endA && !endA.playing && Math.abs(endA.t - 599 / 30) < 0.001 && !f.proc, `seek to 19 s: it runs to its end and holds its last picture (${last.at(-1) && last.at(-1).n}), ended, its anchor ${endA && endA.t.toFixed(3)} s and not playing, its ffmpeg gone`);
  t = tick;
  f.resize(640, 360);
  await run(2000, () => after(t).length > 0);
  await run(300);
  ok(after(t).length === 1 && after(t)[0].n === 599 && after(t)[0].w === 640 && f.status === 'ended', `ended and made 640×360: its last picture again at that size (${after(t).map(x => x.n)}), still ended`);
  t = tick;
  f.resume();
  await run(1500, () => after(t).length > 3);
  ok(after(t)[0] && after(t)[0].n === 0 && f.status === 'playing', `played at its end: from the start again (${after(t)[0] && after(t)[0].n})`);
  console.log(`     measured: film seek to its first new picture ${lagMs.toFixed(0)} ms; ${f.stats.starts} ffmpeg starts in all`);
  f.stop();
}

// ---- Views through the server's routes, as a vehicle plays them ----
async function throughRoutes() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-mv-routes-'));
  let plexUp = false;
  for (let i = 0; i < 180 && !plexUp; i++) { try { plexUp = (await fetch(`${MOCK}/identity`, { signal: AbortSignal.timeout(1000) })).status < 500; } catch {} if (!plexUp) await wait(500); }
  if (!plexUp) console.log('skip: the Plex stand-in didn’t start: Plex films as tiles are not tried');
  fs.writeFileSync(path.join(dir, 'tesflix.json'), JSON.stringify(plexUp ? { plex: { token: 'mock-token', user: 'mock' }, plexLibs: { shown: ['1'], chosen: true } } : {}));
  const PORT = 18121, BASE = `http://127.0.0.1:${PORT}`;
  Object.assign(process.env, { CONFIG_DIR: dir, PORT: String(PORT), ACCESS_CODE: 'DEV', TEST_SOURCE: '1', FFMPEG_PATH: FF, UPDATE_CHECK: '0', YTDLP_AUTOUPDATE: '0', PUBLIC_URL: '', SPOTIFY: '0', NETFLIX: '0', PRIMEVIDEO: '0', APPLETV: '0',
    PLEX_URL: plexUp ? MOCK : 'http://127.0.0.1:9', PLEX_TV_URL: `${MOCK}/tv`, PLEX_DISCOVER_URL: `${MOCK}/discover`, PLEX_EPG_URL: `${MOCK}/epg` });
  await import('../server.js');
  const multiview = await import('../lib/multiview.js');
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/healthz`)).status) break; } catch {} await wait(250); }
  let cookie = '';
  const CAR = 'scr-multiview-0001';
  const req = async (method, p, body) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-TC-Car': CAR }, body: body ? JSON.stringify(body) : undefined });
    for (const sc of r.headers.getSetCookie()) cookie = [cookie, sc.split(';')[0]].filter(Boolean).join('; ');
    let b = null; try { b = JSON.parse(await r.text()); } catch {}
    return { status: r.status, body: b };
  };
  ok((await req('POST', '/api/login', { code: 'DEV' })).status === 200, 'the vehicle signs in');
  const ac = new AbortController();
  await fetch(`${BASE}/api/car/events?car=${CAR}&screen=s1`, { headers: { Cookie: cookie }, signal: ac.signal }); // (the screen is on, and this sign-in's)
  const st = await req('POST', '/api/multi', { car: CAR, tiles: [{ sk: 'test', id: '1' }, { sk: 'test', id: '2' }, { sk: 'nothing-here', id: 'x' }] });
  const v = st.body || {};
  ok(st.status === 200 && /^[a-f0-9]{12}$/.test(v.id) && v.tiles.length === 3 && v.tiles[2].status === 'error' && /isn’t connected/.test(v.tiles[2].message) && v.shape === 'grid' && v.sheet.w === 1920 && v.sheet.h === 1080
    && v.epochs.length === 1 && v.epochs[0].s === 0 && v.epochs[0].cells.length === 3 && typeof v.s === 'number' && v.tiles.every(t => t.anchor && typeof t.anchor.t === 'number'),
    `POST /api/multi starts a view (${v.id}): three tiles, the one whose source isn't there in error, saying why (“${v.tiles && v.tiles[2].message}”), its first layout from 0`);
  // Read as the player reads it: fetch, then the fragmented MP4 as it comes.
  const read = async (id, t, secs) => {
    const ctl = new AbortController(), r = await fetch(`${BASE}/api/multi/${id}/stream?t=${t}&car=${CAR}`, { headers: { Cookie: cookie }, signal: ctl.signal });
    const h = Object.fromEntries(['x-live', 'x-realtime', 'x-duration', 'x-start', 'x-video', 'x-height', 'content-type'].map(k => [k, r.headers.get(k)]));
    const d = new Fmp4Demuxer(), got = []; let tracks = null;
    if (r.ok) {
      const rd = r.body.getReader(), until = Date.now() + secs * 1000;
      try { while (Date.now() < until) { const { value, done } = await Promise.race([rd.read(), wait(until - Date.now()).then(() => ({}))]); if (done) break; if (!value) continue; const o = d.push(value); if (o.tracks) tracks = o.tracks; got.push(...o.samples); } } catch {}
      ctl.abort();
    }
    return { status: r.status, h, tracks: tracks ? [...tracks.values()] : [], v: got.filter(s => s.kind === 'video'), a: got.filter(s => s.kind === 'audio') };
  };
  // Read from its start in the background, everything kept, until stopped; and its events, each with when it came.
  const capture = (id) => {
    const ctl = new AbortController(), chunks = [];
    const done = fetch(`${BASE}/api/multi/${id}/stream?t=0&car=${CAR}`, { headers: { Cookie: cookie }, signal: ctl.signal })
      .then(async r => { const rd = r.body.getReader(); for (;;) { const { value, done: end } = await rd.read(); if (end) break; chunks.push(Buffer.from(value)); } }).catch(() => {});
    return async () => { ctl.abort(); await done; return demux(Buffer.concat(chunks)); };
  };
  const events = (id) => {
    const ctl = new AbortController(), got = [], t0 = Date.now();
    const done = fetch(`${BASE}/api/multi/${id}/events?car=${CAR}`, { headers: { Cookie: cookie }, signal: ctl.signal }).then(async r => {
      got.status = r.status; got.type = r.headers.get('content-type');
      const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done: end } = await rd.read(); if (end) break;
        buf += dec.decode(value, { stream: true });
        for (let i; (i = buf.indexOf('\n\n')) >= 0;) { const b = buf.slice(0, i); buf = buf.slice(i + 2); const e = /^event: (.*)$/m.exec(b), d = /^data: (.*)$/m.exec(b); if (e && d) got.push({ ms: Date.now() - t0, event: e[1], state: JSON.parse(d[1]) }); }
      }
      got.closed = true;
    }).catch(() => {});
    got.stop = () => ctl.abort(); got.done = done;
    return got;
  };
  const until = async (fn, ms = 8000) => { for (const t = Date.now() + ms; Date.now() < t; await wait(100)) { const x = await fn(); if (x) return x; } return null; };
  const stateNow = async (id) => (await req('GET', `/api/multi/${id}?car=${CAR}`)).body;

  const one = await read(v.id, 0, 4);
  ok(one.status === 200 && one.h['x-live'] === '1' && one.h['x-realtime'] === '1' && one.h['x-duration'] === '0' && one.h['x-start'] === '0' && one.h['x-video'] === 'multi:libx264' && one.h['x-height'] === '1080' && one.h['content-type'] === 'video/mp4',
    `GET /api/multi/:id/stream answers as a live stream (${JSON.stringify(one.h)})`);
  ok(one.tracks.filter(t => t.kind === 'video').length === 1 && one.tracks.filter(t => t.kind === 'audio').length === 4 && one.v.length > 60 && one.v[0].key && steady(one.v), `…one picture and four sounds, ${one.v.length} pictures in 4 s, from a keyframe, one every 1/30 s`);
  const later = one.v.at(-1).time - 1;
  const two = await read(v.id, later.toFixed(2), 1.5);
  ok(two.status === 200 && Math.abs(Number(two.h['x-start']) - later) < 0.01 && two.v[0].key && two.v[0].time <= later + 0.001 && later - two.v[0].time <= 2.01, `a reconnect at ${later.toFixed(2)} s reads on from the keyframe before it (${two.v[0] && two.v[0].time.toFixed(2)} s), its start where it asked`);
  const far = await read(v.id, 99999, 1);
  ok(far.status === 200 && far.v[0] && far.v[0].key && Math.abs(Number(far.h['x-start']) - far.v[0].time) < 0.001 && Number(far.h['x-start']) > later - 2, `a place it never had: from the newest keyframe, its start that keyframe (${far.h['x-start']})`);
  const now = await stateNow(v.id);
  ok(now.tiles[0].status === 'playing' && now.tiles[1].status === 'playing' && now.tiles[2].status === 'error' && now.s > 4 && now.tiles[0].anchor.playing, `GET /api/multi/:id: the two channels playing, the third still saying why, its clock at ${now.s} s`);
  const view = multiview._views.get(v.id), pids = [view.sheet.enc.pid, ...view.tiles.filter(t => t && t.feed && t.feed.proc).map(t => t.feed.proc.pid)];
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  ok(pids.length === 3 && pids.every(alive), `three ffmpeg running for it (the sheet's and two channels'): ${pids.join(', ')}`);
  ok((await req('DELETE', `/api/multi/${v.id}?car=${CAR}`)).status === 200, 'DELETE /api/multi/:id ends it');
  {
    const d = (await req('POST', '/api/multi', { car: CAR, tiles: [{ sk: 'test', id: '1' }, { sk: 'netflix', id: '1001' }, { sk: 'netflix', id: '1002' }, { sk: 'spotify', id: 'x' }] })).body || {};
    const say = (d.tiles || []).map(t => t.message);
    ok(d.tiles && d.tiles[0].status !== 'error' && /^Netflix is switched off/.test(say[1]) && say[2] === 'Netflix can be in one tile at a time.' && say[3] === 'Music can’t be in a multi-view.',
      `hidden Chrome's services in a view: one tile a service (“${say[2]}”), each in the words a film of it would hear (“${say[1]}”), and no music (“${say[3]}”)`);
    await req('DELETE', `/api/multi/${d.id}?car=${CAR}`);
  }
  await wait(800);
  ok(pids.every(p => !alive(p)) && !multiview._views.has(v.id), '…and every ffmpeg of it is gone');
  ok((await req('GET', `/api/multi/${v.id}?car=${CAR}`)).status === 404 && (await read(v.id, 0, 0.2)).status === 404, '…it is gone for the routes too (404)');

  // -- Tiles added and taken away while it plays: the stream goes on unbroken, each change a new layout from a tick of its
  // own, and the screen hears each at once.
  {
    multiview._times({ beat: 1500 });
    const a = (await req('POST', '/api/multi', { car: CAR, tiles: [{ sk: 'test', id: '1' }, { sk: 'test', id: '2' }] })).body;
    const stop = capture(a.id), ev = events(a.id);
    await until(() => ev.length > 0, 2000);
    ok(ev.status === 200 && /text\/event-stream/.test(ev.type) && ev[0] && ev[0].event === 'state' && ev[0].ms < 500 && ev[0].state.id === a.id, `GET /api/multi/:id/events: the state at once (${ev[0] && ev[0].ms} ms), as an event “state”`);
    await wait(2200);
    const quiet = ev.filter(e => e.ms > 400).length;
    ok(quiet >= 1, `…and again with nothing changed, at least every beat (${quiet} in 2 s with a 1.5 s beat; 10 s on a server)`);
    const asked = [];
    const change = async (m, p, body) => { const r = await req(m, `/api/multi/${a.id}${p}?car=${CAR}`, body); asked.push({ what: `${m} ${p}`, at: ev.length, s: r.body && r.body.s, r }); return asked.at(-1); };
    const add3 = await change('POST', '/tiles', { sk: 'test', id: '3' });
    await wait(1200);
    const add4 = await change('POST', '/tiles', { sk: 'test', id: '4' });
    const full = await req('POST', `/api/multi/${a.id}/tiles?car=${CAR}`, { sk: 'test', id: '5' });
    await wait(1200);
    const gone0 = await change('DELETE', '/tiles/0');
    await wait(1200);
    const back0 = await change('POST', '/tiles', { sk: 'test', id: '6' });
    await wait(2000);
    const r = await stop();
    const fin = await stateNow(a.id);
    ok(add3.r.status === 200 && add3.r.body.tiles.map(t => t.slot).join() === '0,1,2' && add4.r.body.tiles.length === 4 && full.status === 409 && full.body.code === 'MULTI_FULL',
      `POST /api/multi/:id/tiles adds in the lowest free slot (${add3.r.body.tiles.map(t => t.slot)}), up to four (a fifth: ${full.status} ${full.body && full.body.code})`);
    ok(gone0.r.status === 200 && gone0.r.body.tiles.map(t => t.slot).join() === '1,2,3' && back0.r.body.tiles.map(t => `${t.slot}:${t.title}`).join() === '0:Test 6,1:Test 2,2:Test 3,3:Test 4',
      `DELETE /api/multi/:id/tiles/0 takes it away (${gone0.r.body.tiles.map(t => t.slot)}); the next added takes slot 0 (${back0.r.body.tiles.map(t => `${t.slot}:${t.title}`)})`);
    const ep = fin.epochs, cellsOf = (e) => e.cells.map(c => c.slot).join();
    ok(ep.length === 4 && ep.map(cellsOf).join(' | ') === '0,1,2 | 0,1,2,3 | 1,2,3 | 0,1,2,3' && ep.every((e, i) => Math.round(e.s * 30) / 30 - e.s >= 0 && Math.round(e.s * 30) / 30 - e.s < 0.001 && (i === 0 || e.s > ep[i - 1].s)),
      `a layout for each change, the last four kept, each from a tick (${ep.map(e => `${e.s.toFixed(3)} s: ${cellsOf(e)}`).join('; ')})`);
    const lag = [add3, add4, gone0, back0].map((c, i) => ep[i].s - c.s);
    ok(lag.every(x => x > -0.2 && x < 0.2), `…each from within a few ticks of its change (${lag.map(x => `${(x * 1000).toFixed(0)} ms`).join(', ')})`);
    ok(steady(r.v) && r.v.length > 150 && r.v[0].time === 0, `the stream ran on unbroken through it all: ${r.v.length} pictures, one every 1/30 s`);
    const told = ep.map((e, i) => ev.find(x => x.state.epochs.some(y => y.s === e.s) && x.state.tiles.length === asked[i].r.body.tiles.length));
    ok(told.every(Boolean) && ev.every(e => e.event === 'state'), `…and the screen heard each change (${ev.length} events)`);
    // The last ones taken away: the view ends, its events say so and close.
    for (const s of [0, 1, 2]) await req('DELETE', `/api/multi/${a.id}/tiles/${s}?car=${CAR}`);
    const lastOne = await req('DELETE', `/api/multi/${a.id}/tiles/3?car=${CAR}`);
    await Promise.race([ev.done, wait(2000)]);
    ok(lastOne.status === 200 && lastOne.body.ended === true && lastOne.body.tiles.length === 0 && ev.closed && ev.at(-1).state.ended && !multiview._views.has(a.id) && (await req('GET', `/api/multi/${a.id}?car=${CAR}`)).status === 404,
      'the last tile taken away ends the view: the screen is told, its events close, it is gone');
    ev.stop();
  }

  // -- A film tile paused, played and moved; one that ends; a service played in a hidden Chrome that isn't on this server.
  {
    const b = (await req('POST', '/api/multi', { car: CAR, tiles: [{ sk: 'test', id: 'film-120', t: 5 }, { sk: 'test', id: '1' }, { sk: 'test', id: 'film-4' }, { sk: 'netflix', id: '81758875' }] })).body;
    const stop = capture(b.id), ev = events(b.id);
    ok(b.tiles.length === 4 && b.tiles[3].status === 'error' && /^Netflix is switched off on this server/.test(b.tiles[3].message) && !b.tiles[0].live && b.tiles[0].duration === 120 && b.tiles[0].anchor.t === 5 && b.tiles[1].live,
      `a Netflix tile, Netflix switched off here, is made in error saying so, as a film of it would (“${b.tiles[3].message}”); the film says its length and where it starts (${b.tiles[0].duration} s, from ${b.tiles[0].anchor.t} s)`);
    await until(async () => (await stateNow(b.id)).tiles.slice(0, 3).every(t => t.status === 'playing'), 5000);
    await wait(1200);
    const vw = multiview._views.get(b.id);
    const ctl = (body) => req('POST', `/api/multi/${b.id}/tiles/0?car=${CAR}`, body);
    const p = await ctl({ play: false });
    await wait(1500);
    const pl = await ctl({ play: true });
    await wait(1500);
    const before = { ticks: vw.sheet.stats.ticks, taken: vw.tiles[1].feed.stats.taken, late: vw.sheet.stats.late };
    const sk = await ctl({ seek: 60 });
    await wait(1500);
    const after = { ticks: vw.sheet.stats.ticks, taken: vw.tiles[1].feed.stats.taken, late: vw.sheet.stats.late };
    const bk = await ctl({ skip: -10 });
    await wait(2000);
    const r = await stop();
    const fin = await stateNow(b.id);
    ev.stop();
    const liveSeek = await req('POST', `/api/multi/${b.id}/tiles/1?car=${CAR}`, { seek: 3 }), none = await req('POST', `/api/multi/${b.id}/tiles/3?car=${CAR}`, { play: true });
    ok(p.status === 200 && p.body.tiles[0].status === 'paused' && !p.body.tiles[0].anchor.playing && pl.body.tiles[0].status === 'playing' && sk.status === 200 && bk.status === 200,
      `POST /api/multi/:id/tiles/0: paused (${p.body.tiles[0].status}), played (${pl.body.tiles[0].status}), moved to 60 s and back 10 s`);
    ok(liveSeek.status === 400 && none.status === 409, `…a live channel isn't moved (${liveSeek.status}); a tile with nothing playing says so (${none.status})`);
    // Every picture of the film's cell against the anchors the screen was told, in order: where the anchor says it is, it is.
    const seen = [], add = (a) => { if (a && !seen.some(x => JSON.stringify(x) === JSON.stringify(a))) seen.push(a); };
    for (const x of [p, pl, sk, bk]) add(x.body.tiles[0].anchor);
    for (const e of ev) add(e.state.tiles[0].anchor);
    add(fin.tiles[0].anchor);
    seen.sort((x, y) => x.s - y.s);
    const pics = pictures(r.bytes, 'crop=960:540:0:0,scale=192:108', 192, 108), n = Math.min(pics.length, r.v.length);
    let checked = 0, off = 0, worst = 0;
    const misses = [];
    for (let k = 0; k < n; k++) {
      const ts = r.v[k].time, num = numberIn(pics[k], 192, 54);
      if (!num) continue; // (black: not started yet)
      const a = seen.filter(x => x.s <= ts + 1e-6).at(-1);
      if (!a) continue;
      const d = Math.abs((a.playing ? a.t + (ts - a.s) : a.t) * 30 - num);
      checked++; worst = Math.max(worst, d);
      if (d > 2.01) { off++; if (misses.length < 4) misses.push(`${ts.toFixed(3)} s: picture ${num}, the anchor says ${((a.playing ? a.t + (ts - a.s) : a.t) * 30).toFixed(1)}`); }
    }
    ok(checked > 150 && off === 0, `the film's ${checked} pictures are where its ${seen.length} anchors say, within 2 pictures (the worst ${worst.toFixed(1)})${misses.length ? ` (OFF: ${misses.join('; ')})` : ''}`);
    const pa = p.body.tiles[0].anchor, ra = seen.find(x => x.playing && x.s > pa.s);
    const during = r.v.map((s, k) => ({ ts: s.time, num: k < n ? numberIn(pics[k], 192, 54) : -1 })).filter(x => x.ts > pa.s + 0.05 && ra && x.ts < ra.s - 0.05);
    ok(during.length > 30 && during.every(x => x.num === Math.round(pa.t * 30)), `paused: its picture held (${Math.round(pa.t * 30)}) for all ${during.length} pictures until it played again`);
    const a0 = r.a(r.audio[0].id)[0].time, s0 = soundOf(r.bytes, 0), s1 = soundOf(r.bytes, 1), win = [(pa.s + 0.1 - a0) * 48000, ((ra ? ra.s : 0) - 0.1 - a0) * 48000];
    ok(loudest(s0, ...win) < 50 && loudest(s1, ...win) > 1000, `…and silent meanwhile (its loudest ${loudest(s0, ...win)}), the other tiles not (the channel's ${loudest(s1, ...win)})`);
    const at60 = seen.find(x => x.playing && Math.abs(x.t - 60) < 0.001), seekLag = at60 ? at60.s - sk.body.s : NaN;
    const back = seen.find(x => x.playing && x.s > bk.body.s - 0.2 && x.t < 59), was = at60 ? at60.t + (bk.body.s - at60.s) : NaN;
    ok(at60 && back && Math.abs(back.t - (was - 10)) < 0.2, `moved: a new anchor at exactly 60 s, ${(seekLag * 1000).toFixed(0)} ms of sheet after the seek was answered; back 10 s from where it was (${was.toFixed(2)} → ${back && back.t} s)`);
    ok(after.taken - before.taken >= after.ticks - before.ticks - 1 && after.late - before.late <= 2 && steady(r.v), `…and the other tiles never missed a tick meanwhile (${after.taken - before.taken} pictures in ${after.ticks - before.ticks} ticks, ${after.late - before.late} late)`);
    const f4 = fin.tiles[2], s2 = soundOf(r.bytes, 2), endAt = (f4.anchor.s + 0.2 - a0) * 48000;
    ok(f4.status === 'ended' && !f4.anchor.playing && Math.abs(f4.anchor.t - 119 / 30) < 0.001 && loudest(s2, 0, endAt - 9600) > 1000 && loudest(s2, endAt) < 50, `a 4 s film runs to its end: ended (${f4.status}), held at ${f4.anchor.t} s (sheet ${f4.anchor.s} s, ${f4.anchor.playing ? 'playing' : 'held'}), its sound before ${loudest(s2, 0, endAt - 9600)}, after ${loudest(s2, endAt)}`);
    console.log(`     measured: a film moved to its first new picture in ${(seekLag * 1000).toFixed(0)} ms of sheet; ${vw.tiles[0].feed.stats.starts} ffmpeg starts for it`);
  }

  // -- The shape changed while four tiles of one flat colour each play: every picture, before, at and after each change, is
  // cut exactly as the layout for its time says (each cell its own tile's colour, nothing outside the cells): none was made
  // with some tiles at their old size and some at their new.
  {
    const COLOURS = ['c80000', '00c800', '0000c8', 'c8c8c8'];
    const c = (await req('POST', '/api/multi', { car: CAR, tiles: COLOURS.map(x => ({ sk: 'test', id: `color-${x}` })) })).body;
    const stop = capture(c.id), vw = multiview._views.get(c.id);
    await until(async () => (await stateNow(c.id)).tiles.every(t => t.status === 'playing'), 5000);
    await wait(1000);
    const shape = (body) => req('POST', `/api/multi/${c.id}/shape?car=${CAR}`, body);
    const steps = [];
    for (const body of [{ shape: 'side', large: 1 }, { shape: 'over', large: 2 }, { large: 0 }, { shape: 'grid' }]) {
      const r = await shape(body), t0 = vw.sheet.stats.switches;
      steps.push({ body, r });
      await until(() => vw.sheet.stats.switches > t0 || !vw.sheet.pending, 5000);
      await wait(1200);
    }
    const bad = await shape({ shape: 'mosaic' }), badLarge = await shape({ large: 3.5 });
    await wait(1500);
    const r = await stop();
    const fin = await stateNow(c.id);
    ok(steps.every(x => x.r.status === 200) && steps[0].r.body.shape === 'side' && steps[0].r.body.large === 1 && steps[1].r.body.large === 2 && steps[2].r.body.shape === 'over' && steps[2].r.body.large === 0 && bad.status === 400 && badLarge.status === 400,
      `POST /api/multi/:id/shape: side with tile 1 large, over with 2, then 0, then the grid (a shape there is not: ${bad.status}; a large tile not there: ${badLarge.status})`);
    const ep = fin.epochs;
    ok(ep.length === 4 && ep.map(e => `${e.shape}:${e.large}`).join() === 'side:1,over:2,over:0,grid:0' && ep.every((e, i) => i === 0 || e.s > ep[i - 1].s), `the last four layouts kept, each from its tick (${ep.map(e => `${e.shape} ${e.s.toFixed(3)} s`).join(', ')})`);
    // (The grid's: from 0 until the first change. Each picture shrunk to 480×270, a quarter each way.)
    const layouts = [{ s: 0, cells: pack('grid', null, 4).cells }, ...ep];
    const W = 480, H = 270, pics = pictures(r.bytes, `scale=${W}:${H}:flags=area`, W, H), n = Math.min(pics.length, r.v.length);
    const at = (g, x, y) => g[Math.round(y / 4) * W + Math.round(x / 4)];
    const firstGrid = r.v.findIndex((s, k) => k < n && pack('grid', null, 4).cells.every(cl => at(pics[k], cl.x + cl.w / 2, cl.y + cl.h / 2) > 12));
    const ref = firstGrid < 0 ? [] : pack('grid', null, 4).cells.map(cl => at(pics[firstGrid + 15] || pics[firstGrid], cl.x + cl.w / 2, cl.y + cl.h / 2));
    const outside = [];
    for (let y = 20; y < 1080; y += 40) for (let x = 20; x < 1920; x += 40) outside.push([x, y]);
    let checked = 0, wrong = 0, blackCells = 0;
    const why = [];
    for (let k = Math.max(0, firstGrid) + 15; k < n; k++) {
      const ts = r.v[k].time, L = layouts.filter(e => e.s <= ts + 1e-6).at(-1), g = pics[k];
      let bad1 = '';
      for (const cl of L.cells) for (const fx of [0.15, 0.5, 0.85]) for (const fy of [0.15, 0.5, 0.85]) {
        const y0 = at(g, cl.x + cl.w * fx, cl.y + cl.h * fy);
        if (Math.abs(y0 - ref[cl.slot]) > 12) { if (y0 < 8) blackCells++; bad1 = bad1 || `slot ${cl.slot} at ${(cl.x + cl.w * fx).toFixed(0)},${(cl.y + cl.h * fy).toFixed(0)}: ${y0}, not ${ref[cl.slot]}`; }
      }
      for (const [x, y] of outside) if (!L.cells.some(cl => x > cl.x - 12 && x < cl.x + cl.w + 12 && y > cl.y - 12 && y < cl.y + cl.h + 12) && at(g, x, y) > 30) bad1 = bad1 || `outside every cell at ${x},${y}: ${at(g, x, y)}`;
      checked++;
      if (bad1) { wrong++; if (why.length < 3) why.push(`${ts.toFixed(3)} s (${L.shape || 'grid'}): ${bad1}`); }
    }
    ok(ref.length === 4 && new Set(ref.map(x => Math.round(x / 10))).size === 4 && checked > 150 && wrong === 0,
      `all ${checked} pictures across four changes of shape are cut as their layout says, each cell its own tile's colour (${ref.join(', ')}), black outside${wrong ? ` (WRONG in ${wrong}, ${blackCells} cells black: ${why.join('; ')})` : ''}`);
    const lag = steps.map((x, i) => ep[i].s - x.r.body.s);
    ok(lag.every(x => x >= 0 && x < 4.1) && steady(r.v), `each change of shape took ${lag.map(x => `${(x * 1000).toFixed(0)} ms`).join(', ')} of sheet from its answer to its first picture, the stream unbroken`);
    console.log(`     measured: shape changes ${lag.map(x => `${(x * 1000).toFixed(0)} ms`).join(', ')}; ${vw.sheet.stats.late} late ticks (max ${vw.sheet.stats.lateMax} ms) in ${vw.sheet.stats.ticks}; ffmpeg starts per tile ${vw.tiles.map(t => t.feed.stats.starts).join(', ')}`);
    await req('DELETE', `/api/multi/${c.id}?car=${CAR}`);
  }

  // -- Plex films as tiles (the stand-in): one read as it is, from where it was left; an HEVC one converted by Plex at its
  // cell's size, asked for again when it moves or its cell changes size; each one's place kept with Plex.
  if (plexUp) {
    const seen = () => fetch(`${MOCK}/_seen`, { headers: { 'X-Plex-Token': 'mock-token' } }).then(r => r.json());
    const pr = await req('POST', '/api/multi', { car: CAR, tiles: [{ sk: 'plex', id: '101' }, { sk: 'plex', id: '102', t: 10 }] }), b = pr.body || {};
    ok(pr.status === 200 && b.tiles[0].title === 'Mock Movie (H.264)' && b.tiles[0].duration === 120 && b.tiles[0].anchor.t === 45 && !b.tiles[0].live && b.tiles[1].anchor.t === 10 && b.tiles[1].duration === 60,
      `Plex films as tiles: “${b.tiles && b.tiles[0].title}”, ${b.tiles && b.tiles[0].duration} s, from where it was left (${b.tiles && b.tiles[0].anchor.t} s); the other from the second asked (${b.tiles && b.tiles[1].anchor.t} s)`);
    const stop = capture(b.id), t0 = Date.now();
    const playing = await until(async () => (await stateNow(b.id)).tiles.every(t => t.status === 'playing'), 30000);
    const upMs = Date.now() - t0;
    let s = await seen();
    const conv = () => s.transcodes.filter(x => x.id === '102');
    ok(playing && conv().length === 1 && conv()[0].offset === 10 && conv()[0].height === 720 && conv()[0].maxVideoBitrate === '3500' && !s.transcodes.some(x => x.id === '101'),
      `…both playing (${upMs} ms); the HEVC one converted by Plex for its 960×540 cell (${conv().map(x => `${x.height}p ${x.maxVideoBitrate} kb/s from ${x.offset} s`)}), the H.264 one read as it is`);
    await wait(1500);
    const ctl = (slot, body) => req('POST', `/api/multi/${b.id}/tiles/${slot}?car=${CAR}`, body);
    const pz = await ctl(0, { play: false });
    await wait(700);
    s = await seen();
    const paused = s.timeline.filter(x => x.startsWith('paused@')).at(-1) || '', pausedAt = Number(paused.split('@')[1]) / 1000;
    ok(pz.status === 200 && Math.abs(pausedAt - pz.body.tiles[0].anchor.t) < 0.1 && pausedAt > 45.5, `paused: its place kept with Plex (${paused}, the tile held at ${pz.body.tiles[0].anchor.t} s)`);
    const firstSession = conv()[0].session;
    await ctl(1, { seek: 30 });
    const moved = await until(async () => { s = await seen(); return conv().length === 2 && (await stateNow(b.id)).tiles[1].anchor.playing; }, 15000);
    const at30 = (await stateNow(b.id)).tiles[1].anchor;
    ok(moved && conv()[1].offset === 30 && s.stops.includes(firstSession) && Math.abs(at30.t - 30) < 0.001, `moved to 30 s: Plex asked again from there (${conv().map(x => x.offset)}), the first conversion stopped, its anchor at ${at30.t} s`);
    await wait(1500); // (well into a second of its own: its conversion then starts before where it is)
    const sh = await req('POST', `/api/multi/${b.id}/shape?car=${CAR}`, { shape: 'over', large: 1 });
    const grown = await until(async () => { s = await seen(); return conv().length === 3 && (await stateNow(b.id)).epochs.at(-1).shape === 'over'; }, 15000);
    await until(async () => (await stateNow(b.id)).tiles[1].anchor.playing, 5000);
    const now3 = await stateNow(b.id), ep = now3.epochs.at(-1), heldAt = sh.body.tiles[1].anchor, goes = now3.tiles[1].anchor;
    ok(sh.status === 200 && grown && conv()[2].height === 1080 && conv()[2].offset === Math.floor(heldAt.t + 1 / 30) && ep.large === 1 && !heldAt.playing && Math.abs(goes.t - (heldAt.t + 1 / 30)) < 0.002,
      `made large (1440×810): Plex asked again at 1080 from its whole second (${conv()[2] && `${conv()[2].height}p from ${conv()[2].offset} s`}), the pictures before its own let go: held at ${heldAt.t} s, on from ${goes.t} s; the layout changed ${((ep.s - sh.body.s) * 1000).toFixed(0)} ms of sheet after`);
    await req('DELETE', `/api/multi/${b.id}/tiles/0?car=${CAR}`);
    await wait(700);
    s = await seen();
    const stopped = s.timeline.filter(x => x.startsWith('stopped@'));
    ok(stopped.length >= 1 && Math.abs(Number(stopped.at(-1).split('@')[1]) / 1000 - pausedAt) < 0.1, `taken away: Plex told it stopped there (${stopped.at(-1)})`);
    await wait(1000);
    const r = await stop();
    ok(steady(r.v) && r.v.length > 100, `the stream ran on unbroken through it all (${r.v.length} pictures)`);
    await req('DELETE', `/api/multi/${b.id}?car=${CAR}`);
    await wait(500);
    s = await seen();
    ok(s.stops.includes(conv().at(-1).session) && s.timeline.filter(x => x.startsWith('stopped@')).length >= 2, 'the view ended: its last conversion stopped, and the film’s place kept');
  }

  // A view nobody reads any more ends by itself.
  multiview._times({ first: 1500, idle: 1500 });
  const left = (await req('POST', '/api/multi', { car: CAR, tiles: [{ sk: 'test', id: '3' }, { sk: 'test', id: '4' }] })).body;
  const lv = multiview._views.get(left.id), lp = lv && [lv.sheet.enc.pid];
  await wait(2500);
  ok(lv && !multiview._views.has(left.id) && lp.every(p => !alive(p)), 'a view its screen never read ends by itself, its ffmpeg with it');
  ac.abort();
  fs.rmSync(dir, { recursive: true, force: true });
}


// ---- A tile of a hidden Chrome's service, its service stood in for ----
// The ScreenFeed itself (lib/multiview/screen.js), with a stand-in service that says what is asked of it and a test pattern
// in place of the pretend screen (x11grab and pulse need Linux: the container's run, below, records real ones): its order
// (claimed, opened, held, recorded), where its film is from the service's own player, a pause that goes on recording, a
// move, a live one that won't pause, its next episode, its end, another screen taking it, played again, taken away.
async function screenTile() {
  const { ScreenFeed, settled } = await import('../lib/multiview/screen.js');
  const who = await import('../lib/who.js');
  const { seeker } = await import('../lib/seek.js');
  // Pausing a film by its player ends a recording for a screen (Play asks for it again), never a tile's.
  {
    let ends = 0;
    const s = seeker({ name: 'x', video: 'null', size: () => ({ w: 1280, h: 720 }), where: async () => ({ has: true, playing: true, t: 1, dur: 10 }) });
    const it = { endFilm: () => ends++, cdp: { send: async () => ({ result: { value: true } }) } };
    await s.play(it, false); const single = ends;
    it.tile = true; await s.play(it, false);
    ok(single === 1 && ends === 1, 'a pause by the service’s own player ends a recording for a screen, and not a multi-view tile’s');
  }
  const calls = [], state = { has: true, playing: true, t: 30, dur: 600, title: 'Pilot', at: performance.now() };
  const tNow = () => (state.playing ? state.t + (performance.now() - state.at) / 1000 : state.t);
  const set = (o) => { state.t = tNow(); state.at = performance.now(); Object.assign(state, o); };
  const grip = (live) => ({ display: ':99', sink: 'stand', size: { w: 1920, h: 1080 }, at: { t: live ? 0 : 30, dur: live ? 0 : 600 }, live, title: 'Pilot',
    where: async () => ({ has: state.has, playing: state.playing, t: tNow(), dur: live ? 0 : state.dur, title: state.title }),
    play: async (on) => { calls.push(`play ${on}`); set({ playing: on }); }, seek: async (t) => { calls.push(`seek ${t}`); set({ t }); },
    toLive: async () => { calls.push('live'); }, release: async ({ quiet } = {}) => { calls.push(quiet ? 'release quiet' : 'release'); } });
  let lost = null;
  const svc = (live = false) => ({ sk: 'standin', name: 'Stand-in', canPause: (l) => !l, check() {},
    open: async (id) => { calls.push(`open ${id}`); await wait(30); return `ref-${id}`; },
    hold: async (ref, o) => { calls.push(`hold ${ref} at ${o.at}`); lost = o.lost; return grip(live); },
    describe: () => ({ art: '/api/art.jpg' }), leave: async () => { await wait(50); calls.push('leave'); } });
  class Tested extends ScreenFeed { _args({ w, h }) { return feedArgs({ ...lavfi(2), w, h }); } } // (a test pattern where its screen would be)
  const f = new Tested({ ffmpeg: FF, svc: svc(), id: 'ep1', want: 30, ctx: who.OWNER, car: 'scr-tile' });
  const anchors = [], statuses = [], infos = [];
  f.on('anchor', (x) => anchors.push(x)); f.on('status', (x) => statuses.push(x)); f.on('info', (x) => infos.push(x));
  let tick = 0, pics = 0;
  const run = async (ms) => { for (const t0 = performance.now(); performance.now() - t0 < ms;) { const p = f.takeFrame(tick); if (p) { pics++; f.takeSound(); f.release(p); } tick++; await wait(1000 / 30); } };
  f.start({ w: 320, h: 180 });
  await run(1500);
  const pid = f.proc && f.proc.pid;
  ok(calls.join() === 'open ep1,hold ref-ep1 at 30' && infos[0] && infos[0].title === 'Pilot' && infos[0].duration === 600 && !infos[0].live && infos[0].art === '/api/art.jpg' && f.status === 'playing' && pid && pics > 20,
    `a tile of a hidden Chrome’s service: opened by the service, held from the second asked (${calls.join(', ')}), named and timed by it (“${infos[0] && infos[0].title}”, ${infos[0] && infos[0].duration} s), then recorded (${pics} pictures)`);
  ok(anchors[0] && anchors[0].playing && Math.abs(anchors[0].t - 30) < 0.01 && f.holds(), `…its film from 30 s by its first anchor (${anchors[0] && anchors[0].t})`);
  f.pause();
  const pa = anchors.at(-1), p0 = pics;
  await run(1200);
  ok(statuses.at(-1).status === 'paused' && pa && !pa.playing && calls.includes('play false') && f.proc && f.proc.pid === pid && pics - p0 > 25,
    `paused: by the service's own player (${calls.at(-1)}), held at ${pa && pa.t.toFixed(2)} s at once, and its recording goes on (the same ffmpeg, ${pics - p0} pictures meanwhile)`);
  f.resume();
  await run(300);
  ok(calls.at(-1) === 'play true' && f.status === 'playing' && anchors.at(-1).playing, 'played: by its player again, its anchor moving');
  const before = f.stats.starts;
  ok(f.seek(100) && Math.abs(anchors.at(-1).t - 100) < 0.01, 'moved to 100 s: its anchor there at once');
  await run(300);
  ok(calls.at(-1) === 'seek 100' && f.stats.starts === before && !f.toLive(), `…by its player (${calls.at(-1)}), its recording not started again; a film isn't brought to live`);
  set({ title: 'Episode two', t: 3, dur: 1500 });
  await run(2300);
  ok(infos.at(-1).title === 'Episode two' && infos.at(-1).duration === 1500 && f.status === 'playing' && Math.abs(f.position - tNow()) < 1.5, `gone on to its next episode by itself: named afresh (“${infos.at(-1).title}”, ${infos.at(-1).duration} s), playing on, its place the player's (${f.position.toFixed(1)} s, the player ${tNow().toFixed(1)} s)`);
  set({ t: 1499, playing: false });
  await run(2300);
  ok(f.status === 'ended' && !anchors.at(-1).playing && f.proc, `at its end and stopped there: ended, held (${anchors.at(-1).t.toFixed(1)} s), still recorded (its next may come by itself)`);
  f.resume();
  await run(300);
  ok(f.status === 'playing' && calls.slice(-2).join() === 'seek 0,play true', 'played at its end: from its start, by its player');
  lost('');
  f.lostTo('Stand-in moved to iPad');
  await run(200);
  ok(f.status === 'error' && statuses.at(-1).say === 'Stand-in stopped.' && !f.proc && !f.holds() && calls.at(-1) === 'release quiet' && !calls.includes('leave'),
    `its film taken from it by the service (another recording, its Chrome let go): it alone ends, saying so (“${statuses.at(-1).say}”), its hold let go quietly and nothing left or put away there (it isn't its own now)`);
  f.resume();
  await run(800);
  ok(f.status === 'playing' && calls.filter(c => c === 'open ep1').length === 2 && f.proc, 'played again after that: opened and held again, recorded');
  const n = calls.length, done = f.stop();
  const waiting = settled('owner', 'standin');
  await done;
  ok(calls.slice(n).join() === 'release,leave' && waiting && !settled('owner', 'standin') && !f.proc, `taken away: put back, then left, in that order (${calls.slice(n).join(', ')}); a film of it started meanwhile waits for that`);
  // Two of one service at once never hold it together; a live one is never paused.
  const L = new Tested({ ffmpeg: FF, svc: svc(true), id: 'ch', ctx: who.OWNER, car: 'scr-tile' });
  L.start({ w: 320, h: 180 }); await wait(400);
  let noPause = null; try { L.pause(); } catch (err) { noPause = err; }
  ok(L.live && noPause && noPause.status === 400 && noPause.message === 'Stand-in can’t pause live.' && L.toLive(), `a live one: never paused (“${noPause && noPause.message}”), brought to live by its player`);
  await L.stop();
  const R = new Tested({ ffmpeg: FF, svc: svc(), id: 'ep9', ctx: who.OWNER, car: 'scr-tile' });
  const rs = [];
  R.on('status', (x) => rs.push(x));
  R.rival = () => true;
  R.start({ w: 320, h: 180 }); await wait(300);
  ok(R.status === 'error' && rs.at(-1) && rs.at(-1).say === 'Stand-in can be in one tile at a time.' && !calls.includes('open ep9') && !R.holds(), `played again while another tile of its view has its service: refused, never opened (“${rs.at(-1) && rs.at(-1).say}”)`);
  await R.stop();
}

// ---- An encoder that waits for sound (lib/multiview/compose.js NUDGE_MS) ----
// ffmpeg 7.1 stopped a sheet for good under load on Windows: it took no picture while it waited for sound, and the sound came
// only with the pictures it wasn't taking. A stand-in encoder (node, no ffmpeg) behaves so: after its 15th picture it takes
// none for 600 ms (the sheet's pictures pile up past its backlog and the clock waits), then none until it has two more
// pictures' worth of sound than it had. The sheet gives it those as ticks of their own, and it goes on.
{
  const W = 320, H = 180, stand = path.join(tmp, 'wants-sound.cjs');
  fs.writeFileSync(stand, `const fs = require('fs'), FRAME = ${W * H * 1.5}, SND = 1600 * 16;
let sound = 0, got = 0, until = 0, need = 0;
const v = process.stdin, check = () => { const go = Date.now() >= until && sound >= need; if (go) v.resume(); else v.pause(); };
fs.createReadStream(null, { fd: 3 }).on('data', (c) => { sound += c.length; check(); }).on('error', () => {});
v.on('data', (c) => { const was = Math.floor(got / FRAME); got += c.length; const pics = Math.floor(got / FRAME);
  for (let i = was; i < pics; i++) process.stdout.write('x');
  if (was < 15 && pics >= 15) { until = Date.now() + 600; need = Infinity; v.pause(); setTimeout(() => { need = sound + 2 * SND; check(); }, 600); } else check(); });
setInterval(check, 20);`);
  const sheet = new Sheet({ w: W, h: H, cells: [{ slot: 0, x: 0, y: 0, w: W, h: H }], ffmpeg: process.execPath, args: [stand] });
  let taken = 0;
  sheet.on('data', (c) => { taken += c.length; });
  sheet.start();
  const until = async (fn, ms) => { for (const t = Date.now() + ms; Date.now() < t && !fn(); await wait(50)); return fn(); };
  await until(() => taken >= 16, 15000); // (its own start, then its 15th picture and its wait)
  await until(() => sheet.stats.nudged > 0 && !sheet.heldAt, 5000);
  const mid = sheet.now;
  await wait(1500);
  const end = sheet.now, st = { ...sheet.stats };
  sheet.stop();
  ok(st.nudged >= 1 && st.nudged <= 6 && end - mid > 1 && taken >= sheet.tick - 8,
    `an encoder waiting for sound it hasn't been given: ${st.nudged} tick(s) made for it while held, then the sheet went on (${mid.toFixed(2)} s → ${end.toFixed(2)} s in 1.5 s; ${taken} of ${sheet.tick} pictures taken; held ${Math.round(st.held)} ms in all)`);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nmulti-view: all passed');
process.exit(failed ? 1 : 0);
