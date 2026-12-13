// A game's picture, made smaller for a vehicle whose connection can't carry it as it
// comes (lib/games/relay.js decides when). One ffmpeg, kept running: access units in
// (Annex B, H.264 or HEVC), H.264 access units out, each as soon as it is encoded.
//
// Built for delay, not for looks:
//  - in:  every access unit is followed by an access unit delimiter, so ffmpeg's parser
//         knows the picture is whole without waiting for the next one;
//  - out: FLV, because each of its tags says how long it is: a picture is passed on the
//         moment it is written (a raw H.264 stream only shows where a picture ends when
//         the next begins);
//  - a keyframe in is a keyframe out (`-force_key_frames source`), so "send a keyframe"
//         still means asking the console or PC for one.
import { spawn } from 'node:child_process';
import { settings } from '../config.js';

const AUD = { h264: Buffer.from([0, 0, 0, 1, 0x09, 0xf0]), h265: Buffer.from([0, 0, 0, 1, 0x46, 0x01, 0x50]) };
const START = Buffer.from([0, 0, 0, 1]);

/** The encoder's own arguments for a picture of `kbps`, tuned for delay. */
export function encoderArgs(encoder, kbps, vf) {
  const rate = ['-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${Math.round(kbps / 2)}k`, '-g', '600', '-bf', '0'];
  if (encoder === 'h264_qsv') return ['-vf', `${vf},format=nv12`, '-c:v', 'h264_qsv', '-preset', 'veryfast', '-async_depth', '1', '-look_ahead', '0', '-low_delay_brc', '1', '-forced_idr', '1', '-profile:v', 'high', ...rate];
  if (encoder === 'h264_vaapi') return ['-vf', `${vf},format=nv12,hwupload`, '-c:v', 'h264_vaapi', '-rc_mode', 'CBR', '-async_depth', '1', '-profile:v', 'high', ...rate];
  if (encoder === 'h264_nvenc') return ['-vf', `${vf},format=yuv420p`, '-c:v', 'h264_nvenc', '-preset', 'p3', '-tune', 'ull', '-delay', '0', '-zerolatency', '1', '-rc', 'cbr', '-forced-idr', '1', '-profile:v', 'high', ...rate];
  return ['-vf', `${vf},format=yuv420p`, '-c:v', 'libx264', '-preset', 'superfast', '-tune', 'zerolatency', '-forced-idr', '1', '-profile:v', 'high', ...rate];
}

/** ffmpeg's whole argument list: `from` {codec: 'h264'|'h265', height, fps}, `to` {height, fps, kbps}. */
export function transcodeArgs(encoder, from, to) {
  const vf = [];
  // Half the pictures, keeping every keyframe (the vehicle's decoder starts at one).
  const half = !!(to.fps && from.fps && to.fps <= from.fps / 2);
  if (half) vf.push("select='key+not(mod(n\\,2))'");
  if (to.height && (!from.height || to.height < from.height)) vf.push(`scale=-2:${to.height}:flags=fast_bilinear`);
  if (!vf.length) vf.push('null');
  // (the encoder still counts time at the source's rate: with half the pictures it would spend half of what it is given)
  const kbps = half ? to.kbps * 2 : to.kbps;
  return ['-hide_banner', '-loglevel', 'error', '-nostdin',
    ...(encoder === 'h264_vaapi' ? ['-vaapi_device', process.env.VAAPI_DEVICE || '/dev/dri/renderD128'] : []),
    '-fflags', 'nobuffer', '-flags', 'low_delay', '-flags2', '+showall', // (showall: the first keyframe is shown, not waited past)
     '-probesize', '32768', '-analyzeduration', '0', '-threads', '1',
    '-framerate', String(from.fps || 60), '-f', from.codec === 'h265' ? 'hevc' : 'h264', '-i', 'pipe:0',
    '-an', '-fps_mode', 'passthrough', '-force_key_frames', 'source', ...encoderArgs(encoder, kbps, vf.join(',')),
    '-flush_packets', '1', '-flvflags', 'no_duration_filesize', '-f', 'flv', 'pipe:1'];
}

/** FLV in (any chunking), H.264 access units out: onFrame(annexB, key). The parameter sets go with every keyframe. */
export function flvReader(onFrame) {
  let buf = Buffer.alloc(0), head = false, params = Buffer.alloc(0);
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    if (!head) { if (buf.length < 13) return; buf = buf.subarray(buf.readUInt32BE(5) + 4); head = true; } // (the file header, and the first "previous tag size")
    while (buf.length >= 11) {
      const size = buf.readUIntBE(1, 3);
      if (buf.length < 11 + size + 4) break;
      const type = buf[0] & 0x1f, d = buf.subarray(11, 11 + size);
      buf = buf.subarray(11 + size + 4);
      if (type !== 9 || d.length < 5 || (d[0] & 0x0f) !== 7) continue; // (H.264 video only)
      if (d[1] === 0) { params = avccParams(d.subarray(5)); continue; }
      if (d[1] !== 1) continue;
      const parts = [];
      for (let i = 5; i + 4 <= d.length;) { const n = d.readUInt32BE(i); if (n <= 0 || i + 4 + n > d.length) break; parts.push(START, d.subarray(i + 4, i + 4 + n)); i += 4 + n; }
      if (!parts.length) continue;
      const key = d[0] >> 4 === 1;
      onFrame(Buffer.concat(key ? [params, ...parts] : parts), key);
    }
  };
}
// The parameter sets of an AVCDecoderConfigurationRecord, as Annex B.
function avccParams(r) {
  const out = [];
  try {
    let i = 5, n = r[i++] & 0x1f;
    for (let pass = 0; pass < 2; pass++) {
      for (; n > 0; n--) { const len = r.readUInt16BE(i); out.push(START, r.subarray(i + 2, i + 2 + len)); i += 2 + len; }
      n = r[i++];
    }
  } catch {}
  return Buffer.concat(out);
}

/**
 * Start one. opts: {from, to, onFrame(annexB, key), onExit(early)}; `early`: it stopped by
 * itself before giving a single picture (an encoder this machine can't run).
 * Returns {write(accessUnit), stop(), frames() -> pictures given so far}.
 */
export function startTranscoder({ from, to, onFrame, onExit, encoder = settings.encoder }) {
  const proc = spawn(settings.ffmpeg, transcodeArgs(encoder, from, to), { stdio: ['pipe', 'pipe', 'pipe'] });
  let n = 0, stopped = false, err = '';
  proc.stdout.on('data', flvReader((au, key) => { n++; if (!stopped) onFrame(au, key); }));
  proc.stderr.on('data', (d) => { err = (err + d).slice(-600); });
  proc.stdin.on('error', () => {});
  proc.on('error', () => { if (!stopped && onExit) onExit(true, 'ffmpeg did not start'); });
  proc.on('close', () => { if (!stopped && onExit) onExit(n === 0, err.trim().split('\n').pop() || ''); });
  const aud = AUD[from.codec === 'h265' ? 'h265' : 'h264'];
  return {
    encoder,
    write(au) { if (!stopped && proc.stdin.writable && proc.stdin.writableLength < 8e6) proc.stdin.write(Buffer.concat([au, aud])); },
    stop() { if (stopped) return; stopped = true; try { proc.stdin.end(); } catch {} setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 500); },
    frames: () => n,
  };
}
