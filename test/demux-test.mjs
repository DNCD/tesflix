// End-to-end check of the server's ffmpeg command plus the browser demuxer.
// Runs the real buildArgs() output, feeds the bytes to Fmp4Demuxer in random
// chunk sizes (like a network stream) and checks tracks, timing and keyframes.
// Usage: npm test   (needs ffmpeg on PATH; libx264 for the transcode cases)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Fmp4Demuxer } from '../public/fmp4.js';
import { buildArgs, canCopyVideo } from '../lib/ffmpeg-args.js';

let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) failed++; };

function run(args) {
  const r = spawnSync('ffmpeg', args, { maxBuffer: 512 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(r.stderr.toString());
  return new Uint8Array(r.stdout);
}

function demux(bytes) {
  const d = new Fmp4Demuxer();
  let tracks = null; const samples = [];
  for (let o = 0; o < bytes.length;) {
    const n = 1 + Math.floor(Math.random() * 70000);
    const r = d.push(bytes.subarray(o, o + n));
    if (r.tracks) tracks = r.tracks;
    samples.push(...r.samples);
    o += n;
  }
  const list = [...tracks.values()];
  return {
    v: list.find(t => t.kind === 'video'), a: list.find(t => t.kind === 'audio'),
    vs: samples.filter(s => s.kind === 'video'), as: samples.filter(s => s.kind === 'audio'),
    leftover: d.buf.length,
  };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tesflix-test-'));
const h264 = path.join(tmp, 'h264.mp4');
const hevc = path.join(tmp, 'hevc.mkv');
run(['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24', '-f', 'lavfi', '-i', 'sine=sample_rate=44100',
  '-t', '40', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '120', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', h264]);

try {
  // 1. Test source from the start (what /api/stream/test serves).
  {
    const { v, a, vs, as, leftover } = demux(run(buildArgs({
      input: 'testsrc2=size=1280x720:rate=30', inputFormat: 'lavfi',
      extraInputs: [{ input: 'sine=frequency=440:sample_rate=48000', inputFormat: 'lavfi' }], duration: 10,
    })));
    check(v && v.codec.startsWith('avc1.64') && v.width === 1280 && v.height === 720, `test source: H.264 High ${v && v.codec} ${v && v.width}x${v && v.height}`);
    check(a && a.codec === 'mp4a.40.2' && a.sampleRate === 48000 && a.channels === 2, `test source: AAC ${a && a.sampleRate} Hz ${a && a.channels} ch`);
    // B-frame reordering puts the first presented frame a couple of frames in.
    check(vs.length === 300 && vs[0].key && vs[0].time >= 0 && vs[0].time < 0.1, `300 frames starting near 0 on a keyframe (${vs.length}, t0=${vs[0].time.toFixed(3)})`);
    const keys = vs.filter(s => s.key).map(s => s.time);
    check(keys.length === 5, `keyframe every 2 s (${keys.map(k => k.toFixed(1)).join(', ')})`);
    const aDur = as.reduce((s, x) => s + x.duration, 0);
    check(Math.abs(aDur - 10) < 0.1 && Math.abs(as[0].time) < 0.05, `audio covers 10 s from ${as[0].time.toFixed(3)} (${aDur.toFixed(2)} s)`);
    check(leftover === 0, 'stream parsed with no bytes left over');
  }

  // 2. H.264 file, copied, seek to 25 s: lands on the keyframe at or before 25 s with real timestamps.
  {
    const { vs, as } = demux(run(buildArgs({ input: h264, start: 25, copyVideo: true, localFiles: true })));
    check(vs[0].key && vs[0].time >= 20 - 0.01 && vs[0].time <= 25.01, `copy + seek 25 s: first frame is keyframe at ${vs[0].time.toFixed(2)} s`);
    check(as[0].time >= 24.5 && as[0].time <= 25.5, `copy + seek 25 s: audio starts at ${as[0].time.toFixed(2)} s`);
    const end = vs.at(-1).time + vs.at(-1).duration;
    check(Math.abs(end - 40) < 0.1, `copy + seek: runs to the end (${end.toFixed(2)} s)`);
  }

  // 3. Transcode with seek: 1080p in, keyframes every 2 s, real timestamps.
  {
    const { v, vs, as } = demux(run(buildArgs({ input: h264, start: 13, maxHeight: 720, duration: 6, localFiles: true })));
    check(v.height === 720 && v.width === 1280, `transcode scales 1080p down to ${v.width}x${v.height}`);
    check(vs[0].key && Math.abs(vs[0].time - 13) < 0.1, `transcode + seek 13 s: first keyframe at ${vs[0].time.toFixed(2)} s`);
    check(Math.abs(as[0].time - 13) < 0.1, `transcode + seek 13 s: audio at ${as[0].time.toFixed(2)} s`);
  }

  // 4. HEVC source is transcoded (if this ffmpeg has libx265).
  {
    const enc = spawnSync('ffmpeg', ['-hide_banner', '-encoders']).stdout.toString();
    if (enc.includes('libx265')) {
      run(['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine',
        '-t', '6', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-c:a', 'ac3', hevc]);
      const { v, a, vs } = demux(run(buildArgs({ input: hevc, localFiles: true })));
      check(v.codec.startsWith('avc1.') && a.codec === 'mp4a.40.2' && vs.length === 144, `HEVC + AC3 source becomes ${v.codec} + ${a.codec} (${vs.length} frames)`);
    } else console.log('skip HEVC case (no libx265 in this ffmpeg)');
  }

  // 5. Copy decision.
  check(canCopyVideo({ videoCodec: 'h264', height: 1080, bitrateKbps: 5000 }), 'copy: 1080p H.264 at 5 Mb/s');
  check(!canCopyVideo({ videoCodec: 'hevc', height: 1080, bitrateKbps: 5000 }), 'transcode: HEVC');
  check(!canCopyVideo({ videoCodec: 'h264', height: 2160, bitrateKbps: 5000 }), 'transcode: 4K H.264');
  check(!canCopyVideo({ videoCodec: 'h264', height: 1080, bitrateKbps: 30000 }), 'transcode: 30 Mb/s remux');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
