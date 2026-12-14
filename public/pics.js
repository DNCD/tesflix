// Pictures, wherever the app draws them: the vehicle's pages and the phone's remote (each loads this once).
import { esc } from './util.js';

// ---- A picture that doesn't load -----------------------------------------------------------------
// No script lives in the markup (the server's content policy forbids it), so a picture that fails is seen to here, once:
// one marked `data-onerr` is swapped as it asks (its name, as a card with no picture shows it; or taken away), and any
// other is hidden where it stands, so what is behind it shows (each thumbnail's own empty look, as when there is no
// picture at all) instead of the browser's broken-picture mark. Nothing is asked for again, and nothing moves.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG') return;
  const how = img.dataset.onerr;
  if (!how) { if (!img.onerror) img.classList.add('img-gone'); return; } // (one with its own handler sees to itself)
  if (how === 'remove') return img.remove();
  const el = document.createElement(how === 'h1' ? 'h1' : 'span');
  if (how === 'noart') el.className = 'noart';
  if (how === 'cwname') el.className = 'cw-name';
  el.textContent = img.dataset.name || img.alt; // (a card's picture has no alt text: its name is written under it)
  img.replaceWith(el);
}, true);

// ---- A Live TV channel's logo tile ---------------------------------------------------------------
// Plex Channels' logos are drawn for Plex's own dark pages (many are white lettering on nothing): theirs sit on a dark
// tile, a provider's on the white one its logos are mostly drawn for. Once a logo has loaded it is looked at, once:
// lettering on nothing that would hardly show on its tile (dark on the dark one, white on the white one) gets the other
// tile, and every later drawing of that logo, anywhere (the Live TV guide, search, Home, the phone), has it from the start.
// A logo is drawn with logoAttrs(c) on its <img> and its tile carries `data-tile` and tileClass(c).
const tiles = new Map(); // logo address -> true: on the dark tile
let looker = null;
/** Is this channel's logo on the dark tile? */
export const darkTile = (c) => (c && c.logo && tiles.has(c.logo) ? tiles.get(c.logo) : !!c && c.sk === 'plexlive');
export const tileClass = (c) => (darkTile(c) ? ' on-dark' : '');
export const logoAttrs = (c) => (c && c.logo ? ` data-logo="${esc(c.logo)}"` : '');
function lookAt(img) {
  const tile = img.closest('[data-tile]'), u = img.dataset.logo;
  if (!tile || !u || tiles.has(u)) { if (tile && u && tiles.has(u)) tile.classList.toggle('on-dark', tiles.get(u)); return; }
  let dark = tile.classList.contains('on-dark');
  try {
    looker = looker || document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    looker.canvas.width = looker.canvas.height = 16;
    looker.clearRect(0, 0, 16, 16); looker.drawImage(img, 0, 0, 16, 16);
    const d = looker.getImageData(0, 0, 16, 16).data;
    let lit = 0, ink = 0, clear = 0;
    for (let k = 0; k < d.length; k += 4) { const al = d[k + 3] / 255; if (al < 0.1) clear++; ink += al; lit += al * (0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]) / 255; }
    if (clear >= 32 && ink >= 4) { const l = lit / ink; if (l > 0.62) dark = true; else if (l < 0.35) dark = false; } // (artwork with a plate of its own, or in colour: its tile as it was)
  } catch {}
  tiles.set(u, dark);
  tile.classList.toggle('on-dark', dark);
}
document.addEventListener('load', (e) => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG') return;
  if (img.classList.contains('img-gone')) img.classList.remove('img-gone'); // (given another picture since, which loaded)
  if (img.dataset.logo) lookAt(img);
}, true);
