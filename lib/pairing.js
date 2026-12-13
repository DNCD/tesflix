// Phone pairing for adding sources. The signed-in car asks for a short code
// and shows it with a QR code; the phone opens /connect, and that code is
// what lets it add one source (no access code needed on the phone, and no
// passwords typed on the car). Codes last 10 minutes and work once.
import crypto from 'node:crypto';
import net from 'node:net';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const TTL = 10 * 60 * 1000;
const MAX_LIFE = 30 * 60 * 1000;
const codes = new Map(); // code -> {created, state, message, sourceId, data}

export function newCode() {
  const b = crypto.randomBytes(8);
  let s = '';
  for (const x of b) s += ALPHABET[x % ALPHABET.length];
  return s;
}

export const clean = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const pretty = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;

function sweep() {
  const now = Date.now();
  for (const [k, v] of codes) if (now - v.created > TTL) codes.delete(k);
}

export function create() {
  sweep();
  let code;
  do code = newCode(); while (codes.has(code));
  codes.set(code, { created: Date.now(), state: 'waiting', message: '', data: {} });
  return { code, pretty: pretty(code), expiresIn: TTL / 1000 };
}

export function get(code) {
  sweep();
  return codes.get(clean(code)) || null;
}

export function set(code, patch) {
  const p = get(code);
  if (!p) return p;
  // (A sign-in on a phone keeps its code alive while it goes on, but not past half an hour from when the code was made.)
  if (patch && patch.created !== undefined) { p.first = p.first || p.created; if (Date.now() - p.first > MAX_LIFE) patch = { ...patch, created: p.created }; }
  Object.assign(p, patch);
  return p;
}

// Wrong codes are limited two ways, so the 40-bit space can't be walked:
//   per network: 10 in 10 minutes (an IPv6 /64 counts as one: a home, or one attacker)
//   overall:     a budget of 30 that refills one every 2 seconds. Someone guessing from
//                many addresses gets one guess every 2 seconds in total; while the budget
//                is empty every code is refused unlooked-at, for a second or two.
const misses = new Map();
const BUDGET = 30, REFILL_MS = 2000;
let budget = BUDGET, budgetAt = Date.now();

export function networkOf(ip) {
  ip = String(ip || '').replace(/^::ffff:/i, '');
  if (!net.isIPv6(ip)) return ip;
  const [head, tail = ''] = ip.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return full.slice(0, 4).map(x => (parseInt(x, 16) || 0).toString(16)).join(':') + '::/64';
}
function refill() {
  const n = Math.floor((Date.now() - budgetAt) / REFILL_MS);
  if (n > 0) { budget = Math.min(BUDGET, budget + n); budgetAt += n * REFILL_MS; }
}
export function tooManyMisses(ip) {
  refill();
  if (budget <= 0) return true;
  const m = misses.get(networkOf(ip));
  return !!m && m.n >= 10 && Date.now() - m.at < 10 * 60 * 1000;
}
export function miss(ip) {
  refill();
  if (budget === BUDGET) budgetAt = Date.now();
  if (budget > 0 && --budget === 0) { console.error('Sign-in: a lot of wrong codes from many addresses; codes are slowed down for now'); try { onLimit('everyone'); } catch {} }
  const key = networkOf(ip), m = misses.get(key);
  if (!m || Date.now() - m.at > 10 * 60 * 1000) misses.set(key, { n: 1, at: Date.now() });
  else if (++m.n === 10) { try { onLimit('network'); } catch {} }
  if (misses.size > 5000) for (const [k, v] of misses) if (Date.now() - v.at > 10 * 60 * 1000) misses.delete(k);
}
// Wrong codes hit a limit (the server tells the owner, see lib/notify.js).
let onLimit = () => {};
export const setOnLimit = (fn) => { onLimit = fn; };
export function resetMisses() { misses.clear(); budget = BUDGET; budgetAt = Date.now(); } // tests
