// TesFlix as a Moonlight client of Sunshine (the GameStream protocol): pairing,
// asking a PC what it can launch, and starting or quitting a game. The stream
// itself (RTSP, video, audio, input) is tc-moonlight's job (pc-stream/).
//
// Pairing (Sunshine src/nvhttp.cpp): the client sends its certificate and a
// salt; once someone approves the PIN in Sunshine, both sides prove they know
// it with AES-128-ECB(SHA-256(salt + PIN)) challenges and RSA signatures, and
// Sunshine stores our certificate. After that every call goes over HTTPS on
// 47984 with that certificate, and we pin Sunshine's.
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import * as config from '../config.js';
import { makeClientCert, certSignature, pemToDer } from './x509.js';

let HTTP_PORT = 47989;
let HTTPS_PORT = 47984;
/** Tests point us at a fake Sunshine on other ports. */
export function usePorts(h, s) { HTTP_PORT = h; HTTPS_PORT = s; }
const DEVICE = 'TesFlix';

// TesFlix's own Moonlight identity, made once and kept in the config.
export function identity() {
  const st = config.get();
  if (!st.moonlight || !st.moonlight.cert) {
    const { cert, key } = makeClientCert();
    st.moonlight = { cert, key, uniqueid: crypto.randomBytes(8).toString('hex').toUpperCase() };
    config.save();
  }
  return st.moonlight;
}

const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
function aes(key, data, decrypt) {
  const c = (decrypt ? crypto.createDecipheriv : crypto.createCipheriv)('aes-128-ecb', key, null);
  c.setAutoPadding(false);
  return Buffer.concat([c.update(data), c.final()]);
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => String(s).replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENT[e] ?? m));
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}>([^<]*)</${name}>`)); return m ? unxml(m[1]) : null; };
function checkRoot(xml) {
  const code = Number((xml.match(/<root[^>]*status_code="(\d+)"/) || [])[1] || 0);
  if (code !== 200) {
    const msg = unxml((xml.match(/status_message="([^"]*)"/) || [])[1] || `status ${code}`);
    throw Object.assign(new Error(msg), { status: code });
  }
  return xml;
}

const query = (extra) => new URLSearchParams({ uniqueid: identity().uniqueid, uuid: crypto.randomUUID().replace(/-/g, ''), ...extra }).toString();

function httpGet(host, path, timeout) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host, port: HTTP_PORT, path, timeout }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
      res.on('end', () => resolve(body));
    });
    req.on('timeout', () => req.destroy(new Error('The PC didn’t answer')));
    req.on('error', reject);
  });
}

// HTTPS with our client certificate, accepting only the certificate Sunshine
// gave us when we paired (it's self-signed, so normal checks don't apply).
function httpsGet(host, path, serverCert, timeout = 8000) {
  const id = identity();
  const want = pemToDer(serverCert);
  return new Promise((resolve, reject) => {
    const req = https.get({ host, port: HTTPS_PORT, path, cert: id.cert, key: id.key, rejectUnauthorized: false, timeout, agent: false }, (res) => {
      const peer = res.socket.getPeerCertificate();
      if (!peer || !peer.raw || !peer.raw.equals(want)) { req.destroy(); reject(new Error('The PC’s identity changed. Pair it again.')); return; }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 4e6) req.destroy(); });
      res.on('end', () => resolve(body));
    });
    req.on('timeout', () => req.destroy(new Error('The PC didn’t answer')));
    req.on('error', reject);
  });
}

/** Quick check that something answering like Sunshine is at host. */
export async function probe(host, timeout = 2500) {
  const xml = await httpGet(host, `/serverinfo?${query({})}`, timeout);
  checkRoot(xml);
  return { name: tag(xml, 'hostname'), version: tag(xml, 'appversion') };
}

/**
 * Pair with Sunshine at host using pin. Resolves with Sunshine's certificate
 * (PEM) once paired. The first call waits until the PIN is approved on the PC.
 */
export async function pair(host, pin, waitMs = 120000) {
  const id = identity();
  const step = async (extra, timeout = 10000) => {
    const xml = checkRoot(await httpGet(host, `/pair?${query({ devicename: DEVICE, updateState: '1', ...extra })}`, timeout));
    if (tag(xml, 'paired') !== '1') throw new Error('Pairing was refused');
    return xml;
  };
  const salt = crypto.randomBytes(16);
  const key = sha256(Buffer.concat([salt, Buffer.from(String(pin), 'utf8')])).subarray(0, 16);

  let xml = await step({ phrase: 'getservercert', salt: salt.toString('hex'), clientcert: Buffer.from(id.cert, 'utf8').toString('hex') }, waitMs);
  const serverCert = Buffer.from(tag(xml, 'plaincert') || '', 'hex').toString('utf8');
  if (!serverCert.includes('BEGIN CERTIFICATE')) throw new Error('The PC didn’t finish pairing. Try again.');

  const challenge = crypto.randomBytes(16);
  xml = await step({ clientchallenge: aes(key, challenge).toString('hex') });
  const reply = aes(key, Buffer.from(tag(xml, 'challengeresponse') || '', 'hex'), true);
  const serverHash = reply.subarray(0, 32);
  const serverChallenge = reply.subarray(32, 48);

  const clientSecret = crypto.randomBytes(16);
  const ourHash = sha256(Buffer.concat([serverChallenge, certSignature(id.cert), clientSecret]));
  xml = await step({ serverchallengeresp: aes(key, ourHash).toString('hex') });
  const secret = Buffer.from(tag(xml, 'pairingsecret') || '', 'hex');
  const serverSecret = secret.subarray(0, 16);
  const serverSig = secret.subarray(16);

  // Sunshine proves it knew the PIN, and that the certificate is really its own.
  const expect = sha256(Buffer.concat([challenge, certSignature(serverCert), serverSecret]));
  const pub = new crypto.X509Certificate(serverCert).publicKey;
  if (!crypto.timingSafeEqual(expect, serverHash) || !crypto.verify('sha256', serverSecret, pub, serverSig)) {
    throw new Error('That PIN didn’t work. Try again.');
  }

  const sig = crypto.sign('sha256', clientSecret, id.key);
  await step({ clientpairingsecret: Buffer.concat([clientSecret, sig]).toString('hex') });
  checkRoot(await httpsGet(host, `/pair?${query({ devicename: DEVICE, updateState: '1', phrase: 'pairchallenge' })}`, serverCert));
  return serverCert;
}

/** Name, whether we're paired, and what's running. */
export async function serverInfo(host, serverCert) {
  const xml = checkRoot(await httpsGet(host, `/serverinfo?${query({})}`, serverCert, 4000));
  return {
    name: tag(xml, 'hostname'),
    paired: tag(xml, 'PairStatus') === '1',
    busy: /BUSY/i.test(tag(xml, 'state') || ''),
    game: Number(tag(xml, 'currentgame') || 0),
    // What tc-moonlight needs to speak the right protocol version.
    appVersion: tag(xml, 'appversion') || '',
    gfeVersion: tag(xml, 'GfeVersion') || '',
    codecSupport: Number(tag(xml, 'ServerCodecModeSupport') || 0),
  };
}

/** What Sunshine can launch: [{id, name}]. */
export async function appList(host, serverCert) {
  const xml = checkRoot(await httpsGet(host, `/applist?${query({})}`, serverCert));
  return [...xml.matchAll(/<App>([\s\S]*?)<\/App>/g)].map(m => ({ id: Number(tag(m[1], 'ID')), name: tag(m[1], 'AppTitle') })).filter(a => a.id && a.name);
}

// ---- Starting and quitting a game ----
// As moonlight-qt does it (app/backend/nvhttp.cpp startApp/quitApp), checked
// against Sunshine's nvhttp.cpp launch/resume/cancel.

const STEREO_AUDIO_INFO = (0x3 << 16) | 2; // SURROUNDAUDIOINFO_FROM_AUDIO_CONFIGURATION(AUDIO_CONFIGURATION_STEREO)
export const SCM_HEVC = 0x100;

/**
 * The key and IV that encrypt input (and audio) for one stream. Sunshine only
 * gets the IV's first 4 bytes (rikeyid, big-endian) and fills the rest with
 * zeros, so we make the IV that way too. The top bit stays clear so rikeyid
 * is a plain positive number.
 */
export function newStreamKeys() {
  const key = crypto.randomBytes(16);
  const iv = Buffer.alloc(16);
  crypto.randomBytes(4).copy(iv);
  iv[0] &= 0x7f;
  return { key, iv };
}

/** The query for /launch and /resume (both take the same one). */
export function launchQuery({ appId, width, height, fps, key, iv, coreParams = '' }) {
  return new URLSearchParams({
    appid: String(appId),
    mode: `${width}x${height}x${fps}`,
    additionalStates: '1',
    sops: '1',
    rikey: key.toString('hex'),
    rikeyid: String(iv.readInt32BE(0)),
    localAudioPlayMode: '0',
    surroundAudioInfo: String(STEREO_AUDIO_INFO),
    remoteControllersBitmap: '1',
    gcmap: '1',
    gcpersist: '0',
  }).toString() + coreParams; // moonlight-common-c's own part (LiGetLaunchUrlQueryParameters, e.g. "&corever=1")
}

/** The RTSP address from a /launch or /resume answer (throws Sunshine's message if it refused). */
export function parseLaunch(xml) {
  checkRoot(xml);
  const url = tag(xml, 'sessionUrl0');
  if (!url || !/^rtsp(enc)?:\/\//.test(url)) {
    if (tag(xml, 'gamesession') === '0' || tag(xml, 'resume') === '0') throw new Error('The PC didn’t start the game');
    throw new Error('The PC sent no stream address. Update Sunshine on the PC.');
  }
  return url;
}

/** Quit whatever Sunshine is streaming or running. */
export async function cancel(host, serverCert) {
  checkRoot(await httpsGet(host, `/cancel?${query({})}`, serverCert, 15000));
}

/**
 * Start app appId for streaming at width x height x fps: picks up the running
 * game if it's that one, otherwise quits the running one first (one game at a
 * time on a PC). Resolves with what tc-moonlight needs.
 */
export async function startApp(host, serverCert, { appId, width, height, fps, coreParams }) {
  const info = await serverInfo(host, serverCert);
  let verb = 'launch';
  if (info.game && info.game === appId) verb = 'resume';
  else if (info.game) await cancel(host, serverCert);
  const { key, iv } = newStreamKeys();
  const q = launchQuery({ appId, width, height, fps, key, iv, coreParams });
  // Games can take a while to start (moonlight-qt waits up to 2 minutes).
  const xml = await httpsGet(host, `/${verb}?${query({})}&${q}`, serverCert, 120000);
  return { verb, rtspUrl: parseLaunch(xml), key, iv, appVersion: info.appVersion, gfeVersion: info.gfeVersion, codecSupport: info.codecSupport };
}
