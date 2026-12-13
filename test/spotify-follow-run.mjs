// A following screen hearing a Spotify song, measured, with no Spotify account (not part of npm test: it needs Chrome and
// playwright-core, and takes about two minutes). The server runs in this process with the stand-in for Spotify
// (test/spotify-standin.mjs: the real song streams of lib/spotify.js, through the real splitter), a main screen and a
// following screen run in a hidden Chrome, and both pages' sound is listened to where it leaves the page (each beep's
// time, each 21 ms of tone). The main screen plays an album and is skipped, skipped twice quickly, paused 5 s, moved back
// to the start of a song, left to run into the album's next song, and skipped once more with the follower's processor
// slowed six times.
//   PLAYWRIGHT_FROM=<a folder whose node_modules has playwright-core> node test/spotify-follow-run.mjs [out.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire((process.env.PLAYWRIGHT_FROM || process.cwd()).split(String.fromCharCode(92)).join('/').replace(/[/]?$/, '/'));
const { chromium } = require('playwright-core');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-spfollow-'));
fs.writeFileSync(path.join(dir, 'tesflix.json'), JSON.stringify({ spotify: { owner: { on: true, name: 'standin' } } }));
const PORT = Number(process.env.PORT) || 18431, BASE = `http://127.0.0.1:${PORT}`;
Object.assign(process.env, { CONFIG_DIR: dir, PORT: String(PORT), ACCESS_CODE: 'DEV', UPDATE_CHECK: '0', YTDLP_AUTOUPDATE: '0', PUBLIC_URL: '', NETFLIX: '0', PLEX_URL: 'http://127.0.0.1:9' });
const spotify = await import('../lib/spotify.js');
const { install, toneOf, beepOf } = await import('./spotify-standin.mjs');
const AL = 'spotify:album:standinalbum0000000001';
const names = ['A', 'B', 'C', 'D', 'E', 'F'], lens = [60, 60, 60, 30, 60, 60];
const tracks = names.map((name, i) => ({ uri: `spotify:track:standintrack${String(i).padStart(10, '0')}`, album: AL, index: i + 1, duration: lens[i], name }));
const sp = install(spotify, tracks);
await import('../server.js');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/healthz`)).status) break; } catch {} await wait(250); }
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);

// In each page: where its sound leaves for the speakers, every beep (its time, pitch and the song's tone before it) and,
// each 1,024 samples, the loudness and tone of the last 2,048. Times are the wall clock's, at the moment it is heard.
const HOOK = () => {
  window.__beeps = []; window.__win = [];
  const conn = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...r) {
    const out = conn.call(this, dest, ...r);
    if (dest instanceof AudioDestinationNode && this instanceof GainNode && !this.__tapped) {
      this.__tapped = true;
      const ctx = this.context, N = 256, sp = ctx.createScriptProcessor(N, 1, 1), mute = ctx.createGain();
      mute.gain.value = 0; conn.call(this, sp); conn.call(sp, mute); conn.call(mute, ctx.destination);
      const R = 8192, ring = new Float32Array(R), sr = ctx.sampleRate;
      let w = 0, lastOn = -1e9, pend = null, sinceWin = 0;
      const zc = (from, n) => { let c = 0, prev = ring[from & (R - 1)]; for (let k = 1; k < n; k++) { const v = ring[(from + k) & (R - 1)]; if ((prev < 0) !== (v < 0)) c++; prev = v; } return c / 2 / (n / sr); };
      sp.onaudioprocess = (e) => {
        const x = e.inputBuffer.getChannelData(0), ts = ctx.getOutputTimestamp();
        const t0 = e.playbackTime - N / sr;
        const wall = (ct) => ts.performanceTime ? performance.timeOrigin + ts.performanceTime + (ct - ts.contextTime) * 1000 : Date.now() + (ct - ctx.currentTime) * 1000;
        for (let i = 0; i < x.length; i++) {
          const at = w; ring[w++ & (R - 1)] = x[i];
          if (pend && at >= pend.end) { window.__beeps.push({ wall: pend.wall, beep: zc(pend.from, Math.round(0.02 * sr)), tone: pend.tone }); pend = null; }
          if (!pend && Math.abs(x[i]) > 0.25 && at - lastOn > 0.5 * sr) {
            lastOn = at;
            pend = { wall: wall(t0 + i / sr), from: at + Math.round(0.002 * sr), end: at + Math.round(0.025 * sr), tone: zc(at - Math.round(0.045 * sr), Math.round(0.04 * sr)) };
          }
          if (++sinceWin >= 1024) {
            sinceWin = 0;
            let s = 0, m = 0; for (let k = 0; k < 2048; k++) { const v = ring[(w - 2048 + k) & (R - 1)]; s += v * v; m = Math.max(m, Math.abs(v)); }
            window.__win.push([Math.round(wall(t0 + (i - 1024) / sr)), Math.round(Math.sqrt(s / 2048) * 1000), m < 0.25 ? Math.round(zc(w - 2048, 2048)) : 0]);
          }
        }
      };
    }
    return out;
  };
};
const mod = (name) => `(async () => { const src = document.querySelector('script[type=module]').src; return await import(src.replace(/app\\.js$/, '${name}')); })()`;

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const events = [];
const mark = (what) => { events.push({ wall: Date.now(), what }); log(what); };
let result = null;
try {
  const mctx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), fctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  await mctx.addInitScript(() => { try { localStorage.setItem('tesflix.screenRole', '"front"'); } catch {} });
  await fctx.addInitScript(() => { try { localStorage.setItem('tesflix.screenRole', '"rear"'); } catch {} });
  await mctx.addInitScript(HOOK); await fctx.addInitScript(HOOK);
  const main = await mctx.newPage(), fol = await fctx.newPage();
  const errors = [];
  for (const [n, p] of [['main', main], ['follower', fol]]) { p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${n} ${m.type()}: ${m.text()}`); }); p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`)); }
  for (const p of [main, fol]) { await p.goto(BASE + '/'); await p.evaluate(() => fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'DEV' }) })); }
  await main.goto(BASE + '/'); await fol.goto(BASE + '/?rear=1');
  await wait(2500);
  const cdp = await fctx.newCDPSession(fol);
  // Following is asked for, and allowed on the main screen (as Hold to allow does).
  const idOf = (p) => p.evaluate(`${mod('phones.js')}.then(m => m.carId)`);
  const mainId = await idOf(main), folId = await idOf(fol);
  await fol.evaluate(([car, lead]) => fetch('/api/car/follow-ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ car, lead }) }), [folId, mainId]);
  await main.evaluate(([car, id]) => fetch('/api/car/follow-answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ car, id, allow: true }) }), [mainId, folId]);
  // MAIN_SLOW=6: the main screen's processor slowed that much throughout (its sound is then lined up further ahead: player.js audioLead).
  if (Number(process.env.MAIN_SLOW) > 1) await (await mctx.newCDPSession(main)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.MAIN_SLOW) });

  // Every gap in the main screen's sound, any player's (what Admin → Sessions counts as sound gaps: player.js 'gap').
  await main.evaluate(`${mod('player.js')}.then(m => { window.__gaps = 0; const e = m.Player.prototype._emit; m.Player.prototype._emit = function (t, d) { if (t === 'gap') window.__gaps += d.n; return e.call(this, t, d); }; })`);
  // The main screen plays the album from its first song.
  await main.keyboard.press('Shift');
  await main.evaluate(`(async () => { const items = []; for (const t of ${JSON.stringify(tracks.map(t => `tr.${t.uri.split(':').pop()}`))}) items.push(await (await fetch('/api/src/spotify/item/' + t)).json()); const m = await ${mod('music.js')}; m.playMusic(items, 0); })()`);
  mark('main: play the album from A');
  // The follower turns its sound on (its slider, near the top) once it shows the main screen's song.
  const vol = fol.locator('.follow [data-f="vol"]');
  for (let i = 0; i < 80 && !(await vol.isVisible().catch(() => false)); i++) { if (await fol.locator('.follow .controls.hide').count()) await fol.mouse.click(512, 300); await wait(250); }
  const box = await vol.boundingBox();
  await fol.mouse.click(box.x + box.width / 2, box.y + box.height * 0.04);
  mark('follower: sound on');
  // Both pages' places every 100 ms: the main screen's stream second and song second, the follower's and where it thinks the main screen is.
  await main.evaluate(`${mod('music.js')}.then(m => { window.__samp = []; setInterval(() => { const p = m.music.player; if (p) window.__samp.push([Date.now(), +p.streamTime.toFixed(3), +p.currentTime.toFixed(3), p.state, p.clock && p.clock.ctx ? p.clock.ctx.state : '']); }, 100); })`);
  await fol.evaluate(`${mod('follow.js')}.then(m => { window.__samp = []; setInterval(() => { const s = m.followStats(); if (s) window.__samp.push([Date.now(), +s.t.toFixed(3), s.front ? +s.front.t.toFixed(3) : null, s.state, s.anchors]); }, 100); })`);
  const step = async (ms, what, fn) => { await wait(ms); mark(what); await main.evaluate(`${mod('music.js')}.then(m => { ${fn} })`); };
  if (process.env.SCENARIO === 'move' || process.env.SCENARIO === 'pause') { // (a short run: a move, or a pause, only)
    if (process.env.SCENARIO === 'pause') { await step(6000, 'main: pause', 'm.toggleMusic()'); await step(3000, 'main: play', 'm.toggleMusic()'); }
    else await step(8000, 'main: previous (back to the start of A: a move)', 'm.prevTrack()');
    await wait(8000);
    mark('end');
    result = { events, main: await main.evaluate(() => ({ beeps: window.__beeps, win: window.__win, samp: window.__samp })), follower: await fol.evaluate(() => ({ beeps: window.__beeps, win: window.__win, samp: window.__samp })), beeps: sp.beeps, said: sp.said, errors };
    fs.writeFileSync(process.argv[2] || 'move.json', JSON.stringify(result));
    await browser.close(); process.exit(0);
  }
  await step(12000, 'main: next (B)', 'm.nextTrack(false)');
  await step(9000, 'main: next (C)', 'm.nextTrack(false)');
  await step(400, 'main: next again (D)', 'm.nextTrack(false)');
  await step(9000, 'main: pause', 'm.toggleMusic()');
  await step(5000, 'main: play', 'm.toggleMusic()');
  await step(8000, 'main: previous (back to the start of D: a move)', 'm.prevTrack()');
  for (let i = 0; i < 80; i++) { await wait(500); if ((await main.evaluate(`${mod('music.js')}.then(m => m.curTrack() && m.curTrack().title)`)) === 'E') break; }
  mark('main: D ran into E (the album’s next)');
  await wait(8000);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  mark('follower: processor slowed 6×');
  await step(6000, 'main: next (F), follower slowed', 'm.nextTrack(false)');
  await wait(10000);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  mark('follower: processor normal');
  await wait(6000);
  mark('end');
  const heard = async (p) => p.evaluate(() => ({ beeps: window.__beeps, win: window.__win, samp: window.__samp }));
  const gaps = await main.evaluate(`${mod('music.js')}.then(m => m.music.player && { ...m.music.player.stats, all: window.__gaps })`);
  const stats = await fol.evaluate(`${mod('follow.js')}.then(m => m.followStats())`);
  result = { events, main: await heard(main), follower: await heard(fol), beeps: sp.beeps, said: sp.said, stats, mainStats: gaps, errors };
} finally { await browser.close(); }

// ---- What it shows -------------------------------------------------------------------------------------------------
const songOf = (tone) => Math.round((tone - toneOf(0)) / 150), secOf = (hz) => Math.round((hz - beepOf(0)) / 300);
const tag = (b) => ({ ...b, song: songOf(b.tone), s8: ((secOf(b.beep) % 8) + 8) % 8 });
const M = result.main.beeps.map(tag), F = result.follower.beeps.map(tag), P = result.beeps;
const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };
const sum = (a) => a.length ? { n: a.length, min: Math.round(Math.min(...a)), p5: Math.round(pct(a, 0.05)), median: Math.round(pct(a, 0.5)), p95: Math.round(pct(a, 0.95)), max: Math.round(Math.max(...a)) } : null;
// How far behind the stand-in's playing the main screen's sound is: each beep it heard, against when it was played.
const behind = [];
for (const m of M) { const c = P.filter(b => b.song === m.song && b.s % 8 === m.s8 && b.wall <= m.wall - 200 && m.wall - b.wall < 1500).pop(); if (c) behind.push({ wall: m.wall, song: m.song, ms: m.wall - c.wall }); }
// The follower against the main screen: each beep it heard, against the main screen's nearest beep of the same song (beeps are a
// second apart; the pitch read for the second can be wrong, so it is only counted, not matched on).
const pairs = [], stale = [];
let pitchDiffers = 0;
for (const f of F) {
  const c = M.filter(m => m.song === f.song && Math.abs(m.wall - f.wall) < 450).sort((a, b) => Math.abs(a.wall - f.wall) - Math.abs(b.wall - f.wall))[0];
  if (c && c.s8 !== f.s8) pitchDiffers++;
  if (c) pairs.push({ wall: f.wall, ms: f.wall - c.wall }); else stale.push({ wall: f.wall, song: names[f.song], s8: f.s8 });
}
const on = result.events.find(e => e.what === 'follower: sound on').wall;
const missed = M.filter(m => m.wall > on + 3000 && !F.some(f => f.song === m.song && Math.abs(m.wall - f.wall) < 450)).map(m => ({ wall: m.wall, song: names[m.song] }));
// Each step: from the main screen's first beep after it to the follower's first beep in step (within 80 ms) after that.
const steps = result.events.filter(e => /^main: (next|pause|play|previous)|ran into/.test(e.what)).map(e => {
  const m1 = M.find(m => m.wall > e.wall), f1 = pairs.find(p => p.wall > e.wall && Math.abs(p.ms) <= 80);
  const st = stale.filter(s => s.wall > e.wall - 500 && s.wall < e.wall + 6000);
  return { what: e.what, mainFirstBeep: m1 ? m1.wall - e.wall : null, followerInStep: f1 && m1 ? f1.wall - m1.wall : null, staleBeeps: st.length };
});
// Each 21 ms of the follower's sound with a tone (no beep in it): the song it is, against the main screen's song 0–250 ms
// either side: a song the main screen isn't playing is stale sound. And the follower silent while the main screen plays.
const mw = result.main.win, fw = result.follower.win;
const mainSongNear = (t) => { const s = new Set(); for (const w of mw) if (w[0] > t - 250 && w[0] < t + 250 && w[2]) s.add(songOf(w[2])); return s; };
let staleWin = 0, silentWin = 0, both = 0;
for (const w of fw) {
  if (w[0] < on + 3000) continue;
  const m = mw.find(x => Math.abs(x[0] - w[0]) < 11);
  if (w[2] && !mainSongNear(w[0]).has(songOf(w[2]))) staleWin++;
  if (m && m[1] > 30) { both++; if (w[1] < 10) silentWin++; }
}
const out = {
  mainBehindPlayed: sum(behind.map(x => x.ms)), mainBehindBySong: Object.fromEntries(names.map((n, i) => [n, sum(behind.filter(b => b.song === i).map(x => x.ms))])),
  followerMinusMain: sum(pairs.map(p => p.ms)), followerMinusMainThrottled: sum(pairs.filter(p => { const a = result.events.find(e => /slowed 6/.test(e.what)).wall, b = result.events.find(e => /processor normal/.test(e.what)).wall; return p.wall > a && p.wall < b; }).map(p => p.ms)),
  steps, pitchDiffers, staleBeeps: stale, missedBeeps: missed, staleTone21ms: staleWin, followerSilentWhileMainPlays21ms: `${silentWin} of ${both}`,
  followStats: result.stats, mainSound: result.mainStats && { gapsAllSongs: result.mainStats.all, gaps: result.mainStats.gaps, gapMax: result.mainStats.gapMax, leadMin: result.mainStats.leadMin, hitch: result.mainStats.hitch }, errors: result.errors.slice(0, 20), said: result.said.map(s => `${new Date(s.wall).toISOString().slice(11, 23)} ${s.what}`),
};
console.log(JSON.stringify(out, null, 1));
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ ...result, out }));
fs.rmSync(dir, { recursive: true, force: true });
process.exit(0);
