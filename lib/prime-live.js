// Amazon Prime Video's live pages, read as data: Sports (/sports), News (/news) and Live TV (/livetv, with its guide).
// They carry what they draw in the same <script id="dv-web-page-hydration-data"> as the catalogue pages (lib/prime-home.js),
// with three things the catalogue pages don't have (seen 2026-12-08):
//   - live channels ("stations", widgetType LinearStationCard): an `station` with its id (amzn1.dv.gti.<uuid>), name, logo,
//     a wide picture (8:3) and its schedule, about 8 to 12 hours of programmes each with start and end (ms), name and a
//     16:9 picture. The free ones say entitlementCues.entitlementType 'Entitled' ("Watch for free") and carry a
//     playbackAction ("Watch Live"); a channel of a paid add-on says 'Unentitled' ("Free trial", "Subscribe") and has none.
//   - live events (entityType EVENT): liveInfo.status LIVE, UPCOMING or ENDED and a timeBadge ("Live at 11:30 PM UTC",
//     "Tomorrow 2:30 AM UTC", "Thu, Dec 10 12:00 AM UTC": the hidden browser's clock is UTC, and no number is given), and
//     the event's own page address (link.url, /detail/<id>). Included ones say 'Entitled' with a playbackAction.
//   - Live TV's guide: EpgGroup containers ("Your stations", the free ones first; then one per paid add-on), its category
//     chips (filters.items[0].values, each the address of the page filtered: asked from inside the page it answers with
//     the same JSON), and "Your stations"'s next channels, ten at a time, a POST of /api/paginateCollection with the
//     group's paging values (as a row's own page is: lib/prime-home.js gridMoreJs).
// How each plays (proved in the person's hidden browser, 2026-12-08): a channel at /station/<its id>, which goes on to
// /livetv and starts it in Prime Video's own player over the whole window (1024x576, its picture ~7 s behind live, an
// advert break as full-frame adverts); a live event at its own page with ?autoplay=1, as a film is.
//
// The one rule that matters, as for the catalogue: only ever show or play what the account can already watch: 'Entitled'
// with something to play. A paid channel, an event behind an add-on, an offer or a price is never read out of the page.
import { TRIM, gridNextOf, featuredOf, genresOf, logoOf, pathOf, picOf, rowsOf } from './prime-home.js';

// Run in Prime Video's page (inside each script below): a live page's containers, cut to what is drawn. Each title as
// lib/prime-home.js cuts it, plus its live state, its own page's id, and a channel's name, logo and schedule; each
// container's paging values where it has more; the page's category chips and the address of its next part.
const LIVE_TRIM = String.raw`${TRIM}
  const lv = (e) => {
    const o = ent(e);
    if (!o) return null;
    const li = e.liveInfo, s = e.station, l = e.link && typeof e.link.url === 'string' ? e.link.url : '';
    o.widgetType = e.widgetType;
    if (li && typeof li === 'object') o.liveInfo = { status: li.status, timeBadge: li.timeBadge };
    const m = /^\/detail\/([A-Za-z0-9]{6,40})(?=[/?]|$)/.exec(l); if (m) o.linkId = m[1];
    if (e.playbackAction) o.playbackAction = { videoMaterialType: e.playbackAction.videoMaterialType };
    if (s && typeof s === 'object') o.station = { id: s.id, name: s.name, logo: s.logo, heroImage: s.heroImage,
      schedule: (Array.isArray(s.schedule) ? s.schedule : []).slice(0, 48).map(a => { const md = (a && a.metadata) || {}; return { start: a && a.start, end: a && a.end, title: md.title, image: pic(md, 'image') }; }) };
    return o;
  };
  const paging = (c, b) => { const sp = b.swiftPageParameters || {}, sw = b.swiftParameters || {}; return c.paginationServiceToken ? { pageType: sp.pageType, pageId: sp.pageId, target: c.paginationTargetId, token: c.paginationServiceToken, start: c.paginationStartIndex,
    decorationScheme: sw.decorationScheme, featureScheme: sw.featureScheme, widgetScheme: sw.widgetScheme, variant: sw.variant, dynamicFeatures: sw.dynamicFeatures, jic: c.journeyIngressContext || b.journeyIngressContext } : undefined; };
  const lbox = (c, b) => ({ containerType: c.containerType, title: c.title, text: c.text, isContinueWatching: !!c.isContinueWatching, entitled: (c.entitlementCues || {}).entitledCarousel,
    seeMore: c.seeMore && c.seeMore.link && typeof c.seeMore.link.url === 'string' ? { link: { url: c.seeMore.link.url } } : undefined,
    entities: (Array.isArray(c.entities) ? c.entities : []).slice(0, 80).map(lv).filter(Boolean), paging: paging(c, b) });
  const chipsOf = (b) => { const f = b.filters && Array.isArray(b.filters.items) && b.filters.items[0]; return f && Array.isArray(f.values) ? f.values.slice(0, 40).map(v => ({ id: v.id, text: v.text, href: same(v.href), on: !!v.isCurrentlyApplied })) : []; };
  const lrows = (b) => JSON.stringify({ containers: b.containers.slice(0, 60).map(c => lbox(c, b)), next: same(b.pagination && b.pagination.url), chips: chipsOf(b) });`;

/** Run in Prime Video's page: a live page's own containers (and chips, and the address of its next part), as JSON text;
 *  null while the page carries none yet. */
export const LIVE_JS = String.raw`(() => {
  try {
    ${LIVE_TRIM}
    const el = document.getElementById('dv-web-page-hydration-data');
    if (!el) return null;
    const b = find(JSON.parse(el.textContent || 'null'), 0);
    if (!b || !b.containers.length) return null;
    return lrows(b);
  } catch { return null; }
})()`;

/** Run in Prime Video's page: a live page's next part, or a category chip's page, at this address of the site's own
 *  (pathOf), as the page asks for them, as JSON text. */
export const liveMoreJs = (u) => (pathOf(u) ? String.raw`(async () => {
  try {
    ${LIVE_TRIM}
    if (location.hostname !== 'www.primevideo.com') return null;
    const j = await ask(same(${JSON.stringify(pathOf(u))}));
    const b = j && find(j, 0);
    return b ? lrows(b) : null;
  } catch { return null; }
})()` : 'null');

/** Run in Prime Video's page: the guide's next channels, asked as its own page asks them (the group's paging values, checked
 *  by gridNextOf), as JSON text: {entities, next}. */
export const stationsMoreJs = (n) => { n = gridNextOf(n); return n ? String.raw`(async () => {
  try {
    ${LIVE_TRIM}
    if (location.hostname !== 'www.primevideo.com') return null;
    const n = ${JSON.stringify(n)};
    const p = new URLSearchParams();
    p.set('pageType', n.pageType); p.set('pageId', n.pageId); p.set('collectionType', 'Container'); p.set('paginationTargetId', n.target); p.set('serviceToken', n.token); p.set('startIndex', String(n.start));
    p.set('actionScheme', 'default'); p.set('payloadScheme', 'default');
    for (const k of ['decorationScheme', 'featureScheme']) if (n[k]) p.set(k, n[k]);
    for (const f of n.dynamicFeatures) p.append('dynamicFeatures', f);
    for (const k of ['widgetScheme', 'variant']) if (n[k]) p.set(k, n[k]);
    if (n.jic) p.set('journeyIngressContext', n.jic);
    const a = await ask('/api/paginateCollection', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-requested-with': 'XMLHttpRequest' }, body: p.toString() });
    if (!a) return null;
    const pg = a.pagination || {};
    const more = a.hasMoreItems && pg.serviceToken && pg.startIndex != null ? { ...n, token: pg.serviceToken, start: pg.startIndex } : null;
    return JSON.stringify({ entities: (Array.isArray(a.entities) ? a.entities : []).slice(0, 60).map(lv).filter(Boolean), next: more });
  } catch { return null; }
})()` : 'null'; };

const CTRL = /[\u0000-\u001f]/g;
const str = (v, max) => (typeof v === 'string' ? v.replace(CTRL, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const HOUR = 3600e3;

// A channel's id: Prime Video's own (amzn1.dv.gti.<uuid>), given to our pages as "st-<uuid>" (it fits a title id's shape).
const GTI = /^amzn1\.dv\.gti\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const OURS = /^st-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
/** Prime Video's id of a channel as ours ("st-<uuid>"); '' when it isn't one. */
export const stationId = (gti) => { const m = GTI.exec(String(gti || '')); return m ? `st-${m[1].toLowerCase()}` : ''; };
/** Our id of a channel back as Prime Video's; '' when it isn't one. */
export const stationGti = (id) => { const m = OURS.exec(String(id || '')); return m ? `amzn1.dv.gti.${m[1]}` : ''; };
/** Where a channel plays: its own page, which goes on to the guide and starts it (proved 2026-12-08). '' for anything else. */
export const stationUrl = (id) => { const g = stationGti(id); return g ? `https://www.primevideo.com/station/${g}` : ''; };

// An event's own page id, as in its link (/detail/<id>).
const LINKID = /^[A-Za-z0-9]{6,40}$/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WHEN = /^(?:live at\s+)?(?:(today|tomorrow)\s+|(?:[a-z]{3},\s+)?([a-z]{3})\s+(\d{1,2})\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s+utc$/i;
/** When an event starts, from Prime Video's words for it ("Live at 11:30 PM UTC", "Tomorrow 2:30 AM UTC", "Thu, Dec 10
 *  12:00 AM UTC"), as ms; 0 when the words aren't of that shape. `now`: the time it was read. */
export function whenOf(badge, now = Date.now()) {
  const m = WHEN.exec(str(badge, 60));
  if (!m) return 0;
  const d = new Date(now);
  let y = d.getUTCFullYear(), mo = d.getUTCMonth(), day = d.getUTCDate();
  if (m[1] && m[1].toLowerCase() === 'tomorrow') day += 1;
  else if (m[2]) {
    const i = MONTHS.indexOf(m[2].toLowerCase());
    if (i < 0) return 0;
    if (i < mo - 6) y += 1; // (January read in December is next year's)
    mo = i; day = Number(m[3]);
  }
  if (Number(m[4]) < 1 || Number(m[4]) > 12) return 0;
  let h = Number(m[4]) % 12; if (m[6].toLowerCase() === 'pm') h += 12;
  const min = Number(m[5] || 0);
  if (min > 59 || day < 1 || day > 31) return 0;
  return Date.UTC(y, mo, day, h, min);
}

/** A channel's logo, as a PNG this many pixels across. */
export const logoAt = (u, w) => { const l = logoOf(u); return l ? l.replace(/\._SX900_FMpng_\.png$/, `._SX${w}_FMpng_.png`) : ''; };
const free = (e) => !!e && typeof e === 'object' && (e.entitlementCues || {}).entitlementType === 'Entitled' && !!e.playbackAction;

/** One channel, when it is free to watch: {id, name, logo, art, small, airs: [{b, e, t, pic}]} (the programmes not yet
 *  over, in order); null otherwise. */
export function stationOf(e, now = Date.now()) {
  if (!free(e)) return null;
  const s = e.station;
  const id = s && stationId(s.id), name = s && str(s.name, 80);
  if (!id || !name) return null;
  const airs = [];
  for (const a of (Array.isArray(s.schedule) ? s.schedule : []).slice(0, 48)) {
    const b = Number(a && a.start), en = Number(a && a.end);
    if (!Number.isFinite(b) || !Number.isFinite(en) || en <= b || en - b > 24 * HOUR || en <= now) continue;
    airs.push({ b, e: en, t: str(a.title, 120) || name, pic: picOf((a.image || {}).url, 640) });
  }
  airs.sort((x, y) => x.b - y.b);
  return { id, name, logo: logoAt(s.logo, 240), art: picOf(s.heroImage, 2400), small: picOf(s.heroImage, 640), airs: airs.slice(0, 40) };
}

/** What is on a channel at a moment (ms), from its programmes as stationOf gives them (any order, repeats allowed):
 *  {title, prog: {b, e}, next: {t, b, e} or null}; null when none of them is on then. */
export function programmeAt(airs, at) {
  const list = (Array.isArray(airs) ? airs : []).filter(a => a && Number.isFinite(a.b) && Number.isFinite(a.e) && a.e > a.b).sort((x, y) => x.b - y.b);
  const i = list.findIndex(a => a.b <= at && a.e > at);
  if (i < 0) return null;
  const a = list[i], n = list.find((x, k) => k > i && x.b > a.b) || null;
  return { title: str(a.t, 120), prog: { b: a.b, e: a.e }, next: n ? { t: str(n.t, 120), b: n.b, e: n.e } : null };
}

/** One live event, when it is included: {id, name, state ('live' or 'soon'), at (when it starts, ms; 0 unknown),
 *  pic, hero, small, logo, rating, line}; null otherwise (an event behind an add-on, or one with no page of its own).
 *  Only a 'live' one is played; a 'soon' one is shown with when it starts, and nothing more. One that has ended is left out:
 *  its replay has not been seen to play. */
export function eventOf(e, now = Date.now()) {
  if (!free(e) || e.entityType !== 'EVENT') return null;
  const st = String((e.liveInfo || {}).status || '');
  const state = st === 'LIVE' ? 'live' : st === 'UPCOMING' ? 'soon' : '';
  const id = String(e.linkId || ''), name = str(e.displayTitle, 200) || str(e.title, 200);
  if (!state || !LINKID.test(id) || !name) return null;
  const im = e.images || {}, at = (k) => (im[k] || {}).url || '';
  const focus = str(((e.entitlementCues || {}).focusMessage || {}).message, 40);
  return { id, name, kind: 'Event', state, at: whenOf((e.liveInfo || {}).timeBadge, now),
    pic: picOf(at('cover') || at('hero'), 640), hero: picOf(at('hero') || at('cover'), 2400), small: picOf(at('hero') || at('cover'), 640), logo: logoOf(at('titleLogo')),
    rating: str((e.maturityRatingBadge || {}).displayText, 12), line: /^(Included with Prime|Watch for free)$/.test(focus) ? focus : '' };
}

// A category chip's short id (Prime Video's "amzn1-pv-linear-live_tab-filter-news" is "news").
const CHIP = /^[a-z0-9_-]{1,40}$/;
const chipId = (v) => { const s = String(v || '').replace(/^amzn1-pv-linear-live_tab-filter-/, '').toLowerCase(); return CHIP.test(s) ? s : ''; };

/** What LIVE_JS or liveMoreJs gave (a JSON string or the object), checked and filtered: {featured, rows, stations, paging,
 *  chips, next}; null when there is nothing usable.
 *  - featured: the page's billboard (StandardHero): free channels ({…station, kind: 'Station'}), included events and
 *    included films and shows (as lib/prime-home.js featuredOf gives them);
 *  - rows: each other container as a row: of channels ('station'), of events ('event'), or of titles in the catalogue's
 *    shapes (lib/prime-home.js rowsOf); rows with nothing watchable left out, and rows already given (`seen`);
 *  - stations: the guide's channels (every EpgGroup's free ones, each once), `paging` the values for its next ones;
 *  - chips: the guide's categories, {id, label, on, href} (href kept on the server; the paid-channels one left out). */
export function liveOf(raw, now = Date.now(), seen = new Set()) {
  try { if (typeof raw === 'string') raw = JSON.parse(raw); } catch { return null; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.containers)) return null;
  const cs = raw.containers.slice(0, 60).filter(c => c && typeof c === 'object');
  const genres = genresOf(cs);
  const featured = [], rows = [], stations = [], ids = new Set();
  let paging = null;
  for (const c of cs) {
    const ents = Array.isArray(c.entities) ? c.entities : [];
    if (c.containerType === 'StandardHero') {
      for (const e of ents.slice(0, 20)) {
        if (e && e.station) { const s = stationOf(e, now); if (s && s.art) featured.push({ ...s, kind: 'Station', hero: s.art }); continue; }
        if (e && e.entityType === 'EVENT') { const v = eventOf(e, now); if (v && v.hero) featured.push(v); continue; }
        const f = featuredOf([{ containerType: 'StandardHero', entities: [e] }], genres)[0];
        if (f) featured.push(f);
      }
      continue;
    }
    if (c.containerType === 'EpgGroup') {
      for (const e of ents) { const s = stationOf(e, now); if (s && !ids.has(s.id)) { ids.add(s.id); stations.push(s); } }
      if (!paging && c.entitled !== 'NotEntitled') paging = gridNextOf(c.paging);
      continue;
    }
    const title = str(c.title, 120) || str(c.text, 120), key = title.toLowerCase();
    if (ents.some(e => e && e.station)) {
      const items = [], had = new Set();
      for (const e of ents) { const s = stationOf(e, now); if (s && !had.has(s.id)) { had.add(s.id); items.push(s); } }
      if (items.length && title && !seen.has(key)) { seen.add(key); rows.push({ title, kind: 'station', items }); }
      continue;
    }
    if (ents.some(e => e && e.entityType === 'EVENT')) {
      const items = [], had = new Set();
      for (const e of ents) { const v = eventOf(e, now); if (v && !had.has(v.id)) { had.add(v.id); items.push(v); } }
      if (items.length && title && !seen.has(key)) { seen.add(key); rows.push({ title, kind: 'event', items }); }
      continue;
    }
    rows.push(...rowsOf([c], seen));
  }
  const chips = [], had = new Set();
  for (const v of Array.isArray(raw.chips) ? raw.chips : []) {
    const id = chipId(v && v.id), label = str(v && v.text, 40), href = pathOf(v && v.href);
    if (!id || !label || !href || had.has(id) || /subscri/i.test(id + label)) continue;
    had.add(id);
    chips.push({ id, label, on: !!v.on, href });
  }
  return { featured, rows, stations, paging, chips, next: pathOf(raw.next) };
}

/** The guide's next channels as stationsMoreJs gave them: {stations, next}, leaving out channels already given (`had`). */
export function stationsMoreOf(raw, had = new Set(), now = Date.now()) {
  try { if (typeof raw === 'string') raw = JSON.parse(raw); } catch { return { stations: [], next: null }; }
  const stations = [];
  for (const e of (raw && Array.isArray(raw.entities) ? raw.entities : []).slice(0, 60)) {
    const s = stationOf(e, now);
    if (!s || had.has(s.id) || had.size >= 400) continue;
    had.add(s.id); stations.push(s);
  }
  return { stations, next: gridNextOf(raw && raw.next) };
}
