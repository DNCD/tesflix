// The guard relay with a real upstream on this machine: headers a source asks for reach it (and its pieces),
// a list is rewritten to come back through the relay, and a home-network address is refused.
// Usage: node test/relay-live-check.mjs   (starts and stops its own two small servers)
import express from 'express';
import zlib from 'node:zlib';

const UP = 32611, RELAY = 32612;
process.env.NETGUARD_TEST_ALLOW = `127.0.0.1:${UP}`; // the upstream stands for the internet; the rest of this machine for the home network
const guard = await import('../lib/guardrelay.js');
let failed = 0;
const ok = (c, what) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${what}`); if (!c) failed++; };

const up = express();
up.get('/echo.ts', (req, res) => res.json({ referer: req.get('referer') || '', host: req.get('host'), range: req.get('range') || '', agent: req.get('user-agent') }));
up.get('/live/list.m3u8', (req, res) => res.type('application/vnd.apple.mpegurl').send('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n../echo.ts\n'));
up.get('/plain', (req, res) => res.type('text/plain').send('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\necho.ts\n')); // a list that doesn't say it is one
// A list handed over three bytes first, then the rest (so its first piece alone doesn't say what it is).
up.get('/slow', async (req, res) => { res.type('application/octet-stream'); res.write('#EX'); await new Promise(r => setTimeout(r, 300)); res.end('TM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nhttp://127.0.0.1:9/cam.ts\n'); });
// A manifest in XML (DASH): it names further addresses ffmpeg would fetch for itself.
up.get('/dash', (req, res) => res.type('application/dash+xml').send('<?xml version="1.0"?><MPD><BaseURL>http://127.0.0.1:9/</BaseURL></MPD>'));
up.get('/concat', (req, res) => res.type('text/plain').send('ffconcat version 1.0\nfile http://127.0.0.1:9/a.ts\n'));
up.get('/away',(req, res) => res.redirect(302, `http://127.0.0.1:${RELAY}/_guard/none`)); // sends us on to a home address
// A file served compressed to whoever asks for that (as Plex does), in ranges: 4096 bytes, each its index's low byte.
const FILE = Buffer.from(Array.from({ length: 4096 }, (_, i) => i & 255));
up.get('/file.mkv', (req, res) => {
  if (/gzip/.test(req.get('accept-encoding') || '')) return res.set('Content-Encoding', 'gzip').type('video/x-matroska').send(zlib.gzipSync(FILE)); // (what a range of it would be compressed: nonsense)
  const m = /bytes=(\d+)-(\d*)/.exec(req.get('range') || '');
  if (!m) return res.type('video/x-matroska').send(FILE);
  const a = Number(m[1]), b = m[2] ? Number(m[2]) : FILE.length - 1;
  res.status(206).set({ 'Content-Range': `bytes ${a}-${b}/${FILE.length}`, 'Accept-Ranges': 'bytes' }).type('video/x-matroska').send(FILE.subarray(a, b + 1));
});
const relay = express();
relay.get('/_guard/:token', guard.handle);
guard.setPort(RELAY);
const s1 = up.listen(UP, '127.0.0.1'), s2 = relay.listen(RELAY, '127.0.0.1');
await new Promise(r => setTimeout(r, 300));

const base = `http://127.0.0.1:${UP}`;
const headers = 'Referer: https://site.test/\r\nHost: router.lan\r\nRange: bytes=0-1\r\n';
let r = await fetch(guard.wrap(`${base}/echo.ts`, headers), { headers: { Range: 'bytes=5-9' } });
let j = await r.json();
ok(r.status === 200 && j.referer === 'https://site.test/', 'a header the source asks for reaches the upstream');
ok(j.host === `127.0.0.1:${UP}` && j.range === 'bytes=5-9', '…but not one that would rename the connection, and the range is the player’s own');
r = await fetch(guard.wrap(`${base}/live/list.m3u8`, headers));
const list = await r.text();
const piece = list.split('\n').find(l => l.startsWith('http'));
ok(r.status === 200 && !!piece && piece.startsWith(`http://127.0.0.1:${RELAY}/_guard/`) && piece.endsWith('.ts') && !list.includes(String(UP)), 'a list comes back with its piece pointing at the relay');
j = await (await fetch(piece)).json();
ok(j.referer === 'https://site.test/', '…and the piece is fetched with the same headers');
r = await fetch(guard.wrap(`${base}/plain`));
ok((await r.text()).includes(`/_guard/`), 'a list that doesn’t call itself one is still rewritten');
r = await fetch(guard.wrap(`${base}/slow`));
const slow = await r.text();
ok(r.status === 200 && slow.includes('/_guard/none') && !slow.includes(':9/'), 'a list that arrives three bytes first is still read as a list, and its home address goes nowhere');
ok((await fetch(guard.wrap(`${base}/dash`))).status === 502 && (await fetch(guard.wrap(`${base}/concat`))).status === 502, 'a manifest in XML, or ffmpeg’s own list of files, is refused: neither is a stream');
r = await fetch(guard.wrap('http://127.0.0.1:9/cam.ts'));
ok(r.status === 403, 'a home-network address is refused');
r = await fetch(guard.wrap(`${base}/away`));
ok(r.status === 403, '…and so is one the upstream sends us on to');
r = await fetch(`http://127.0.0.1:${RELAY}/_guard/${'x'.repeat(28)}`);
ok(r.status === 404, 'a token nobody was given opens nothing');
r = await fetch(guard.wrap(`${base}/file.mkv`, 'X-Plex-Token: t\r\n'), { headers: { Range: 'bytes=1000-1099' } });
const got = Buffer.from(await r.arrayBuffer());
ok(r.status === 206 && r.headers.get('content-range') === 'bytes 1000-1099/4096' && got.length === 100 && got[0] === (1000 & 255) && !r.headers.get('content-encoding'), 'a range of a file comes as those bytes, from a server that would compress it if asked');

s1.close(); s2.close();
console.log(failed ? `${failed} failed` : 'relay: all good');
process.exit(failed ? 1 : 0);
