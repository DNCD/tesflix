// Builds the ffmpeg command that turns any source into the stream the car's
// player reads: fragmented MP4 with H.264 video and stereo AAC audio.
//
// Timestamps stay absolute (-copyts, negative-ts shifting off, frag_discont),
// so after a seek to 17 s the first frames are stamped ~17 s and the player
// can show the real position without guessing. Tested in test/demux-test.mjs.

export const ENCODERS = ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_vaapi'];

// opts:
//   input        URL or file path ('lavfi' sources use inputFormat)
//   inputFormat  e.g. 'lavfi' (optional)
//   extraInputs  [{input, inputFormat}] (test source audio)
//   headers      HTTP headers for the input, e.g. 'X-Plex-Token: ...\r\n'
//   start        seconds to seek to
//   copyVideo    true to pass H.264 through untouched
//   maxHeight    cap for transcoded video (default 1080)
//   maxKbps      video bitrate cap when transcoding (default 6000)
//   encoder      one of ENCODERS (default libx264)
//   audioStream  absolute stream index of the audio to use (default: first audio)
//   duration     stop after this many seconds (optional)
//   live         live channel: no seeking, timestamps restart at `start`
//                (-output_ts_offset) so a reconnect continues the clock
//   deinterlace  add a deinterlacer when transcoding (broadcast TV)
//   restamp      the input already starts at `start` (a Plex transcode asked
//                for that offset): don't seek, stamp the output from `start`
// Set at startup when this ffmpeg's HLS reader has -extension_picky (7.x does, 5.x doesn't need it).
let hlsPickyOption = false;
export function setHlsPickyOption(on) { hlsPickyOption = !!on; }
export const hlsPicky = () => hlsPickyOption;

// What ffmpeg may open while reading an input (crypto: encrypted HLS; data: inline keys).
export const NET_PROTOCOLS = 'http,https,tcp,tls,crypto,data,httpproxy';

export function buildArgs(opts) {
  const {
    input, inputFormat, inputHls = false, extraInputs = [], headers, start = 0, copyVideo = false,
    maxHeight = 1080, maxKbps = 6000, encoder = 'libx264', audioStream, duration,
    live = false, deinterlace = false, restamp = false, audioOnly = false, speed = 1, liveBack = 0,
  } = opts;
  const fromStart = live || restamp; // timestamps restart at `start` instead of the file's own
  if (!ENCODERS.includes(encoder)) throw new Error(`Unknown encoder ${encoder}`);

  const a = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (encoder === 'h264_vaapi' && !copyVideo) a.push('-vaapi_device', process.env.VAAPI_DEVICE || '/dev/dri/renderD128');
  // -t is an input option here: with -copyts the output clock starts at the
  // seek point, so an output -t would cut everything off.
  const inputOpts = [];
  if (start > 0 && !fromStart) inputOpts.push('-ss', start.toFixed(3));
  if (duration) inputOpts.push('-t', String(duration));
  // Every input gets the seek/duration options, its headers, and reconnects
  // for network inputs. extraInputs carry their own headers (YouTube's
  // separate audio track, the test source's tone).
  const addInput = (x) => {
    a.push(...inputOpts);
    // YouTube's HLS segments have odd extensions that newer ffmpeg refuses by default.
    if (x.hls && hlsPickyOption) a.push('-extension_picky', '0');
    // A live stream from this many of its pieces back (ffmpeg's own start is three from the end).
    if (x.hls && live && liveBack > 0) a.push('-live_start_index', String(-(3 + Math.round(liveBack))));
    if (x.headers) a.push('-headers', x.headers);
    // Inputs are web links (or our own test pattern), never files or other protocols: a
    // playlist can't point ffmpeg at the server's disk, and nor can an HLS list it loads.
    const local = x.inputFormat === 'lavfi' || opts.localFiles; // our own test pattern; files only in the unit tests
    if (!local && !/^https?:\/\//i.test(x.input)) throw Object.assign(new Error('That link can’t be played (only http and https links)'), { status: 400 });
    if (!local) a.push('-protocol_whitelist', NET_PROTOCOLS);
    if (/^https?:/i.test(x.input)) {
      a.push('-reconnect', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '4');
      if (live) a.push('-reconnect_streamed', '1');
    }
    // We probe channels first, so ffmpeg needn't analyse for its default 5 s.
    if (live) a.push('-fflags', '+genpts+discardcorrupt', '-analyzeduration', '2000000', '-probesize', '2000000');
    if (x.inputFormat) a.push('-f', x.inputFormat);
    a.push('-i', x.input);
  };
  addInput({ input, inputFormat, headers, hls: inputHls });
  for (const x of extraInputs) addInput(x);

  if (fromStart) {
    // A broadcast clock means nothing to the car: start at the time the
    // player asked for, so reconnects carry on from where it was.
    if (start > 0) a.push('-output_ts_offset', start.toFixed(3));
    a.push('-avoid_negative_ts', 'disabled'); // or the mp4 muxer drops the offset again
  } else a.push('-copyts', '-avoid_negative_ts', 'disabled');
  // Music: just the sound (no cover art picture, no video).
  if (audioOnly) {
    a.push('-map', '0:a:0', '-vn', '-c:a', 'aac', '-b:a', '256k', '-ac', '2', '-ar', '48000');
    a.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1');
    a.push('-f', 'mp4', '-movflags', '+empty_moov+default_base_moof+frag_discont', '-frag_duration', '1000000', 'pipe:1');
    return a;
  }
  // 0:V excludes attached pictures (cover art in MKV/MP4) that 0:v would pick.
  a.push('-map', '0:V:0');
  if (extraInputs.length) a.push('-map', '1:a:0');
  else if (Number.isInteger(audioStream)) a.push('-map', `0:${audioStream}`);
  else a.push('-map', '0:a:0?');

  if (copyVideo) {
    a.push('-c:v', 'copy');
  } else {
    const scale = (deinterlace ? 'yadif=deint=interlaced,' : '') + `scale=-2:'min(ih,${maxHeight})'`;
    const rate = [`-maxrate`, `${maxKbps}k`, `-bufsize`, `${maxKbps * 2}k`];
    // Keyframe every 2 s: fragments (and therefore seek/start points) stay short.
    const gop = ['-force_key_frames', 'expr:gte(t,n_forced*2)'];
    if (encoder === 'libx264') {
      a.push('-vf', `${scale},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21',
        '-profile:v', 'high', '-level:v', '4.1', ...rate, ...gop);
    } else if (encoder === 'h264_nvenc') {
      a.push('-vf', `${scale},format=yuv420p`, '-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '23',
        '-profile:v', 'high', ...rate, ...gop);
    } else if (encoder === 'h264_qsv') {
      a.push('-vf', `${scale},format=nv12`, '-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', '23',
        '-profile:v', 'high', ...rate, ...gop);
    } else {
      a.push('-vf', `${scale},format=nv12,hwupload`, '-c:v', 'h264_vaapi', '-qp', '23', '-profile:v', 'high',
        ...rate, ...gop);
    }
  }

  // Faster or slower: the sound is stretched at the same pitch and its times are put back on
  // the picture's clock (each piece of sound then covers `speed` times its own length). The
  // picture is untouched; the car's player runs its clock at that speed (public/player.js).
  const tempo = speedOf(speed);
  if (tempo !== 1 && !live) a.push('-af', `atempo=${tempo},asetpts=STARTPTS+(PTS-STARTPTS)*${tempo}`);
  a.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000');
  a.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1');
  a.push('-f', 'mp4', '-movflags', '+frag_keyframe+empty_moov+default_base_moof+frag_discont',
    '-frag_duration', '1000000', 'pipe:1');
  return a;
}

// The speeds the car may ask for (?speed=1.5); anything else is 1.
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const speedOf = (v) => SPEEDS.includes(Number(v)) ? Number(v) : 1;

// Decide whether the car can take the source video as-is.
export function canCopyVideo({ videoCodec, height, bitrateKbps, interlaced }, { maxHeight = 1080, maxKbps = 6000 } = {}) {
  if (String(videoCodec || '').toLowerCase() !== 'h264') return false;
  if (interlaced) return false;
  if (height && height > maxHeight) return false;
  // Plex reports the overall file bitrate; leave room for the audio.
  if (bitrateKbps && bitrateKbps > maxKbps + 640) return false;
  return true;
}

// Quality steps the car can ask for (?q=720). Each caps height and bitrate;
// the server's own MAX_HEIGHT / MAX_VIDEO_KBPS still apply on top.
export const QUALITIES = { 1080: 6000, 720: 3500, 480: 1800, 360: 1000 };
export function limitsFor(q, { maxHeight, maxKbps }) {
  const h = QUALITIES[q] ? Number(q) : maxHeight;
  return { maxHeight: Math.min(h, maxHeight), maxKbps: Math.min(QUALITIES[q] || maxKbps, maxKbps) };
}

// What ffmpeg's last lines say the source answered: {said: '404 from manifest.googlevideo.com', refused}. refused: a link the
// source no longer takes (403, 404, 410: an expired or withdrawn address), as against a source that is down. The relay (lib/
// rangeproxy.js) passes YouTube's own 403/404/410 on.
export function upstreamOf(why) {
  const m = /(https?:\/\/[^\s/'"|]+)[^\s'"|]*[^|]*?Server returned (\d{3}|[45]XX)[^|]*/i.exec(String(why || '')) || /()Server returned (\d{3}|[45]XX)/i.exec(String(why || ''));
  if (!m) return { said: '', refused: false };
  const host = m[1] ? m[1].replace(/^https?:\/\//, '') : '', status = /^\d{3}$/.test(m[2]) ? Number(m[2]) : /410|Gone/i.test(m[0]) ? 410 : 0;
  const where = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ? 'the relay' : host;
  return { said: `${status || m[2]}${where ? ` from ${where}` : ''}`, refused: [403, 404, 410].includes(status) || m[2].toUpperCase() === '4XX' }; // (4XX: ffmpeg's word for a 410 and the like)
}
