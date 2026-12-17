// A game's sound, and the vehicle's own Now Playing card while one is on. One mute for every service (Xbox Cloud Gaming, a
// console of the person's, GeForce NOW and its advertisements, a PC): the button at the top right (soundBtn), the card's
// button and the steering wheel's all turn it. A game can't be paused, so the card's button is the mute, and next and
// previous do nothing. Each game starts with its sound on; GeForce NOW's goes on as its advertisements were left.
import { ICONS } from './icons.js';
import { api } from './core.js';
import { cardMeta, keepMedia, keepPlaying, mediaButtons, noPosition } from './util.js';
import { music, musicCard, musicPlaying } from './music.js';
import { current, videoCard, videoOn } from './playback.js'; // (each imports the other's kin: none is used until a game is opened)

let quiet = false;
const told = new Set();
export const quietNow = () => quiet;
/** Told whenever the mute is turned: fn(quiet). Returns how to stop. */
export function onQuiet(fn) { told.add(fn); return () => told.delete(fn); }
export function setQuiet(on) {
  quiet = !!on;
  for (const b of document.querySelectorAll('[data-gsnd]')) draw(b);
  if (held) keepPlaying(!quiet);
  for (const fn of told) fn(quiet);
}
function draw(b) {
  b.innerHTML = quiet ? ICONS.speakerOff : ICONS.speaker;
  b.setAttribute('aria-label', quiet ? 'Unmute' : 'Mute'); b.setAttribute('aria-pressed', String(quiet));
  b.classList.toggle('on', quiet);
}
/** The mute, the same for every service: beside the button in the corner (style.css .game-snd). */
export const soundBtn = () => `<button class="glass-btn game-snd${quiet ? ' on' : ''}" type="button" data-gsnd aria-label="${quiet ? 'Unmute' : 'Mute'}" aria-pressed="${quiet}">${quiet ? ICONS.speakerOff : ICONS.speaker}</button>`;
document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-gsnd]')) { e.stopPropagation(); setQuiet(!quiet); } }, true);

// ---- The card --------------------------------------------------------------------------------------------------------
const BY = { xbox: 'Xbox Cloud Gaming', xhome: 'Xbox Remote Play', gfn: 'GeForce NOW', ps: 'PS Remote Play' };
let what = null, held = false, timer = 0;
// (Music or a film of TesFlix's own playing beside the game has the card and the wheel. Paused or over, it gives way, and has
// them back when it goes on or the game ends.)
const busy = () => musicPlaying() || videoOn();
const giveBack = () => { if (music.player) musicCard(); else if (current) videoCard(); keepPlaying(busy()); };
function claim() {
  held = true;
  keepMedia('game', true);
  mediaButtons({ isPaused: quietNow, play: () => setQuiet(false), pause: () => setQuiet(true), own: true }); // (own: the browser pausing the page by itself doesn't mute it, util.js startKeep)
  noPosition();
  keepPlaying(!quiet);
  if (what.ready) cardMeta({ title: what.title, artist: what.by, copy: true }, what.pics[0], what.pics[1]);
}
/** A game is on (or its wait): named on the card with its cover, until endCard(). The same game again changes nothing. */
export function nameCard(kind, id, name, where) {
  const key = `${kind}|${id}|${name}`;
  if (what && what.key === key) return;
  const me = what = { key, title: name || (kind === 'ps' ? 'PlayStation' : kind === 'xhome' ? 'Xbox' : 'Game'), by: BY[kind] || where || 'Gaming PC', pics: [], ready: false };
  const turn = () => { if (busy()) { if (held) { held = false; keepMedia('game', false); giveBack(); } } else if (!held) claim(); };
  clearInterval(timer); timer = setInterval(turn, 2000);
  held = false; turn();
  // (Its cover first, for three seconds at most: the card takes a picture only with the title it is named with, util.js cardMeta.)
  Promise.race([covers(kind, id).catch(() => []), new Promise(r => setTimeout(r, 3000, []))]).then(p => { if (what !== me) return; me.pics = p.filter(Boolean); me.ready = true; if (held && !busy()) claim(); else turn(); });
}
export function endCard() { clearInterval(timer); timer = 0; what = null; if (held) { held = false; keepMedia('game', false); giveBack(); } }

/** A game's pictures, the best first: its tall cover, then its wide picture. A console's: the game last played on it. */
async function covers(kind, id) {
  if (kind === 'xbox') { const g = ((await api('/api/xbox/games')).games || []).find(x => x.id === id), at = (u) => (u ? `${u}${u.includes('?') ? '&' : '?'}w=600` : ''); return g ? [at(g.poster), at(g.titled || g.art)] : []; } // (kept as large as 4K)
  if (kind === 'gfn') { const g = ((await api('/api/gfn/games')).games || []).find(x => String(x.id) === String(id)); return g ? [g.poster, g.art] : []; }
  if (kind === 'pc') {
    const [pc, ...key] = String(id).split(':'), p = ((await api('/api/games')).pcs || []).find(x => x.id === pc), g = p && p.games.find(x => x.key === key.join(':'));
    return !g ? [] : [Number(g.steam) ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${Number(g.steam)}/library_600x900.jpg` : '', g.art];
  }
  const a = (await api('/api/games/art'))[`${kind}:${id}`];
  return a ? [a.art] : [];
}
