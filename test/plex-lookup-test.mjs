// Finding the owner's Plex server with plex.tv slow or down (problem #1018): the address it last answered at is asked
// first after a restart; plex.tv's reads are tried three times; one lookup at a time; a failure says which side and step.
// Runs against stand-ins on this machine only. Usage: node test/plex-lookup-test.mjs   (part of npm test)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) failed++; };

// ---- Stand-ins: plex.tv at /tv, Plex servers at /pmsA and /pmsB ----
const st = { tv: 'ok', seq: [], delay: 0, list: null, ids: { pmsA: 'machA', pmsB: 'machA' } };
const seen = { resources: 0, byToken: {}, identity: [], tokensAt: {}, timeline: {} };
const json = (res, v) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
function handle(req, res) {
  const u = new URL(req.url, 'http://x'), tok = String(req.headers['x-plex-token'] || '');
  if (u.pathname === '/tv/api/v2/resources') {
    seen.resources++; seen.byToken[tok] = (seen.byToken[tok] || 0) + 1;
    const mode = st.seq.length ? st.seq.shift() : st.tv;
    if (mode === 'hang') return; // (never answers)
    if (mode === '500' || mode === '401') { res.writeHead(Number(mode)); return res.end(); }
    return setTimeout(() => json(res, st.list(tok)), st.delay);
  }
  const m = /^\/(pms[A-Z])(\/.*)$/.exec(u.pathname);
  if (!m) { res.writeHead(404); return res.end(); }
  const [, at, p] = m;
  if (p === '/identity') { seen.identity.push({ at, token: !!tok }); return json(res, { MediaContainer: { machineIdentifier: st.ids[at] } }); }
  if (!tok) { res.writeHead(401); return res.end(); }
  (seen.tokensAt[at] = seen.tokensAt[at] || new Set()).add(tok);
  if (p === '/library/sections') return json(res, { MediaContainer: { Directory: [{ key: '1', type: 'movie', title: 'Films' }] } });
  if (p === '/library/onDeck') return json(res, { MediaContainer: {} });
  if (p.startsWith('/hubs/sections/')) return json(res, { MediaContainer: { Hub: [] } });
  if (p === '/:/timeline') { seen.timeline[at] = (seen.timeline[at] || 0) + 1; return json(res, {}); }
  res.writeHead(404); res.end();
}
const listen = () => new Promise(r => { const s = http.createServer(handle); s.listen(0, '127.0.0.1', () => r(s)); });
const main = await listen(), MAIN = `http://127.0.0.1:${main.address().port}`;
let other = await listen(); // (a second machine for "A", which can be switched off)
let A = `http://127.0.0.1:${other.address().port}/pmsA`;
const B = `${MAIN}/pmsB`;
const stop = (s) => new Promise(r => { s.closeAllConnections(); s.close(() => r()); });
const DEAD = await (async () => { const s = await listen(); const a = `http://127.0.0.1:${s.address().port}`; await stop(s); return a; })(); // (a port nothing answers on)
// What plex.tv lists: the owner's own server at `where`, and the owner's server as a friend sees it.
let where = A;
st.list = (tok) => tok === 'tok-owner' ? [{ name: 'Home', clientIdentifier: 'machA', provides: 'server', owned: true, accessToken: 'tok-owner', connections: [{ uri: where, local: true }] }]
  : tok === 'tok-f7' ? [{ name: 'Home', clientIdentifier: 'machA', provides: 'server', owned: false, accessToken: 'acc-f7', connections: [{ uri: where, local: true }] }] : [];

// ---- The server's modules, against those stand-ins ----
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-plexlookup-'));
process.env.CONFIG_DIR = dir; process.env.PLEX_TV_URL = `${MAIN}/tv`; delete process.env.PLEX_URL;
const config = await import('../lib/config.js');
const who = await import('../lib/who.js');
config.load();
config.update({ plex: { token: 'tok-owner', user: 'owner' }, friends: { 7: { token: 'tok-f7', username: 'f7', on: true } } });
// A restart: plex.js afresh (nothing in memory), with the same settings file.
let n = 0;
const restart = async () => {
  const m = await import(`../lib/plex.js?restart=${++n}`);
  m.tvTries.limits = [200, 200, 400]; m.tvTries.pauses = [20, 20]; // (5 s, 5 s, 10 s on a server)
  return m;
};
const failOf = (p) => p.then(() => null, (e) => e);
const quick = async (fn) => { const t = Date.now(); const v = await fn(); return { v, ms: Date.now() - t }; };

try {
  // 1. One lookup at a time: Home asks for several things at once, and two screens ask together.
  let plex = await restart();
  st.delay = 150;
  const [h1, h2] = await Promise.all([plex.home(), plex.home()]);
  check(h1.sections.length === 1 && h2.sections.length === 1 && seen.resources === 1, `one plex.tv lookup for two Homes asked together, each asking two things at once (${seen.resources})`);
  check(config.get().plex.serverUrl === A && config.get().plexMachine === 'machA', 'the address that answered is kept with the Plex sign-in, with the server’s id');
  check(!JSON.stringify(config.get()).includes('acc-f7') && Object.keys(config.get().plex).sort().join() === 'serverUrl,token,user', 'nothing else is written (no token beyond the sign-in already kept)');
  // A friend's two requests together: one plex.tv request for their own list.
  const fr = who.make('friend', '7', null);
  await Promise.all([who.run(fr, () => plex.libraries()), who.run(fr, () => plex.libraries())]);
  check(seen.byToken['tok-f7'] === 1 && seen.tokensAt.pmsA.has('acc-f7'), `a friend’s two requests together share one plex.tv request too (${seen.byToken['tok-f7']}), and reach the server with their own access`);
  st.delay = 0;

  // 2. After a restart, with plex.tv not answering at all: the saved address is used, and plex.tv isn't waited on.
  plex = await restart();
  st.tv = 'hang';
  const before = seen.resources, ids = seen.identity.length;
  const r2 = await quick(() => plex.home());
  check(r2.v.sections.length === 1 && seen.resources === before && r2.ms < 1000, `after a restart with plex.tv hanging, Home answers from the saved address in ${r2.ms} ms without asking plex.tv`);
  check(seen.identity.slice(ids).length === 1 && seen.identity.slice(ids).every(x => x.at === 'pmsA' && !x.token), 'the saved address is checked once, by the server’s id, without sending any token');

  // 3. Another server answers at the saved address now: plex.tv is asked, and where it says is kept.
  plex = await restart();
  st.tv = 'ok'; st.ids.pmsA = 'someone-else'; where = B;
  const aTokens = new Set(seen.tokensAt.pmsA), ids3 = seen.identity.length;
  const libs = await plex.libraries();
  check(libs.length === 1 && config.get().plex.serverUrl === B && seen.resources === before + 1, 'another machine at the saved address: plex.tv is asked and the new address is kept');
  check([...(seen.tokensAt.pmsA || [])].join() === [...aTokens].join() && seen.identity.slice(ids3).filter(x => x.at === 'pmsA').every(x => !x.token), 'the other machine there was never sent a token');
  st.ids.pmsA = 'machA';

  // 4. The saved address has stopped answering (the server moved): plex.tv, then the new one is kept.
  config.update({ plex: { ...config.get().plex, serverUrl: `${DEAD}/pmsA` } });
  plex = await restart();
  check((await plex.libraries()).length === 1 && config.get().plex.serverUrl === B, 'a saved address that doesn’t answer: plex.tv is asked and the address it gives is kept');

  // 5. Unlinked, then linked again: the saved address goes with the old sign-in, and isn't used after a restart.
  plex.unlink();
  check(config.get().plex === null, 'unlinked: the saved address is gone with the sign-in');
  plex.linkWith('tok-owner', { username: 'owner' });
  check(!('serverUrl' in config.get().plex), 'linked again: nothing saved from before');
  plex = await restart();
  st.tv = 'hang';
  const b5 = seen.resources;
  const e5 = await failOf(plex.home());
  check(!!e5 && seen.resources === b5 + 3, `after relinking and a restart, the old address isn’t used: plex.tv is asked, ${seen.resources - b5} tries`);

  // 6. Retries, then one failure that names the side and the step.
  check(e5 && e5.status === 504 && e5.message === 'plex.tv didn’t answer in time. Try again.', `plex.tv not answering is a 504 that names plex.tv (${e5 && e5.status}: ${e5 && e5.message})`);
  check(e5 && /^plex\.tv didn’t answer in 0\.4 s \(asking where the Plex server is\); tries: no answer in 0\.2 s, no answer in 0\.2 s, no answer in 0\.4 s$/.test(e5.raw || ''), `the problem’s detail says the step and each try (${e5 && e5.raw})`);
  check(e5 && !/tok-|\?|includeHttps|127\.0\.0\.1/.test(`${e5.message} ${e5.raw}`), 'no token, query or address in what is said or kept');
  // A failed lookup isn't kept: the next caller asks again, and plex.tv answering now is enough.
  st.tv = 'ok';
  check((await plex.libraries()).length === 1, 'a failed lookup isn’t kept: the next request finds the server');

  // 7. A 5xx is tried again; a 401 is an answer.
  plex = await restart();
  config.update({ plex: { token: 'tok-owner', user: 'owner' } });
  st.seq = ['500', '500']; const b7 = seen.resources;
  check((await plex.libraries()).length === 1 && seen.resources === b7 + 3, `plex.tv answering 500 twice, then the list: three tries and Home works (${seen.resources - b7})`);
  plex = await restart();
  config.update({ plex: { token: 'tok-owner', user: 'owner' } });
  st.tv = '401'; const b8 = seen.resources;
  const e8 = await failOf(plex.libraries());
  check(e8 && e8.code === 'PLEX_UNLINKED' && e8.status === 401 && seen.resources === b8 + 1, `plex.tv refusing the sign-in (401) is asked once and said as before (${e8 && e8.code}, ${seen.resources - b8} try)`);
  st.tv = 'ok';

  // 8. The server stops answering where it was and is found at another address: a read is asked once more there;
  //    a progress report isn't.
  where = A; st.ids.pmsB = 'machA';
  config.update({ plex: { token: 'tok-owner', user: 'owner', serverUrl: A } });
  plex = await restart();
  await plex.libraries(); // (found at A)
  await stop(other); where = B;
  const moved = await failOf(plex.libraries().then(l => { if (l.length !== 1) throw new Error('no libraries'); }));
  check(!moved && config.get().plex.serverUrl === B, 'the server gone from its address: looked up again, the read asked once more at the new one, and that address kept');
  other = await listen(); A = `http://127.0.0.1:${other.address().port}/pmsA`; where = A;
  config.update({ plex: { token: 'tok-owner', user: 'owner', serverUrl: A } });
  plex = await restart();
  await plex.libraries();
  await stop(other); where = B;
  const tl = seen.timeline.pmsB || 0;
  const e9 = await failOf(plex.pms('/:/timeline?ratingKey=1&state=playing'));
  check(e9 && e9.status === 502 && e9.message === 'The Plex server couldn’t be reached. Try again.' && /^The Plex server couldn’t be reached: no connection \(\w+\) \(\/:\/timeline\)$/.test(e9.raw || '') && (seen.timeline.pmsB || 0) === tl,
    `a progress report isn’t asked twice, and its failure names the Plex server and what was asked, without the query (${e9 && e9.raw})`);

  // 9. The same gap in the other sources: a Jellyfin or provider that isn't there is said as such, not as a bare 500.
  const jf = await import('../lib/jellyfin.js');
  const ej = await failOf(jf.libraries({ base: DEAD, token: 'x', userId: 'u1' }));
  check(ej && ej.status === 502 && ej.message === 'Jellyfin couldn’t be reached. Try again.' && /^Jellyfin couldn’t be reached: \w+ \(\/Users\/u1\/Views\)$/.test(ej.raw || ''), `Jellyfin not there: named, with what was asked (${ej && ej.raw})`);
  const iptv = await import('../lib/iptv.js');
  const ei = await failOf(iptv.refresh({ id: 'lookup-test', kind: 'm3u', url: `${DEAD}/list.m3u?username=u&password=secret` }));
  check(ei && ei.status === 502 && ei.message === 'The provider couldn’t be reached. Try again.' && !/secret|127\.0\.0\.1/.test(`${ei.message} ${ei.raw}`), `an IPTV provider not there: named, and its address (with its login) left out (${ei && ei.raw})`);
} catch (err) { failed++; console.log(`FAIL the test stopped: ${err.stack || err.message}`); }

await Promise.all([stop(main), stop(other).catch(() => {})]);
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
