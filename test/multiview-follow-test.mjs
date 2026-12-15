// Following a multi-view (lib/multiview.js, server.js): a following screen and a watch-along device read the view their
// main screen plays (its stream from the splitter, its state as it changes), never change it, and never keep it alive. The
// tile heard is the view's, set by its own screen, and by a follower at Control through it; a device is told tiles' titles
// and times only. Runs a server in this process (its own port, an empty config, the test pattern for tiles).
// Usage: node test/multiview-follow-test.mjs   (part of npm test; needs ffmpeg, FFMPEG_PATH or on PATH)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const FF = process.env.FFMPEG_PATH || 'ffmpeg';
if (!(() => { try { return spawnSync(FF, ['-hide_banner', '-version']).status === 0; } catch { return false; } })()) { console.log('skip: no ffmpeg (the views are made by it)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-mvfollow-'));
fs.writeFileSync(path.join(dir, 'tesflix.json'), '{}');
const PORT = 18102, BASE = `http://127.0.0.1:${PORT}`;
Object.assign(process.env, { CONFIG_DIR: dir, PORT: String(PORT), ACCESS_CODE: 'DEV', WATCHALONG: '1', UPDATE_CHECK: '0', YTDLP_AUTOUPDATE: '0', PUBLIC_URL: '', SPOTIFY: '0', NETFLIX: '0', PRIMEVIDEO: '0', APPLETV: '0',
  PLEX_URL: 'http://127.0.0.1:9', TEST_SOURCE: '1' });
await import('../server.js');
const multiview = await import('../lib/multiview.js');
const remote = await import('../lib/remote.js');

let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { for (const t = Date.now() + ms; Date.now() < t; await wait(50)) { const x = await fn(); if (x) return x; } return null; };
const held = []; // (responses left open: one nothing refers to is closed when memory is collected, and its screen taken for off)
function jar(ua) {
  const c = new Map();
  const j = {
    c, cookie: () => [...c].map(([k, v]) => `${k}=${v}`).join('; '),
    async req(method, p, body, { raw = false, signal } = {}) {
      const r = await fetch(BASE + p, { method, signal, redirect: 'manual', headers: { 'Content-Type': 'application/json', 'User-Agent': ua, Cookie: j.cookie() }, body: body && method !== 'GET' ? JSON.stringify(body) : undefined });
      for (const sc of r.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); c.set(kv.slice(0, i), kv.slice(i + 1)); }
      if (raw) { held.push(r); return r; }
      const text = await r.text();
      let b = null; try { b = JSON.parse(text); } catch {}
      return { status: r.status, body: b, headers: r.headers };
    },
  };
  return j;
}
// A response read as it comes: its text (events) or its byte count (a stream), and whether it has ended.
function tap(r) {
  const o = { text: '', bytes: 0, ended: false, first: null };
  (async () => { try { const rd = r.body.getReader(), dec = new TextDecoder(); for (;;) { const { value, done } = await rd.read(); if (done) break; if (!o.first) o.first = value.slice(0, 8); o.bytes += value.length; o.text += dec.decode(value, { stream: true }); } } catch {} o.ended = true; })();
  o.states = () => o.text.split('event: state\ndata: ').slice(1).map(x => JSON.parse(x.split('\n')[0]));
  o.last = () => o.states().at(-1) || null;
  return o;
}
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/healthz`)).status) break; } catch {} await wait(250); }

// ---- The screens: a main screen, a following screen allowed to follow it, one that never was ----------------------------
const main = jar('Mozilla/5.0 (X11; Linux x86_64) Chrome/140 Tesla'), rear = jar('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15'), stranger = jar('Mozilla/5.0 (Windows NT 10.0) Chrome/140');
for (const j of [main, rear, stranger]) await j.req('POST', '/api/login', { code: 'DEV' });
const MAIN = 'mvf-test-main-0001', REAR = 'mvf-test-rear-0001', OTHER = 'mvf-test-other-001', ac = new AbortController();
const mainEv = tap(await main.req('GET', `/api/car/events?car=${MAIN}&screen=m1`, null, { raw: true, signal: ac.signal }));
await rear.req('GET', `/api/car/events?car=${REAR}&screen=r1&rear=1`, null, { raw: true, signal: ac.signal });
await stranger.req('GET', `/api/car/events?car=${OTHER}&screen=o1&rear=1`, null, { raw: true, signal: ac.signal });
for (const [j, c] of [[rear, REAR], [stranger, OTHER]]) await j.req('POST', '/api/car/state', { car: c, state: { view: 'browse' } });
await rear.req('POST', '/api/car/follow-ask', { car: REAR, lead: MAIN });
await main.req('POST', '/api/car/follow-answer', { car: MAIN, id: REAR, allow: true });

// ---- The view, and the main screen playing it -----------------------------------------------------------------------------
const made = await main.req('POST', `/api/multi?car=${MAIN}`, { tiles: [{ sk: 'test', id: '1' }, { sk: 'test', id: 'film-120' }, { sk: 'test', id: 'color-ff0000' }] });
const id = made.body && made.body.id, v = multiview.get(id);
ok(made.status === 200 && v && made.body.heard === 0, `a view of three tiles, the first heard (${made.status}, heard ${made.body && made.body.heard})`);
const mainAc = new AbortController(), mainRead = tap(await main.req('GET', `/api/multi/${id}/stream?t=0&car=${MAIN}`, null, { raw: true, signal: mainAc.signal })); // (its own screen reads it: kept alive)
const report = (extra = {}) => main.req('POST', '/api/car/state', { car: MAIN, state: { view: 'player', hash: `#/multi/${id}`, sk: 'multi', id, title: 'Test 1', live: true, state: 'playing', duration: 0, sync: { t: v.sheet.now - 1, playing: true, rate: 1, at: Date.now() }, ...extra } });
await until(() => mainRead.bytes > 20000, 8000);
await report();
ok(await until(() => remote.leadOf(REAR) === MAIN), 'a main screen playing a multi-view is followed, as any video');
ok(!remote.leadOf(OTHER), '…not by a screen never allowed to');

// ---- A following screen reads its state and its stream ------------------------------------------------------------------
{
  const once = await rear.req('GET', `/api/car/mirror/view?car=${REAR}&once=1`);
  ok(once.status === 200 && once.body.id === id && once.body.heard === 0 && once.body.tiles.length === 3 && once.body.tiles[1].sk === 'test' && Array.isArray(once.body.epochs), `the following screen reads the view's state, as its screen has it (${once.status})`);
  const readers = v.readers;
  const ev = tap(await rear.req('GET', `/api/car/mirror/view?car=${REAR}`, null, { raw: true, signal: ac.signal }));
  const r = await rear.req('GET', `/api/car/mirror?car=${REAR}&t=${(v.sheet.now - 1.5).toFixed(3)}`, null, { raw: true, signal: ac.signal });
  const st = tap(r);
  await until(() => st.bytes > 20000 && ev.last());
  const start = Number(r.headers.get('x-start'));
  ok(r.status === 200 && Number.isFinite(start) && r.headers.get('x-live') === '1' && st.first && String.fromCharCode(...st.first.slice(4, 8)) === 'ftyp' && st.bytes > 20000, `…and its stream, the view's own from the splitter, X-Start ${start} (${st.bytes} bytes)`);
  ok(ev.last() && ev.last().id === id && ev.last().tiles.length === 3, '…its state as events, at once');
  ok(v.readers === readers, `…and reading it doesn't count as the view's screen reading it (readers ${readers} → ${v.readers})`);
  // The heard tile: set by the main screen, told to followers within half a second.
  const t0 = Date.now();
  const set = await main.req('POST', `/api/multi/${id}/heard?car=${MAIN}`, { slot: 2 });
  const got = await until(() => ev.last() && ev.last().heard === 2);
  ok(set.status === 200 && set.body.heard === 2 && got && Date.now() - t0 < 500, `the main screen hears tile 2: its follower is told in ${Date.now() - t0} ms`);
  const bad = await Promise.all([{ slot: 3 }, { slot: 'x' }, { slot: 7 }, {}].map(b => main.req('POST', `/api/multi/${id}/heard?car=${MAIN}`, b).then(x => x.status)));
  ok(bad.every(s => s === 400) && v.heard === 2, `…a slot with no tile, or none, is refused (${bad.join(', ')})`);
  // Changes from the follower: none.
  const tries = await Promise.all([['POST', '/heard', { slot: 1 }], ['POST', '/shape', { shape: 'side' }], ['POST', '/tiles', { sk: 'test', id: '4' }], ['DELETE', '/tiles/1'], ['POST', '/tiles/1', { play: false }], ['DELETE', ''], ['GET', ''], ['GET', '/events'], ['GET', '/stream?t=0']]
    .map(([m, p, b]) => rear.req(m, `/api/multi/${id}${p}${p.includes('?') ? '&' : '?'}car=${REAR}`, b).then(x => x.status)));
  ok(tries.every(s => s === 403) && v.heard === 2 && v.shape === 'grid' && v.tiles.filter(Boolean).length === 3 && v.tiles[1].status !== 'paused', `the follower may not hear, reshape, add, remove, pause, end or read the view as its screen (${tries.join(', ')})`);
  // The tile heard taken away: the lowest left is heard.
  await main.req('DELETE', `/api/multi/${id}/tiles/2?car=${MAIN}`);
  ok(await until(() => ev.last() && ev.last().heard === 0 && ev.last().tiles.length === 2) && v.heard === 0, 'the tile heard removed: the lowest left is heard, and the follower is told');
  await main.req('POST', `/api/multi/${id}/tiles?car=${MAIN}`, { sk: 'test', id: 'color-ff0000' });
  // Hearing from a follower: its level there, through the main screen's page (a command), only a tile the view has.
  const cmds = () => mainEv.text.split('event: cmd\ndata: ').slice(1).map(x => JSON.parse(x.split('\n')[0])).filter(c => c.type === 'hear');
  const atWatch = await rear.req('POST', '/api/car/front', { car: REAR, type: 'hear', slot: 1 });
  ok(atWatch.status === 403 && atWatch.body.code === 'REAR_LOCKED' && !cmds().length, `at Watch, a following screen may not hear another tile (${atWatch.status})`);
  await main.req('POST', '/api/car/followers/level', { car: MAIN, id: REAR, level: 'control' });
  const atControl = await rear.req('POST', '/api/car/front', { car: REAR, type: 'hear', slot: 1 });
  const none = await rear.req('POST', '/api/car/front', { car: REAR, type: 'hear', slot: 3 }), junk = await rear.req('POST', '/api/car/front', { car: REAR, type: 'hear', slot: '1' });
  ok(atControl.status === 204 && await until(() => cmds().length === 1 && cmds()[0].slot === 1), `at Control it may: the main screen is told to hear tile 1 (${atControl.status})`);
  ok(none.status === 409 && junk.status === 400 && cmds().length === 1, `…a slot the view has no tile in, or not a number, is refused (${none.status}, ${junk.status})`);
  await main.req('POST', '/api/car/followers/level', { car: MAIN, id: REAR, level: 'watch' });
  // Refused: a screen that may not follow, and another person's.
  const strangerView = await stranger.req('GET', `/api/car/mirror/view?car=${OTHER}&once=1`), strangerStream = await stranger.req('GET', `/api/car/mirror?car=${OTHER}&t=1`);
  const asRear = await stranger.req('GET', `/api/car/mirror/view?car=${REAR}&once=1`);
  ok(strangerView.status === 409 && strangerStream.status === 409 && asRear.status === 403, `a screen not allowed to follow gets neither (${strangerView.status}, ${strangerStream.status}), nor by naming the follower (${asRear.status})`);
  remote.setCarWho(REAR, { role: 'friend', uid: '55', profile: null }); // (the following screen is now another person's)
  const theirs = await rear.req('GET', `/api/car/mirror/view?car=${REAR}&once=1`), theirStream = await rear.req('GET', `/api/car/mirror?car=${REAR}&t=1`);
  ok(theirs.status === 409 && theirStream.status === 409, `…another person's screen gets neither (${theirs.status}, ${theirStream.status})`);
  remote.setCarWho(REAR, { role: 'owner', uid: 'owner', profile: null });
  // Stops following: its stream and its state are cut at once.
  await rear.req('POST', '/api/car/follow', { car: REAR, on: false });
  ok(await until(() => st.ended && ev.ended, 3000), 'the following screen stops following: its stream and its events are cut');
  await rear.req('POST', '/api/car/follow', { car: REAR, on: true, lead: MAIN });
  ok(await until(() => remote.leadOf(REAR) === MAIN), '…and follows again');
}

// ---- A watch-along device: titles and times only ----------------------------------------------------------------------
{
  const tab = jar('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) Safari');
  const code = (await main.req('POST', '/api/car/watch-code', { car: MAIN })).body.code;
  ok((await tab.req('POST', `/api/watch/join/${code}`, { touch: true })).status === 200, 'a tablet joins along');
  await main.req('POST', `/api/multi/${id}/tiles?car=${MAIN}`, { sk: 'nosuch', id: 'secret-77' }); // (a tile that fails, saying why in its own words)
  await until(() => v.tiles.filter(Boolean).some(t => t.status === 'error'));
  const ev = tap(await tab.req('GET', '/api/watch/events', null, { raw: true, signal: ac.signal }));
  await until(() => ev.last());
  const w = ev.last();
  ok(w && w.view === 'player' && w.multi === true && w.art === false && !('sk' in w) && !('id' in w), `what it is told plays: a multi-view, no picture, no source or id (${JSON.stringify(w)})`);
  const before = w.key;
  await main.req('POST', `/api/multi/${id}/heard?car=${MAIN}`, { slot: 1 });
  await report({ title: 'Test film 120 s' });
  await until(() => ev.last() && ev.last().title === 'Test film 120 s');
  ok(ev.last().key === before, '…another tile heard is not another title (its key is the view’s)');
  const once = await tab.req('GET', '/api/watch/view?once=1');
  const tiles = once.body && once.body.tiles, text = JSON.stringify(once.body);
  ok(once.status === 200 && tiles.length === 4 && once.body.heard === 1 && Array.isArray(once.body.epochs) && tiles.every(t => Object.keys(t).sort().join() === 'anchor,duration,live,message,slot,status,title'), `its view's state: tiles' titles and times only (${tiles && Object.keys(tiles[0]).sort().join()})`);
  const failedTile = tiles.find(t => t.status === 'error');
  ok(!('id' in once.body) && !/secret-77|nosuch|"sk"|"art"/.test(text) && failedTile && failedTile.message === multiview.GUEST_FAIL && v.tiles.some(t => t && t.message && t.message !== multiview.GUEST_FAIL), `…no view id, source, id or picture; a tile that failed says one fixed line (“${failedTile && failedTile.message}”), not its own`);
  const vev = tap(await tab.req('GET', '/api/watch/view', null, { raw: true, signal: ac.signal }));
  const r = await tab.req('GET', `/api/watch/mirror?t=${(v.sheet.now - 1.5).toFixed(3)}`, null, { raw: true, signal: ac.signal });
  const pic = tap(r);
  await until(() => pic.bytes > 20000 && vev.last());
  ok(r.status === 200 && Number.isFinite(Number(r.headers.get('x-start'))) && pic.bytes > 20000 && vev.last() && vev.last().tiles.length === 4 && !('id' in vev.last()), `…its picture from the view's own stream (X-Start ${r.headers.get('x-start')}), and its state as events`);
  const multi = await Promise.all([['GET', ''], ['GET', '/events'], ['GET', '/stream?t=0'], ['POST', '/heard', { slot: 0 }]].map(([m, p, b]) => tab.req(m, `/api/multi/${id}${p}`, b).then(x => x.status)));
  ok(multi.every(s => s === 401), `…and nothing from the view's own routes (${multi.join(', ')})`);
  const hearW = await tab.req('POST', '/api/watch/cmd', { type: 'hear', slot: 0 });
  const dev = (await main.req('GET', `/api/car/watchers?car=${MAIN}`)).body.devices[0];
  await main.req('POST', '/api/car/watchers/level', { car: MAIN, id: dev.id, level: 'control' });
  const n0 = mainEv.text.split('event: cmd').length;
  const hearC = await tab.req('POST', '/api/watch/cmd', { type: 'hear', slot: 0 });
  ok(hearW.status === 403 && hearC.status === 204 && await until(() => mainEv.text.split('event: cmd').length > n0 && /"type":"hear","slot":0|"slot":0[^}]*"type":"hear"/.test(mainEv.text.split('event: cmd').slice(n0).join('')), 3000), `a device hears another tile at Control only (${hearW.status} at Watch, ${hearC.status} at Control)`);
  await main.req('POST', '/api/car/watchers/remove', { car: MAIN, id: dev.id });
  ok(await until(() => pic.ended && vev.ended, 3000), 'the device removed: its picture and its view’s state are cut');
  ok((await tab.req('GET', '/api/watch/view?once=1')).status === 401, '…and it gets nothing more');
}

// ---- The view ends with its screen, whoever follows it ------------------------------------------------------------------
{
  const ev = tap(await rear.req('GET', `/api/car/mirror/view?car=${REAR}`, null, { raw: true, signal: ac.signal }));
  const st = tap(await rear.req('GET', `/api/car/mirror?car=${REAR}&t=${(v.sheet.now - 1.5).toFixed(3)}`, null, { raw: true, signal: ac.signal }));
  await until(() => st.bytes > 10000 && ev.last());
  multiview._times({ idle: 1500 });
  const t0 = Date.now(), had = st.bytes;
  mainAc.abort(); // (its screen stops reading it: the page went)
  const gone = await until(() => v.ended, 6000);
  ok(gone && Date.now() - t0 < 3000 && st.bytes > had, `only a follower reading it: the view still ends when its screen stopped reading it (in ${((Date.now() - t0) / 1000).toFixed(1)} s; the follower read ${st.bytes - had} bytes meanwhile)`);
  ok(await until(() => ev.ended && ev.last() && ev.last().ended === true && st.ended, 3000), '…the follower is told it ended, and its stream ends');
  ac.abort();
}

multiview.endAll();
console.log(failed ? `\n${failed} check(s) failed` : '\nmultiview-follow: all passed');
process.exit(failed ? 1 : 0);
