// The only way out for the trial's Chrome (lib/devbrowse.js). That Chrome is started with --proxy-server pointing here
// (and --proxy-bypass-list=<-loopback>, so even this machine's own addresses come here), so every page, every redirect,
// every WebSocket and every request Chrome makes for itself is asked of this proxy, which decides where it may go.
//
// A friend's Chrome may reach the internet only: what lib/netguard.js decides for every other address a friend gives.
// The address as written is checked (a home-network number or name is refused before anything is looked up), and a
// name is looked up at the moment of connecting, and refused if it stands for a home-network number; the connection is
// then made to the very number that was checked, so a name that answers differently a second time gains nothing.
// Redirects need nothing more: Chrome asks this proxy again for each address it is sent on to.
// The owner's may reach the home network (it is theirs), but never this machine itself (127.0.0.1, ::1, localhost):
// every person's hidden Chromes listen there, and so does the server's own relay.
// Chrome's other ways out are closed where it starts (lib/devbrowse.js): QUIC is off, so nothing goes past here as
// UDP, and a friend's WebRTC may not use UDP at all (it would go straight to an address, round this proxy).
//
// Nothing about where Chrome went is kept or logged: only how many times it was refused.
import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns';
import { isLocalHost, publicLookup, testAllowed, LOCAL } from './netguard.js';

const local = () => Object.assign(new Error('That address is on a home network.'), { code: LOCAL });
/** This machine itself, as written: the loopback numbers, "localhost", and the unspecified address (0.0.0.0 reaches this machine on Linux). */
export function isThisMachine(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost')) return true;
  if (net.isIPv4(h)) return /^(127|0)\./.test(h);
  if (net.isIPv6(h)) return h === '::1' || h === '::' || /^::ffff:(127|0)\./.test(h) || /^(0:){7}(0|1)$/.test(h) || /^0{0,4}:0{0,4}:0{0,4}:0{0,4}:0{0,4}:ffff:7f/i.test(h);
  return false;
}

/**
 * Where this person's Chrome may go. `lan`: the owner's (the home network allowed, this machine not).
 * `lookup`: the system's lookup, or a stand-in for the tests. Answers {hostOk(host, port), lookup}.
 */
export function rules({ lan = false, lookup = dns.lookup } = {}) {
  const ownerLookup = (hostname, options, cb) => {
    if (typeof options === 'function') { cb = options; options = {}; }
    lookup(hostname, { ...options, all: true }, (err, list) => {
      if (err) return cb(err);
      if (!list.length || list.some(a => isThisMachine(a.address))) return cb(local());
      if (options.all) cb(null, list); else cb(null, list[0].address, list[0].family);
    });
  };
  const friendLookup = (hostname, options, cb) => publicLookup(hostname, options, cb, lookup);
  return {
    hostOk: (host, port) => (testAllowed(host, port) ? true : lan ? !isThisMachine(host) : !isLocalHost(host) && !isThisMachine(host)),
    lookup: (host, port) => (testAllowed(host, port) ? lookup : lan ? ownerLookup : friendLookup),
  };
}

// Headers that describe the hop to this proxy, not the request: never passed on.
const HOP = new Set(['proxy-connection', 'proxy-authorization', 'proxy-authenticate', 'connection', 'keep-alive', 'te', 'trailer', 'upgrade', 'transfer-encoding']);
const REFUSED_PAGE = '<!doctype html><meta charset="utf-8"><title>Not allowed</title><p style="font:18px sans-serif;margin:40px">That address is on a home network. This browser can only open addresses on the internet.</p>';
const hostPort = (s, dflt) => { try { const u = new URL(`http://${s}`); return { host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || dflt }; } catch { return null; } };

/**
 * A proxy for one person's trial Chrome, on this machine only, on a port of its own. Answers {port, refused(), close()}.
 * opts: as rules() takes them.
 */
export async function start(opts = {}) {
  const r = rules(opts);
  let refused = 0;
  const conns = new Set();
  const server = http.createServer((req, res) => {
    // A plain http:// address comes whole ("GET http://host/path"); https and WebSockets come as CONNECT, below.
    let u = null; try { u = new URL(req.url); } catch {}
    if (!u || u.protocol !== 'http:') { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('A proxy for web addresses only.'); }
    const host = u.hostname.replace(/^\[|\]$/g, ''), port = Number(u.port) || 80;
    if (!r.hostOk(host, port)) { refused++; res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(REFUSED_PAGE); }
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k.toLowerCase())) headers[k] = v;
    const up = http.request({ host, port, method: req.method, path: `${u.pathname}${u.search}`, headers, lookup: r.lookup(host, port), setHost: false }, (ures) => {
      const out = {};
      for (const [k, v] of Object.entries(ures.headers)) if (!HOP.has(k.toLowerCase())) out[k] = v;
      res.writeHead(ures.statusCode || 502, out);
      ures.pipe(res);
    });
    up.on('error', (err) => {
      if (err.code === LOCAL) refused++;
      if (!res.headersSent) { res.writeHead(err.code === LOCAL ? 403 : 502, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(err.code === LOCAL ? REFUSED_PAGE : ''); } else res.destroy();
    });
    req.pipe(up);
  });
  server.on('connect', (req, socket, head) => {
    conns.add(socket); socket.on('close', () => conns.delete(socket));
    socket.on('error', () => {});
    const t = hostPort(req.url, 443);
    if (!t || !r.hostOk(t.host, t.port)) { refused++; socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const up = net.connect({ host: t.host, port: t.port, lookup: r.lookup(t.host, t.port) });
    conns.add(up); up.on('close', () => conns.delete(up));
    let joined = false;
    up.once('connect', () => {
      joined = true;
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on('error', (err) => {
      if (err.code === LOCAL) refused++;
      if (joined) socket.destroy();
      else socket.end(`HTTP/1.1 ${err.code === LOCAL ? '403 Forbidden' : '502 Bad Gateway'}\r\n\r\n`);
    });
    socket.on('close', () => up.destroy());
  });
  server.on('connection', (s) => { conns.add(s); s.on('close', () => conns.delete(s)); });
  server.on('clientError', (err, s) => { try { s.destroy(); } catch {} });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  return {
    port: server.address().port,
    refused: () => refused,
    close: () => { server.close(); for (const c of conns) { try { c.destroy(); } catch {} } conns.clear(); },
  };
}
