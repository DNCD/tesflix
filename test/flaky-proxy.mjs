// A stand-in for the home proxy, for trying what the car and phones do while TesFlix restarts.
// Passes everything to TesFlix and answers 502 (as a proxy does) when TesFlix is down, or for
// /api/ after opening /__down (until /__up). /__down also cuts the videos being sent, as a
// dead spot on the road does; /__cut cuts them and leaves TesFlix reachable.
//   node test/flaky-proxy.mjs [port, default 8794] [TesFlix's port, default 8793]
import http from 'node:http';
const PORT = Number(process.argv[2] || 8794), TARGET = Number(process.argv[3] || 8793);
let down = false;
const streams = new Set();
const cut = () => { for (const r of streams) r.destroy(); streams.clear(); };
http.createServer((req, res) => {
  if (req.url === '/__down') { down = true; cut(); return res.end('down'); }
  if (req.url === '/__cut') { cut(); return res.end('cut'); }
  if (req.url === '/__up') { down = false; return res.end('up'); }
  if (down && req.url.startsWith('/api/')) { res.writeHead(502); return res.end('Bad Gateway'); }
  const up = http.request({ host: '127.0.0.1', port: TARGET, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('Bad Gateway'); });
  if (req.url.startsWith('/api/stream/')) { streams.add(res); res.on('close', () => streams.delete(res)); }
  res.on('close', () => up.destroy());
  req.pipe(up);
}).listen(PORT, '127.0.0.1', () => console.log(`stand-in proxy on http://127.0.0.1:${PORT} for :${TARGET}`));
