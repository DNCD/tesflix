// A stand-in for Spotify on the server (lib/spotify.js `_standIn`): its web player, its control player and the sound card
// the web player's sound is recorded from. With it, a song's stream in lib/spotify.js runs as it is, with no account: the
// same recording (16-bit stereo at 44.1 kHz, in real time, silence while nothing plays), the same conversion, pieces,
// times and headers, a new stream at every skip, the pause and the move as Spotify does them (a moment late), and an
// album's next song straight after the last sample of the one before.
// The sound is made to be measured: each song a low tone of its own (300 Hz, 450 Hz, …) and, at each whole second of the
// song, a 30 ms beep whose pitch says which second (2,000 Hz + 300 Hz × (second mod 8)). When each beep was "played" by the
// stand-in is kept (`beeps`), so a page that hears it can say how far behind it is.
// Used by test/spotify-follow-run.mjs (and nothing in the server): install(spotify, tracks) before the server starts.
import { EventEmitter } from 'node:events';

const RATE = 44100;
export const toneOf = (i) => 300 + 150 * i;         // a song's own tone (Hz)
export const beepOf = (s) => 2000 + 300 * (s % 8);  // the beep at second s (Hz)
const BEEP = 0.03;                                  // s

/** tracks: [{ uri: 'spotify:track:…', album: 'spotify:album:…', index, duration (s), name }]. lag: how long Spotify takes
 * to do what it is told (ms). */
export function install(spotify, tracks, lag = { play: 700, seek: 300, pause: 150, resume: 250 }) {
  const byUri = new Map(tracks.map((t, i) => [t.uri, { ...t, n: i }]));
  // The web player: what it plays, where (in samples), and whether it plays.
  const S = { uri: null, ctx: null, pos: 0, playing: false };
  const beeps = [];   // {wall (ms), song (n), s}: when each beep was played
  const said = [];    // {wall, what}: what it was told, and when it did it
  const later = (ms, what, fn) => setTimeout(() => { fn(); said.push({ wall: Date.now(), what }); }, ms);
  const np = () => {
    const t = S.uri && byUri.get(S.uri);
    return { track_uri: S.uri, position: Math.round(S.pos / RATE * 1000), duration: t ? t.duration * 1000 : 0, playing: S.playing, paused: !!S.uri && !S.playing };
  };
  // The next song of the album it is played as part of (Spotify goes on to it by itself).
  const after = (uri) => { const t = byUri.get(uri); return t && S.ctx ? tracks.find(x => x.album === S.ctx && x.index === t.index + 1) : null; };
  function sample(n, wall0) {
    // n samples from the web player as it plays them now: the song's sound, or silence.
    const b = Buffer.alloc(n * 4);
    for (let i = 0; i < n; i++) {
      if (!S.playing || !S.uri) continue;
      const t = byUri.get(S.uri), len = t.duration * RATE;
      if (S.pos >= len) { const nx = after(S.uri); if (nx) { S.uri = nx.uri; S.pos = 0; said.push({ wall: wall0 + i / RATE * 1000, what: `next by itself: ${nx.name}` }); } else { S.playing = false; continue; } }
      const song = byUri.get(S.uri), p = S.pos, s = Math.floor(p / RATE), inS = p - s * RATE;
      if (inS === 0) beeps.push({ wall: wall0 + i / RATE * 1000, song: song.n, s });
      let v = 0.1 * Math.sin(2 * Math.PI * toneOf(song.n) * p / RATE);
      if (inS < BEEP * RATE) v += 0.5 * Math.sin(2 * Math.PI * beepOf(s) * inS / RATE) * Math.min(1, inS / 44); // (1 ms onset)
      const x = Math.round(v * 32767);
      b.writeInt16LE(x, i * 4); b.writeInt16LE(x, i * 4 + 2);
      S.pos++;
    }
    return b;
  }
  const standIn = {
    player(it) { it.device = 'standin'; it.sink = 'standin'; return it; },
    // The sound card's recorder (parec): what is played, in real time, in pieces of 20 ms.
    recorder() {
      const c = new EventEmitter(), out = new EventEmitter();
      c.stdout = out;
      const t0 = performance.now();
      let sent = 0;
      const tick = setInterval(() => {
        const due = Math.floor((performance.now() - t0) / 1000 * RATE), n = due - sent;
        if (n <= 0) return;
        const wallEnd = Date.now();
        sent = due;
        out.emit('data', sample(n, wallEnd - n / RATE * 1000));
      }, 20);
      c.kill = () => { if (!tick._destroyed) { clearInterval(tick); tick._destroyed = true; setImmediate(() => c.emit('exit', null, 'SIGKILL')); } };
      return c;
    },
    // The control player's local interface: devices (with what plays), commands, and anything else answered empty.
    async ctl(it, p, body) {
      if (p.startsWith('/connect/devices')) return { devices: [{ id: 'standin', name: 'TesFlix' }], now_playing: np() };
      if (p.startsWith('/connect/command')) {
        const e = body || {};
        if (e.endpoint === 'play') later(lag.play, `play ${byUri.get(e.skip_to_uri || e.uri)?.name}`, () => { S.uri = e.skip_to_uri || e.uri; S.ctx = e.skip_to_uri ? e.uri : null; S.pos = 0; S.playing = true; });
        else if (e.endpoint === 'seek_to') later(lag.seek, `move to ${e.position} ms`, () => { S.pos = Math.round(e.position / 1000 * RATE); });
        else if (e.endpoint === 'pause') later(lag.pause, 'pause', () => { S.playing = false; });
        else if (e.endpoint === 'resume') later(lag.resume, 'resume', () => { if (S.uri) S.playing = true; });
        return null;
      }
      if (p.startsWith('/status')) return { username: 'standin' };
      return { items: [], total: 0 };
    },
  };
  spotify._standIn(standIn);
  // What the server lists them as (lib/spotify.js shape: the duration a song's stream ends at, its album and number).
  for (const t of tracks) spotify.shape('track', { uri: t.uri, name: t.name, artist_names: ['Stand-in'], album_name: 'Stand-in album', album_uri: t.album, duration: t.duration * 1000, track_number: t.index });
  return { S, beeps, said, byUri };
}
