// The logo of the service something plays from. In the player it leads the line over the title; in a multi-view each tile
// wears its own. The full logo, as on the shelves (icons.js LOGOS), each sized so all look as big as one another: squeezed
// into a small tile, the long ones (Crunchyroll, Disney+, HBO Max, Hulu) couldn't be read in the vehicle (2026-12-16). A Live
// TV provider has no logo: its tile from Settings. '' where there is nothing to show.
import { LOGOS } from './icons.js';
import { sources } from './core.js';
import { SERVICES } from './services.js';
import { kindTile, svcTile } from './settings.js'; // (each imports the other's kin: none is used until something plays)

const kindOf = (sk) => (sources().find(x => x.id === sk) || { kind: sk }).kind;
/** A logo `size` px in its lettering (LOGOS f), no taller than 1.6 times that, its width kept to its own shape. */
export function logoAt(id, size) {
  const l = LOGOS[id]; if (!l) return '';
  const h = Math.min(l.f, 1.6) * size, [, w0, h0] = /width="([\d.]+)" height="([\d.]+)"/.exec(l.svg), px = (n) => Math.round(n * 10) / 10;
  // (Its gradients by names of its own: the shelf's copy of the same logo can be in a part of the page that isn't drawn.)
  return l.svg.replace(/width="[\d.]+" height="[\d.]+"/, `width="${px(h * w0 / h0)}" height="${px(h)}"`).replace(/(id="|url\(#|href="#)tc-/g, '$1tm-');
}
export function markOf(sk, size = 17) {
  if (!sk || sk === 'multi' || sk === 'test') return '';
  const l = logoAt(kindOf(sk), size); if (l) return l;
  const s = sources().find(x => x.id === sk); if (s) return kindTile(s);
  const v = SERVICES.find(x => x.id === sk);
  return v ? svcTile(v) : '';
}
/** Is `name` only what the logo already says ("Plex" beside Plex's)? A server's own name isn't. */
export const markSays = (sk, name) => { const k = kindOf(sk), v = SERVICES.find(x => x.id === k); return !!(LOGOS[k] && v && name && v.name.toLowerCase() === String(name).toLowerCase()); };
