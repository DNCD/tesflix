// Dev mode's trial browser (lib/devbrowse.js, lib/devproxy.js, lib/devbrowse-media.mjs):
//   - with dev mode off every address of it answers 404 and no browser starts; on, a signed-out request is refused;
//   - the figures the page sends are kept without an address or anything typed;
//   - the proxy that is its Chrome's only way out: for a friend, home-network numbers (192.168.x, 10.x), this machine
//     (127.0.0.1), a name that stands for a home-network number, and a redirect to one are refused; for the owner, this
//     machine is refused;
//   - with a real Chrome where there is one (this machine's; none in the image's own test stage): the same, through
//     Chrome as the trial starts it, plus a friend's WebRTC and WebTransport sending no UDP at all (each against a
//     Chrome without those flags, which does, so the test can see a leak);
//   - the H.264 packetizer's pieces.
// Usage: node test/devbrowse-test.mjs   (part of npm test)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import dgram from 'node:dgram';
import WebSocket from 'ws';

const wait = (ms) => new Promise(r => setTimeout(r, ms));
// Two stand-in servers on this machine: PUB stands for a site on the internet (NETGUARD_TEST_ALLOW), PRIV for a machine
// on the home network (every request it gets is counted: the count must stay 0).
const listen = (handler) => new Promise((ok) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => ok(s)); });
let privHits = 0;
const priv = await listen((req, res) => { privHits++; res.end('the home machine was reached'); });
priv.on('connection', () => { privHits++; });
const PRIV = priv.address().port;
const pub = await listen((req, res) => {
  if (req.url.startsWith('/redir-home')) { res.writeHead(302, { Location: 'http://192.168.1.1/' }); return res.end(); }
  if (req.url.startsWith('/redir-here')) { res.writeHead(302, { Location: `http://127.0.0.1:${PRIV}/` }); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><title>ok</title><p id="ok">ok</p>');
});
const PUB = pub.address().port;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-devbrowse-'));
fs.writeFileSync(path.join(dir, 'tesflix.json'), '{}');
const PORT = 18112, BASE = `http://127.0.0.1:${PORT}`;
Object.assign(process.env, { CONFIG_DIR: dir, PORT: String(PORT), ACCESS_CODE: 'DEV', UPDATE_CHECK: '0', YTDLP_AUTOUPDATE: '0', PUBLIC_URL: '', SPOTIFY: '0', NETFLIX: '0', PLEX_URL: 'http://127.0.0.1:9',
  WARM: '0', NETGUARD_TEST_ALLOW: `127.0.0.1:${PUB}` });
delete process.env.DEVMODE;
const { app } = await import('../server.js');
const browser = await import('../lib/browser.js');
const devbrowse = await import('../lib/devbrowse.js');
const devproxy = await import('../lib/devproxy.js');
const media = await import('../lib/devbrowse-media.mjs');
void app;

let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/healthz`)).status) break; } catch {} await wait(250); }
let cookie = '';
const req = async (method, p, body, { auth = true } = {}) => {
  const r = await fetch(BASE + p, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(auth && cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (auth) for (const sc of r.headers.getSetCookie()) cookie = [cookie, sc.split(';')[0]].filter(Boolean).join('; ');
  return { status: r.status, text: await r.text() };
};
const sock = (withCookie) => new Promise((res) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/dev/browse/ws`, { headers: { Origin: BASE, ...(withCookie ? { Cookie: cookie } : {}) } });
  ws.on('open', () => res({ status: 'open', ws }));
  ws.on('unexpected-response', (q, s) => res({ status: String(s.statusCode) }));
  ws.on('error', () => res({ status: 'refused' }));
});
ok((await req('POST', '/api/login', { code: 'DEV' })).status === 200, 'the vehicle signs in');

// ---- Off ------------------------------------------------------------------------------------------------------------
{
  const got = [];
  for (const p of ['/dev/browse', '/dev-browse.js', '/dev-browse.css', '/dev-browse.html', '/dev-browse-worker.js', '/v/abc/dev-browse.js']) got.push((await req('GET', p)).status);
  got.push((await req('POST', '/api/dev/browse/stats', { fps: 1 })).status, (await req('POST', '/api/dev/browse/stats', { fps: 1 }, { auth: false })).status);
  const s = await sock(true);
  got.push(s.status);
  ok(got.every(x => x === 404 || x === '404'), `dev mode off: every address of the trial answers 404, signed in or not (${got.join(',')})`);
  ok(browser.count() === 0, '…and no browser started');
  ok(!fs.existsSync(path.join(dir, 'stats', 'devbrowse.jsonl')), '…and nothing kept');
  ok((await req('GET', '/')).status === 200 && !(await req('GET', '/')).text.includes('dev/browse'), '…and the app’s own page doesn’t name it');
}

// ---- On -------------------------------------------------------------------------------------------------------------
process.env.DEVMODE = '1';
{
  const out = [(await req('GET', '/dev/browse', null, { auth: false })).status, (await req('POST', '/api/dev/browse/stats', { fps: 1 }, { auth: false })).status, (await sock(false)).status];
  ok(out[0] === 401 && out[1] === 401 && out[2] === '401', `dev mode on, signed out: the page, the figures and the socket are refused (${out.join(',')})`);
  const page = await req('GET', '/dev/browse');
  ok(page.status === 200 && page.text.includes('/dev-browse.js'), 'signed in: the page');
  const bad = await new Promise((res) => { const ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/dev/browse/ws`, { headers: { Origin: 'http://elsewhere.example', Cookie: cookie } }); ws.on('open', () => { ws.close(); res('open'); }); ws.on('unexpected-response', (q, s) => res(String(s.statusCode))); ws.on('error', () => res('refused')); });
  ok(bad === '403', `…its socket refused from another site's page (${bad})`);
  const r = await req('POST', '/api/dev/browse/stats', { kind: 'webrtc', path: 'track', fps: 59.94, tapMed: 61, url: 'https://example.com/secret', text: 'my password', drive: true, kbps: 'lots', who: 'friend' });
  const lines = fs.readFileSync(path.join(dir, 'stats', 'devbrowse.jsonl'), 'utf8').trim().split('\n');
  const line = JSON.parse(lines[lines.length - 1]);
  ok(r.status === 200 && line.kind === 'webrtc' && line.fps === 59.9 && line.tapMed === 61 && line.drive === true && line.who === 'owner' && typeof line.at === 'string', `…the figures kept, one JSON line (${JSON.stringify(line)})`);
  ok(!/example\.com|password|secret/.test(lines.join('\n')) && !('kbps' in line), '…without an address or anything typed, and only numbers where numbers go');
}
ok(JSON.stringify(devbrowse.fit(1280, 748)) === '{"w":1280,"h":748}' && devbrowse.fit(2560, 1496).w === 1280 && devbrowse.fit(2560, 1496).h === 748 && devbrowse.fit(1281, 801).w % 2 === 0, 'the page’s size: kept up to 1280 wide, larger ones made smaller in shape');
ok(devbrowse.toUrl('example.com') === 'https://example.com/' && devbrowse.toUrl('http://a.example/x') === 'http://a.example/x' && devbrowse.toUrl('cat videos').startsWith('https://duckduckgo.com/?q=cat%20videos')
  && devbrowse.toUrl('file:///etc/passwd').startsWith('https://duckduckgo.com/') && devbrowse.toUrl('3.14').startsWith('https://duckduckgo.com/'), 'the address box: an address as written, a name with a dot, else words searched for (never a file)');

// ---- The proxy ------------------------------------------------------------------------------------------------------
// A stand-in for the name lookup: names that stand for home-network numbers, and this machine.
const NAMES = { 'rebind.test': '192.168.1.10', 'loop.test': '127.0.0.1', 'ten.test': '10.1.2.3' };
const lookup = (host, opts, cb) => { if (typeof opts === 'function') { cb = opts; opts = {}; } const a = NAMES[host]; if (!a) return cb(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })); const list = [{ address: a, family: 4 }]; return opts.all ? cb(null, list) : cb(null, a, 4); };
const friendRules = devproxy.rules({ lan: false, lookup });
ok(['192.168.1.1', '10.0.0.1', '127.0.0.1', 'localhost', '::1', '0.0.0.0', 'router.lan', '172.16.0.5'].every(h => !friendRules.hostOk(h, 80)) && friendRules.hostOk('example.com', 443), 'a friend’s: home-network numbers, this machine and home names refused as written; a public name let through to its lookup');
const ownerRules = devproxy.rules({ lan: true, lookup });
ok(!ownerRules.hostOk('127.0.0.1', 80) && !ownerRules.hostOk('localhost', 80) && !ownerRules.hostOk('::1', 80) && ownerRules.hostOk('192.168.1.1', 80) && ownerRules.hostOk('10.0.0.1', 80), 'the owner’s: the home network allowed, this machine refused');

// Asks the proxy as Chrome does: a plain address whole, an https one as CONNECT.
const viaProxy = (port, url) => new Promise((res) => { const r = http.request({ host: '127.0.0.1', port, method: 'GET', path: url, headers: { Host: new URL(url).host } }, (x) => { let b = ''; x.on('data', d => { b += d; }); x.on('end', () => res({ status: x.statusCode, headers: x.headers, body: b })); }); r.on('error', (e) => res({ status: 0, err: e.message })); r.end(); });
const connectVia = (port, target) => new Promise((res) => { const s = net.connect(port, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`)); let b = ''; s.on('data', d => { b += d; if (b.includes('\r\n\r\n')) { s.destroy(); res(Number((/^HTTP\/1\.1 (\d+)/.exec(b) || [])[1]) || 0); } }); s.on('error', () => res(0)); setTimeout(() => { s.destroy(); res(-1); }, 4000); });
{
  const fp = await devproxy.start({ lan: false, lookup });
  const before = privHits;
  const res = {
    pub: (await viaProxy(fp.port, `http://127.0.0.1:${PUB}/ok`)).status,
    v192: (await viaProxy(fp.port, 'http://192.168.1.1/')).status,
    v10: (await viaProxy(fp.port, 'http://10.0.0.1/')).status,
    loop: (await viaProxy(fp.port, `http://127.0.0.1:${PRIV}/`)).status,
    name192: (await viaProxy(fp.port, 'http://rebind.test/')).status,
    nameLoop: (await viaProxy(fp.port, `http://loop.test:${PRIV}/`)).status,
    c192: await connectVia(fp.port, '192.168.1.1:443'), c10: await connectVia(fp.port, '10.0.0.1:443'), cLoop: await connectVia(fp.port, `127.0.0.1:${PRIV}`),
    cName: await connectVia(fp.port, 'ten.test:443'), cNameLoop: await connectVia(fp.port, `loop.test:${PRIV}`), cPub: await connectVia(fp.port, `127.0.0.1:${PUB}`),
  };
  const redir = await viaProxy(fp.port, `http://127.0.0.1:${PUB}/redir-home`);
  const then = await viaProxy(fp.port, redir.headers.location || 'http://192.168.1.1/');
  const redir2 = await viaProxy(fp.port, `http://127.0.0.1:${PUB}/redir-here`);
  const then2 = await viaProxy(fp.port, redir2.headers.location);
  ok(res.pub === 200 && res.cPub === 200, `a friend’s proxy: a site on the internet opens, plain and as CONNECT (${res.pub}, ${res.cPub})`);
  ok(res.v192 === 403 && res.v10 === 403 && res.loop === 403 && res.c192 === 403 && res.c10 === 403 && res.cLoop === 403, `…192.168.x, 10.x and 127.0.0.1 refused, plain and as CONNECT (${res.v192} ${res.v10} ${res.loop} / ${res.c192} ${res.c10} ${res.cLoop})`);
  ok(res.name192 === 403 && res.nameLoop === 403 && res.cName === 403 && res.cNameLoop === 403, `…a public name that stands for a home-network number or this machine refused as it is looked up (${res.name192} ${res.nameLoop} ${res.cName} ${res.cNameLoop})`);
  ok(redir.status === 302 && then.status === 403 && redir2.status === 302 && then2.status === 403, `…a redirect to 192.168.1.1 or this machine: the next address asked for is refused (${redir.status}→${then.status}, ${redir2.status}→${then2.status})`);
  ok(privHits === before, `…and the stand-in home machine was never reached (${privHits - before} requests)`);
  ok(fp.refused() >= 12, `…each refusal counted, nothing else kept (${fp.refused()})`);
  fp.close();
  const op = await devproxy.start({ lan: true, lookup });
  const o = [(await viaProxy(op.port, `http://127.0.0.1:${PRIV}/`)).status, await connectVia(op.port, `127.0.0.1:${PRIV}`), (await viaProxy(op.port, `http://loop.test:${PRIV}/`)).status];
  ok(o.every(x => x === 403) && privHits === before, `the owner’s proxy: this machine refused, as written and by a name (${o.join(',')})`);
  op.close();
}

// ---- Through a real Chrome, started as the trial starts a friend's ---------------------------------------------------
const { findChrome, startChrome } = await import('./headless-chrome.mjs');
const chromePath = findChrome();
if (!chromePath) console.log('skip a real Chrome through the proxy: no Chrome on this machine');
else {
  const udp = dgram.createSocket('udp4'); let udpGot = 0;
  udp.on('message', () => { udpGot++; });
  await new Promise(r => udp.bind(0, '127.0.0.1', r));
  const UDP = udp.address().port;
  const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : [];
  // The page's own tries: WebRTC asking a STUN server here, and WebTransport (QUIC) to here. Each sends UDP if it may.
  const leakJs = `(async () => {
    try { const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${UDP}' }, { urls: 'stun:192.168.1.1:${UDP}' }] }); pc.createDataChannel('x');
      await pc.setLocalDescription(await pc.createOffer()); await new Promise(r => setTimeout(r, 2500)); pc.close(); } catch {}
    try { const t = new WebTransport('https://127.0.0.1:${UDP}/'); t.ready.catch(() => {}); t.closed.catch(() => {}); await new Promise(r => setTimeout(r, 1500)); } catch {}
    return true; })()`;
  const nested = (dotted) => { const o = {}; for (const [k, v] of Object.entries(dotted || {})) { let at = o; const ks = k.split('.'); ks.slice(0, -1).forEach(x => { at = at[x] = at[x] || {}; }); at[ks[ks.length - 1]] = v; } return o; };
  async function chromeRun(flags, prefs) {
    const b = await startChrome(chromePath, [...flags, ...sandbox], prefs ? nested(prefs) : null);
    try {
      const { targetId } = await b.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await b.send('Target.attachToTarget', { targetId, flatten: true });
      const s = (m, p) => b.send(m, p, sessionId);
      await s('Page.enable'); await s('Runtime.enable');
      const ev = async (expr) => (await s('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
      const go = async (url) => { await s('Page.navigate', { url }).catch(() => {}); await wait(1200); return String(await ev('location.href + " " + (document.body ? document.body.innerText.slice(0, 40) : "")')); };
      return { go, ev, done: () => b.cleanup() };
    } catch (err) { await b.cleanup(); throw err; }
  }
  const fp = await devproxy.start({ lan: false, lookup });
  const set = devbrowse.chromeFor(true, fp.port); // (exactly as the trial starts a friend's)
  const c = await chromeRun(set.args, set.prefs);
  const before = privHits;
  const seen = {
    pub: await c.go(`http://127.0.0.1:${PUB}/ok`),
    v192: await c.go('http://192.168.1.1/'), v10: await c.go('http://10.0.0.1/'), loop: await c.go(`http://127.0.0.1:${PRIV}/`),
    name: await c.go(`http://loop.test:${PRIV}/`), redirHome: await c.go(`http://127.0.0.1:${PUB}/redir-home`), redirHere: await c.go(`http://127.0.0.1:${PUB}/redir-here`),
  };
  await c.go(`http://127.0.0.1:${PUB}/ok`);
  const hitsBefore = privHits, refusedBefore = fp.refused();
  const fromPage = await c.ev(`(async () => { const out = []; for (const u of ['http://127.0.0.1:${PRIV}/x', 'http://192.168.1.1/']) { try { await fetch(u, { mode: 'no-cors' }); out.push('reached'); } catch { out.push('refused'); } }
    out.push(await new Promise(r => { try { const w = new WebSocket('ws://127.0.0.1:${PRIV}/'); w.onopen = () => r('reached'); w.onerror = () => r('refused'); } catch { r('refused'); } })); return out.join(','); })()`);
  ok(seen.pub.includes('ok'), `Chrome as a friend’s trial starts it: a site on the internet opens (${seen.pub.slice(0, 60)})`);
  const blocked = (v) => !v.includes('home machine was reached') && !/\bok\b$/.test(v.trim());
  ok(blocked(seen.v192) && blocked(seen.v10) && blocked(seen.loop) && blocked(seen.name) && blocked(seen.redirHome) && blocked(seen.redirHere), `…192.168.1.1, 10.0.0.1, 127.0.0.1, a name for this machine, and redirects to them: none opened (${Object.values(seen).slice(1).map(v => v.split(' ')[0].slice(0, 28)).join(' | ')})`);
  await wait(300);
  ok(privHits === hitsBefore && fp.refused() - refusedBefore >= 3, `…a page’s own fetch and WebSocket to them stopped at the proxy (${fp.refused() - refusedBefore} refused, the home machine reached ${privHits - hitsBefore} times)`);
  ok(privHits === before, `…and the stand-in home machine was never reached (${privHits - before})`);
  udpGot = 0;
  await c.ev(leakJs);
  await wait(500);
  const friendUdp = udpGot;
  await c.done();
  const plain = await chromeRun([]);
  await plain.go(`http://127.0.0.1:${PUB}/ok`);
  udpGot = 0;
  await plain.ev(leakJs);
  await wait(500);
  const plainUdp = udpGot;
  await plain.done();
  ok(plainUdp > 0, `(a Chrome without the trial’s flags does send UDP from a page: ${plainUdp} packets, so a leak would be seen)`);
  ok(friendUdp === 0, `…a friend’s trial Chrome sends none: WebRTC and WebTransport from a page reach no UDP address (${friendUdp} packets)`);
  fp.close(); udp.close();
}

// ---- The packetizer -------------------------------------------------------------------------------------------------
{
  const big = Buffer.alloc(5000, 7); big[0] = 0x65; // (an IDR slice)
  const au = Buffer.concat([Buffer.from([0, 0, 0, 1, 0x09, 0xf0]), Buffer.from([0, 0, 0, 1, 0x67, 1, 2, 3]), Buffer.from([0, 0, 1, 0x68, 4, 5]), Buffer.from([0, 0, 0, 1]), big]);
  const p = media.payloadsOf(au, 1200);
  const fu = p.filter(x => (x.payload[0] & 0x1f) === 28);
  const joined = Buffer.concat([Buffer.from([(fu[0].payload[0] & 0xe0) | (fu[0].payload[1] & 0x1f)]), ...fu.map(x => x.payload.subarray(2))]);
  ok(p.length === 2 + fu.length && (p[0].payload[0] & 0x1f) === 7 && (p[1].payload[0] & 0x1f) === 8, 'H.264 into RTP: the delimiter left out, SPS and PPS whole');
  ok(fu.length === 5 && fu[0].payload[1] & 0x80 && fu[fu.length - 1].payload[1] & 0x40 && joined.equals(big) && p.every(x => x.payload.length <= 1200), `…a slice bigger than a packet in FU-A pieces that join back into it (${fu.length})`);
  ok(p.filter(x => x.last).length === 1 && p[p.length - 1].last, '…the frame’s last packet marked, and only it');
  const sdp = 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=ice-ufrag:x\r\na=ice-pwd:y\r\na=candidate:1 1 udp 1 172.17.0.2 8771 typ host\r\na=end-of-candidates\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=ice-pwd:y\r\na=candidate:2 1 udp 1 10.0.0.2 8771 typ host\r\n';
  const out = media.withCandidates(sdp, ['203.0.113.7'], 8771);
  ok(!/172\.17|10\.0\.0\.2/.test(out) && (out.match(/a=candidate:1 1 udp \d+ 203\.0\.113\.7 8771 typ host/g) || []).length === 2, 'the offer: the server’s own addresses replaced by the one it is reached at, on the one UDP port');
}

ok(browser.count() === 0, 'no browser was started by any of this');
priv.close(); pub.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\ndev mode’s trial browser: all passed');
process.exit(failed ? 1 : 0);
