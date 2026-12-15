// The mark of the service something plays from: the tile Settings → Sources draws for it, small. In the player it leads
// the line over the title; in a multi-view each tile wears its own. A source of the person's (Plex, YouTube, a Live TV
// provider) by its kind, a service with a page of its own (Netflix, Disney+…) by its tile; '' where there is neither.
import { sources } from './core.js';
import { SERVICES } from './services.js';
import { kindTile, svcTile } from './settings.js'; // (each imports the other's kin: none is used until something plays)

export function markOf(sk) {
  if (!sk || sk === 'multi' || sk === 'test') return '';
  const s = sources().find(x => x.id === sk);
  if (s) return kindTile(s);
  const v = SERVICES.find(x => x.id === sk);
  return v ? svcTile(v) : '';
}
