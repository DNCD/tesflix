// Stand-ins for a Jellyfin server, an Xtream Codes IPTV provider and an M3U
// playlist with an XMLTV guide, for testing those paths without real ones.
//
// Usage: node test/mock-media.mjs [port]      (default 32500)
//   Jellyfin:  http://127.0.0.1:32500/jf    Quick Connect code 123456 approves itself
//              after ~6 s; or username demo / password demo
//   Xtream:    http://127.0.0.1:32500/xt    username demo / password demo
//   M3U:       http://127.0.0.1:32500/m3u/playlist.m3u  (guide: /m3u/guide.xml)
// GET /_seen shows what the mock received (progress reports etc).
import express from 'express';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const port = Number(process.argv[2] || 32500);
const base = `http://127.0.0.1:${port}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-'));
const ff = (args) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]); if (r.status) throw new Error(r.stderr.toString()); };

console.log('generating test media…');
const srt = path.join(dir, 'subs.srt');
fs.writeFileSync(srt, Array.from({ length: 30 }, (_, i) => `${i + 1}\n00:${String(Math.floor(i * 4 / 60)).padStart(2, '0')}:${String(i * 4 % 60).padStart(2, '0')},500 --> 00:${String(Math.floor((i * 4 + 3) / 60)).padStart(2, '0')}:${String((i * 4 + 3) % 60).padStart(2, '0')},000\nCaption line ${i + 1}\n`).join('\n'));
const movie = path.join(dir, 'movie.mkv');   // H.264 + two audio tracks + English subtitles
ff(['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=500:sample_rate=48000',
  '-f', 'lavfi', '-i', 'sine=frequency=900:sample_rate=48000', '-i', srt, '-t', '120',
  '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '96', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-c:s', 'srt',
  '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=spa', '-metadata:s:s:0', 'language=eng', movie]);
const hevc = path.join(dir, 'episode.mkv');  // HEVC + 5.1 AC3: must be transcoded
ff(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=700:sample_rate=48000',
  '-t', '60', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-c:a', 'ac3', '-ac', '6', hevc]);

// Three short songs (FLAC, a different note each) for the Jellyfin music library.
const songs = [440, 554, 659].map((hz, i) => { const f = path.join(dir, `song${i + 1}.flac`); ff(['-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=44100`, '-t', '20', '-ac', '2', '-c:a', 'flac', f]); return f; });

const seen = { jellyfin: [], xtream: [], live: 0, by: {} };
const app = express();
app.use(express.json());
// Who asked for video: ffmpeg itself, or the server on its behalf (a friend's Live TV goes through the server's relay).
app.use((req, res, next) => {
  if (/^\/(hls|xt\/(live|movie|series))\//.test(req.path)) { const who = /lavf|ffmpeg/i.test(req.get('user-agent') || '') ? 'ffmpeg' : 'server'; seen.by[who] = (seen.by[who] || 0) + 1; }
  next();
});
// Sends whoever asks somewhere else: /redir?to=<address>  (a provider may; a friend's must not be followed onto a home network)
app.get('/redir', (req, res) => res.redirect(302, String(req.query.to || '/')));
const svg = (label, color, w = 200, h = 300) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${color}"/><text x="50%" y="50%" fill="#fff" font-family="sans-serif" font-size="${Math.round(w / 8)}" text-anchor="middle">${label}</text></svg>`;
app.get('/logo/:n.svg', (req, res) => res.type('image/svg+xml').send(svg(req.params.n, ['#c0392b', '#2471a3', '#1e8449', '#7d3c98'][req.params.n % 4], 200, 200)));

// ---- Jellyfin -------------------------------------------------------------------
const JF_TOKEN = 'jf-token';
let qcStarted = 0;
const jfAuth = (req, res, next) => {
  const h = req.get('Authorization') || '';
  if (req.get('X-Emby-Token') === JF_TOKEN || h.includes(`Token="${JF_TOKEN}"`)) return next();
  res.status(401).end();
};
const ticks = (s) => Math.round(s * 1e7);
const jfItems = {
  m1: { Id: 'm1', Name: 'The Long Drive', Type: 'Movie', ProductionYear: 2024, RunTimeTicks: ticks(120), Overview: 'A mock film.', ImageTags: { Primary: 'x' }, BackdropImageTags: ['y'],
    UserData: { PlaybackPositionTicks: ticks(40), Played: false }, file: movie,
    MediaSources: [{ Id: 'ms1', Bitrate: 4200000, RunTimeTicks: ticks(120), DefaultAudioStreamIndex: 1, MediaStreams: [
      { Type: 'Video', Index: 0, Codec: 'h264', Height: 1080 },
      { Type: 'Audio', Index: 1, Codec: 'aac', Language: 'eng', DisplayTitle: 'English AAC Stereo', IsDefault: true },
      { Type: 'Audio', Index: 2, Codec: 'aac', Language: 'spa', DisplayTitle: 'Spanish AAC Stereo' },
      { Type: 'Subtitle', Index: 3, Codec: 'subrip', Language: 'eng', DisplayTitle: 'English', IsTextSubtitleStream: true }] }] },
  s1: { Id: 's1', Name: 'Night Shift', Type: 'Series', ProductionYear: 2025, ImageTags: { Primary: 'x' }, UserData: { UnplayedItemCount: 1 }, ChildCount: 1 },
  ss1: { Id: 'ss1', Name: 'Season 1', Type: 'Season', SeriesId: 's1', SeriesName: 'Night Shift', IndexNumber: 1, ImageTags: { Primary: 'x' }, UserData: { UnplayedItemCount: 1 }, ChildCount: 1 },
  e1: { Id: 'e1', Name: 'Pilot (HEVC)', Type: 'Episode', SeriesId: 's1', SeriesName: 'Night Shift', SeasonName: 'Season 1', IndexNumber: 1, ParentIndexNumber: 1,
    RunTimeTicks: ticks(60), ImageTags: { Primary: 'x' }, UserData: {}, file: hevc,
    MediaSources: [{ Id: 'ms2', Bitrate: 1500000, MediaStreams: [{ Type: 'Video', Index: 0, Codec: 'hevc', Height: 720 }, { Type: 'Audio', Index: 1, Codec: 'ac3', Language: 'eng' }] }] },
  // Music: one artist, one album of three songs, a playlist (and a films playlist, which Music leaves out).
  ar1: { Id: 'ar1', Name: 'The Stand-Ins', Type: 'MusicArtist', ImageTags: { Primary: 'x' }, BackdropImageTags: ['y'] },
  al1: { Id: 'al1', Name: 'Test Tones', Type: 'MusicAlbum', ProductionYear: 2025, AlbumArtist: 'The Stand-Ins', AlbumArtists: [{ Name: 'The Stand-Ins', Id: 'ar1' }],
    ImageTags: { Primary: 'x' }, BackdropImageTags: [], ParentBackdropItemId: 'ar1', ChildCount: 3 },
  ...Object.fromEntries(songs.map((file, i) => [`t${i + 1}`, { Id: `t${i + 1}`, Name: ['Concert A', 'C Sharp', 'High E'][i], Type: 'Audio', MediaType: 'Audio', IndexNumber: i + 1, ParentIndexNumber: 1,
    RunTimeTicks: ticks(20), Album: 'Test Tones', AlbumId: 'al1', AlbumPrimaryImageTag: 'x', AlbumArtist: 'The Stand-Ins', AlbumArtists: [{ Name: 'The Stand-Ins', Id: 'ar1' }],
    Artists: i === 2 ? ['The Stand-Ins', 'A Guest'] : ['The Stand-Ins'], ArtistItems: [{ Name: 'The Stand-Ins', Id: 'ar1' }], ImageTags: {}, BackdropImageTags: [], ParentBackdropItemId: 'ar1',
    UserData: i === 0 ? { Played: true, PlayCount: 2, LastPlayedDate: '2026-01-01T00:00:00Z' } : {}, file,
    MediaSources: [{ Id: `mst${i + 1}`, Bitrate: 700000, RunTimeTicks: ticks(20), MediaStreams: [{ Type: 'Audio', Index: 0, Codec: 'flac', IsDefault: true }] }] }])),
  pl1: { Id: 'pl1', Name: 'Road Trip', Type: 'Playlist', MediaType: 'Audio', ChildCount: 3, ImageTags: { Primary: 'x' } },
  pl2: { Id: 'pl2', Name: 'Film Night', Type: 'Playlist', MediaType: 'Video', ChildCount: 1, ImageTags: {} },
};
const pub = ({ file, ...m }) => m;
const jfSongs = () => ['t1', 't2', 't3'].map(id => jfItems[id]);
const jfPage = (req, res, list) => { const s = Number(req.query.StartIndex) || 0; res.json({ TotalRecordCount: list.length, StartIndex: s, Items: list.slice(s, s + (Number(req.query.Limit) || list.length)).map(pub) }); };
const jf = express.Router();
jf.get('/System/Info/Public', (req, res) => res.json({ ServerName: 'Mock Jellyfin', Version: '10.9.11', Id: 'mock' }));
jf.get('/QuickConnect/Enabled', (req, res) => res.json(true));
jf.post('/QuickConnect/Initiate', (req, res) => { qcStarted = Date.now(); res.json({ Secret: 's3cret', Code: '123456' }); });
jf.get('/QuickConnect/Connect', (req, res) => res.json({ Authenticated: req.query.secret === 's3cret' && qcStarted && Date.now() - qcStarted > 6000 }));
jf.post('/Users/AuthenticateWithQuickConnect', (req, res) => req.body.Secret === 's3cret' ? res.json({ AccessToken: JF_TOKEN, User: { Id: 'u1', Name: 'jamie' } }) : res.status(401).end());
jf.post('/Users/AuthenticateByName', (req, res) => req.body.Username === 'demo' && req.body.Pw === 'demo' ? res.json({ AccessToken: JF_TOKEN, User: { Id: 'u1', Name: 'demo' } }) : res.status(401).end());
jf.use(jfAuth);
jf.get('/Users/u1/Views', (req, res) => res.json({ Items: [{ Id: 'lib-movies', Name: 'Movies', CollectionType: 'movies' }, { Id: 'lib-tv', Name: 'Shows', CollectionType: 'tvshows' }, { Id: 'lib-music', Name: 'Music', CollectionType: 'music' }] }));
jf.get('/Users/u1/Items/Resume', (req, res) => res.json({ Items: [pub(jfItems.m1)] }));
jf.get('/Shows/NextUp', (req, res) => res.json({ Items: [pub(jfItems.e1)] }));
jf.get('/Users/u1/Items/Latest', (req, res) => req.query.ParentId === 'lib-music' ? res.json([pub(jfItems.al1)]) : res.status(404).end());
jf.get('/Artists/AlbumArtists', (req, res) => jfPage(req, res, req.query.ParentId === 'lib-music' ? [jfItems.ar1] : []));
jf.get('/Playlists/:id/Items', (req, res) => req.params.id === 'pl1' ? jfPage(req, res, [jfItems.t3, jfItems.t1, jfItems.t2]) : res.status(404).end());
jf.get('/Audio/:id/stream', (req, res) => { const m = jfItems[req.params.id]; m && m.file && m.Type === 'Audio' ? res.sendFile(m.file) : res.status(404).end(); });
jf.get('/Users/u1/Items', (req, res) => {
  // Music: by type, inside the music library, an album or an artist's work; "played" keeps what was played.
  const q = req.query, types = String(q.IncludeItemTypes || '').split(',');
  if (types.some(t => ['MusicAlbum', 'Audio', 'Playlist'].includes(t))) {
    let list = types.includes('Playlist') ? [jfItems.pl1, jfItems.pl2] : types.includes('MusicAlbum') ? [jfItems.al1] : jfSongs();
    if (q.ParentId && q.ParentId !== 'lib-music') list = list.filter(m => m.AlbumId === q.ParentId);
    if (q.AlbumArtistIds) list = list.filter(m => (m.AlbumArtists || []).some(a => a.Id === q.AlbumArtistIds));
    if (q.ArtistIds) list = list.filter(m => (m.ArtistItems || m.AlbumArtists || []).some(a => a.Id === q.ArtistIds));
    if (q.Filters === 'IsPlayed') list = list.filter(m => (m.UserData || {}).Played);
    return jfPage(req, res, list);
  }
  const list = req.query.ParentId === 'lib-movies' ? [jfItems.m1] : req.query.ParentId === 'lib-tv' ? [jfItems.s1] : [];
  res.json({ TotalRecordCount: list.length, Items: list.map(pub) });
});
jf.get('/Users/u1/Items/:id', (req, res) => {
  if (req.params.id === 'lib-movies') return res.json({ Id: 'lib-movies', Name: 'Movies' });
  if (req.params.id === 'lib-tv') return res.json({ Id: 'lib-tv', Name: 'Shows' });
  if (req.params.id === 'lib-music') return res.json({ Id: 'lib-music', Name: 'Music' });
  const m = jfItems[req.params.id]; m ? res.json(pub(m)) : res.status(404).end();
});
jf.get('/Shows/s1/Seasons', (req, res) => res.json({ Items: [pub(jfItems.ss1)] }));
jf.get('/Shows/s1/Episodes', (req, res) => res.json({ Items: [pub(jfItems.e1)] }));
jf.get('/Videos/:id/stream', (req, res) => { const m = jfItems[req.params.id]; m && m.file ? res.sendFile(m.file) : res.status(404).end(); });
const vts = (s) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}.${String(Math.round((s % 1) * 1000)).padStart(3, '0')}`;
jf.get('/Videos/:id/:ms/Subtitles/:idx/0/Stream.vtt', (req, res) => res.type('text/vtt').send('WEBVTT\n\n' +
  Array.from({ length: 30 }, (_, i) => `${vts(i * 4 + 0.5)} --> ${vts(i * 4 + 3)}\nJellyfin caption ${i + 1}\n`).join('\n')));
jf.get('/Items/:id/Images/:kind', (req, res) => res.type('image/svg+xml').send(svg(req.params.id, req.params.kind === 'Backdrop' ? '#34495e' : '#8e44ad', req.params.kind === 'Backdrop' ? 320 : 200, req.params.kind === 'Backdrop' ? 180 : 300)));
jf.post(/^\/Sessions\/.*/, (req, res) => { seen.jellyfin.push(`${req.path} ${req.body.ItemId}@${Math.round((req.body.PositionTicks || 0) / 1e7)}${req.body.IsPaused ? ' paused' : ''}`); res.status(204).end(); });
app.use('/jf', jf);

// ---- Xtream ---------------------------------------------------------------------
const now = () => Math.floor(Date.now() / 1000);
const b64 = (s) => Buffer.from(s).toString('base64');
const channels = [
  { stream_id: 11, num: 1, name: 'Mock News HD', category_id: '1', epg_channel_id: 'news.mock', stream_icon: `${base}/logo/1.svg` },
  { stream_id: 12, num: 2, name: 'Mock Weather', category_id: '1', epg_channel_id: 'weather.mock', stream_icon: `${base}/logo/2.svg` },
  { stream_id: 21, num: 3, name: 'Mock Sports (MPEG-2, interlaced)', category_id: '2', epg_channel_id: 'sports.mock', stream_icon: `${base}/logo/3.svg` },
  { stream_id: 31, num: 4, name: 'Adult Swim Mock', category_id: '3', epg_channel_id: '', stream_icon: '' },
];
app.get('/xt/player_api.php', (req, res) => {
  if (req.query.username !== 'demo' || req.query.password !== 'demo') return res.json({ user_info: { auth: 0 } });
  const a = req.query.action;
  seen.xtream.push(a || 'login');
  if (!a) return res.json({ user_info: { auth: 1, status: 'Active', exp_date: String(now() + 86400 * 30), max_connections: '2' }, server_info: { url: 'mock-iptv.test' } });
  if (a === 'get_live_categories') return res.json([{ category_id: '1', category_name: 'News' }, { category_id: '2', category_name: 'Sports' }, { category_id: '3', category_name: 'Cartoons' }]);
  if (a === 'get_live_streams') return res.json(channels);
  if (a === 'get_vod_categories') return res.json([{ category_id: '7', category_name: 'Action' }]);
  if (a === 'get_vod_streams') return res.json([{ stream_id: 501, name: 'Mock Blockbuster (HEVC)', category_id: '7', container_extension: 'mkv', stream_icon: `${base}/logo/4.svg`, year: '2023', added: '1764300000' }]);
  if (a === 'get_series_categories') return res.json([{ category_id: '9', category_name: 'Drama' }]);
  if (a === 'get_series') return res.json([{ series_id: 900, name: 'Mock Saga', category_id: '9', cover: `${base}/logo/5.svg`, last_modified: '1764200000' }]);
  if (a === 'get_series_info') return res.json({ info: { name: 'Mock Saga', cover: `${base}/logo/5.svg` }, episodes: { 1: [
    { id: '9001', episode_num: 1, title: 'Mock Saga S01E01', container_extension: 'mkv', info: { duration_secs: 120, plot: 'It begins.' } },
    { id: '9002', episode_num: 2, title: 'Mock Saga S01E02', container_extension: 'mkv', info: { duration_secs: 60, plot: 'It continues.' } }] } });
  if (a === 'get_short_epg') {
    const t = now() - 600;
    return res.json({ epg_listings: [
      { title: b64(`Now on ${req.query.stream_id}`), start_timestamp: String(t), stop_timestamp: String(t + 1800) },
      { title: b64(`Next on ${req.query.stream_id}`), start_timestamp: String(t + 1800), stop_timestamp: String(t + 3600) }] });
  }
  res.json([]);
});
// Live channels: an endless real-time MPEG-TS from ffmpeg, like a provider's.
app.get('/xt/live/demo/demo/:id.ts', (req, res) => {
  seen.live++;
  const mpeg2 = req.params.id === '21';
  const args = ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', `testsrc2=size=${mpeg2 ? '720x480' : '1280x720'}:rate=30`,
    '-f', 'lavfi', '-i', `sine=frequency=${300 + Number(req.params.id) * 10}:sample_rate=48000`];
  if (mpeg2) args.push('-c:v', 'mpeg2video', '-flags', '+ilme+ildct', '-top', '1', '-b:v', '3M', '-c:a', 'mp2');
  else args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac');
  args.push('-f', 'mpegts', 'pipe:1');
  const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'inherit'] });
  res.type('video/mp2t');
  p.stdout.pipe(res);
  req.on('close', () => p.kill('SIGKILL'));
});
app.get('/xt/movie/demo/demo/501.mkv', (req, res) => res.sendFile(hevc));
app.get('/xt/series/demo/demo/:id.mkv', (req, res) => res.sendFile(movie));

// ---- M3U + XMLTV ------------------------------------------------------------------
app.get('/m3u/playlist.m3u', (req, res) => res.type('audio/x-mpegurl').send(`#EXTM3U x-tvg-url="${base}/m3u/guide.xml"
#EXTINF:-1 tvg-id="news.mock" tvg-name="M3U News" tvg-logo="${base}/logo/1.svg" group-title="News",M3U News
${base}/xt/live/demo/demo/11.ts
#EXTINF:-1 tvg-id="sports.mock" tvg-logo="${base}/logo/3.svg" group-title="Sports",M3U Sports
${base}/xt/live/demo/demo/21.ts
#EXTINF:-1 tvg-logo="${base}/logo/4.svg" group-title="Movies",M3U Film
${base}/xt/movie/demo/demo/501.mkv
`));
app.get('/m3u/guide.xml', (req, res) => {
  const f = (d) => d.toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
  const t = Date.now() - 15 * 60e3;
  const prog = (ch, i, title) => `<programme start="${f(new Date(t + i * 1800e3))}" stop="${f(new Date(t + (i + 1) * 1800e3))}" channel="${ch}"><title lang="en">${title}</title></programme>`;
  res.type('application/xml').send(`<?xml version="1.0"?><tv><channel id="news.mock"><display-name>News</display-name></channel>
${prog('news.mock', 0, 'Morning &amp; Evening News')}${prog('news.mock', 1, 'Weather Hour')}${prog('sports.mock', 0, 'Live Match')}${prog('sports.mock', 1, 'Highlights')}${prog('other.chan', 0, 'Ignored')}</tv>`);
});

// ---- One stream's own link ---------------------------------------------------------
// A list of picture sizes over a live list of pieces, as a camera or a channel's own address gives.
//   http://127.0.0.1:32500/hls/master.m3u8
const hlsDir = path.join(dir, 'hls');
let hlsProc = null;
app.get('/hls/master.m3u8', async (req, res) => {
  if (!hlsProc) {
    fs.mkdirSync(hlsDir, { recursive: true });
    hlsProc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-g', '60', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      '-f', 'hls', '-hls_time', '2', '-hls_list_size', '6', '-hls_flags', 'delete_segments', path.join(hlsDir, 'index.m3u8')], { stdio: ['ignore', 'ignore', 'inherit'] });
  }
  for (let i = 0; i < 100 && !fs.existsSync(path.join(hlsDir, 'index.m3u8')); i++) await new Promise(r => setTimeout(r, 100));
  res.type('application/vnd.apple.mpegurl').send('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\nv/index.m3u8\n');
});
app.use('/hls/v', express.static(hlsDir));

app.get('/_seen', (req, res) => res.json(seen));
app.listen(port, '127.0.0.1', () => console.log(`mock media on ${base} (jf, xt, m3u)`));
