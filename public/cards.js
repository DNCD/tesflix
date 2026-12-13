// Cards, tiles and the grey placeholders shown while a page loads.
import { esc, enc } from './util.js';
import { fmt, left, sized, sources } from './core.js';
import { ICONS } from './icons.js';

// ---- Library ---------------------------------------------------------------

export const playHref = (it) => `#/play/${it.sk}/${enc(it.id)}`;
const hasPages = (sk) => { const s = sources().find(x => x.id === sk); return !!s && (s.kind === 'plex' || s.kind === 'jellyfin' || s.kind === 'stremio'); };
export const itemHref = (it) => it.type === 'playlist' ? `#/yt/pl/${enc(it.id)}` : it.type === 'collection' ? `#/coll/${it.sk}/${enc(it.id)}` : it.type === 'show' || it.type === 'season' ? `#/show/${it.sk}/${enc(it.id)}`
  : it.type === 'movie' && hasPages(it.sk) ? `#/movie/${it.sk}/${enc(it.id)}`
  : it.type === 'album' ? `#/album/${it.sk}/${enc(it.id)}` : it.type === 'artist' ? `#/artist/${it.sk}/${enc(it.id)}` : it.type === 'mplaylist' ? `#/mpl/${it.sk}/${enc(it.id)}`
  : it.type === 'podcast' ? `#/pod/${it.sk}/${enc(it.id)}` : it.type === 'track' && it.albumId ? `#/${/^sh\./.test(it.albumId) ? 'pod' : 'album'}/${it.sk}/${enc(it.albumId)}` : playHref(it);
// The title's own art fills the screen behind a show or movie page (dark toward the text). `cls`: a class of the page's
// own beside it (a film's or a show's page is laid out differently from a music page on a phone: style.css .tp-art).
export const pageArt = (url, cls = '') => url ? `<div class="page-art${cls ? ` ${cls}` : ''}" aria-hidden="true"><img src="${sized(url, 1920, 1080)}" alt="" decoding="async"></div>` : '';
export const epCode = (it) => it.parentIndex != null && it.index != null ? `S${it.parentIndex}, E${it.index}` : '';
export const progBar = (it) => it.viewOffset && it.duration ? `<div class="prog"><i data-w="${Math.min(100, it.viewOffset / it.duration * 100)}"></i></div>` : '';
/** Time left as a phone's title page and player say it: "23 min left", "1 h 17 min left" (the facts line's own words). */
export const leftLong = (s) => { s = Math.max(0, Math.round(s / 60)); return s >= 60 ? `${Math.floor(s / 60)} h ${s % 60} min left` : `${s} min left`; };
/** One episode, as a show's page lists them and an upright phone's player under its controls (`cur`: the one lit). The
 *  line under its name is its length and story on wider screens; a phone shows the length alone, or the time left of the
 *  one under way (.ep-left), and its list runs down the page (style.css .tp-eps). `attrs`: more attributes for the link. */
export const epCard = (ep, cur, attrs = '') => {
  const len = ep.duration ? `${Math.round(ep.duration / 60)} min` : '';
  const going = ep.viewOffset > 0 && !ep.watched && ep.duration > 0;
  return `<a class="ep${cur ? ' current' : ''}" href="${playHref(ep)}"${attrs}>
      <div class="art">${ep.thumb ? `<img loading="lazy" src="${sized(ep.thumb, 680, 383)}" alt="">` : `<span class="noart">${esc(ep.title)}</span>`}${progBar(ep)}${ep.watched ? '<span class="done">✓</span>' : ''}</div>
      <div class="t">${ep.index ? `${ep.index}. ` : ''}${esc(ep.title)}</div>
      <div class="d"><span class="ep-len">${len}</span>${ep.summary ? `<span class="ep-sum">${len ? ' · ' : ''}${esc(ep.summary)}</span>` : ''}${going ? `<span class="ep-left">${leftLong(ep.duration - ep.viewOffset)}</span>` : ''}</div></a>`;
};

// Items whose watched status the car can change (Plex and Jellyfin keep it; a YouTube video's place is TesFlix's own): a long
// press, or ⋯ on a show page, opens their actions. Remembered by "sk/id" for that sheet.
export const itemsByKey = new Map();
const kindOf = (sk) => (sources().find(x => x.id === sk) || {}).kind;
const keepsWatched = (it) => { const k = kindOf(it.sk); return k === 'plex' || k === 'jellyfin' ? ['movie', 'episode', 'season', 'show'].includes(it.type) : k === 'youtube' ? it.type === 'video' && !it.live : k === 'stremio' ? it.type === 'movie' || it.type === 'episode' : false; };
export function itemKey(it) {
  if (!it || !it.sk || it.id == null || !keepsWatched(it)) return '';
  const k = `${it.sk}/${it.id}`;
  // (The same video can be on a page twice, partway in Continue Watching and fresh in a row of suggestions: its place is kept.)
  const was = itemsByKey.get(k);
  itemsByKey.set(k, was && was.viewOffset && !it.viewOffset ? { ...it, viewOffset: was.viewOffset, duration: it.duration || was.duration } : it);
  return k;
}
export const itemAttr = (it) => { const k = itemKey(it); return k ? ` data-item="${esc(k)}"` : ''; };
/** A title on a service's own page (Prime Video's, Apple TV's) that keeps no watched status here: its long press offers Up
 *  Next alone. `it`: {sk, id, title, sub, pic} (pic the service's own picture, drawn in Up Next through our address). */
export function queueAttr(it) {
  if (!it || !it.sk || !it.id) return '';
  const k = `${it.sk}/${it.id}`;
  itemsByKey.set(k, { sk: it.sk, id: String(it.id), type: 'movie', title: it.title || '', sub: it.sub || '', thumb: it.pic ? `/api/src/${it.sk}/img?u=${encodeURIComponent(it.pic).replace(/'/g, '%27')}` : '', queueOnly: true });
  return ` data-item="${esc(k)}"`;
}

// showArt: an episode's card carries its show's own artwork, not a still from the episode
// (Continue Watching: the show is what is being picked).
export function card(it, wide = false, showArt = false) {
  if (it.short) return shortCard(it);
  let sub;
  if (it.type === 'video') sub = [it.live ? 'LIVE' : '', it.channel, it.viewOffset && it.duration ? left(it.duration - it.viewOffset) : it.duration ? fmt(it.duration) : ''].filter(Boolean).join(' · ');
  else if (wide) sub = it.type === 'episode' ? [epCode(it), it.title].filter(Boolean).join(' · ') : [it.year || '', it.viewOffset && it.duration ? left(it.duration - it.viewOffset) : ''].filter(Boolean).join(' · ');
  else if (it.type !== 'video') sub = it.type === 'episode' ? [epCode(it), it.title].filter(Boolean).join(' · ') : it.type === 'season' ? it.title : (it.year || '');
  const [w, h] = wide ? [600, 338] : [300, 450];
  const art = wide ? ((showArt && it.type === 'episode' && it.bg) || it.art || it.thumb) : (it.poster || it.thumb);
  // Posters are named after the show; the line under says which season or episode.
  const title = it.type === 'episode' && it.grandparent ? it.grandparent : it.type === 'season' && (it.parent || it.grandparent) ? (it.parent || it.grandparent) : it.title;
  // Continue Watching: the title's own logo artwork sits on the picture, and then the name
  // isn't written again underneath. (A logo that fails to load becomes the name, on the picture.)
  const logo = showArt && wide && art && it.logo ? `<span class="cw-shade" aria-hidden="true"></span><img class="cw-logo" loading="lazy" src="${sized(it.logo, 480, 200)}" alt="${esc(title)}" data-onerr="cwname">` : '';
  return `<a class="card${wide ? ' wide' : ''}${logo ? ' has-logo' : ''}" href="${itemHref(it)}"${itemAttr(it)}${logo ? ` aria-label="${esc([title, sub].filter(Boolean).join(', '))}"` : ''}>
    <div class="art">${art ? `<img loading="lazy" src="${sized(art, w, h)}" alt="" data-onerr="noart" data-name="${esc(it.title)}">` : `<span class="noart">${esc(it.title)}</span>`}
      ${logo}${progBar(it)}${it.unwatched ? `<span class="badge">${it.unwatched}</span>` : ''}</div>
    ${logo ? '' : `<div class="t">${esc(title)}</div>`}<div class="s">${esc(sub)}</div></a>`;
}

// A live stream on YouTube's Live tab: the picture with a Live tag, two lines of title,
// and the channel's picture, name and how many are watching.
export function liveCard(it) {
  const by = [it.channel, it.watching ? `${it.watching} watching` : ''].filter(Boolean).join(' · ');
  return `<a class="card wide yl-card" href="${itemHref(it)}"${itemAttr(it)}>
    <div class="art"><img loading="lazy" src="${sized(it.art || it.thumb, 600, 338)}" alt=""><span class="yl-tag"><i></i>Live</span></div>
    <div class="t yl-t">${esc(it.title)}</div>
    <div class="s yl-by">${it.avatar ? `<img src="${esc(it.avatar)}" alt="" loading="lazy">` : ''}<span>${esc(by)}</span></div></a>`;
}

// Shorts: tall cards, like YouTube's Shorts shelf.
function shortCard(it) {
  return `<a class="card short" href="${playHref(it)}"><div class="art"><img loading="lazy" src="${sized(it.thumb, 300, 534)}" alt=""></div>
    <div class="t">${esc(it.title)}</div><div class="s">${esc(it.channel || '')}</div></a>`;
}
export const shortsRow = (list) => list.length ? `<h2><span class="shorts-ico" aria-hidden="true">${ICONS.shorts}</span>Shorts</h2><div class="row">${list.map(shortCard).join('')}</div>` : '';

export function channelTile(c) {
  return `<a class="card chan" href="${playHref(c)}"><div class="art">${c.logo ? `<img loading="lazy" src="${sized(c.logo, 240, 240)}" alt="">` : `<span class="noart">${esc(c.name)}</span>`}</div>
    <div class="t">${esc(c.name)}</div><div class="s">${esc(c.now ? c.now.title : '')}</div></a>`;
}

// Grey placeholders in the shape of what's coming (hero, rows of posters).
export const skeletonRows = (n) => Array.from({ length: n }, () => `<div class="sk sk-h2"></div><div class="row sk-row">${'<div class="card"><div class="art sk"></div><div class="sk sk-line"></div></div>'.repeat(10)}</div>`).join('');
export const skeletonHome = () => `<section class="hero sk" aria-label="Loading"></section>${skeletonRows(3)}`;
export const skeletonGrid = () => `<div class="grid">${'<div class="card"><div class="art sk"></div><div class="sk sk-line"></div></div>'.repeat(18)}</div>`;
const skWide = '<div class="card wide"><div class="art sk"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div></div>';
export const skeletonVideos = (n = 12) => `<div class="vgrid sk-row" aria-label="Loading">${skWide.repeat(n)}</div>`;
export const skeletonWideCards = (n = 6) => skWide.repeat(n);
export const skeletonShow = () => `<div class="show-head" aria-label="Loading"><div class="txt sk-row"><div class="sk sk-title"></div><div class="sk sk-line sk-meta"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div><div class="sk sk-btn"></div></div></div>
  <div class="chips sk-row">${'<span class="sk sk-chip"></span>'.repeat(4)}</div>
  <div class="eps sk-row">${'<div class="ep"><div class="art sk"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div></div>'.repeat(6)}</div>`;
export const skeletonChannels = (n = 8) => '<div class="sk sk-chan"></div>'.repeat(n);

// ---- The live guide (.epg: YouTube TV's and Prime Video's) -------------------------------------------------
// Its channels scroll in their own box, which takes the height the page has left: the page itself doesn't move, so its
// heading stays clear of the bar, and the box ends above the tab bar. With room for fewer than three rows the box is a
// screen high and the page scrolls to it. Measured as the guide is drawn and when the window changes size.
export function fitGuide() {
  const sc = document.querySelector('.epg-in'), view = document.querySelector('.view');
  if (!sc || !view) return;
  const rail = document.querySelector('.tv .rail'), beside = !!rail && getComputedStyle(rail).position === 'sticky';
  sc.style.height = '0px'; if (beside) rail.style.maxHeight = '0px';
  const rest = view.getBoundingClientRect().bottom + scrollY, fit = Math.floor(innerHeight - rest);
  sc.style.height = `${fit >= 3 * 113 ? fit : Math.max(240, innerHeight - 276)}px`;
  if (beside) rail.style.maxHeight = fit >= 3 * 113 ? `${sc.closest('.epg').offsetHeight}px` : '';
}
addEventListener('resize', () => fitGuide());
