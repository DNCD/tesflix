// Live TV: the channel guide. One list for every provider a person has added (and Plex Channels, when they have turned it
// on): groups with the same name are one group, Favorites and Recent hold channels from all of them, and a channel says
// which provider it is from only where two share a name.
import { $, esc, enc } from './util.js';
import { goTo, routeNow } from './util.js';
import { backdrop, chrome } from './app.js';
import { allSections, api, clock, liveSources, sized, view } from './core.js';
import { playHref, skeletonChannels } from './cards.js';
import { handChannels } from './playback.js';

// ---- Live TV ------------------------------------------------------------------------

export let tvTimer = null;
// A group's rows are drawn a batch at a time, more as the end of the list comes near (as YouTube TV's guide draws its
// channels), so a long provider list scrolls as smoothly as a short one.
const BATCH = 40;
let seen = null, ends = null; // the observers of the list on screen: rows waiting for their guide, and the end of the list

// A channel's now and next. One whose guide comes later (`later`: Plex Channels, asked for once the row is in view)
// holds their place with placeholders of the same height; `hold` keeps that height once they have come, so nothing moves.
function guideHtml(c, now, hold) {
  const next = c.next ? `<div class="next muted">Next ${clock(c.next.start)} · ${esc(c.next.title)}</div>` : hold ? '<div class="next">&nbsp;</div>' : '';
  if (c.now) {
    const pct = c.now.stop > c.now.start ? Math.min(100, Math.max(0, (now - c.now.start) / (c.now.stop - c.now.start) * 100)) : 0;
    return `<div class="now">${esc(c.now.title)} <span class="muted">· until ${clock(c.now.stop)}</span></div><div class="bar-prog"><i data-w="${pct}"></i></div>${next}`;
  }
  if (c.later) return '<div class="now"><span class="sk sk-line"></span></div><div class="bar-prog"><i data-w="0"></i></div><div class="next"><span class="sk sk-line short"></span></div>';
  return hold ? `<div class="now muted">No guide for this channel</div><div class="bar-prog"></div>${next}` : '<div class="muted">No guide for this channel</div>';
}
const rowHtml = (c, i, now) => `<div class="chan-row" data-ch="${i}">
    <a class="chan-main" href="${playHref(c)}" data-i="${i}">
      <div class="chan-logo">${c.logo ? `<img loading="lazy" src="${sized(c.logo, 176, 176)}" alt="">` : `<span>${esc((c.name || '?').slice(0, 3))}</span>`}</div>
      <div class="chan-text">
        <div class="t">${c.num ? `<span class="num">${c.num}</span>` : ''}${esc(c.name)}${c.from ? `<span class="from">${esc(c.from)}</span>` : ''}</div>
        <div data-guide>${guideHtml(c, now, 'later' in c)}</div>
      </div></a>
    <button class="star${c.fav ? ' on' : ''}" data-fav="${esc(c.id)}" data-sk="${esc(c.sk)}" aria-label="${c.fav ? 'Remove from favorites' : 'Add to favorites'}" aria-pressed="${c.fav}">${c.fav ? '★' : '☆'}</button>
  </div>`;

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
  let shown = 0, gen = 0;
  const load = async () => {
    if (!routeNow().startsWith('#/tv')) return;
    const r = await api(`/api/src/tv/live/channels?group=${enc(group)}`).catch(err => ({ error: err.message }));
    const el = $('chans');
    if (!el) return;
    const my = ++gen;
    if (seen) seen.disconnect();
    if (ends) ends.disconnect();
    if (r.error) { el.innerHTML = `<p class="err">${esc(r.error)}</p>`; return; }
    if (!r.channels.length) {
      el.innerHTML = `<p class="muted">${group === ':fav' ? 'Tap ☆ on a channel to keep it here.' : group === ':recent' ? 'Channels you watch show up here.' : 'This group is empty.'}</p>`;
      return;
    }
    const list = r.channels, now = Date.now();
    // Rows waiting for their guide are asked for once the list rests with them in view (rows a quick scroll only passed
    // aren't), together (24 at most an ask, each source its own), and filled in where they stand.
    const want = new Map(), inView = new Set();
    let soon = null;
    const fill = async () => {
      for (const [sk, ids] of want) {
        want.delete(sk);
        const all = [...ids];
        for (let i = 0; i < all.length; i += 24) {
          const part = all.slice(i, i + 24);
          const got = await api(`/api/src/${enc(sk)}/live/guide?ids=${enc(part.join(','))}`).catch(() => ({ channels: [] }));
          if (my !== gen) return;
          const by = new Map((got.channels || []).map(x => [x.id, x]));
          list.forEach((c, n) => {
            if (c.sk !== sk || !part.includes(c.id)) return;
            const x = by.get(c.id) || {};
            Object.assign(c, { now: x.now || null, next: x.next || null, later: false });
            const box = el.querySelector(`.chan-row[data-ch="${n}"] [data-guide]`);
            if (box) box.innerHTML = guideHtml(c, Date.now(), true);
          });
        }
      }
    };
    seen = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((es, io) => {
      for (const e of es) if (e.isIntersecting) inView.add(e.target); else inView.delete(e.target);
      clearTimeout(soon);
      soon = setTimeout(() => {
        for (const row of inView) {
          io.unobserve(row);
          const c = list[Number(row.dataset.ch)];
          if (!c || !c.later || my !== gen) continue;
          if (!want.has(c.sk)) want.set(c.sk, new Set());
          want.get(c.sk).add(c.id);
        }
        inView.clear();
        fill();
      }, 250);
    }, { rootMargin: '300px 0px' });
    const watchRows = (from) => { if (seen) el.querySelectorAll('.chan-row[data-ch]').forEach(row => { if (Number(row.dataset.ch) >= from && list[Number(row.dataset.ch)].later) seen.observe(row); }); };
    // (Drawn again each minute: as many rows as were there, so the page keeps its place.)
    shown = Math.min(list.length, Math.max(BATCH, shown));
    el.innerHTML = `${list.slice(0, shown).map((c, i) => rowHtml(c, i, now)).join('')}<div class="grid-end" id="chans-end"></div>`;
    watchRows(0);
    if (shown < list.length && typeof IntersectionObserver !== 'undefined') {
      ends = new IntersectionObserver((es, io) => {
        if (!es.some(e => e.isIntersecting) || my !== gen) return;
        const from = shown;
        $('chans-end').insertAdjacentHTML('beforebegin', list.slice(from, from + BATCH).map((c, i) => rowHtml(c, from + i, Date.now())).join(''));
        shown = Math.min(list.length, from + BATCH);
        watchRows(from);
        if (shown >= list.length) io.disconnect();
      }, { rootMargin: '900px 0px' });
      ends.observe($('chans-end'));
    } else if (shown < list.length) { // (no way to see the end come near: the rest drawn at once)
      $('chans-end').insertAdjacentHTML('beforebegin', list.slice(shown).map((c, i) => rowHtml(c, shown + i, now)).join(''));
      shown = list.length;
    }
    // The list as shown goes to the player with the channel tapped: the steering wheel's next and previous go along it.
    const ring = list.map(c => ({ sk: c.sk, id: c.id, name: c.num ? `${c.num} ${c.name}` : c.name }));
    const open = (c) => { goTo(playHref(c), true); return new Promise(res => setTimeout(res, 50)); }; // (as a tap does; the player has the new one once the address has moved)
    el.onclick = async (e) => {
      const a = e.target.closest('.chan-main');
      if (a) { handChannels(ring, Number(a.dataset.i), open); return; }
      const b = e.target.closest('[data-fav]');
      if (!b) return;
      const on = !b.classList.contains('on');
      await api(`/api/src/${b.dataset.sk}/live/fav`, { body: { id: b.dataset.fav, on } }).catch(() => {});
      b.classList.toggle('on', on); b.textContent = on ? '★' : '☆'; b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Remove from favorites' : 'Add to favorites');
    };
    clearTimeout(tvTimer);
    tvTimer = setTimeout(load, 60000);
  };
  await load();
}
