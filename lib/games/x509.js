// Just enough X.509 for Moonlight pairing: make a self-signed RSA client
// certificate, and read the raw signature out of a certificate (pairing hashes
// it). Node can sign and verify but has no certificate builder, so this
// writes the DER by hand.
import crypto from 'node:crypto';

// ---- DER writing ----
function len(n) {
  if (n < 0x80) return Buffer.from([n]);
  const b = [];
  while (n > 0) { b.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | b.length, ...b]);
}
const tlv = (tag, body) => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const seq = (...items) => tlv(0x30, Buffer.concat(items));
const set = (...items) => tlv(0x31, Buffer.concat(items));
// (A whole number is written in as few bytes as hold it: a leading zero that isn't needed, as a
// random serial number has one time in 256, is "illegal padding" to a strict reader.)
const int = (buf) => {
  while (buf.length > 1 && buf[0] === 0 && !(buf[1] & 0x80)) buf = buf.subarray(1);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0]), buf]);
  return tlv(0x02, buf);
};
const nul = () => Buffer.from([0x05, 0x00]);
const bits = (buf) => tlv(0x03, Buffer.concat([Buffer.from([0]), buf]));
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
const explicit = (n, body) => tlv(0xa0 + n, body);
function oid(dotted) {
  const p = dotted.split('.').map(Number);
  const out = [40 * p[0] + p[1]];
  for (const v of p.slice(2)) {
    const b = [v & 0x7f];
    let x = v >> 7;
    while (x > 0) { b.unshift(0x80 | (x & 0x7f)); x >>= 7; }
    out.push(...b);
  }
  return tlv(0x06, Buffer.from(out));
}
function time(d) { // UTCTime before 2050, GeneralizedTime after (RFC 5280)
  const iso = d.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z';
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(iso.slice(2))) : tlv(0x18, Buffer.from(iso));
}

const SHA256_RSA = '1.2.840.113549.1.1.11';
const CN = '2.5.4.3';

/** A new 2048-bit RSA key and a 20-year self-signed certificate, both PEM. */
export function makeClientCert(commonName = 'NVIDIA GameStream Client') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const name = seq(set(seq(oid(CN), utf8(commonName))));
  const now = new Date();
  const until = new Date(now.getTime() + 20 * 365 * 864e5);
  const serial = crypto.randomBytes(8);
  serial[0] &= 0x7f;
  const alg = seq(oid(SHA256_RSA), nul());
  const tbs = seq(
    explicit(0, int(Buffer.from([2]))), // v3
    int(serial),
    alg,
    name,
    seq(time(new Date(now.getTime() - 864e5)), time(until)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const sig = crypto.sign('sha256', tbs, privateKey);
  const der = seq(tbs, alg, bits(sig));
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}

// ---- DER reading ----
function readTlv(buf, pos) {
  const tag = buf[pos];
  let n = buf[pos + 1], off = pos + 2;
  if (n & 0x80) {
    const k = n & 0x7f;
    n = 0;
    for (let i = 0; i < k; i++) n = (n * 256) + buf[off + i];
    off += k;
  }
  return { tag, start: off, end: off + n };
}

export const pemToDer = (pem) => Buffer.from(String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');

/** The certificate's signature bytes (the BIT STRING after the algorithm). */
export function certSignature(pem) {
  const der = pemToDer(pem);
  const outer = readTlv(der, 0);
  const tbs = readTlv(der, outer.start);
  const alg = readTlv(der, tbs.end);
  const sig = readTlv(der, alg.end);
  if (sig.tag !== 0x03) throw new Error('Not a certificate');
  return der.subarray(sig.start + 1, sig.end); // skip the "unused bits" byte
}
