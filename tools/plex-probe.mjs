// Tries, against a Plex server a friend shares with the owner, each way TesFlix reads a title: its details,
// its subtitles, the file itself, and Plex's conversion (asked as on the home network and as from outside it).
// Prints what each answered (status, size, first bytes), never a token. Run inside the container (its name: `docker ps`):
//   docker exec <container> node /app/tools/plex-probe.mjs <item id> [source id]
// e.g. docker exec <container> node /app/tools/plex-probe.mjs 346683
import crypto from 'node:crypto';
import * as config from '../lib/config.js';
import * as who from '../lib/who.js';
import * as plex from '../lib/plex.js';
import * as sources from '../lib/sources.js';
import { guardedFetch } from '../lib/netguard.js';

const [id, wantSk] = process.argv.slice(2);
if (!/^\d+$/.test(id || '')) { console.log('Usage: node /app/tools/plex-probe.mjs <item id> [source id]'); process.exit(2); }
config.load();

const line = (what, r, extra = '') => console.log(`${String(r).padEnd(5)} ${what}${extra ? `  ${extra}` : ''}`);
const peek = (buf) => buf.subarray(0, 48).toString('latin1').replace(/[^\x20-\x7e]/g, '.');

await who.run(who.OWNER, async () => {
  try { await plex.resources(who.OWNER, true); } catch (err) { console.log(`Couldn’t ask plex.tv for this account’s servers: ${err.message}`); return; }
  const shared = sources.all().filter(s => s.shared);
  if (!shared.length) { console.log('No server is shared with this Plex account.'); return; }
  const s = shared.find(x => x.id === wantSk) || shared[0];
  console.log(`Server: ${s.name} (${s.id}${s.from ? `, shared by ${s.from}` : ''})`);
  await plex.onServer(s.machine, s.id, async () => {
    let srv;
    try { srv = await plex.getServer(); } catch (err) { console.log(`Couldn’t reach it: ${err.message}`); return; }
    const base = { Accept: 'application/json', 'X-Plex-Token': srv.token, 'X-Plex-Client-Identifier': config.get().clientId, 'X-Plex-Product': 'TesFlix', 'X-Plex-Version': '0.1.0', 'X-Plex-Platform': 'Chrome', 'X-Plex-Device-Name': 'TesFlix server', 'Accept-Encoding': 'identity' };
    const ask = async (what, path, { headers = {}, range, json = false, method = 'GET' } = {}) => {
      try {
        const r = await guardedFetch(srv.base + path, { method, headers: { ...base, ...headers, ...(range ? { Range: range } : {}) }, signal: AbortSignal.timeout(30000) });
        const buf = Buffer.from(await r.arrayBuffer());
        line(what, r.status, `${buf.length} bytes${r.headers.get('content-type') ? `, ${r.headers.get('content-type').split(';')[0]}` : ''}${json ? '' : `, starts "${peek(buf)}"`}`);
        return { status: r.status, buf, json: json && r.ok ? JSON.parse(buf.toString('utf8')) : null };
      } catch (err) { line(what, 'ERR', err.message); return { status: 0, buf: Buffer.alloc(0) }; }
    };

    console.log('\n-- The title');
    const meta = await ask('details', `/library/metadata/${id}`, { json: true });
    const m = ((meta.json || {}).MediaContainer || {}).Metadata?.[0];
    if (!m) return;
    const media = (m.Media || [])[0] || {}, part = (media.Part || [])[0] || {};
    console.log(`      "${m.title}": ${media.container}, ${media.videoCodec} ${media.height}p, ${part.size ? `${Math.round(part.size / 1e6)} MB` : ''}`);
    const subs = (part.Stream || []).filter(x => x.streamType === 3);
    console.log(`      subtitles: ${subs.map(x => `${x.id} ${x.codec}${x.key ? ' (a file of its own)' : ' (inside the film)'} ${x.languageCode || ''}`).join('; ') || 'none'}`);

    console.log('\n-- Subtitles');
    for (const st of subs.slice(0, 4)) {
      if (st.key) await ask(`subtitle ${st.id} as its file`, st.key);
      else await ask(`subtitle ${st.id} by its stream id`, `/library/streams/${st.id}`);
      await ask(`subtitle ${st.id} converted to WebVTT by Plex`, `/library/streams/${st.id}?format=vtt`);
    }

    console.log('\n-- The file');
    await ask('first 64 KB', part.key, { range: 'bytes=0-65535' });
    if (part.size) await ask('64 KB from the middle', part.key, { range: `bytes=${Math.floor(part.size / 2)}-${Math.floor(part.size / 2) + 65535}` });
    const t0 = Date.now();
    await ask('first 8 MB', part.key, { range: 'bytes=0-8388607' });
    console.log(`      (8 MB took ${((Date.now() - t0) / 1000).toFixed(1)} s)`);

    console.log('\n-- Plex converting it');
    const burnable = subs[0] || (part.Stream || []).find(x => x.streamType === 3);
    const ways = [['as on the home network', 'lan', false, null], ['as from outside', 'wan', false, null], ['as from outside, sign-in in the address', 'wan', true, null]];
    if (burnable) ways.push([`as from outside, subtitle ${burnable.id} burned in`, 'wan', false, burnable.id]);
    for (const [label, location, tokenInQuery, burn] of ways) {
      const session = crypto.randomUUID();
      const q = new URLSearchParams({ path: `/library/metadata/${id}`, mediaIndex: '0', partIndex: '0', protocol: 'hls', offset: '0', fastSeek: '1', directPlay: '0', directStream: '1', directStreamAudio: '0', videoQuality: '100', maxVideoBitrate: '6000', videoResolution: '1920x1080', subtitles: burn ? 'burn' : 'none', ...(burn ? { subtitleStreamID: String(burn) } : {}), audioBoost: '100', location, session, copyts: '0', hasMDE: '1', 'X-Plex-Session-Identifier': session, 'X-Plex-Client-Profile-Extra': 'add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac)' });
      const hq = tokenInQuery ? `&X-Plex-Token=${encodeURIComponent(srv.token)}&X-Plex-Client-Identifier=${encodeURIComponent(config.get().clientId)}` : '';
      console.log(`  ${label}:`);
      const d = await ask('  decision', `/video/:/transcode/universal/decision?${q}${hq}`, { json: true });
      const dm = (d.json || {}).MediaContainer || {};
      if (d.json) console.log(`        decision codes ${dm.generalDecisionCode}/${dm.transcodeDecisionCode}: ${dm.transcodeDecisionText || dm.generalDecisionText || ''}`);
      if (d.json) console.log(`        ${streamsSaid(d.json)}`);
      const start = await ask('  start.m3u8', `/video/:/transcode/universal/start.m3u8?${q}${hq}`);
      const next = start.buf.toString('utf8').split('\n').map(x => x.trim()).find(x => x && !x.startsWith('#'));
      if (start.status === 200 && next) {
        const idx = await ask('  its list', `/video/:/transcode/universal/${next.split('?')[0]}${next.includes('?') ? `?${next.split('?')[1]}` : ''}`);
        const seg = idx.buf.toString('utf8').split('\n').map(x => x.trim()).find(x => x && !x.startsWith('#'));
        if (idx.status === 200 && seg) {
          const dir = next.split('?')[0].replace(/[^/]+$/, '');
          for (let tries = 0; tries < 3; tries++) {
            const g = await ask(`  first piece (try ${tries + 1})`, `/video/:/transcode/universal/${dir}${seg}`);
            if (g.status === 200) { console.log(`        ${g.buf[0] === 0x47 ? 'a proper MPEG-TS piece' : 'NOT an MPEG-TS piece'}`); break; }
            await new Promise(r => setTimeout(r, 2000));
          }
        }
      }
      await ask('  stop', `/video/:/transcode/universal/stop?session=${session}`);
    }

    if (burnable) {
      console.log(`\n-- Subtitle ${burnable.id} drawn in, picked on the file first (as Plex's apps do)`);
      const was = (part.Stream || []).find(x => x.streamType === 3 && x.selected);
      await ask(`pick subtitle ${burnable.id} on the file`, `/library/parts/${part.id}?subtitleStreamID=${burnable.id}&allParts=1`, { method: 'PUT' });
      for (const directStream of ['1', '0']) {
        const session = crypto.randomUUID();
        const q = new URLSearchParams({ path: `/library/metadata/${id}`, mediaIndex: '0', partIndex: '0', protocol: 'hls', offset: '0', fastSeek: '1', directPlay: '0', directStream, directStreamAudio: '0', videoQuality: '100', maxVideoBitrate: '6000', videoResolution: '1920x1080', subtitles: 'burn', subtitleStreamID: String(burnable.id), audioBoost: '100', location: 'wan', session, copyts: '0', hasMDE: '1', 'X-Plex-Session-Identifier': session, 'X-Plex-Client-Profile-Extra': 'add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac)' });
        const d = await ask(`decision, picture ${directStream === '1' ? 'kept when it can be' : 'always converted'}`, `/video/:/transcode/universal/decision?${q}`, { json: true });
        if (d.json) console.log(`        ${streamsSaid(d.json)}`);
      }
      await ask(`put the file's subtitle back (${was ? was.id : 'none'})`, `/library/parts/${part.id}?subtitleStreamID=${was ? was.id : 0}&allParts=1`, { method: 'PUT' });
    }
  });
});
// What Plex says it will do with the picture, the sound and each subtitle (copy, transcode, burn), from its decision.
function streamsSaid(j) {
  const p = ((((j.MediaContainer || {}).Metadata || [])[0] || {}).Media || [])[0];
  const streams = (((p || {}).Part || [])[0] || {}).Stream || [];
  const kind = { 1: 'picture', 2: 'sound', 3: 'subtitle' };
  return streams.length ? streams.map(x => `${kind[x.streamType] || x.streamType}${x.streamType === 3 ? ` ${x.id}` : ''}: ${x.decision || '?'}${x.burn ? ' (burn)' : ''}`).join(', ') : 'it names no streams';
}
process.exit(0);
