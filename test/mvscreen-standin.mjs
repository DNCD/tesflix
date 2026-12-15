// Recorded-screen tiles of a multi-view, measured on Linux with stand-in services (not part of npm test: it needs Chrome,
// Xvfb and PulseAudio, as the container has them). Three stand-in Chromes through lib/browser.js itself, each showing a
// page of ours with a moving picture and a tone of its own, each recorded by a ScreenFeed (lib/multiview/screen.js) as a
// service's tile is, into a real sheet beside one test-pattern FfmpegFeed, for 30 s. It says: pictures each tile gave in
// that time and the sheet's late ticks; each sound track's level at each tile's own pitch (its own there, the others not);
// and, from a page that flashes and beeps together on its own clock, how far its sound is from its picture at the far end.
// Usage (in the container): CONFIG_DIR=/tmp/mvcfg node test/mvscreen-standin.mjs [seconds]
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SECS = Number(process.argv[2]) || 30;
const FF = process.env.FFMPEG_PATH || 'ffmpeg';
process.env.CONFIG_DIR = process.env.CONFIG_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'mvcfg-'));
const config = await import('../lib/config.js');
config.load();
const browser = await import('../lib/browser.js');
const who = await import('../lib/who.js');
const { ScreenFeed } = await import('../lib/multiview/screen.js');
const { FfmpegFeed } = await import('../lib/multiview/feed.js');
const { Sheet } = await import('../lib/multiview/compose.js');
const { feedArgs, sheetArgs } = await import('../lib/ffmpeg-args.js');
const { pack } = await import('../public/mvlayout.js');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
if (!browser.available()) { console.log('skip: no Chrome, Xvfb or PulseAudio here'); process.exit(0); }

// Each stand-in's page: its own colour, a bar that moves across one way a second, and its own pitch. The first one (and
// each, at its own pitch) flashes white and beeps together for 100 ms every second, both by the page's sound clock, the
// beep scheduled at the very moment the flash is drawn for (getOutputTimestamp: what the sound card plays now).
const PITCH = [440, 620, 880];
const page = (k) => `<!doctype html><html><body style="margin:0;background:#000;overflow:hidden"><canvas id=c></canvas><script>
const c = document.getElementById('c'), g = c.getContext('2d'); c.width = innerWidth; c.height = innerHeight;
const ac = new AudioContext(), o = ac.createOscillator(), v = ac.createGain(); o.frequency.value = ${PITCH[k]}; v.gain.value = 0.15; o.connect(v).connect(ac.destination); o.start();
let next = 0;
(function draw() {
  const ts = ac.getOutputTimestamp(), now = ts.contextTime || ac.currentTime;
  if (!next) next = Math.ceil(now + 0.5);
  while (next < ac.currentTime + 0.3) { v.gain.setValueAtTime(0.6, next); v.gain.setValueAtTime(0.15, next + 0.1); next += 1; } // (each beep set ahead, on the sound clock)
  const flash = now > 0.5 && (now % 1) < 0.1; // (on the whole seconds of the sound clock, as the beeps are)
  g.fillStyle = flash ? '#fff' : '${['#803030', '#308030', '#303080'][k]}'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#ddd'; g.fillRect(((now % 1) * c.width) | 0, c.height * 0.2, 40, c.height * 0.3);
  requestAnimationFrame(draw);
})();
ac.resume();
</script></body></html>`;
const srv = http.createServer((req, res) => { const k = Number((/\/(\d)/.exec(req.url) || [])[1]) || 0; res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(page(k)); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

// A stand-in service: its Chrome (lib/browser.js, `standN`), its tab at our page, held as a service holds its film.
const standIn = (k) => {
  const name = `stand${k}`;
  let b = null;
  return { sk: name, name: `Stand-in ${k}`, canPause: () => true, check() {},
    open: async () => { b = await browser.start('mvtest', name); const cdp = await browser.tab(b, name, `${base}/${k}`); await browser.use(b, name); await wait(1500); return cdp; },
    hold: async (cdp) => ({ display: b.display, sink: b.sink, size: { ...browser.PIXELS }, at: { t: 0, dur: 0 }, live: true, title: name,
      where: async () => ({ has: true, playing: true, t: 0, dur: 0, title: name }), play: async () => {}, seek: async () => {}, toLive: async () => {}, release: async () => {} }),
    leave: async () => { if (b) browser.release(b, name); } };
};

const t0 = Date.now(), mem = () => { const r = spawnSync('sh', ['-c', "ps -eo rss=,comm= | awk '{s+=$1} END {print s}'"], { encoding: 'utf8' }); return Math.round(Number(r.stdout) / 1024); };
const L = pack('grid', null, 4), out = path.join(os.tmpdir(), 'mvscreen.mp4'), file = fs.createWriteStream(out);
const sheet = new Sheet({ w: L.w, h: L.h, cells: L.cells, ffmpeg: FF, args: sheetArgs({ w: L.w, h: L.h }) });
sheet.on('data', (c) => file.write(c));
const STANDINS = Math.max(1, Math.min(3, Number(process.argv[3]) || 3)); // (how many stand-in Chromes: 1 to 3)
const feeds = [0, 1, 2].slice(0, STANDINS).map(k => new ScreenFeed({ ffmpeg: FF, svc: standIn(k), id: `s${k}`, ctx: who.OWNER, car: 'standin-screen' }));
while (feeds.length < 3) feeds.push(null);
feeds.push(new FfmpegFeed({ ffmpeg: FF, argsFor: ({ w, h }) => feedArgs({ input: 'testsrc2=size=1280x720:rate=30', inputFormat: 'lavfi', extraInputs: [{ input: 'sine=frequency=330:sample_rate=48000', inputFormat: 'lavfi' }], live: true, w, h }) }));
const status = feeds.map(() => []);
feeds.forEach((f, k) => { if (!f) return; f.on('status', (s) => status[k].push(`${s.status}${s.say ? ` (${s.say})` : ''}`)); const c = L.cells[k]; f.start({ w: c.w, h: c.h }); sheet.setFeed(k, f); });
sheet.start();
// (Measured once every tile shows pictures: from then, SECS seconds.)
for (let i = 0; i < 300 && !feeds.every(f => !f || f.status === 'playing'); i++) await wait(100);
const ready = Date.now() - t0, s0 = { ticks: sheet.stats.ticks, late: sheet.stats.late, taken: feeds.map(f => (f ? f.stats.taken : 0)), frames: feeds.map(f => (f ? f.stats.frames : 0)), letGo: feeds.map(f => (f ? f.stats.letGo || 0 : 0)) };
const at0 = sheet.now;
await wait(SECS * 1000);
const at1 = sheet.now, rss = mem();
const busy = spawnSync('sh', ['-c', 'top -bn1 -w 120 | head -16 | tail -10'], { encoding: 'utf8' }).stdout; // (what took the processor at the end)
const s1 = { ticks: sheet.stats.ticks, late: sheet.stats.late, taken: feeds.map(f => (f ? f.stats.taken : 0)), frames: feeds.map(f => (f ? f.stats.frames : 0)), letGo: feeds.map(f => (f ? f.stats.letGo || 0 : 0)) };
await Promise.all(feeds.map(f => f && f.stop()));
sheet.stop(); file.end(); srv.close();
await wait(800);

console.log(`all four playing ${ready} ms after start; measured ${SECS} s (sheet ${at0.toFixed(2)} → ${at1.toFixed(2)} s); memory of every process ${rss} MB`);
console.log(`sheet: ${s1.ticks - s0.ticks} ticks, ${s1.late - s0.late} late (max ${sheet.stats.lateMax} ms), ${Math.round(sheet.stats.composeMs / sheet.stats.ticks * 100) / 100} ms a tick to compose`);
feeds.forEach((f, k) => f && console.log(`tile ${k} (${k < 3 ? `stand-in, ${PITCH[k]} Hz` : 'test pattern, 330 Hz'}): ${s1.taken[k] - s0.taken[k]} pictures shown, ${s1.frames[k] - s0.frames[k]} made, ${s1.letGo[k] - s0.letGo[k]} let go as late, ${f.stats.starts} ffmpeg starts, owed sound at most ${f.stats.owedMax} B; ${status[k].join(' → ')}`));

// The sound tracks: each one's level at each pitch (Goertzel over the measured stretch), and the beeps against the flashes.
const pcm = (track) => { const r = spawnSync(FF, ['-v', 'error', '-ss', String(at0 + 1), '-t', String(SECS - 2), '-i', out, '-map', `0:a:${track}`, '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'], { maxBuffer: 1 << 28 }); return new Int16Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.length >> 1); };
const dbAt = (x, hz) => { const w = 2 * Math.cos(2 * Math.PI * hz / 48000); let a = 0, b = 0; for (let i = 0; i < x.length; i++) { const s = x[i] / 32768 + w * a - b; b = a; a = s; } const p = a * a + b * b - w * a * b; return 10 * Math.log10(Math.max(1e-12, 4 * p / (x.length * x.length))); };
const pitches = [...PITCH, 330];
for (let k = 0; k < 4; k++) { const x = pcm(k); console.log(`track ${k}: ${pitches.map(hz => `${hz} Hz ${dbAt(x, hz).toFixed(1)} dB`).join(', ')}`); }

// Flash against beep, for each stand-in: the picture's times its cell turns white, the sound's times its level jumps.
for (let k = 0; k < STANDINS; k++) {
  const c = L.cells[k];
  const v = spawnSync(FF, ['-v', 'error', '-ss', String(at0 + 1), '-t', String(SECS - 2), '-i', out, '-map', '0:v:0', '-vf', `crop=${c.w / 4}:${c.h / 8}:${c.x + c.w / 8}:${c.y + c.h / 16},scale=8:4,format=gray`, '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 1 << 28 });
  const pics = v.stdout, n = pics.length / 32, flashes = [];
  for (let i = 1; i < n; i++) { const m = (j) => pics.subarray(j * 32, j * 32 + 32).reduce((a, b) => a + b, 0) / 32; if (m(i) > 200 && m(i - 1) <= 200) flashes.push(i / 30); }
  const x = pcm(k), env = [], hop = 48; // (1 ms steps)
  for (let i = 0; i + hop <= x.length; i += hop) { let s = 0; for (let j = i; j < i + hop; j++) s = Math.max(s, Math.abs(x[j])); env.push(s); }
  const beeps = []; const hi = Math.max(...env) * 0.75;
  for (let i = 5; i < env.length; i++) if (env[i] > hi && env[i - 5] <= hi && (!beeps.length || i / 1000 - beeps.at(-1) > 0.5)) beeps.push(i / 1000);
  const d = flashes.map(f => { const b = beeps.reduce((best, x) => (Math.abs(x - f) < Math.abs(best - f) ? x : best), Infinity); return (b - f) * 1000; }).filter(x => Math.abs(x) < 400).sort((a, b) => a - b);
  console.log(`tile ${k}: ${flashes.length} flashes, ${beeps.length} beeps; sound after picture by ${d.length ? `${d[Math.floor(d.length / 2)].toFixed(0)} ms (median; ${d[0].toFixed(0)} to ${d.at(-1).toFixed(0)} ms)` : 'nothing matched'}`);
}
console.log(busy);
browser.shutdown();
process.exit(0);
