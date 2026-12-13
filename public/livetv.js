// Live TV: the channel guide. One list for every provider a person has added: groups with the same
// name are one group, Favorites and Recent hold channels from all of them, and a channel says which
// provider it is from only where two share a name.
import { $, esc, enc } from './util.js';
import { goTo, routeNow } from './util.js';
import { backdrop, chrome } from './app.js';
import { allSections, api, clock, liveSources, sized, view } from './core.js';
import { playHref, skeletonChannels } from './cards.js';
import { handChannels } from './playback.js';

// ---- Live TV ------------------------------------------------------------------------

export let tvTimer = null;
// #/tv, #/tv/<group>. (An older address named a provider first, #/tv/<source>/<group>: its group is still read.)
export async function showTv(a, b) {
  const live = liveSources();
  if (!live.length) { goTo('#/', true); return; }
  let group = b !== undefined ? b : live.some(s => s.id === a) ? undefined : a;
  await allSections();
  chrome(true, 'tv');
  backdrop(null);
  const g = await api('/api/src/tv/live/groups');
  if (!group || (!group.startsWith(':') && !g.groups.some(x => x.name === group))) group = g.favorites ? ':fav' : g.recent ? ':recent' : (g.groups[0] || {}).name || ':fav';
  const rail = [
    `<a class="rail-item${group === ':fav' ? ' on' : ''}" href="#/tv/${enc(':fav')}">★ Favorites <span>${g.favorites}</span></a>`,
    `<a class="rail-item${group === ':recent' ? ' on' : ''}" href="#/tv/${enc(':recent')}">Recent <span>${g.recent}</span></a>`,
    ...g.groups.map(x => `<a class="rail-item${x.name === group ? ' on' : ''}" href="#/tv/${enc(x.name)}">${esc(x.name)} <span>${x.count}</span></a>`),
  ].join('');
  view.innerHTML = `<div class="tv"><nav class="rail glass" aria-label="Channel groups">${rail}</nav><div class="chan-list" id="chans">${skeletonChannels()}</div></div>`;
  const load = async () => {
    if (!routeNow().startsWith('#/tv')) return;
    const r = await api(`/api/src/tv/live/channels?group=${enc(group)}`).catch(err => ({ error: err.message }));
    const el = $('chans');
    if (!el) return;
    if (r.error) { el.innerHTML = `<p class="err">${esc(r.error)}</p>`; return; }
    if (!r.channels.length) {
      el.innerHTML = `<p class="muted">${group === ':fav' ? 'Tap ☆ on a channel to keep it here.' : group === ':recent' ? 'Channels you watch show up here.' : 'This group is empty.'}</p>`;
      return;
    }
    const now = Date.now();
    el.innerHTML = r.channels.map(c => {
      const pct = c.now && c.now.stop > c.now.start ? Math.min(100, Math.max(0, (now - c.now.start) / (c.now.stop - c.now.start) * 100)) : 0;
      return `<div class="chan-row">
        <a class="chan-main" href="${playHref(c)}">
          <div class="chan-logo">${c.logo ? `<img loading="lazy" src="${sized(c.logo, 176, 176)}" alt="">` : `<span>${esc((c.name || '?').slice(0, 3))}</span>`}</div>
          <div class="chan-text">
            <div class="t">${c.num ? `<span class="num">${c.num}</span>` : ''}${esc(c.name)}${c.from ? `<span class="from">${esc(c.from)}</span>` : ''}</div>
            ${c.now ? `<div class="now">${esc(c.now.title)} <span class="muted">· until ${clock(c.now.stop)}</span></div><div class="bar-prog"><i data-w="${pct}"></i></div>` : '<div class="muted">No guide for this channel</div>'}
            ${c.next ? `<div class="next muted">Next ${clock(c.next.start)} · ${esc(c.next.title)}</div>` : ''}
          </div></a>
        <button class="star${c.fav ? ' on' : ''}" data-fav="${esc(c.id)}" data-sk="${esc(c.sk)}" aria-label="${c.fav ? 'Remove from favorites' : 'Add to favorites'}" aria-pressed="${c.fav}">${c.fav ? '★' : '☆'}</button>
      </div>`;
    }).join('');
    // The list as shown goes to the player with the channel tapped: the steering wheel's next and previous go along it.
    const ring = r.channels.map(c => ({ sk: c.sk, id: c.id, name: c.num ? `${c.num} ${c.name}` : c.name }));
    const open = (c) => { goTo(playHref(c), true); return new Promise(res => setTimeout(res, 50)); }; // (as a tap does; the player has the new one once the address has moved)
    el.querySelectorAll('.chan-main').forEach((a, i) => { a.addEventListener('click', () => handChannels(ring, i, open)); });
    el.querySelectorAll('[data-fav]').forEach(b => {
      b.onclick = async () => {
        const on = !b.classList.contains('on');
        await api(`/api/src/${b.dataset.sk}/live/fav`, { body: { id: b.dataset.fav, on } }).catch(() => {});
        b.classList.toggle('on', on); b.textContent = on ? '★' : '☆'; b.setAttribute('aria-pressed', String(on));
      };
    });
    clearTimeout(tvTimer);
    tvTimer = setTimeout(load, 60000);
  };
  await load();
}
