// Games: the Games page and a game's page, adding a PlayStation or a PC, and playing a
// PS5 or PC game full screen (the stream itself is game.js).
import { gfnSocket } from './gfn-stream.js';
import { askWhere } from './follow.js';
import { $, autoGameLevel, enc, esc, GAME_STEPS } from './util.js';
import { nameCard, endCard, onQuiet, quietNow, setQuiet, soundBtn } from './gamesound.js';
import { goTo, routeNow } from './util.js';
import { touchController } from './touchpad.js';
import { hevcSupported, playGame } from './game.js';
import { pcInput } from './pcinput.js';
import { backdrop, chrome, lastArt, route } from './app.js';
import { GAME_QUALITY, PLAY_DARK, api, pref, session, smooth, toast, view } from './core.js';
import { BRAND, ICONS } from './icons.js';
import { SERVICES } from './services.js';
import { skeletonGrid, skeletonRows } from './cards.js';
import { swipeable, turns } from './billboard.js';
import { CLOSE_SVG, pairInto, setupPage, waitLine } from './setup.js';
import { carId, publishState } from './phones.js';

// ---- Games ------------------------------------------------------------------------
// Gaming PCs set up with TesFlix for PC (tesflix…/pc on the PC). The PC shows a
// code; typing it here links the PC. PlayStation comes later.

// One set of words for every PC and console: Ready · Playing · Resting · Off.
const STATUS = { ready: 'Ready', playing: 'Playing', resting: 'Resting', off: 'Off' };
const OFF_PILL = '<span class="g-status off"><span class="dot"></span>Off</span>';
export function setStatus(el, s) {
  if (!el) return;
  const dev = el.closest('.g-dev'); if (dev) dev.dataset.st = s; // (the light on its spine, on the Games page's shelf)
  el.className = 'g-status ' + s;
  el.innerHTML = `<span class="dot"></span>${STATUS[s]}`;
}

export const PC_SVG = ICONS.pc.replace('width="22" height="22"', 'width="34" height="34"');
export const PAD_SVG = ICONS.games.replace('width="24" height="24"', 'width="36" height="36"');
// PlayStation's four face-button shapes, drawn faintly (our own drawing, no logo).
const PS_GLYPHS = '<svg class="gp-glyphs" aria-hidden="true" viewBox="0 0 300 140" preserveAspectRatio="xMaxYMid slice"><g fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M178 22l26 26M204 22l-26 26"/><circle cx="246" cy="35" r="15"/><rect x="178" y="74" width="28" height="28" rx="3"/><path d="M246 72l17 30h-34z"/></g></svg>';

// Drawn tiles for Desktop (a little desktop) and Steam Big Picture (Steam's colors and mark).
const STEAM_PATH = 'M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012H7.54zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.253 0-2.265-1.014-2.265-2.265z';
const DESKTOP_ART = '<span class="gd-win a"></span><span class="gd-win b"></span><span class="gd-bar"><i></i><i></i><i></i><i></i><i></i></span>';
// An Xbox console's panel: the face buttons, as the PlayStation's has its shapes.
const XB_GLYPHS = '<svg class="gp-glyphs" aria-hidden="true" viewBox="0 0 300 140" preserveAspectRatio="xMaxYMid slice"><g fill="none" stroke="#fff" stroke-width="4"><circle cx="232" cy="38" r="13"/><circle cx="232" cy="98" r="13"/><circle cx="202" cy="68" r="13"/><circle cx="262" cy="68" r="13"/></g><g fill="#fff" font-size="15" font-weight="800" text-anchor="middle"><text x="232" y="43.5">Y</text><text x="232" y="103.5">A</text><text x="202" y="73.5">X</text><text x="262" y="73.5">B</text></g></svg>';
const BIGPIC_ART = `<span class="gb-mark"><svg width="44" height="44" viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="${STEAM_PATH}"></path></svg><span>BIG PICTURE</span></span>`;

function gameCard(pcId, g) {
  const drawn = g.source === 'desktop' ? DESKTOP_ART : g.source === 'bigpicture' ? BIGPIC_ART : '';
  const icon = '';
  const art = drawn || (g.art ? `<img src="${esc(g.art)}" alt="" loading="lazy" data-onerr="remove">` : '');
  const sub = { steam: 'Steam', epic: 'Epic', desktop: 'Whole screen', bigpicture: 'Steam' }[g.source] || 'PC';
  return `<button class="card g-card" data-pc="${esc(pcId)}" data-key="${esc(g.key)}" type="button">
    <div class="art g-art g-${esc(g.source)}">${art}${drawn ? '' : `<span class="g-name" aria-hidden="true">${esc(g.name)}</span>`}</div>
    <span class="t">${esc(g.name)}</span><span class="s">${sub}</span></button>`;
}

// PC games played from this car, newest first: they order the games and pick each PC's panel.
const recentPc = () => { const v = pref.get('recentPcGames', null); if (Array.isArray(v)) return v; const l = pref.get('lastPcGame', ''); return l ? [l] : []; };
function notePlayed(pcId, key) { const k = `${pcId}:${key}`; pref.set('recentPcGames', [k, ...recentPc().filter(x => x !== k)].slice(0, 60)); pref.set('lastPcGame', k); }
const isGame = (g) => g.source !== 'desktop' && g.source !== 'bigpicture';
const withArt = (g) => g.art && isGame(g);
const steamHero = (g) => g.steam ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${g.steam}/library_hero.jpg` : g.art;
// Played here recently first, then A–Z; or plain A–Z.
function orderGames(pc, list, by = 'recent') {
  const az = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  if (by !== 'recent') return [...list].sort(az);
  const rank = new Map(recentPc().filter(k => k.startsWith(pc.id + ':')).map((k, i) => [k.slice(pc.id.length + 1), i]));
  return [...list].sort((a, b) => (rank.has(a.key) ? rank.get(a.key) : 1e9) - (rank.has(b.key) ? rank.get(b.key) : 1e9) || az(a, b));
}
// The game a PC's panel offers: the last one played here (with art), else none (Big Picture leads).
const featuredGame = (pc) => { for (const k of recentPc()) { if (!k.startsWith(pc.id + ':')) continue; const g = pc.games.find(x => x.key === k.slice(pc.id.length + 1)); if (g && withArt(g)) return g; } return null; };
const ROW_MAX = 12;
// Called PS5 / PS4 (Sony's "PS5-408" adds nothing); numbered only if there are two.
// A name you gave it on the console wins.
const psNameOf = (consoles) => (c, i) => !/^PS[45]-\d+$/i.test(c.name || '') && c.name ? esc(c.name) : (c.ps5 ? 'PS5' : 'PS4') + (consoles.filter(x => x.ps5 === c.ps5).length > 1 ? ` ${i + 1}` : '');
export const pcStatus = (st) => st.online ? (st.busy ? 'playing' : 'ready') : 'off';
// Where a PlayStation is asked about: one linked at home by its id, a person's own through PSN by Sony's id for it.
const psAt = (id, what) => id.startsWith('psn:') ? `/api/ps/psn/${enc(id.slice(4))}/${what}` : `/api/games/ps/${enc(id)}/${what}`;
export const psStatus = (st) => st.app ? 'playing' : st.state === 'ready' ? 'ready' : st.state === 'standby' ? 'resting' : 'off';
function bindGameCards(pcs) {
  for (const b of view.querySelectorAll('[data-pc][data-key]')) {
    const pc = pcs.find(p => p.id === b.dataset.pc);
    const g = pc && pc.games.find(x => x.key === b.dataset.key);
    if (g) b.onclick = () => { if (withArt(g)) notePlayed(pc.id, g.key); openGame('pc', `${pc.id}:${g.key}`, g.name, pc.name); };
  }
}
function focusCard(el) {
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: smooth() });
  el.classList.add('g-focus');
  setTimeout(() => el.classList.remove('g-focus'), 2400);
}

// What each console's panel showed last, kept on this screen ({"ps:<id>" | "xhome:<id>": {name, art, logo}}): the
// panel is drawn with it at once. It is asked for afresh when the page loads, and its pictures fetched, so the
// Games page doesn't show the drawn panel first and the picture a moment later.
const artKept = () => pref.get('devArt', {});
const keepArt = (key, g) => { const all = artKept(); if (g && g.art && (all[key] || {}).art !== g.art) { all[key] = { name: g.name || '', art: g.art, logo: g.logo || '' }; pref.set('devArt', all); } };
const fetchPicture = (g) => { for (const u of [g.art, g.logo]) if (u) { const i = new Image(); i.src = u; } };
export async function warmGameArt() {
  if (session.role === 'friend' && !session.xbox && !session.psn) return;
  for (const g of Object.values(artKept())) fetchPicture(g);
  try {
    const now = await api('/api/games/art');
    for (const [key, g] of Object.entries(now || {})) { keepArt(key, g); fetchPicture(g); }
  } catch { /* the panels fall back to what was kept, or to their drawing */ }
  // The cloud services' panels: the picture of the game each will offer.
  if (session.xbox) api('/api/xbox/games').then(r => { const p = xbPicture(lastOfCloud(r.games || [], 'lastXboxGame')); if (p) fetchPicture(p); }).catch(() => {});
  if (session.gfn) api('/api/gfn/games').then(r => { const p = gfPicture(lastOfCloud((r.games || []).filter(g => g.available && g.playable === 'PLAYABLE'), 'lastGfnGame')); if (p) fetchPicture(p); }).catch(() => {});
}
// A cloud service's panel offers the game played last: the later of what the account's own record says (a game played
// in the service's own app counts) and what was started on this screen (which the record takes a while to catch up
// with). With neither, the first of the list.
const lastOfCloud = (games, key) => {
  const mine = pref.get(key, ''), mineAt = pref.get(key + 'At', 0) || 1;
  let best = null, at = 0;
  for (const g of games) { const t = Math.max(g.played || 0, g.id === mine ? mineAt : 0); if (t > at) { best = g; at = t; } }
  return best || games[0];
};
// Its backdrop: the game's wide picture with no title on it and the logo in the corner, else the one it has.
const xbPicture = (g) => (g && g.art ? { art: `${g.art}?w=1280`, logo: g.logo || '' } : null);
const gfPicture = (g) => (g && (g.hero || g.art) ? { art: g.hero || g.art, logo: g.hero ? g.logo || '' : '' } : null);
const cloudArt = (p) => (p ? `<div class="g-dev-art"><img src="${esc(p.art)}" alt="">${p.logo ? `<img class="g-dev-logo" src="${esc(p.logo)}" alt="">` : ''}</div>` : '<div class="g-dev-art g-art"></div>');
// A console panel's backdrop: the kept picture where there is one, else its drawing.
const devArt = (key, cls, drawn) => {
  const g = artKept()[key];
  return g && g.art ? `<div class="g-dev-art" data-art="${esc(g.art)}" data-drawn="${esc(cls)}"><img src="${esc(g.art)}" alt="">${g.logo ? `<img class="g-dev-logo" src="${esc(g.logo)}" alt="">` : ''}</div>` : `<div class="g-dev-art g-art ${cls}">${drawn}</div>`;
};
const keptLine = (key) => { const g = artKept()[key]; return g && g.name ? `Last played ${esc(g.name)}` : ''; };
let shelfTurn = null;
const SHELF_SECS = 5; // each source's turn (Home's billboard: the same)
export async function showGames(focus) {
  chrome(true, 'games');
  backdrop(lastArt);
  view.innerHTML = skeletonRows(1);
  const friend = session.role === 'friend'; // (a friend has cloud services only: PCs and consoles are the owner's)
  const none = { signedIn: false, games: [] };
  // A cloud service this person signed in to keeps its panel when it can't be reached or its sign-in has ended: it shows Off (failed).
  const cloud = (was) => (r) => r && r.signedIn ? r : was ? { signedIn: true, games: [], failed: true } : none;
  const [{ pcs, ps }, xb, gf, xh, pn] = await Promise.all([friend ? { pcs: [], ps: null } : api('/api/games'), api('/api/xbox/games').then(cloud(session.xbox), () => cloud(session.xbox)(null)),
    api('/api/gfn/games').then(cloud(session.gfn), () => cloud(session.gfn)(null)), session.xbox ? api('/api/xbox/consoles').catch(() => null) : null, session.psn ? api('/api/ps/psn').catch(() => null) : null]); // (each cloud service is the person's own sign-in; GeForce NOW not answering still leaves its panel)
  const xboxes = session.xbox ? ((await xh) || {}).consoles || [] : []; // (the person's own Xbox consoles with remote features on; an account with none has no such panel)
  if (!routeNow().startsWith('#/games')) return;
  // PlayStations: the owner's linked at home, then this person's own from their PlayStation account, played through PSN
  // (id "psn:…"). One that is linked at home already is played that way, and one with Remote Play off has no panel.
  const consoles = [...((ps && ps.consoles) || []), ...((pn && pn.consoles) || []).filter(c => c.remotePlay && !c.home).map(c => ({ id: 'psn:' + c.id, name: c.name, ps5: true, psn: true }))];
  if (!pcs.length && !consoles.length && !xb.signedIn && !gf.signedIn && !xboxes.length) {
    view.innerHTML = `<div class="g-empty fade-in">
      <h1>Play your games</h1>
      <div class="g-choices">
        ${friend ? '' : `<a class="g-choice glass" href="#/games/pc"><span class="sc-tile pc">${PC_SVG}</span><span class="grow"></span><b>Gaming PC</b><span>Steam, Epic or desktop</span></a>
        <a class="g-choice glass" href="#/games/ps"><span class="sc-tile ps">${BRAND.playstation}</span><span class="grow"></span><b>PlayStation</b><span>PS5 or PS4 Remote Play</span></a>`}
        ${friend && session.psnOk ? `<a class="g-choice glass" href="#/games/psn"><span class="sc-tile ps">${BRAND.playstation}</span><span class="grow"></span><b>PlayStation</b><span>Your PS5, with your own account</span></a>` : ''}
        <a class="g-choice glass" href="#/games/xbox"><span class="sc-tile xbox">${BRAND.xbox}</span><span class="grow"></span><b>Xbox</b><span>Cloud Gaming and your own console</span></a>
        <a class="g-choice glass" href="#/games/gfn"><span class="sc-tile nvidia">${BRAND.nvidia}</span><span class="grow"></span><b>GeForce NOW</b><span>Sign in with your NVIDIA account</span></a>
      </div>
      <p class="muted">${PAD_SVG.replace('width="36" height="36"', 'width="22" height="22"')}Pair a gamepad over Bluetooth.</p>
    </div>`;
    return;
  }
  // From Search, a game that isn't on this page opens its PC's full list.
  if (focus && focus.kind === 'pc') {
    const [pcId, key] = [focus.key.split(':')[0], focus.key.slice(focus.key.indexOf(':') + 1)];
    const pc = pcs.find(p => p.id === pcId);
    const g = pc && pc.games.find(x => x.key === key);
    const onPage = g && (featuredGame(pc) === g || !isGame(g) || orderGames(pc, pc.games.filter(isGame).filter(x => x !== featuredGame(pc))).slice(0, ROW_MAX).includes(g));
    if (pc && !onPage) return showGameLib(pcId, key);
  }
  const psName = psNameOf(consoles);
  // One panel per device: a PC offers the game you played last on it (Big Picture and
  // Desktop beside it); a PlayStation offers to play, or to turn on and play.
  const pcPanel = (pc) => {
    const feat = featuredGame(pc);
    const bp = pc.games.find(x => x.source === 'bigpicture');
    const desk = pc.games.find(x => x.source === 'desktop');
    const main = feat || bp || desk;
    const art = feat ? `<div class="g-dev-art"><img src="${esc(steamHero(feat))}" alt="" data-fallback="${esc(feat.art)}"></div>`
      : `<div class="g-dev-art g-art g-bigpicture"><span class="g-dev-mark">${BIGPIC_ART}</span></div>`;
    const btn = (g, primary) => `<button class="btn${primary ? '' : ' ghost'}" type="button" data-pc="${esc(pc.id)}" data-key="${esc(g.key)}">${primary ? PLAY_DARK : ''}${primary && feat ? `Play ${esc(g.name)}` : g.source === 'bigpicture' ? 'Big Picture' : g.source === 'desktop' ? 'Desktop' : esc(g.name)}</button>`;
    return `<section class="g-dev pc" data-dev="pc:${esc(pc.id)}">${art}
      <h2>${esc(pc.name)} <span class="g-status" id="gs-${esc(pc.id)}"><span class="dot"></span>Checking…</span></h2>
      ${main ? `<div class="g-dev-btns rows">${btn(main, true)}${[bp, desk].some(x => x && x !== main) ? `<div class="g-dev-alt">${[bp, desk].filter(x => x && x !== main).map(x => btn(x, false)).join('')}</div>` : ''}</div>` : '<p class="g-dev-sub">No games yet. Open TesFlix for PC and choose Refresh.</p>'}
    </section>`;
  };
  // A console's panel is named for what it is, Remote Play, as the cloud services beside it are; the console's
  // own name is the line under it, and joins the title only where a person has two of a kind to tell apart.
  const psPanel = (c, i) => `<section class="g-dev ps" data-dev="ps:${esc(c.id)}">${devArt('ps:' + c.id, 'g-ps', PS_GLYPHS)}
      <h2>PS Remote Play${consoles.length > 1 ? ` · ${psName(c, i)}` : ''} <span class="g-status" id="ps-${esc(c.id)}"><span class="dot"></span>Checking…</span></h2>
      <p class="g-dev-sub" id="ps-sub-${esc(c.id)}"${consoles.length > 1 && !keptLine('ps:' + c.id) ? ' hidden' : ''}>${[consoles.length > 1 ? '' : psName(c, i), keptLine('ps:' + c.id)].filter(Boolean).join(' · ')}</p>
      <div class="g-dev-btns"><button class="btn" type="button" data-play="${esc(c.id)}" data-name="${psName(c, i)}" id="ps-play-${esc(c.id)}">${PLAY_DARK}Play</button></div>
    </section>`;
  // A person's own Xbox (Remote Play): its screen from where it was left, so the one thing to do is play.
  const xhPanel = (c) => `<section class="g-dev xhome" data-dev="xhome:${esc(c.id)}">${devArt('xhome:' + c.id, 'g-xb', XB_GLYPHS)}
      <h2>Xbox Remote Play${xboxes.length > 1 ? ` · ${esc(c.name)}` : ''} <span class="g-status" id="xh-${esc(c.id)}"><span class="dot"></span>Checking…</span></h2>
      <p class="g-dev-sub" id="xh-sub-${esc(c.id)}" data-name="${xboxes.length > 1 ? esc(c.type) : `${esc(c.name)}${/^Xbox ./.test(c.type) ? ` · ${esc(c.type.slice(5))}` : ''}`}">${[xboxes.length > 1 ? esc(c.type) : `${esc(c.name)}${/^Xbox ./.test(c.type) ? ` · ${esc(c.type.slice(5))}` : ''}`, keptLine('xhome:' + c.id)].filter(Boolean).join(' · ')}</p>
      <div class="g-dev-btns"><button class="btn" type="button" data-xhome="${esc(c.id)}" data-name="${esc(c.name)}" id="xh-play-${esc(c.id)}">${PLAY_DARK}Play</button></div>
    </section>`;
  // Xbox Cloud Gaming: a panel that plays the game the account played last (else the first), and a row of the games the account can play.
  const xbLast = lastOfCloud(xb.games, 'lastXboxGame');
  const xbPanel = !xb.signedIn ? '' : `<section class="g-dev xbox" data-dev="xbox:cloud" data-st="${xb.failed ? 'off' : 'ready'}">${cloudArt(xbPicture(xbLast))}
      <h2>Xbox Cloud ${xb.failed ? OFF_PILL : '<span class="g-status ready"><span class="dot"></span>Ready</span>'}</h2>
      ${xb.failed ? '<p class="g-dev-sub">Not connected</p><div class="g-dev-btns"><a class="btn" href="#/games/xbox">Check sign-in</a></div>' : xbLast ? `<div class="g-dev-btns"><button class="btn" type="button" data-xbox="${esc(xbLast.id)}" data-name="${esc(xbLast.name)}">${PLAY_DARK}Play ${esc(xbLast.name)}</button></div>` : '<p class="g-dev-sub">This account has no games it can play from the cloud yet.</p>'}
    </section>`;
  const xbRow = !xb.games.length ? '' : `<section class="g-pc" data-row="xbox:cloud"><h2 class="row-title">Games on Xbox Cloud</h2>
      <div class="row g-row">${xb.games.map(g => `<button class="card g-card" data-xbox="${esc(g.id)}" data-name="${esc(g.name)}" type="button">
        <div class="art g-art">${(g.titled || g.art) ? `<img src="${esc(g.titled || g.art)}?w=480" alt="" loading="lazy" data-onerr="remove">` : ''}<span class="g-name" aria-hidden="true">${esc(g.name)}</span></div>
        <span class="t">${esc(g.name)}</span><span class="s">Xbox</span></button>`).join('')}</div></section>`;
  // GeForce NOW: the same, with the games in the account's library there that can be played now.
  // A game is asked for on a page of its own (the queue, the free membership's advertisements: gfn.js).
  const gfGames = gf.games.filter(g => g.available && g.playable === 'PLAYABLE');
  const gfHref = (g) => `#/games/gfn/play/${enc(g.id)}/${enc(g.name)}`;
  const gfLast = lastOfCloud(gfGames, 'lastGfnGame');
  const gfPanel = !gf.signedIn ? '' : `<section class="g-dev gfn" data-dev="gfn:cloud" data-st="${gf.failed ? 'off' : 'ready'}">${cloudArt(gfPicture(gfLast))}
      <h2>GeForce NOW ${gf.failed ? OFF_PILL : '<span class="g-status ready"><span class="dot"></span>Ready</span>'}</h2>
      ${gf.failed ? '<p class="g-dev-sub">Not connected</p><div class="g-dev-btns"><a class="btn" href="#/games/gfn">Check sign-in</a></div>' : gfLast ? `<div class="g-dev-btns"><a class="btn" id="gfn-go" href="${gfHref(gfLast)}">${PLAY_DARK}Play ${esc(gfLast.name)}</a></div>` : '<p class="g-dev-sub">No game in this account’s GeForce NOW library can be played yet.</p>'}
    </section>`;
  const gfRow = !gfGames.length ? '' : `<section class="g-pc" data-row="gfn:cloud"><h2 class="row-title">Games on GeForce NOW</h2>
      <div class="row g-row">${gfGames.map(g => `<a class="card g-card" href="${gfHref(g)}">
        <div class="art g-art">${g.art ? `<img src="${esc(g.art)}" alt="" loading="lazy" data-onerr="remove">` : ''}<span class="g-name" aria-hidden="true">${esc(g.name)}</span></div>
        <span class="t">${esc(g.name)}</span><span class="s">${esc(g.store)}</span></a>`).join('')}</div></section>`;
  // Each PC's games: the ones you're likely to want next, and a page with all of them.
  const pcRow = (pc) => {
    const feat = featuredGame(pc);
    const games = orderGames(pc, pc.games.filter(isGame).filter(x => x !== feat));
    if (!games.length) return '';
    const shown = games.slice(0, ROW_MAX);
    const all = pc.games.filter(isGame).length;
    const more = all > shown.length ? `<a class="card g-card g-more" href="#/games/lib/${enc(pc.id)}"><div class="art g-art"><span>See all<b>${all}</b></span></div><span class="t">All games</span><span class="s">${esc(pc.name)}</span></a>` : '';
    return `<section class="g-pc" data-games="${esc(pc.id)}" data-row="pc:${esc(pc.id)}">
      <h2 class="row-title"><a href="#/games/lib/${enc(pc.id)}">Games on ${esc(pc.name)}</a></h2>
      <div class="row g-row">${shown.map(g => gameCard(pc.id, g)).join('')}${more}</div>
    </section>`;
  };
  // The shelf: every source is a case on it. All their spines show (name, light), and one
  // is pulled out with its picture and its buttons, so a new source costs a spine's width.
  view.innerHTML = `<div class="g-devs fade-in">${consoles.map(psPanel).join('')}${pcs.map(pcPanel).join('')}${xboxes.map(xhPanel).join('')}${xbPanel}${gfPanel}</div>${pcs.map(pcRow).join('')}${xbRow}${gfRow}`;
  // A game already being waited for from here: the panel carries on with it.
  if (gfPanel) api('/api/gfn/session?here=1').then(r => { const go = $('gfn-go'); if (!r.waiting || !go) return; go.href = '#/games/gfn/play/resume'; go.innerHTML = `${PLAY_DARK}Carry on`; }).catch(() => {});
  for (const img of view.querySelectorAll('.g-dev-art img')) img.onerror = () => {
    if (img.dataset.fallback && img.src !== img.dataset.fallback) { img.src = img.dataset.fallback; return; }
    const art = img.parentElement, logo = img.classList.contains('g-dev-logo');
    img.remove();
    // A kept picture that no longer loads: the panel's own colors again (the fresh one replaces it when the console answers).
    if (!logo && art && art.dataset.drawn) { art.className = `g-dev-art g-art ${art.dataset.drawn}`; art.replaceChildren(); delete art.dataset.art; }
  };
  const lead = pcs.map(featuredGame).find(Boolean) || pcs.flatMap(pc => pc.games).find(withArt);
  backdrop(lead ? lead.art : lastArt);
  // Pulled out to begin with: the source you played last (else the first). One found playing
  // is pulled out when its status comes in, unless you have picked one yourself by then.
  const devs = view.querySelector('.g-devs');
  const secOf = (key) => [...devs.children].find(x => x.dataset.dev === key);
  let picked = false;
  const ticks = document.createElement('div'); // (Home's ticks: one per source, the one in front filling as its turn runs down)
  ticks.className = 'g-ticks';
  ticks.setAttribute('role', 'group');
  ticks.setAttribute('aria-label', 'Choose a source');
  const pull = (sec, byHand) => {
    if (!sec) return;
    if (byHand) picked = true;
    for (const x of devs.children) {
      const on = x === sec;
      x.classList.toggle('open', on);
      if (on) { x.removeAttribute('tabindex'); x.removeAttribute('role'); } else { x.tabIndex = 0; x.setAttribute('role', 'button'); }
    }
    const at = [...devs.children].indexOf(sec);
    [...ticks.children].forEach((t, j) => { t.classList.toggle('done', j < at); t.querySelector('i').style.width = ''; });
    sec.append(ticks);
    if (shelfTurn) shelfTurn.restart();
  };
  const toTop = (key) => { if (!picked) pull(secOf(key)); };
  for (const sec of devs.children) {
    const sid = sec.dataset.dev.split(':')[0];
    const svc = SERVICES.find(v => v.id === (sid === 'xhome' ? 'xbox' : sid)) || {}, t = svc.tile || {}, h2 = sec.querySelector('h2'); // (a person's console is part of their Xbox)
    const name = h2 ? h2.firstChild.textContent.trim() : svc.name || '';
    sec.setAttribute('aria-label', name);
    sec.insertAdjacentHTML('beforeend', `<div class="g-spine" aria-hidden="true"><i class="g-lamp"></i><b>${esc(name)}</b><span class="kind ${esc(t.cls || '')}">${BRAND[t.icon] || (t.icon === 'pc' ? PC_SVG : PAD_SVG)}</span></div>`);
    // A tap pulls it out. With a controller or keys, landing on a spine pulls it out and goes on to its button.
    const take = (focus) => { if (sec.classList.contains('open')) return; pull(sec, true); const b = focus && sec.querySelector('.btn'); if (b) b.focus({ preventScroll: true }); };
    sec.addEventListener('click', () => take(document.body.classList.contains('nav-on')));
    sec.addEventListener('focus', () => { if (document.body.classList.contains('nav-on')) take(true); });
  }
  // In order of name, whatever kind of source each is.
  [...devs.children].sort((a, b) => a.getAttribute('aria-label').localeCompare(b.getAttribute('aria-label'), undefined, { sensitivity: 'base', numeric: true })).forEach(x => devs.append(x));
  if (devs.children.length > 1) ticks.innerHTML = [...devs.children].map((x, j) => `<button class="bb-tick" type="button" data-tick="${j}" aria-label="Show ${esc(x.getAttribute('aria-label'))}"><span><i></i></span></button>`).join('');
  ticks.onclick = (e) => { const t = e.target.closest('[data-tick]'); if (!t) return; e.stopPropagation(); pull(devs.children[Number(t.dataset.tick)], true); }; // (not on to the case the ticks were in, which would pull itself out again)
  // A swipe across the shelf pulls out the next source (to the left) or the one before, as on Home's billboard.
  const step = (k) => { const list = [...devs.children], at = list.findIndex(x => x.classList.contains('open')); pull(list[(at + k + list.length) % list.length], true); };
  swipeable(devs, { next: () => step(1), prev: () => step(-1), many: () => devs.children.length > 1 });
  // The rows of games under the shelf stand in the same order as the cases, and stay there
  // whichever source is pulled out.
  [...devs.children].reverse().forEach(x => { const row = view.querySelector(`[data-row="${CSS.escape(x.dataset.dev)}"]`); if (row) devs.after(row); });
  pull(secOf(pref.get('lastGame', '')) || devs.firstElementChild);
  // Like Home's billboard, each source takes a turn pulled out (billboard.js turns), held as every billboard is, and while
  // a controller's ring is on the shelf or a game or sheet is in front. A tap holds nothing.
  if (shelfTurn) shelfTurn.stop();
  const openAt = () => [...devs.children].findIndex(x => x.classList.contains('open'));
  shelfTurn = turns({ secs: SHELF_SECS, alive: () => devs.isConnected,
    hold: () => devs.children.length < 2 || !!$('game') || !$('sheet').hidden || (document.body.classList.contains('nav-on') && devs.contains(document.activeElement)),
    bar: () => { const t = ticks.children[openAt()]; return t && t.querySelector('i'); },
    next: () => pull(devs.children[(openAt() + 1) % devs.children.length]) });
  bindGameCards(pcs);
  for (const b of view.querySelectorAll('[data-play]')) b.onclick = () => openGame('ps', b.dataset.play, b.dataset.name);
  for (const b of view.querySelectorAll('[data-xhome]')) b.onclick = () => openGame('xhome', b.dataset.xhome, b.dataset.name);
  for (const b of view.querySelectorAll('[data-xbox]')) b.onclick = () => { pref.set('lastXboxGame', b.dataset.xbox); pref.set('lastXboxGameAt', Date.now()); openGame('xbox', b.dataset.xbox, b.dataset.name, 'Xbox Cloud Gaming'); };
  if (focus) { // from Search: show that game or console and give it a moment of attention
    const el = focus.kind === 'ps' ? view.querySelector(`[data-dev="ps:${CSS.escape(focus.key)}"]`)
      : [...view.querySelectorAll('[data-pc][data-key]')].find(b => `${b.dataset.pc}:${b.dataset.key}` === focus.key);
    if (el && el.closest('.g-dev')) pull(el.closest('.g-dev'), true);
    if (el) focusCard(el.closest('.g-dev') || el);
  }
  for (const pc of pcs) {
    api(`/api/games/pc/${enc(pc.id)}/status`).then(st => {
      setStatus($(`gs-${pc.id}`), pcStatus(st));
      if (st.online && st.busy) toTop('pc:' + pc.id);
    }).catch(() => {});
  }
  // An Xbox console's state: what the list said when it was last asked, then asked again now. On is Ready
  // (green), its standby Resting (yellow); Off (grey) is also a console the list no longer has, and Xbox not answering.
  // A console with a game in front is Playing (blue), and says which.
  // A console's panel takes the picture of the game it has in front, or was last on: the game's wide picture with
  // its logo in the corner. The drawn panel stays until the picture has loaded, and where there is none.
  const gameArt = (key, g) => {
    const dev = view.querySelector(`.g-dev[data-dev="${CSS.escape(key)}"]`), art = dev && dev.querySelector('.g-dev-art');
    keepArt(key, g);
    if (!art || !g || !g.art || art.dataset.art === g.art) return;
    const img = new Image(); img.alt = '';
    img.onload = () => {
      if (!art.isConnected) return;
      art.dataset.art = g.art; art.className = 'g-dev-art'; art.replaceChildren(img);
      if (g.logo) { const logo = new Image(); logo.alt = ''; logo.className = 'g-dev-logo'; logo.onerror = () => logo.remove(); logo.src = g.logo; art.append(logo); }
    };
    img.src = g.art;
  };
  const lastOn = (g) => g && g.name ? `Last played ${g.name}` : '';
  const xhState = (c, now) => {
    const st = STATUS[now.state] ? now.state : 'off';
    setStatus($(`xh-${c.id}`), st);
    if (st === 'playing') toTop('xhome:' + c.id);
    const play = $(`xh-play-${c.id}`), sub = $(`xh-sub-${c.id}`);
    if (play) play.innerHTML = `${PLAY_DARK}${st === 'playing' ? 'Resume' : st === 'resting' ? 'Turn on and play' : 'Play'}`;
    if (sub) sub.textContent = [sub.dataset.name, now.app || lastOn(now.game || artKept()['xhome:' + c.id])].filter(Boolean).join(' · ');
    gameArt('xhome:' + c.id, now.game);
  };
  for (const c of xboxes) { xhState(c, c); api(`/api/xbox/consoles/${enc(c.id)}/status`).then(now => xhState(c, now), () => xhState(c, { state: 'off' })); }
  for (const c of consoles) {
    api(psAt(c.id, 'status')).then(st => {
      setStatus($(`ps-${c.id}`), psStatus(st));
      if (st.app) toTop('ps:' + c.id);
      const sub = $(`ps-sub-${c.id}`), play = $(`ps-play-${c.id}`);
      const more = st.app ? st.app : st.state === 'ready' || st.state === 'standby' ? lastOn(st.game || artKept()['ps:' + c.id]) : st.note || 'Not answering';
      if (!st.app || (st.game && st.game.name === st.app)) gameArt('ps:' + c.id, st.game);
      // The console's name (where the title doesn't already carry it), then the game it has open.
      if (sub) { sub.innerHTML = [consoles.length > 1 ? '' : psName(c, consoles.indexOf(c)), esc(more)].filter(Boolean).join(' · '); sub.hidden = !sub.innerHTML; }
      if (play) play.innerHTML = `${PLAY_DARK}${st.app ? 'Resume' : st.state === 'standby' ? 'Turn on and play' : 'Play'}`;
    }).catch(() => {});
  }
}

// All the games on one PC: Recently played or A–Z, with the A–Z bar on a long list.
export async function showGameLib(pcId, focusKey) {
  chrome(true, 'games');
  view.innerHTML = skeletonGrid();
  const { pcs } = await api('/api/games');
  if (!routeNow().startsWith('#/games')) return;
  const pc = pcs.find(p => p.id === pcId);
  if (!pc) { goTo('#/games'); return; }
  const by = pref.get('gameSort', 'recent');
  const extras = pc.games.filter(g => !isGame(g));
  const games = orderGames(pc, pc.games.filter(isGame), by);
  const lead = featuredGame(pc) || games.find(withArt);
  backdrop(lead ? lead.art : lastArt);
  view.innerHTML = `<h1>Games on ${esc(pc.name)} <span class="count">${games.length}</span></h1>
    <div class="lib-tools"><div class="chips" role="radiogroup" aria-label="Sort">${[['recent', 'Recently played'], ['title', 'A–Z']].map(([v, l]) => `<button class="chip${by === v ? ' on' : ''}" role="radio" aria-checked="${by === v}" data-gsort="${v}">${l}</button>`).join('')}</div></div>
    <div class="vgrid g-grid fade-in" id="grid">${[...extras, ...games].map(g => gameCard(pc.id, g)).join('')}</div>
    <nav class="az" id="az" aria-label="Jump to letter" hidden></nav>`;
  view.querySelectorAll('[data-gsort]').forEach(b => { b.onclick = () => { pref.set('gameSort', b.dataset.gsort); showGameLib(pcId); }; });
  bindGameCards(pcs);
  if (focusKey) { const el = [...view.querySelectorAll('.g-card[data-key]')].find(b => b.dataset.key === focusKey); if (el) focusCard(el); }
  // A–Z bar: only in A–Z order and on a long list. Tap a letter, or slide along it and lift.
  if (by !== 'title' || games.length < 30) return;
  const letterOf = (n) => { const c = (n || '').trim().charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; };
  const firsts = new Map();
  for (const b of view.querySelectorAll('#grid .g-card[data-key]')) { const g = pc.games.find(x => x.key === b.dataset.key); if (g && isGame(g) && !firsts.has(letterOf(g.name))) firsts.set(letterOf(g.name), b); }
  const az = $('az');
  az.innerHTML = [...firsts.keys()].map(l => `<button data-l="${esc(l)}" aria-label="Jump to ${esc(l)}">${esc(l)}</button>`).join('');
  az.hidden = false;
  const bubble = document.createElement('div');
  bubble.className = 'az-bubble glass'; bubble.hidden = true; bubble.setAttribute('aria-hidden', 'true');
  az.after(bubble);
  const jump = (btn) => { if (!btn) return; const el = firsts.get(btn.dataset.l); if (el) window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + scrollY - 140), behavior: smooth() }); };
  let sliding = false, cur = null;
  const pick = (y) => {
    const r = az.getBoundingClientRect();
    const b = (document.elementFromPoint(r.left + r.width / 2, Math.min(r.bottom - 2, Math.max(r.top + 2, y))) || az).closest('#az [data-l]');
    if (!b || b === cur) return;
    cur = b;
    az.querySelectorAll('button').forEach(z => z.classList.toggle('on', z === b));
    bubble.textContent = b.textContent;
    bubble.style.top = `${b.getBoundingClientRect().top + b.offsetHeight / 2}px`;
    bubble.hidden = false;
  };
  az.onpointerdown = (e) => { sliding = true; cur = null; az.setPointerCapture(e.pointerId); pick(e.clientY); e.preventDefault(); };
  az.onpointermove = (e) => { if (sliding) pick(e.clientY); };
  az.onpointerup = az.onpointercancel = () => { if (!sliding) return; sliding = false; bubble.hidden = true; jump(cur); };
  az.onclick = (e) => { if (e.detail === 0) jump(e.target.closest('[data-l]')); }; // keyboard
}

// ---- Add a PlayStation ----
// 1. Sony sign-in on the phone (once, for the account ID). 2. Pick the console
// TesFlix found and type the 8-digit code from Link Device on the PS5.
export async function showPsAdd() {
  chrome(true, 'games');
  const { ps } = await api('/api/games');
  if (routeNow() !== '#/games/ps') return;
  if (!ps.account) {
    setupPage(`<div class="sc-qr" id="pair-qr"><div class="qr qr-wait"></div></div>
      <div class="sc-body">
        <span class="sc-tile ps">${PAD_SVG}</span>
        <h1>Sign in to PlayStation</h1>
        <p class="sc-lede">Scan with your phone. Once is enough.</p>
        ${waitLine('Waiting for your phone…', 'pair-state')}
      </div>`, { close: '#/games' });
    pairInto(() => { if (routeNow() === '#/games/ps') showPsAdd(); }, 'psn').catch(err => { if ($('pair-qr')) $('pair-qr').innerHTML = `<p class="err">${esc(err.message)}</p>`; });
    return;
  }
  // One list for every console, however it was found: at home by the search or a typed address (linked with the code),
  // or on the person's PlayStation account (played through PlayStation Network, with no code). Step 2 follows the one chosen.
  const TICK = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 7.5l3 3 6-7"/></svg>';
  setupPage(`<div class="gl">
      <header class="gl-head"><span class="sc-tile ps">${PAD_SVG}</span><h1>Link your PlayStation</h1></header>
      <div class="gl-steps">
        <section class="gl-step"><h2><span class="gl-n">1</span>Choose your PlayStation</h2><div id="ps-found" class="ps-found">${waitLine('Looking for it…')}</div></section>
        <form class="gl-step" id="ps-form" autocomplete="off">
          <h2><span class="gl-n">2</span>Type the code it shows</h2>
          <p class="gl-how">On the PS5: <b>Settings → System → Remote Play → Link Device</b></p>
          <input id="ps-pin" class="code-input" maxlength="9" placeholder="0000 0000" inputmode="numeric" aria-label="Code on the PS5">
          <p class="err" id="ps-err" role="alert"></p>
          <div class="row-btns"><button class="btn" id="ps-link">Link</button><a class="btn ghost" href="#/games">Cancel</a></div>
          <div class="gl-also" id="ps-also" hidden><span class="muted">It is on your PlayStation account too, so it plays with no code.</span><a class="btn-s" href="#/games">Play with no code</a></div>
        </form>
        <section class="gl-step" id="ps-ready" hidden>
          <h2><span class="gl-n">2</span>Nothing to type</h2>
          <p class="gl-how">This one is on your PlayStation account. It plays through PlayStation Network, with no code.</p>
          <div class="gl-ready"><span class="gl-tick" aria-hidden="true">${TICK}</span><span class="grow"><b id="ps-ready-name"></b><span>It is in Games now</span></span></div>
          <div class="row-btns"><a class="btn" href="#/games">Open Games</a></div>
        </section>
      </div>
      <div id="ps-foot"></div>
    </div>`, { close: '#/games' });
  let chosen = null; // the key of the row chosen
  let last = null;   // the search's answer: {found, looked, asked, why, ref}
  let psn = null;    // the person's PlayStation Network answer (/api/ps/psn)
  const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  // A console both found at home and on the account is one row (matched by name, as the server does).
  const rows = () => {
    const found = last ? last.found : [], acct = psn && psn.signedIn ? (psn.consoles || []).filter(c => c.remotePlay && !c.home) : [];
    return [...found.map(h => { const both = acct.some(c => same(c.name, h.name)); return { key: 'h:' + h.ip, ip: h.ip, name: h.name, kind: both ? 'both' : 'home', linked: h.linked, sub: `${h.state === 'standby' ? 'Resting' : 'On'}, at ${h.ip}${both ? ', and on your PlayStation account' : ''}` }; }),
      ...acct.filter(c => !found.some(h => same(h.name, c.name))).map(c => ({ key: 'p:' + c.id, name: c.name, kind: 'psn', sub: 'On your PlayStation account' }))];
  };
  const TAGS = { home: 'Needs a code', both: 'At home', psn: 'No code' };
  const pick = (key) => {
    chosen = key;
    for (const b of document.querySelectorAll('.gl-dev[data-key]')) { const on = b.dataset.key === key; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    const r = rows().find(x => x.key === key), free = !!r && r.kind === 'psn';
    if (!$('ps-form')) return;
    $('ps-form').hidden = free;
    $('ps-ready').hidden = !free;
    $('ps-also').hidden = !(r && r.kind === 'both');
    if (free) $('ps-ready-name').textContent = `${r.name} is ready`;
    if (chosen && $('ps-err').dataset.pick) noPick(false);
  };
  // Link is never greyed without a word: with no console chosen, the line above it says what is missing.
  const noPick = (on) => { const e = $('ps-err'); if (!e) return; e.textContent = on ? 'Find your PlayStation first: it isn’t in the list yet.' : ''; if (on) e.dataset.pick = '1'; else delete e.dataset.pick; };
  // Why a typed address gave no console, as the server saw it (lib/games/ps.js scan).
  const WHY = {
    nothome: 'isn’t a home network address. A PlayStation’s starts with 192.168, 10 or 172.16 to 172.31.',
    far: 'can’t be reached by TesFlix. Check the address.',
    there: 'is a device that isn’t answering as a PlayStation. Check it is the console’s address and that Enable Remote Play is on, then turn the console on.',
    open: 'has Remote Play on but didn’t answer the search. Wake the console and try again.',
  };
  // What went wrong is recorded for whoever runs the server, under a reference the person can pass on: nothing of the network is said here.
  const refLine = (ref) => ref ? ` <span class="muted">Reference ${esc(ref)}: whoever runs this TesFlix can look it up.</span>` : '';
  const draw = () => {
    const el = $('ps-found');
    if (!el || !last) return;
    const { found, looked, asked, why, ref } = last, list = rows();
    const old = $('ps-ip'), typed = old ? old.value : '', had = !!old && document.activeElement === old; // (the account's answer can arrive while an address is being typed)
    const none = why === 'helper' ? 'The search for a PlayStation couldn’t run on this TesFlix.'
      : asked ? (WHY[why] ? `${esc(asked)} ${WHY[why]}` : `Nothing answered at ${esc(asked)}. Check the address, and that Remote Play is on.`)
      : looked ? 'No PlayStation answered on your network. Type its address to find it.'
      : 'TesFlix couldn’t look for a PlayStation by itself. Type your PlayStation’s address to find it.';
    const say = !found.length && (!!asked || why === 'helper' || !list.length); // (with a console from the account in the list, a quiet search says nothing)
    el.innerHTML = list.map(r => `<button type="button" class="gl-dev" data-key="${esc(r.key)}" aria-pressed="false"><span class="grow"><b>${esc(r.name)}</b><span class="muted">${esc(r.sub)}</span></span><span class="gl-tag${r.kind === 'psn' ? ' free' : ''}">${r.linked ? 'Linked' : TAGS[r.kind]}</span><span class="gl-tick" aria-hidden="true">${TICK}</span></button>`).join('')
      + (say ? `<p class="ps-none">${none}${refLine(ref)}</p>` : '')
      + `<form class="ps-ip" id="ps-ip-form"><input id="ps-ip" class="field-s" placeholder="${found.length ? 'Another one? Type its address' : list.length ? 'At home too? Type its address' : 'Such as 192.168.1.50'}" aria-label="The PlayStation’s address" inputmode="decimal" autocomplete="off"><button class="btn-s${list.length ? '' : ' primary'}">Find</button></form>`
      + (say ? '<p class="muted ps-where">On the PS5: Settings → Network → Connection Status → View Connection Status → IPv4 Address</p>' : '');
    if (typed) $('ps-ip').value = typed;
    if (had) $('ps-ip').focus();
    for (const b of el.querySelectorAll('.gl-dev')) b.onclick = () => pick(b.dataset.key);
    pick(list.some(r => r.key === chosen) ? chosen : list.length === 1 ? list[0].key : found.length === 1 ? 'h:' + found[0].ip : null);
    $('ps-ip-form').onsubmit = async (e) => {
      e.preventDefault();
      const ip = $('ps-ip').value.trim();
      if (!ip) return;
      el.innerHTML = waitLine('Looking…');
      try { const r = await api(`/api/games/ps/scan?ip=${enc(ip)}`); last = { ...r, asked: r.found.some(h => h.ip === ip) ? '' : ip }; if (r.found.some(h => h.ip === ip)) chosen = 'h:' + ip; draw(); } catch (err) { el.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
    };
  };
  // Under the steps: who is signed in to PlayStation Network, or the way to sign in and find a console with no code.
  const foot = () => {
    const f = $('ps-foot');
    if (!f || !psn || !psn.allowed) return;
    f.innerHTML = psn.signedIn ? `<p class="gl-as muted">PlayStation Network: signed in${psn.account ? ` as <b>${esc(psn.account)}</b>` : ''}. Consoles on the account are in the list.</p>`
      : `<div class="gl-alt"><span class="grow"><b>Or find it with no code</b><span class="muted">Sign in to PlayStation Network and the consoles on your account appear in the list</span></span><a class="btn-s primary" href="#/games/psn">Sign in</a></div>`;
  };
  api('/api/games/ps/scan').then(r => { last = { ...r, asked: '' }; draw(); }).catch(err => { if ($('ps-found')) $('ps-found').innerHTML = `<p class="err">${esc(err.message)}</p>`; });
  api('/api/ps/psn').then(r => { psn = r; foot(); draw(); }).catch(() => {});
  const input = $('ps-pin');
  input.oninput = () => {
    const d = input.value.replace(/\D/g, '').slice(0, 8);
    input.value = d.length > 4 ? `${d.slice(0, 4)} ${d.slice(4)}` : d;
    $('ps-err').textContent = '';
    if (d.length === 8 && !chosen) noPick(true);
  };
  $('ps-form').onsubmit = async (e) => {
    e.preventDefault();
    const con = rows().find(x => x.key === chosen);
    if (!con || !con.ip) { noPick(true); const f = $('ps-ip'); if (f) f.focus(); return; }
    if (input.value.replace(/\D/g, '').length !== 8) { $('ps-err').textContent = 'The code has 8 digits.'; return; }
    $('ps-link').disabled = true;
    $('ps-err').textContent = 'Linking…';
    try {
      const c = await api('/api/games/ps/register', { body: { ip: con.ip, pin: input.value } });
      toast(`${c.name} linked`);
      goTo('#/games');
    } catch (err) {
      $('ps-err').textContent = err.message;
      $('ps-link').disabled = false;
    }
  };
}

// ---- Playing a game (full screen) ----
export let game = null, gameTouch = null, gameInput = null;
let gameAutoSince = 0; // when this game last started or stepped down on Auto quality (0: not on Auto)
export let gameInfo = null; // {kind, name, where} of the game on screen, for the phones
export const GAME_LEVELS = [['auto', 'Auto'], ['high', 'Best'], ['balanced', 'Balanced'], ['data', 'Data saver']]; // (core.js GAME_QUALITY; Settings → Playback too)
const SWITCH = (on) => `<span class="sw${on ? ' on' : ''}" aria-hidden="true"><i></i></span>`;
export const inPip = () => !!($('game') && $('game').classList.contains('pip'));

// kind 'ps': id is the console. kind 'pc': id is "<pc id>:<game key>", name the
// game and where the PC's name.
export async function openGame(kind, id, name, where, here = false) {
  // The rear screen, allowed to choose: for everyone (the front plays it, this screen's controller too), or just here.
  if (!here && askWhere('game', { kind, id, name, where }, () => openGame(kind, id, name, where, true))) return;
  closeGame();
  const pc = kind === 'pc';
  pref.set('lastGame', kind === 'xbox' ? 'xbox:cloud' : kind === 'gfn' ? 'gfn:cloud' : `${kind}:${pc ? id.split(':')[0] : id}`); // the Games page puts this device first next time
  gameInfo = { kind, name: name || '', where: where || '' };
  if (kind !== 'gfn') setQuiet(false); // (GeForce NOW's: as its wait was left, gfn.js)
  nameCard(kind, id, name, where);
  const startText = `Starting ${name || 'the game'} on ${where || 'your PC'}…`;
  const el = document.createElement('section');
  el.id = 'game';
  el.className = 'game';
  el.innerHTML = `<canvas id="game-screen"></canvas>
    <div class="game-msg" id="game-msg"><div class="spin"></div><span id="game-state">${esc(pc ? startText : kind === 'xbox' ? `Starting ${name || 'the game'} on Xbox…` : kind === 'gfn' ? 'Connecting to GeForce NOW…' : kind === 'xhome' ? `Connecting to ${name || 'your Xbox'}…` : `Waking ${name || 'your PlayStation'}…`)}</span></div>
    <pre class="stats game-stats" id="game-stats" hidden></pre>
    <div class="game-pull" id="game-pull" aria-hidden="true"><span></span></div>
    ${soundBtn()}
    <button class="glass-btn game-more" id="game-more" aria-label="Game menu">•••</button>
    <button class="game-pip-x" id="game-pip-x" aria-label="End">${CLOSE_SVG}</button>
    <div class="game-menu glass" id="game-menu" hidden role="menu">
      <button class="btn" data-act="resume">Resume</button>
      <button class="btn ghost game-sw" data-act="touch">Touch controller${SWITCH(pref.get('touchPad', false))}</button>
      <button class="btn ghost game-sw" data-act="stats">Stats${SWITCH(pref.get('gameStats', false))}</button>
      <button class="btn ghost" data-act="pip">Picture in picture</button>
      <div class="game-q" role="group" aria-label="Quality">${GAME_LEVELS.map(([v, l]) => `<button type="button" data-gq="${v}">${l}</button>`).join('')}</div>
      ${pc ? `<button class="btn ghost" data-act="quit">Quit ${esc(name || 'game')}</button>` : kind === 'xbox' || kind === 'xhome' ? '<button class="btn ghost" data-act="home">Xbox button</button>' : kind === 'gfn' ? '<button class="btn ghost" data-act="home">Guide button</button>' : `<button class="btn ghost" data-act="home">PS button</button>
      <button class="btn ghost" data-act="rest">Put ${esc(name || 'it')} to rest</button>`}
      <button class="btn ghost danger-txt" data-act="end">End</button>
      <p class="muted">Hold ${kind === 'ps' ? 'Create + Options' : 'View + Menu'} for the menu. Pull down to shrink.</p>
    </div>`;
  document.body.appendChild(el);
  chrome(false);
  const msg = (t) => { if (!$('game-msg')) return; $('game-msg').hidden = !t; if (t) $('game-state').textContent = t; };
  const menu = (open) => { $('game-menu').hidden = !open; el.classList.toggle('menu-open', open); if (!open && game) game.menuClosed(); };
  let ending = 0; // (said why it ended, then closed: this game's screen alone, and not once it is connected again)
  const endSoon = () => { clearTimeout(ending); ending = setTimeout(() => { if ($('game') === el) closeGame(); }, 6000); };
  const setTouch = (on, keep = true) => { // (keep: remember it for the next game)
    if (keep) pref.set('touchPad', on);
    const sw = el.querySelector('[data-act="touch"] .sw');
    if (sw) sw.classList.toggle('on', on);
    if (on && !gameTouch) gameTouch = touchController(el, (t) => game && game.setTouch(t), kind === 'ps' ? 'ps' : 'xbox'); // (a PlayStation gets a DualSense; the rest are played as an Xbox pad)
    if (!on && gameTouch) { gameTouch.destroy(); gameTouch = null; }
  };
  // Stats: the picture's size, frames a second, how much is coming in, frames let go, and (where the
  // stream is held here) the round trip to the rig and packets lost. Counted here, once a second.
  let statsTimer = null;
  const setStats = (on) => {
    pref.set('gameStats', on);
    const sw = el.querySelector('[data-act="stats"] .sw');
    if (sw) sw.classList.toggle('on', on);
    clearInterval(statsTimer); statsTimer = null;
    const box = $('game-stats');
    if (!box) return;
    box.hidden = !on;
    if (!on) return;
    let was = null;
    const draw = async () => {
      if (!$('game')) return clearInterval(statsTimer);
      const g = game, s = g && g.stats, now = performance.now();
      if (!s) { box.textContent = '…'; return; }
      const cur = { at: now, frames: s.frames, bytes: s.bytes, dropped: s.dropped };
      const lines = [];
      const c = $('game-screen');
      if (was && now > was.at) {
        const dt = (now - was.at) / 1000;
        lines.push(`${c && c.width ? `${c.width}×${c.height}  ` : ''}${Math.round((cur.frames - was.frames) / dt)} fps`);
        lines.push(`${(((cur.bytes - was.bytes) * 8) / dt / 1e6).toFixed(1)} Mb/s`);
      }
      was = cur;
      let net = null; try { net = await g.net(); } catch {}
      if (net && net.rttMs != null) lines.push(`${net.rttMs} ms`);
      const ql = g.quality && g.quality();
      if (ql && ql.level > 0) lines.push(`Fitted to the connection: ${ql.height ? `${ql.height}p${ql.fps}  ` : ''}${(ql.kbps / 1000).toFixed(1)} Mb/s`);
      lines.push(`${s.dropped} dropped${net && net.lostPct != null ? `  ${net.lostPct.toFixed(1)}% lost` : ''}`);
      if ($('game-stats')) box.textContent = lines.join('\n');
    };
    draw(); statsTimer = setInterval(draw, 1000);
  };
  $('game-more').onclick = () => menu($('game-menu').hidden);
  // The quality, as in Settings → Playback and kept for the next game too. A PC or PlayStation is connected to again at it (its
  // game goes on); Xbox takes the data limit at once and the picture's size with its next game; GeForce NOW all with the next.
  const drawQ = () => { const now = GAME_QUALITY[pref.get('gameQuality', 'auto')] ? pref.get('gameQuality', 'auto') : 'auto'; el.querySelectorAll('[data-gq]').forEach(b => { b.classList.toggle('on', b.dataset.gq === now); b.setAttribute('aria-pressed', String(b.dataset.gq === now)); }); };
  let again = null; // (set once it is connected: goes round again at the quality chosen)
  drawQ();
  el.querySelector('.game-q').onclick = (e) => {
    const b = e.target.closest('[data-gq]'); if (!b || b.classList.contains('on')) return;
    const was = GAME_QUALITY[pref.get('gameQuality', 'auto')] || GAME_QUALITY.high, v = b.dataset.gq, q = GAME_QUALITY[v] || GAME_QUALITY.high;
    pref.set('gameQuality', v); drawQ();
    if (kind === 'xbox' || kind === 'xhome') { if (game) game.rate({ kbps: q.kbps, auto: v === 'auto' }); toast(was.height === q.height ? `Up to ${q.kbps / 1000} Mb/s` : `Up to ${q.kbps / 1000} Mb/s now, ${q.height}p from your next game`); }
    else if (kind === 'gfn') toast('From your next game');
    else if (again) { menu(false); again(); }
  };
  // A touch anywhere off the open menu closes it, and goes no further (it isn't a click in the game).
  el.addEventListener('pointerdown', (e) => { if ($('game-menu').hidden || e.target.closest('#game-menu, #game-more')) return; e.preventDefault(); e.stopPropagation(); menu(false); }, true);
  $('game-pip-x').onclick = (e) => { e.stopPropagation(); closeGame(); };
  $('game-menu').onclick = (e) => {
    const act = e.target.closest('[data-act]') && e.target.closest('[data-act]').dataset.act;
    if (!act) return;
    if (act === 'resume') menu(false);
    if (act === 'touch') setTouch(!pref.get('touchPad', false));
    if (act === 'stats') setStats(!pref.get('gameStats', false));
    if (act === 'pip') { menu(false); pulledAt = Date.now(); gamePip(true); } // (this same tap reaches the picture next: it must not open it again)
    if (act === 'home') { game && game.send('home'); menu(false); }
    if (act === 'rest') { game && game.send('rest'); closeGame(); }
    if (act === 'quit') { game && game.quit(); closeGame(); } // End leaves a PC game running, to pick up later
    if (act === 'end') closeGame();
  };
  // In picture-in-picture, a tap on the little window brings it back.
  // (A pull made with a mouse ends in a click on the same picture: that click must not open it again.)
  let pulledAt = 0;
  el.addEventListener('click', (e) => { if (inPip() && Date.now() - pulledAt > 500 && !e.target.closest('#game-pip-x')) gamePip(false); });
  // Pull down from the top of the screen to shrink the game into a corner.
  let pull = null;
  el.addEventListener('pointerdown', (e) => {
    if (inPip() || !$('game-menu').hidden || e.target.closest('.tpad svg, button')) return;
    const top = el.getBoundingClientRect().top;
    if (e.clientY - top > ((pc || kind === 'gfn') && !pref.get('touchPad', false) ? 28 : Math.max(90, innerHeight * 0.18))) return; // on a PC the screen is also a mouse: only the top edge pulls
    pull = { y: e.clientY, id: e.pointerId };
    try { el.setPointerCapture(e.pointerId); } catch {}
  });
  el.addEventListener('pointermove', (e) => {
    if (!pull || e.pointerId !== pull.id) return;
    const dy = Math.max(0, e.clientY - pull.y);
    $('game-pull').style.transform = `translateY(${Math.min(dy, 160)}px)`;
    $('game-pull').classList.toggle('on', dy > 20);
    $('game-pull').classList.toggle('go', dy > 110);
  });
  const endPull = (e) => {
    if (!pull || e.pointerId !== pull.id) return;
    const dy = e.clientY - pull.y;
    pull = null;
    $('game-pull').style.transform = '';
    $('game-pull').classList.remove('on', 'go');
    if (dy > 110) { pulledAt = Date.now(); gamePip(true); }
  };
  el.addEventListener('pointerup', endPull);
  el.addEventListener('pointercancel', endPull);
  if (pref.get('touchPad', false)) setTouch(true);
  // A console takes a controller and nothing else: with none paired, the one on the screen is the way to play.
  else if (kind === 'xhome' && ![...(navigator.getGamepads ? navigator.getGamepads() : [])].some(Boolean)) setTouch(true, false);
  if (pref.get('gameStats', false)) setStats(true);

  try {
    if (kind === 'ps') {
      const st = await api(psAt(id, 'status'));
      if (st.state === 'off') throw new Error(st.note ? `${name || 'The PlayStation'}: ${st.note}.` : `${name || 'The PlayStation'} isn’t answering. Check it’s on or in rest mode, and on your home network.`);
      if (id.startsWith('psn:')) msg(`Reaching ${name || 'your PlayStation'} through PlayStation Network. This takes up to a minute…`);
      if (st.state === 'standby') { msg(`Waking ${name || 'your PlayStation'}…`); await api(`/api/games/ps/${enc(id)}/wake`, { body: {} }); }
    }
    if (kind === 'xhome') { // a resting console is asked to turn on first; one Xbox can't reach is said so
      const st = ((await api(`/api/xbox/consoles/${enc(id)}/status`).catch(() => null)) || {}).state;
      if (st === 'resting' || st === 'off') {
        msg(`Waking ${name || 'your Xbox'}…`);
        const w = await api(`/api/xbox/consoles/${enc(id)}/wake`, { body: {} });
        if (w.state !== 'ready') throw new Error(w.asked ? `${name || 'Your Xbox'} didn’t wake in time. Try again in a moment.` : `${name || 'Your Xbox'} can’t be woken from here. Turn it on, and set its power option to Sleep so it can be next time.`);
      }
    }
    if (!$('game')) return;
    if (!pc) msg('Connecting…');
    const hevc = await hevcSupported();
    // Quality: one of the three steps when forced; otherwise Auto (see autoGameLevel in core.js).
    let forced = pref.get('gameQuality', 'auto'), auto = !GAME_QUALITY[forced];
    // On Auto the server fits the picture to the connection as the game goes, with no connecting again
    // (lib/games/relay.js): the game is asked for at its best. GeForce NOW's picture never passes through
    // the server (NVIDIA fits it itself), so its Auto still picks a step for the whole game.
    let fitted = auto && kind !== 'gfn';
    let level = fitted ? GAME_STEPS[0] : auto ? autoGameLevel(pref.get('gameAuto', null)) : forced;
    if (auto && !fitted) { pref.set('gameAuto', { level, dropped: false, good: false }); gameAutoSince = Date.now(); }
    let swapping = false;
    const connect = () => {
      game = playGame($('game-screen'), {
        kind, id, hevc, auto: fitted, car: carId, quiet: quietNow(), ...GAME_QUALITY[level],
        ...(pc ? { openText: startText, startingText: `Connecting to ${where || 'your PC'}…` } : kind === 'xbox' ? { openText: `Starting ${name || 'the game'} on Xbox…`, startingText: 'Waiting for an Xbox server…' } : kind === 'xhome' ? { openText: `Connecting to ${name || 'your Xbox'}…`, startingText: `Connecting to ${name || 'your Xbox'}…` } : kind === 'gfn' ? { openText: 'Connecting to GeForce NOW…', socket: () => gfnSocket({ kbps: GAME_QUALITY[level].kbps }) } : {}),
        onState: msg,
        onMenu: () => { if (inPip()) gamePip(false); menu(true); },
        // The connection can't keep up: on Auto, connect again one step lower (the game itself keeps running).
        onSlow: () => {
          const i = GAME_STEPS.indexOf(level);
          if (!auto || fitted || i < 0 || i >= GAME_STEPS.length - 1 || !$('game')) return;
          level = GAME_STEPS[i + 1];
          pref.set('gameAuto', { level, dropped: true, good: false });
          gameAutoSince = Date.now();
          swapping = true;
          try { game.stop(); } catch {}
          swapping = false;
          msg('Weak connection. Lowering the picture quality…');
          connect();
        },
        onEnd: (reason, error) => {
          if (swapping || !$('game')) return;
          if (error && reason) { if (inPip()) gamePip(false); msg(reason); $('game-msg').classList.add('ended'); endSoon(); }
          else closeGame();
        },
      });
      game.unlockAudio();
      if (gameInput) { try { gameInput.destroy(); } catch {} gameInput = null; }
      if (pc || kind === 'gfn') gameInput = pcInput($('game-screen'), game, () => !inPip() && !!$('game-menu') && $('game-menu').hidden && !pref.get('touchPad', false));
    };
    connect();
    let soon = 0;
    again = () => { clearTimeout(soon); soon = setTimeout(round, 600); }; // (a moment, for someone going along the choices: each is a connection made)
    const round = () => {
      if ($('game') !== el) return;
      clearTimeout(ending); $('game-msg').classList.remove('ended');
      forced = pref.get('gameQuality', 'auto'); auto = !GAME_QUALITY[forced]; fitted = auto && kind !== 'gfn'; level = auto ? GAME_STEPS[0] : forced;
      swapping = true;
      try { if (game) game.stop(); } catch {}
      swapping = false;
      msg('Changing the quality…');
      connect();
    };
    if (pc) publishState(true);
  } catch (err) {
    msg(err.message);
    if ($('game-msg')) $('game-msg').classList.add('ended');
    endSoon();
  }
}

// Picture in picture: the game keeps playing in a small window in the corner
// (the controller still drives it) while you use the rest of TesFlix.
function gamePip(on) {
  const el = $('game');
  if (!el) return;
  el.classList.toggle('pip', on);
  if (on && gameInput) gameInput.resetZoom(); // the small picture shows the whole screen
  if (on) { $('game-menu').hidden = true; route(); }
  else chrome(false);
  publishState(true);
}

onQuiet((q) => { if (game) game.setQuiet(q); });
export function closeGame() {
  if ($('game')) endCard();
  if (game) { try { game.stop(); } catch {} game = null; }
  // Auto quality: a game that ran 5 minutes at its level lets the next one try a step better.
  if (gameAutoSince) { const was = pref.get('gameAuto', null); if (was && Date.now() - gameAutoSince > 5 * 60e3) pref.set('gameAuto', { ...was, dropped: false, good: true }); gameAutoSince = 0; }
  gameInfo = null;
  if (gameTouch) { try { gameTouch.destroy(); } catch {} gameTouch = null; }
  if (gameInput) { try { gameInput.destroy(); } catch {} gameInput = null; }
  const el = $('game');
  if (el) setTimeout(() => publishState(true));
  if (el) { const wasPip = el.classList.contains('pip'); el.remove(); if (!wasPip && routeNow().startsWith('#/games')) chrome(true, 'games'); }
}

// ---- Shared pieces of the game linking and account pages (styles: .gl in style.css) ----
/** A console or PC as a row: its name, a line under it, and a tag (cls: '' a plain fact, 'free' ready, 'off' something to turn on). */
export const glDev = (name, sub, tag, cls = '') => `<div class="gl-dev"><span class="grow"><b>${esc(name)}</b><span class="muted">${esc(sub)}</span></span><span class="gl-tag${cls ? ' ' + cls : ''}">${esc(tag)}</span></div>`;
/** Facts as rows: [[label, value], …]. */
export const glRows = (rows) => `<div class="group xb-rows">${rows.map(([k, v]) => `<div class="set-row"><span class="set-label">${esc(k)}</span><span class="hint">${esc(v)}</span></div>`).join('')}</div>`;
/** A signed-in account's page: the head with who is signed in, two columns (their HTML), the buttons under the second, and a notice under both. */
export const glAccount = ({ tile, title, who = '', left, right, open = true, outId, note = '' }) => `<div class="gl">
    <header class="gl-head acct">${tile}<h1>${esc(title)}</h1><span class="gl-said">${who ? `Signed in as <b>${esc(who)}</b>` : 'Signed in'}</span></header>
    <div class="gl-steps">
      <section class="gl-step">${left}</section>
      <section class="gl-step">${right}<div class="row-btns gl-end">${open ? '<a class="btn" href="#/games">Open Games</a>' : ''}<button class="btn ghost" id="${outId}">Sign out</button></div></section>
    </div>
    ${note ? `<p class="gl-as muted">${esc(note)}</p>` : ''}
  </div>`;

export function showPcAdd() {
  chrome(true, 'games');
  setupPage(`<div class="gl">
      <header class="gl-head"><span class="sc-tile pc">${PC_SVG}</span><h1>Add your gaming PC</h1></header>
      <div class="gl-steps">
        <section class="gl-step"><h2><span class="gl-n">1</span>Get TesFlix for PC</h2>
          <p class="gl-how">On the PC, open this address:</p>
          <div class="gl-addr">${esc(location.host)}/pc</div>
          <p class="gl-how">Then run <b>TesFlix for PC</b>. It shows a code.</p>
        </section>
        <form class="gl-step" id="pc-form" autocomplete="off">
          <h2><span class="gl-n">2</span>Type the code it shows</h2>
          <p class="gl-how">8 letters and numbers, on the PC’s screen</p>
          <input id="pc-code" class="code-input" maxlength="9" placeholder="XXXX-XXXX" autocapitalize="characters" spellcheck="false" inputmode="text" aria-label="Code from your PC">
          <p class="err" id="pc-err" role="alert"></p>
          <div class="row-btns"><button class="btn" id="pc-link">Link</button><a class="btn ghost" href="#/games">Cancel</a></div>
        </form>
      </div>
    </div>`, { close: '#/games' });
  // A new PC can only register while this page is open (and for 10 minutes after).
  const keepOpen = () => { if (!$('pc-form')) return clearInterval(openTimer); api('/api/games/pc/window', { body: {} }).catch(() => {}); };
  const openTimer = setInterval(keepOpen, 4 * 60e3);
  keepOpen();
  const input = $('pc-code');
  input.oninput = () => {
    const raw = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    input.value = raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
    $('pc-err').textContent = '';
  };
  $('pc-form').onsubmit = async (e) => {
    e.preventDefault();
    if (input.value.replace('-', '').length !== 8) { $('pc-err').textContent = 'The code has 8 letters and numbers.'; return; }
    $('pc-link').disabled = true;
    try {
      const { pc } = await api('/api/games/link', { body: { code: input.value } });
      toast(`${pc.name} added`);
      goTo('#/games');
    } catch (err) {
      $('pc-err').textContent = err.message;
      $('pc-link').disabled = false;
    }
  };
}
