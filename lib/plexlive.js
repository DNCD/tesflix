// Plex Channels: Plex's free live channels (the ones its apps list under Live TV), as one more source on TesFlix's Live
// TV page, beside a person's own providers. Each person reads them with their own Plex sign-in (the owner's, a friend's,
// a Plex Home profile's token): on once they add it in Settings, off when they turn it off there. Their favourites,
// recent channels and hidden groups are kept with them (config.plexLive.people[person]).
//
// Plex's channel service answers the lineup (about 700 channels), its categories (the Live TV page's groups) and each
// channel's guide, one channel and one day per request. The lineup is kept for hours; a guide only for the channels a
// screen shows, as it shows them (guide() below, asked by public/livetv.js), never for the whole lineup.
//
// The token goes to Plex's channel service only. A channel's address carries it, and so do the addresses its list of
// picture sizes names, so what ffmpeg is given is the relay's address on this machine (lib/guardrelay.js, lib/sources.js):
// never a token on ffmpeg's command line, in a log line or in what the page is sent.
import * as config from './config.js';
import * as who from './who.js';
import * as plex from './plex.js';
import { guideAt, nowNext } from './iptv.js';
import { guardedFetch, readCapped } from './netguard.js';

const EPG = (process.env.PLEX_EPG_URL || 'https://epg.provider.plex.tv').replace(/\/+$/, ''); // override only for tests
export const ID = 'plexlive', NAME = 'Plex Channels';
const LINEUP_FOR = 6 * 3600e3, GUIDE_FOR = 30 * 60e3, GUIDE_FAILED_FOR = 2 * 60e3;
const MAX_ANSWER = 16 * 1024 * 1024, AT_ONCE = 4, MAX_ASK = 24, MAX_DAYS = 3000;

// ---- Each person's own -------------------------------------------------------------------------
const people = () => (config.get().plexLive || {}).people || {};
const mine = () => people()[who.acct()] || {};
function setMine(patch) {
  const all = { ...people(), [who.acct()]: { ...mine(), ...patch } };
  config.update({ plexLive: { ...(config.get().plexLive || {}), people: all } });
}
/** Has this person turned Plex Channels on, and do they have a Plex sign-in to read them with? */
export const enabled = () => !!mine().on && plex.linked();
export function setEnabled(on) {
  setMine({ on: !!on });
  if (!on) lineups.delete(who.ctx().key);
}
/** This person's source, as lib/sources.js lists it (never a token). */
export function source() {
  const m = mine();
  return { id: ID, kind: ID, name: NAME, favorites: m.favorites || [], recent: m.recent || [], recentAt: m.recentAt || {}, hiddenGroups: m.hiddenGroups || [] };
}
export function setHidden(groups) { setMine({ hiddenGroups: (Array.isArray(groups) ? groups : []).map(String).slice(0, 200) }); }
export function toggleFavorite(channel, on) {
  const id = String(channel).replace(/^live\./, '');
  const set = new Set(mine().favorites || []);
  if (on) set.add(id); else set.delete(id);
  setMine({ favorites: [...set].slice(-500) });
}
export function touchRecent(channel) {
  const id = String(channel).replace(/^live\./, ''), m = mine();
  const recent = [id, ...(m.recent || []).filter(x => x !== id)].slice(0, 20);
  setMine({ recent, recentAt: Object.fromEntries(recent.map(x => [x, x === id ? Date.now() : (m.recentAt || {})[x] || 0])) });
}
/** A friend who is switched off or declined: what is kept for them goes. */
export function forget(uid) {
  const m = who.keyOf(uid);
  config.dropKeys('plexLive', m);
  for (const k of [...lineups.keys()]) if (m(k)) lineups.delete(k);
}

// ---- Asking Plex's channel service --------------------------------------------------------------
// Said as plex.js says its failures: which side, at which step; never an address or a token.
const secs = (ms) => `${Math.round(ms / 100) / 10} s`;
const timedOut = (e) => !!e && (e.name === 'TimeoutError' || (!!e.cause && e.cause.name === 'TimeoutError'));
async function ask(pathAndQuery, step, { token = true, timeout = 15000 } = {}) {
  let r;
  try { r = await fetch(EPG + pathAndQuery, { headers: plex.headers(token ? plex.account().token : null), signal: AbortSignal.timeout(timeout) }); }
  catch (err) {
    const late = timedOut(err);
    throw Object.assign(new Error(late ? 'Plex’s channel service didn’t answer in time. Try again.' : 'Plex’s channel service couldn’t be reached. Try again.'),
      { status: late ? 504 : 502, raw: `Plex’s channel service ${late ? `didn’t answer in ${secs(timeout)}` : `couldn’t be reached: ${(err && err.cause && err.cause.code) || (err && err.code) || (err && err.name) || 'failed'}`} (${step})` });
  }
  if (!r.ok) {
    if (r.body) r.body.cancel().catch(() => {});
    if (r.status === 401) throw Object.assign(new Error('Plex didn’t take your sign-in for its channels. Sign in to Plex again.'), { status: 401, raw: `Plex’s channel service answered 401 (${step})` });
    throw Object.assign(new Error('Plex’s channel service didn’t answer. Try again.'), { status: 502, raw: `Plex’s channel service answered ${r.status} (${step})` });
  }
  try { return JSON.parse((await readCapped(r, MAX_ANSWER)).toString('utf8')); }
  catch { throw Object.assign(new Error('Plex’s channel service sent something that isn’t a valid answer.'), { status: 502, raw: `Plex’s channel service sent no valid answer (${step})` }); }
}

// ---- The lineup ------------------------------------------------------------------------------------
const listOf = (j) => { const m = (j && j.MediaContainer) || {}; return Array.isArray(m.Channel) ? m.Channel : Array.isArray(m.Metadata) ? m.Metadata : []; };
const PART = /^\/library\/parts\/[\w.-]{1,120}\.m3u8$/;
/** The service's answers made into the Live TV page's channels: {live: [{id, name, logo, groups, num, grid, part}], order}.
 *  `feature`: GET / (its grid's categories); `featured`: the Featured lineup, when there is one. A channel that is hidden,
 *  has DRM or no list to play is left out. Its groups are the categories its genres match, in Plex's order. Exported for the test. */
export function parseLineup(channels, feature, featured) {
  const grid = ((((feature || {}).MediaProvider || {}).Feature) || []).find(f => f && f.type === 'grid') || {};
  const cats = (grid.GridChannelFilter || []).filter(f => f && f.genreRatingKey && f.title).map(f => ({ key: String(f.genreRatingKey), title: String(f.title).trim() }));
  const top = (grid.PromotedGridChannelFilter || [])[0];
  const topName = top && top.title ? String(top.title).trim() : '';
  const topIds = new Set(featured ? listOf(featured).map(c => String(c && c.id)) : []);
  const live = [], seen = new Set();
  for (const c of listOf(channels)) {
    if (!c || c.hidden) continue;
    const media = Array.isArray(c.Media) ? c.Media : [];
    if (!media.length || media.some(m => !m || m.drm)) continue;
    const m = media[0];
    if (m.protocol && m.protocol !== 'hls') continue;
    const part = ((m.Part || [])[0] || {}).key;
    const id = String(c.id || '');
    if (!PART.test(String(part || '')) || !/^[A-Za-z0-9_-]{1,100}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const genres = new Set((c.genreRatingKeys || []).map(String));
    const groups = [...(topName && topIds.has(id) ? [topName] : []), ...cats.filter(k => genres.has(k.key)).map(k => k.title)];
    live.push({
      id, name: String(c.title || c.shortTitle || c.slug || 'Channel').trim().slice(0, 80),
      logo: /^https?:\/\//i.test(String(c.thumb || '')) ? String(c.thumb) : null,
      group: groups[0] || 'Other', groups: groups.length ? groups : ['Other'], num: Number(c.vcn) || 0,
      grid: /^[\w-]{1,64}$/.test(String(c.gridKey || '')) ? String(c.gridKey) : '', part,
    });
  }
  return { live, order: [...(topName && topIds.size ? [topName] : []), ...cats.map(k => k.title)] };
}

const lineups = new Map(); // who key (account + profile: each has its own token) -> {at, data, job}
async function load() {
  const [feature, channels] = await Promise.all([
    ask('/', 'listing Plex’s channel categories', { token: false }).catch(() => null), // (without them every channel is under Other)
    ask('/lineups/plex/channels', 'listing Plex’s channels'),
  ]);
  const grid = ((((feature || {}).MediaProvider || {}).Feature) || []).find(f => f && f.type === 'grid') || {};
  const top = (grid.PromotedGridChannelFilter || [])[0];
  const featured = top && /^\/lineups\/[\w/?=&.-]{1,200}$/.test(String(top.key || '')) ? await ask(top.key, 'listing Plex’s featured channels').catch(() => null) : null;
  const l = parseLineup(channels, feature, featured);
  l.byId = new Map(l.live.map(c => [c.id, c]));
  l.logos = new Set(l.live.map(c => c.logo).filter(Boolean));
  return l;
}
/** This person's lineup, kept for hours. One that can't be read again is answered from the last copy (and asked again in
 *  five minutes); one never read says why. */
async function lineup() {
  const k = who.ctx().key, hit = lineups.get(k);
  if (hit && hit.data && Date.now() - hit.at < LINEUP_FOR) return hit.data;
  if (hit && hit.job) return hit.data || hit.job;
  const entry = { at: hit ? hit.at : 0, data: hit ? hit.data : null, job: null };
  entry.job = load().then(data => { entry.data = data; entry.at = Date.now(); return data; }, err => {
    console.warn(`Plex Channels: ${err.raw || err.message}`);
    if (!entry.data) { lineups.delete(k); throw err; } // (a failure is not an answer to keep)
    entry.at = Date.now() - LINEUP_FOR + 5 * 60e3;
    return entry.data;
  }).finally(() => { entry.job = null; });
  lineups.set(k, entry);
  return entry.data || entry.job;
}
export async function summary() { const l = await lineup(); return { channels: l.live.length, movies: 0, series: 0 }; }
export async function refresh() { lineups.delete(who.ctx().key); return summary(); }

// ---- Guides ----------------------------------------------------------------------------------------
/** One channel's guide for one day, as {start, stop, title} in ms (each airing of a programme; a show's episode by the
 *  show's name). Exported for the test. */
export function parseGrid(j) {
  const out = [];
  for (const m of ((j && j.MediaContainer) || {}).Metadata || []) {
    if (!m) continue;
    const title = String((m.type === 'episode' && m.grandparentTitle) || m.title || '').trim();
    for (const a of m.Media || []) {
      const start = Number(a && a.beginsAt) * 1000, stop = Number(a && a.endsAt) * 1000;
      if (title && stop > start) out.push({ start, stop, title });
    }
  }
  out.sort((a, b) => a.start - b.start);
  return out.filter((p, i) => !i || p.start !== out[i - 1].start);
}
// A guide is the same for everyone: kept once per channel and day (asked with the person's own token), for half an hour.
const days = new Map(); // `${grid key}|${YYYY-MM-DD}` -> {at, list, failed, job}
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
let running = 0;
const waiting = [];
async function inTurn(fn) { // (at most AT_ONCE asks at a time, from everyone together)
  if (running >= AT_ONCE) await new Promise(r => waiting.push(r)); else running++;
  try { return await fn(); } finally { const next = waiting.shift(); if (next) next(); else running--; }
}
let warnedAt = 0;
const fresh = (e) => !!e && !e.job && Date.now() - e.at < (e.failed ? GUIDE_FAILED_FOR : GUIDE_FOR);
function day(grid, date) {
  const k = `${grid}|${date}`, hit = days.get(k);
  if (hit && (hit.job || fresh(hit))) return hit.job || Promise.resolve(hit.list);
  const entry = { at: 0, list: hit ? hit.list : [], failed: false, job: null };
  entry.job = inTurn(() => ask(`/grid?${new URLSearchParams({ channelGridKey: grid, date })}`, 'reading a channel’s guide', { timeout: 10000 }))
    .then(j => { entry.list = parseGrid(j); entry.failed = false; }, err => {
      entry.failed = true;
      if (Date.now() - warnedAt > 60e3) { warnedAt = Date.now(); console.warn(`Plex Channels: ${err.raw || err.message}`); }
    })
    .then(() => { entry.at = Date.now(); entry.job = null; return entry.list; });
  days.delete(k);
  days.set(k, entry);
  if (days.size > MAX_DAYS) days.delete(days.keys().next().value);
  return entry.job;
}
// The days a moment's now and next can be in: its own, the one before (a programme begun before midnight) and the one after.
const daysAround = (at) => [dayOf(at - 86400e3), dayOf(at), dayOf(at + 86400e3)];
const join = (lists) => { const all = lists.flat().sort((a, b) => a.start - b.start); return all.filter((p, i) => !i || p.start !== all[i - 1].start); };
/** A channel's programmes around a moment, asked for where they aren't kept. */
async function around(c, at = Date.now()) {
  if (!c.grid) return [];
  const [before, today, after] = daysAround(at);
  let list = await day(c.grid, today);
  if (!list.some(p => p.start <= at && p.stop > at)) list = join([await day(c.grid, before), list]);
  if (!list.some(p => p.start > at)) list = join([list, await day(c.grid, after)]);
  return list;
}
/** What is kept of a channel's guide around now, without asking: {list, stale} (stale: part of it is missing or old). */
function kept(c, at = Date.now()) {
  if (!c.grid) return { list: [], stale: false };
  const held = daysAround(at).map(d => days.get(`${c.grid}|${d}`));
  const list = join(held.map(e => (e ? e.list : [])));
  const nn = nowNext(list, at);
  return { list, stale: !fresh(held[1]) || !nn.now || !nn.next };
}
const nowOf = (nn) => ({ now: nn.now ? { title: nn.now.title, start: nn.now.start, stop: nn.now.stop } : null, next: nn.next ? { title: nn.next.title, start: nn.next.start } : null });

// ---- What the vehicle asks for --------------------------------------------------------------------
const imgUrl = (u) => `/api/src/${ID}/img?u=${encodeURIComponent(u)}`;
export async function liveGroups(src = source()) {
  const l = await lineup();
  const counts = new Map(l.order.map(n => [n, 0]));
  for (const c of l.live) for (const g of c.groups) counts.set(g, (counts.get(g) || 0) + 1);
  const hidden = new Set(src.hiddenGroups || []);
  return {
    favorites: (src.favorites || []).filter(id => l.byId.has(id)).length,
    recent: (src.recent || []).filter(id => l.byId.has(id)).length,
    groups: [...counts].filter(([, n]) => n > 0).map(([name, count]) => ({ name, count, hidden: hidden.has(name) })),
  };
}
/** A group's channels, as lib/iptv.js gives them. Now and next come from what is kept; a channel whose guide isn't kept
 *  (or is old) says `later: true`, and the page asks for it once the channel is in view (guide()). Every channel here
 *  carries `later`, so the page keeps the room for now and next on its rows. */
export async function liveChannels(src = source(), group) {
  const l = await lineup();
  let list;
  if (group === ':fav') list = (src.favorites || []).map(id => l.byId.get(id)).filter(Boolean);
  else if (group === ':recent') list = (src.recent || []).map(id => l.byId.get(id)).filter(Boolean);
  else list = l.live.filter(c => c.groups.includes(group));
  const fav = new Set(src.favorites || []), now = Date.now();
  return {
    channels: list.slice(0, 400).map(c => {
      const k = kept(c, now);
      return {
        sk: ID, id: `live.${c.id}`, name: c.name, num: c.num || undefined, fav: fav.has(c.id), at: (src.recentAt || {})[c.id] || 0,
        logo: c.logo ? imgUrl(c.logo) : null, ...nowOf(nowNext(k.list, now)), later: k.stale && !!c.grid,
      };
    }),
  };
}
/** Now and next for the channels a screen shows (ids as `live.<id>`, at most MAX_ASK), each guide asked for where it isn't kept. */
export async function guide(ids) {
  const l = await lineup(), now = Date.now();
  const want = [...new Set((ids || []).map(x => String(x).replace(/^live\./, '')))].slice(0, MAX_ASK).map(id => l.byId.get(id)).filter(Boolean);
  const got = await Promise.all(want.map(async c => ({ id: `live.${c.id}`, ...nowOf(nowNext(await around(c, now), now)) })));
  return { channels: got };
}
/** What is on a channel at a moment (ms), as lib/iptv.js programmeAt says it, or null. */
export async function programmeAt(channelId, at = Date.now()) {
  const c = (await lineup()).byId.get(String(channelId));
  return c ? guideAt(await around(c, at), at) : null;
}
export async function search(q) {
  const l = await lineup(), needle = String(q).toLowerCase(), fav = new Set(mine().favorites || []);
  return l.live.filter(c => c.name.toLowerCase().includes(needle)).slice(0, 30)
    .map(c => ({ sk: ID, id: `live.${c.id}`, name: c.name, num: c.num || undefined, fav: fav.has(c.id), logo: c.logo ? imgUrl(c.logo) : null, now: null, next: null }));
}
/** A channel of this person's lineup: {name, num, channelId}. */
export async function channel(id) {
  const parts = String(id).split('.');
  const c = parts[0] === 'live' ? (await lineup()).byId.get(parts[1]) : null;
  if (!c) throw Object.assign(new Error('That channel isn’t in the lineup any more'), { status: 404 });
  return { name: c.name, num: c.num, channelId: c.id };
}
/** Where a channel's list is, with this person's token in it: for lib/sources.js to hand on through the relay, never further. */
export async function locate(id) {
  const parts = String(id).split('.');
  const c = parts[0] === 'live' ? (await lineup()).byId.get(parts[1]) : null;
  if (!c) throw Object.assign(new Error('That channel isn’t in the lineup any more'), { status: 404 });
  return { url: `${EPG}${c.part}?${new URLSearchParams({ 'X-Plex-Token': plex.account().token })}`, live: true, title: c.name, num: c.num || 0, channelId: c.id };
}
/** A channel's logo, only one this person's lineup names (from Plex's picture host: no token goes with it). */
export async function image(q) {
  const u = String((q || {}).u || '');
  const l = await lineup().catch(() => null);
  if (!l || !l.logos.has(u)) throw Object.assign(new Error('Unknown image'), { status: 404 });
  return guardedFetch(u, { headers: { 'User-Agent': 'TesFlix/0.2' }, signal: AbortSignal.timeout(10000) });
}
