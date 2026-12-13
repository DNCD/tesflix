// Who a request really comes from. Headers like X-Forwarded-For and
// CF-Connecting-IP are only believed when the connection itself comes from a
// proxy we trust; otherwise anyone could claim any address (and walk past the
// wrong-code limits, or pass for "the home network" on a new server).
//
// TRUSTED_PROXIES: comma-separated addresses or ranges of your reverse proxy.
// Default: this machine and private networks (a proxy on the same box or LAN).
import proxyaddr from 'proxy-addr';

const DEFAULT = 'loopback, linklocal, uniquelocal';
const list = (process.env.TRUSTED_PROXIES || DEFAULT).split(',').map(s => s.trim()).filter(Boolean);
export const trustProxy = proxyaddr.compile(list);

// Cloudflare's published ranges (cloudflare.com/ips). CF-Connecting-IP counts only from these.
const cloudflare = proxyaddr.compile([
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
  '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
]);

/** The visitor's address. req.ip already skips trusted proxies (app.set('trust proxy', trustProxy)). */
export function ipOf(req) {
  const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
  const cf = req.headers['cf-connecting-ip'];
  if (cf && typeof cf === 'string') { try { if (cloudflare(ip, 0)) return cf.trim().slice(0, 64); } catch {} }
  return ip;
}

// The network an address is on: the address itself, or for IPv6 its /64 (each device in a
// vehicle may have its own address in it). Two screens of one vehicle are on one network.
export const networkOf = (ip) => {
  ip = String(ip || '').replace(/^::ffff:/, '');
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const all = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return all.slice(0, 4).map(x => parseInt(x || '0', 16)).join(':'); // (the /64)
};
