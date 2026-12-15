// Scores: live sports scores in a strip under the player's picture (public/scores.js), for each person who turns it on in
// Settings → Playback → Scores, with the leagues and favourite teams they pick. Off for everyone until they do; SCORES=0 takes it
// off the whole server (no route answers, no settings page, no button).
//
// The scores are ESPN's public scoreboard (site.api.espn.com: unofficial, no key, no promise it stays as it is). The
// SERVER asks it, never the page: one league at most every 20 s, only while some page is asking, the answer shared by
// everyone. A read that fails is answered from the last copy for a few minutes, then with nothing; whatever comes is
// outside data, so every field is checked and cut to size (parseBoard), and anything odd is left out, never shown as an
// error. Nothing about a person goes with a request: a plain browser's name and the league, nothing else.
// Logos go through /api/scores/img (the page's pictures are our own origin's): only addresses a scoreboard or a team list
// named, on ESPN's picture host, asked of its resizer at the size the page draws them.
//
// Each person's choices are kept with them (config.scores.people[who key]: the account and Plex Home profile, as pins),
// friends' too; a friend who is gone takes theirs (forget).
import * as config from './config.js';
import * as who from './who.js';
import { readCapped } from './netguard.js';

export const on = () => process.env.SCORES !== '0';
// Where the scoreboards are (override only for tests: a stand-in on this machine).
const SRC = () => (process.env.SCORES_URL || 'https://site.api.espn.com/apis/site/v2/sports').replace(/\/+$/, '');
const EVERY = 20e3, STALE_FOR = 5 * 60e3, TEAMS_FOR = 24 * 3600e3, TIMEOUT = 10000, BACK_OFF = 30e3;
const MAX_ANSWER = 4 * 1024 * 1024, MAX_PIC = 200 * 1024, MAX_GAMES = 80, MAX_TEAMS = 1000, MAX_FAVS = 30;
const UA = 'Mozilla/5.0 (compatible)'; // (a plain one: nothing of this server or its people)

// The leagues offered, in the strip's order: our id, ESPN's path, the strip's short name and Settings' full one.
export const LEAGUES = [
  { id: 'nfl', path: 'football/nfl', short: 'NFL', name: 'NFL' },
  { id: 'nba', path: 'basketball/nba', short: 'NBA', name: 'NBA' },
  { id: 'nhl', path: 'hockey/nhl', short: 'NHL', name: 'NHL' },
  { id: 'mlb', path: 'baseball/mlb', short: 'MLB', name: 'MLB' },
  { id: 'cfb', path: 'football/college-football', short: 'NCAAF', name: 'College football' },
  { id: 'cbb', path: 'basketball/mens-college-basketball', short: 'NCAAM', name: 'College basketball' },
  { id: 'epl', path: 'soccer/eng.1', short: 'EPL', name: 'Premier League' },
  { id: 'mls', path: 'soccer/usa.1', short: 'MLS', name: 'MLS' },
];
const BY_ID = new Map(LEAGUES.map(l => [l.id, l]));

// ---- Reading an answer -------------------------------------------------------------------------------------------------
// Text from outside: no control characters, trimmed, at most `max` long.
const text = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const idOf = (v) => { const s = text(v, 40); return /^[\w-]{1,40}$/.test(s) ? s : ''; };
// A picture's address, only on ESPN's picture host (or, in a test, the stand-in's own), https unless it is the stand-in's.
const PIC_HOST = /^a\d?\.espncdn\.com$/i;
export function picUrl(v) {
  try {
    const u = new URL(String(v || ''));
    if (u.username || u.password || String(v).length > 400) return null;
    const stand = process.env.SCORES_URL ? new URL(SRC()) : null;
    if (u.protocol === 'https:' && PIC_HOST.test(u.hostname) && !u.port) return u.href;
    if (stand && u.origin === stand.origin) return u.href;
  } catch {}
  return null;
}
// A league's logo: the one drawn for dark backgrounds where there is one.
function logoOf(logos) {
  const list = (Array.isArray(logos) ? logos : []).filter(l => l && typeof l === 'object');
  const rel = (l) => (Array.isArray(l.rel) ? l.rel.map(String) : []);
  const pick = list.find(l => rel(l).includes('dark')) || list.find(l => rel(l).includes('default')) || list[0];
  return pick ? picUrl(pick.href) : null;
}
const STATES = new Set(['pre', 'in', 'post']);
/** One league's scoreboard answer as the strip draws it: {id, name, logo, games: [{id, state, detail, start, teams: [{id,
 *  abbr, name, score, logo}]}]}, the away team first. A game without two teams, a state or an id is left out; an answer
 *  that isn't a scoreboard gives no games. `league`: one of LEAGUES. Exported for the test. */
export function parseBoard(j, league) {
  const out = { id: league.id, name: league.short, logo: null, games: [] };
  if (!j || typeof j !== 'object') return out;
  const lg = Array.isArray(j.leagues) && j.leagues[0] && typeof j.leagues[0] === 'object' ? j.leagues[0] : {};
  out.logo = logoOf(lg.logos);
  const seen = new Set();
  for (const e of Array.isArray(j.events) ? j.events : []) {
    if (out.games.length >= MAX_GAMES) break;
    const c = e && Array.isArray(e.competitions) ? e.competitions[0] : null;
    if (!c || typeof c !== 'object') continue;
    const id = idOf(e.id), st = ((c.status || e.status || {}).type) || {}, state = String(st.state || '');
    if (!id || seen.has(id) || !STATES.has(state)) continue;
    const cs = (Array.isArray(c.competitors) ? c.competitors : []).filter(x => x && typeof x === 'object' && x.team && typeof x.team === 'object');
    if (cs.length !== 2) continue;
    const away = cs.find(x => x.homeAway === 'away'), home = cs.find(x => x.homeAway === 'home');
    const pair = away && home && away !== home ? [away, home] : cs; // (no home and away said: as listed)
    const teams = pair.map(x => {
      const score = text(typeof x.score === 'object' && x.score ? x.score.displayValue : x.score, 8);
      return { id: idOf(x.team.id), abbr: text(x.team.abbreviation, 8), name: text(x.team.displayName || x.team.name, 60),
        score: /^[\w.\/()+-]{1,8}$/.test(score) ? score : '', logo: picUrl(x.team.logo) };
    });
    if (teams.some(t => !t.abbr && !t.name)) continue;
    for (const t of teams) if (!t.abbr) t.abbr = t.name.slice(0, 4).toUpperCase();
    const start = Date.parse(String(e.date || c.date || ''));
    seen.add(id);
    out.games.push({ id, state, detail: text(st.shortDetail || st.detail || st.description, 40), start: Number.isFinite(start) ? start : 0, teams });
  }
  return out;
}
/** A league's team list answer as Settings' search reads it: [{id, abbr, name, logo}], by name. Exported for the test. */
export function parseTeams(j) {
  const lg = j && Array.isArray(j.sports) && j.sports[0] && Array.isArray(j.sports[0].leagues) ? j.sports[0].leagues[0] : null;
  const out = [], seen = new Set();
  for (const x of (lg && Array.isArray(lg.teams) ? lg.teams : []).slice(0, MAX_TEAMS)) {
    const t = x && x.team && typeof x.team === 'object' ? x.team : null;
    const id = t ? idOf(t.id) : '';
    if (!id || seen.has(id)) continue;
    const name = text(t.displayName || t.name, 60), abbr = text(t.abbreviation, 8);
    if (!name) continue;
    seen.add(id);
    const logos = Array.isArray(t.logos) ? t.logos.filter(l => l && typeof l === 'object') : [];
    const rel = (l) => (Array.isArray(l.rel) ? l.rel.map(String) : []);
    const pick = logos.find(l => rel(l).includes('default')) || logos[0];
    out.push({ id, abbr: abbr || name.slice(0, 4).toUpperCase(), name, logo: pick ? picUrl(pick.href) : null });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ---- Asking ESPN -------------------------------------------------------------------------------------------------------
const named = new Set(); // every picture address an answer has named (the picture route serves only these)
const MAX_NAMED = 6000;
function name(u) { if (!u || named.has(u)) return; named.add(u); if (named.size > MAX_NAMED) named.delete(named.values().next().value); }
async function ask(pathAndQuery) {
  const r = await fetch(SRC() + pathAndQuery, { headers: { 'User-Agent': UA, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) });
  if (!r.ok) { if (r.body) r.body.cancel().catch(() => {}); throw Object.assign(new Error(`answered ${r.status}`), { status: 502 }); }
  return JSON.parse((await readCapped(r, MAX_ANSWER)).toString('utf8'));
}
// (Said once a minute at most, a league and what went wrong: never a person, never an address.)
let warnedAt = 0;
const warn = (what, err) => { if (Date.now() - warnedAt < 60e3) return; warnedAt = Date.now(); console.warn(`Scores: ${what}: ${err && err.name === 'TimeoutError' ? `no answer in ${TIMEOUT / 1000} s` : (err && err.message) || 'failed'}`); };

// One scoreboard per league, for everyone: read again once it is 20 s old and someone asks; a failed read keeps the last
// copy for five minutes from when it was read, then nothing. After a failed read the source isn't asked again for 30 s
// (BACK_OFF: one refusing isn't asked on every poll of every strip), the last copy or nothing answering meanwhile.
const boards = new Map(); // league id -> {at, data, job, failedAt}
function board(l) {
  const hit = boards.get(l.id), now = Date.now();
  if (hit && hit.data && now - hit.at < EVERY) return Promise.resolve(hit.data);
  if (hit && hit.job) return hit.job;
  if (hit && hit.failedAt && now - hit.failedAt < BACK_OFF) return Promise.resolve(hit.data && now - hit.at < STALE_FOR ? hit.data : null);
  const entry = hit || { at: 0, data: null, job: null, failedAt: 0 };
  boards.set(l.id, entry);
  entry.job = ask(`/${l.path}/scoreboard`).then(j => {
    const data = parseBoard(j, l);
    name(data.logo); for (const g of data.games) for (const t of g.teams) name(t.logo);
    entry.data = data; entry.at = Date.now(); entry.failedAt = 0;
    return data;
  }, err => {
    warn(`${l.short} scores`, err);
    entry.failedAt = Date.now();
    if (entry.data && Date.now() - entry.at < STALE_FOR) return entry.data;
    entry.data = null;
    return null;
  }).finally(() => { entry.job = null; });
  return entry.job;
}
const teamLists = new Map(); // league id -> {at, list, job, failedAt}
function teams(l) {
  const hit = teamLists.get(l.id), now = Date.now();
  if (hit && hit.list && now - hit.at < TEAMS_FOR) return Promise.resolve(hit.list);
  if (hit && hit.job) return hit.job;
  if (hit && hit.failedAt && now - hit.failedAt < BACK_OFF) return Promise.resolve(hit.list || []); // (as a scoreboard's: not asked again for 30 s)
  const entry = hit || { at: 0, list: null, job: null, failedAt: 0 };
  teamLists.set(l.id, entry);
  entry.job = ask(`/${l.path}/teams?limit=${MAX_TEAMS}`).then(j => {
    const list = parseTeams(j);
    for (const t of list) name(t.logo);
    entry.list = list; entry.at = Date.now(); entry.failedAt = 0;
    return list;
  }, err => {
    warn(`${l.short} teams`, err);
    if (entry.list) { entry.at = Date.now() - TEAMS_FOR + 10 * 60e3; return entry.list; } // (the last list, asked again in ten minutes)
    entry.failedAt = Date.now();
    return [];
  }).finally(() => { entry.job = null; });
  return entry.job;
}

// ---- What the page is sent ----------------------------------------------------------------------------------------------
const imgUrl = (u) => (u ? `/api/scores/img?u=${encodeURIComponent(u)}` : null);
/** This person's leagues' games now: {on, settings, leagues: [{id, name, logo, games}]}, only leagues with games (the
 *  strip draws them as their settings say, so a change made on another screen reaches it with its next ask). */
export async function now() {
  const m = mine();
  if (!m.on) return { on: false, settings: m, leagues: [] };
  const got = await Promise.all(LEAGUES.filter(l => m.leagues.includes(l.id)).map(l => board(l).catch(() => null)));
  return { on: true, settings: m, leagues: got.filter(b => b && b.games.length).map(b => ({ ...b, logo: imgUrl(b.logo), games: b.games.map(g => ({ ...g, teams: g.teams.map(t => ({ ...t, logo: imgUrl(t.logo) })) })) })) };
}
/** A few real games for the picture on the What's new slide, whether or not the person has Scores on: the first of their
 *  leagues that has any (asked for as the strip's are, so at most every 20 s a league). {league: {name, logo}, games} or {}. */
export async function sample() {
  for (const l of LEAGUES.filter(x => mine().leagues.includes(x.id))) {
    const b = await board(l).catch(() => null);
    if (b && b.games.length) return { league: { name: b.name, logo: imgUrl(b.logo) }, games: b.games.slice(0, 3).map(g => ({ state: g.state, detail: g.detail, teams: g.teams.map(t => ({ abbr: t.abbr, score: t.score, logo: imgUrl(t.logo) })) })) };
  }
  return {};
}
/** A league's teams for Settings' search: [{id, abbr, name, logo}]. */
export async function teamsOf(id) {
  const l = BY_ID.get(String(id));
  if (!l) throw Object.assign(new Error('No such league'), { status: 404 });
  return (await teams(l)).map(t => ({ ...t, logo: imgUrl(t.logo) }));
}
/** The leagues offered, for Settings: [{id, name, logo}] (a logo where a scoreboard has been read). */
export const catalogue = () => LEAGUES.map(l => { const b = boards.get(l.id); return { id: l.id, name: l.name, logo: imgUrl(b && b.data && b.data.logo) }; });

// A logo: only one an answer named, from ESPN's resizer at the size asked (snapped, so a few sizes are kept), kept here a
// day for everyone, 200 kB at most. {type, body} or null. Strips asking for the same one at once share one fetch of it.
const SIZES = [48, 96, 160];
const pics = new Map(); // `${size}|${address}` -> {at, type, body}
const fetching = new Map(); // `${size}|${address}` -> its fetch under way
const MAX_PICS = 500;
export async function image(q) {
  const u = String((q || {}).u || '');
  if (!named.has(u) || !picUrl(u)) return null;
  const want = Math.max(Number(q.w) || 0, Number(q.h) || 0) || 96, size = SIZES.find(s => s >= want) || SIZES[SIZES.length - 1];
  const k = `${size}|${u}`, hit = pics.get(k);
  if (hit && Date.now() - hit.at < TEAMS_FOR) return hit;
  if (fetching.has(k)) return fetching.get(k);
  const job = fetchPic(k, u, size).finally(() => fetching.delete(k));
  fetching.set(k, job);
  return job;
}
async function fetchPic(k, u, size) {
  const url = new URL(u);
  // (ESPN's resizer takes the picture's path; a combiner address already names its picture in `img`.)
  const at = PIC_HOST.test(url.hostname) ? `https://a.espncdn.com/combiner/i?${new URLSearchParams({ img: url.pathname === '/combiner/i' ? url.searchParams.get('img') || '' : url.pathname, w: String(size), h: String(size), transparent: 'true' })}` : u;
  try {
    const r = await fetch(at, { headers: { 'User-Agent': UA }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) });
    const type = r.ok ? String(r.headers.get('content-type') || '') : '';
    if (!/^image\/(png|jpeg|webp|gif)$/.test(type.split(';')[0].trim())) { if (r.body) r.body.cancel().catch(() => {}); return null; }
    const pic = { at: Date.now(), type: type.split(';')[0].trim(), body: await readCapped(r, MAX_PIC) };
    pics.delete(k); pics.set(k, pic);
    if (pics.size > MAX_PICS) pics.delete(pics.keys().next().value);
    return pic;
  } catch (err) { warn('a logo', err); return null; }
}

// ---- Each person's own -------------------------------------------------------------------------------------------------
export const DEFAULTS = Object.freeze({ on: false, leagues: ['nfl', 'nba', 'nhl'], teams: [], favFirst: true, move: 'scroll', spoilers: true });
/** Settings as kept: `patch` checked field by field over `base` (a field that isn't right keeps base's). Exported for the test. */
export function clean(patch, base = DEFAULTS) {
  const p = patch && typeof patch === 'object' ? patch : {}, out = { ...DEFAULTS, ...base };
  for (const k of ['on', 'favFirst', 'spoilers']) if (typeof p[k] === 'boolean') out[k] = p[k];
  if (p.move === 'scroll' || p.move === 'page') out.move = p.move;
  if (Array.isArray(p.leagues)) out.leagues = LEAGUES.map(l => l.id).filter(id => p.leagues.slice(0, 50).includes(id));
  if (Array.isArray(p.teams)) {
    const seen = new Set();
    out.teams = p.teams.slice(0, 200).filter(t => t && typeof t === 'object' && BY_ID.has(String(t.league)) && idOf(t.id))
      .map(t => ({ league: String(t.league), id: idOf(t.id), abbr: text(t.abbr, 8), name: text(t.name, 60) }))
      .filter(t => { const k = `${t.league}|${t.id}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, MAX_FAVS);
  }
  return { on: out.on, leagues: out.leagues, teams: out.teams, favFirst: out.favFirst, move: out.move, spoilers: out.spoilers };
}
const people = () => (config.get().scores || {}).people || {};
/** This person's settings. */
export const mine = () => clean(people()[who.ctx().key] || {});
export function setMine(patch) {
  const next = clean(patch, mine());
  config.update({ scores: { ...(config.get().scores || {}), people: { ...people(), [who.ctx().key]: next } } });
  return next;
}
/** A friend who is switched off or declined: what is kept for them goes. */
export function forget(uid) { config.dropKeys('scores', who.keyOf(uid)); }
