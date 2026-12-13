// A service's own subtitles and audio languages, chosen from the vehicle's player: read off the service's own player on the
// server and set there, so they are drawn into its picture as the service draws them. Shared by the services played in the
// hidden browser: Netflix (by its player's own commands), Disney+, HBO Max, … (lib/webvideo.js), Prime Video and Apple TV.
//
// Without a player's own commands, its subtitles control is pressed and its menu read and pressed as a person would (the
// vehicle sees a still picture meanwhile, as during a move); failing that, the video's own text tracks are used.
import { deep, holdStill, mouseAway, NO_TIPS, STILL_OFF } from './seek.js';
import { inputOf } from './netflix.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const evalIn = async (it, expression) => { try { return (await it.cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value; } catch { return null; } };
const KEEP = 10 * 60e3; // what a player offers is read once a title, and again after this
const OFF = /^(off|none|no subtitles|subtitles off|captions off|no captions|disabled?)$/i;
// (Page scripts are made when first used, and `once` is a declaration: this module and lib/seek.js import each other
//  through lib/netflix.js, which makes its subtitler as it loads.)
function once(f) { const made = new Map(); return (root = '') => { if (!made.has(root)) made.set(root, f(root)); return made.get(root); }; }
// The start of each: `R`, the player's own root when one is given (none there: `none` is answered), and `inR` for what is in it.
const within = (root, none) => `const R = ${root || 'null'}; if (${root ? 'true' : 'false'} && !R) return ${none}; const inR = (e) => !R || R.contains(e);`;

// The controls that may lead to its subtitles, most likely first: one named for subtitles, captions or audio and subtitles (not
// an on/off switch: Prime Video's "Turn on subtitles" only flips them), then its settings, language or audio control (Hulu's
// and Prime Video's languages are in their settings). Something small and focusable counts too (Disney+'s are components).
const BUTTON = once((root) => deep(String.raw`(() => { ${within(root, '[]')}
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4; };
  const name = (e) => [e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('data-testid'), e.getAttribute('data-uia'), typeof e.className === 'string' ? e.className : '', e.tagName.includes('-') ? e.tagName : ''].filter(Boolean).join(' ');
  const toggle = (e) => /^(turn|show|hide|enable|disable)\b/i.test(e.getAttribute('aria-label') || '') || e.hasAttribute('aria-pressed') || /switch|checkbox/.test(e.getAttribute('role') || '');
  const small = (e) => { const r = e.getBoundingClientRect(); return r.width < 220 && r.height < 220; };
  const all = [...document.querySelectorAll('button, [role=button], [tabindex], [aria-haspopup]')].filter(e => inR(e) && seen(e) && small(e) && !toggle(e));
  const subs = all.filter(e => /subtit|caption|audio[\s_-]*(and|&)?[\s_-]*sub|text[\s_-]*track|timed[\s_-]*text|\bcc\b/i.test(name(e)));
  const more = all.filter(e => !subs.includes(e) && /setting|language|audio[\s_-]*(track|lang|option)|\boptions\b/i.test(name(e)));
  const found = [...subs, ...more].filter((e, i, l) => !l.some((o, j) => j < i && (o.contains(e) || e.contains(o)))).slice(0, 4);
  window.__tcBtn = found;
  return JSON.stringify(found.map((b, i) => { const r = b.getBoundingClientRect(); return { i, x: r.left + r.width / 2, y: r.top + r.height / 2, name: name(b).slice(0, 80) }; }));
})()`));
// In a settings menu, the entry that leads to its subtitles (Hulu's "language"; Prime Video's "Subtitles") or to its audio
// languages (Prime Video's "Audio"), never an on/off switch.
const entryJs = (root, want) => deep(String.raw`(() => { ${within(root, 'null')}
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4; };
  const name = (e) => [e.getAttribute('aria-label'), String(e.innerText || '').slice(0, 40), e.getAttribute('data-testid'), typeof e.className === 'string' ? e.className : ''].filter(Boolean).join(' ');
  const c = [...document.querySelectorAll('[role=menuitem], [role=button], button, li, [aria-haspopup], [class*=menu-item i], [class*=setting-item i]')]
    .filter(e => inR(e) && seen(e) && !e.closest('[role=radiogroup]') && !/switch|checkbox|radio/.test(e.getAttribute('role') || '') && !e.hasAttribute('aria-pressed')
      && !/^(turn|show|hide|enable|disable|mute|unmute)\b/i.test(e.getAttribute('aria-label') || '')); // (Prime Video's "Turn off subtitles" sits beside its Subtitles entry, and was pressed for it)
  const e = ${want === 'audio' ? 'c.find(x => /audio/i.test(name(x)) && !/description|subtit/i.test(name(x))) || c.find(x => /language/i.test(name(x)))' : 'c.find(x => /subtit|caption/i.test(name(x))) || c.find(x => /language|audio/i.test(name(x)))'};
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, name: name(e).slice(0, 60) });
})()`);
const ENTRY = once((root) => entryJs(root, 'subs'));
const ENTRY_AUDIO = once((root) => entryJs(root, 'audio'));
// The choices its menu shows, each with the part of the menu it is in (subtitles or audio), kept in the page to be pressed.
const MENU = once((root) => deep(String.raw`(() => { ${within(root, "'[]'")}
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2; };
  const txt = (e) => String(e.getAttribute('aria-label') || e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
  const cls = (e) => (typeof e.className === 'string' ? e.className : '');
  const labelOf = (e) => { if (e.tagName === 'INPUT') { const l = (e.id && e.getRootNode().querySelector('label[for="' + e.id + '"]')) || e.closest('label') || e.parentElement; return l ? txt(l) : ''; } return txt(e); };
  const box = (e) => (e.tagName === 'INPUT' ? (e.closest('label') || e.parentElement || e) : e);
  const isOn = (e) => e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-selected') === 'true' || e.checked === true || /(^|[\s_-])(selected|active|checked|current)([\s_-]|$)/i.test(cls(e));
  const all = [...document.querySelectorAll('[role=menuitemradio], [role=radio], [role=option], [role=menuitem], [role=menuitemcheckbox], input[type=radio], li[aria-checked], li[aria-selected], [aria-checked]:not([role=switch]):not([role=checkbox])')]
    .filter(e => inR(e) && seen(box(e)) && !(e.getAttribute('role') === 'menuitemcheckbox') && !(e.getAttribute('role') === 'menuitem' && (e.hasAttribute('aria-haspopup') || /navigable|multi|submenu|has-?sub/i.test(cls(e))))); // (an on/off switch or a way into a submenu isn't a choice)
  const list = all.filter(e => !all.some(o => o !== e && e.contains(o)));
  const up = (p) => p.parentElement || (p.getRootNode && p.getRootNode().host) || null;
  const partOf = (e) => {
    for (let p = up(e), i = 0; p && i < 8; p = up(p), i++) {
      const head = p.querySelector('h1, h2, h3, h4, h5, h6, [role=heading], legend, [class*=title i], [class*=header i], [class*=heading i]');
      const s = [p.getAttribute('aria-label'), p.getAttribute('data-testid'), p.getAttribute('data-uia'), cls(p), head && !list.some(o => head.contains(o)) ? txt(head) : ''].filter(Boolean).join(' ');
      if (/subtit|caption|timed|text[\s_-]*track/i.test(s)) return 'subs';
      if (/audio|dub|spoken|language[\s_-]*track/i.test(s)) return 'audio';
    }
    return '';
  };
  window.__tcCc = list;
  return JSON.stringify(list.map((e, i) => ({ i, label: labelOf(e).slice(0, 80), on: isOn(e), part: partOf(e) })));
})()`));
const AT = (i) => deep(String.raw`(() => { const e = (window.__tcCc || [])[${Number(i) | 0}]; if (!e) return null; const b = e.tagName === 'INPUT' ? (e.closest('label') || e.parentElement || e) : e; b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`);
// A choice's own state, read even with its menu shut (Hulu's stays in the page): 'on', 'off', or 'gone' when the page let it go.
const STATE = (i) => String.raw`(() => { const e = (window.__tcCc || [])[${Number(i) | 0}]; if (!e || !e.isConnected) return 'gone'; const c = typeof e.className === 'string' ? e.className : ''; return e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-selected') === 'true' || e.checked === true || /(^|[\s_-])(selected|active|checked|current)([\s_-]|$)/i.test(c) ? 'on' : 'off'; })()`;
// Whether a control found by BUTTON is fully shown (not fading in or out) and on top where it is pressed, so a press there is taken.
const LIVE = (b) => `(() => { const e = (window.__tcBtn || [])[${Number(b.i) | 0}]; if (!e || !e.isConnected) return true; const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (!hit || !(e.contains(hit) || hit.contains(e))) return false; let o = 1; for (let p = e; p && p.nodeType === 1; p = p.parentElement || (p.getRootNode() && p.getRootNode().host)) o *= Number(getComputedStyle(p).opacity); return o > 0.9; })()`;
// What is up on the page while the menu should be open (for the log when no choices were found there).
const PROBE = once((root) => deep(String.raw`(() => { ${within(root, "JSON.stringify({ player: 'not up', page: location.pathname.slice(0, 80) })")}
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2; };
  const d = (e) => [e.getAttribute('aria-label') || String(e.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 24), e.getAttribute('data-testid') || e.getAttribute('data-uia') || '', String(typeof e.className === 'string' ? e.className : '').split(/\s+/).filter(c => /[a-z]{4}/i.test(c) && !/^[a-z0-9]{6,9}$/.test(c)).slice(0, 2).join('.'), e.getAttribute('role') || ''].map(s => String(s).slice(0, 40)).join('/');
  return JSON.stringify({ menus: [...document.querySelectorAll('[role=menu], [role=dialog], [role=listbox], [role=radiogroup], [class*=menu i], [class*=panel i]')].filter(e => inR(e) && seen(e)).slice(0, 6).map(d),
    buttons: [...document.querySelectorAll('button, [role=button]')].filter(e => inR(e) && seen(e)).slice(0, 40).map(d) });
})()`));
/** The page scripts, for the checks (test/parsers-test.mjs). */
// Everything on the page that looks like captions, and the video's own text tracks: where a service draws them, for the log.
const CAPTIONS = once(() => deep(String.raw`(() => {
  const cls = (e) => String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className || '');
  const hits = [...document.querySelectorAll('*')].filter(e => /subtit|caption|cue|timed|text-?track|closed-?cap/i.test(cls(e) + ' ' + (e.id || '') + ' ' + (e.getAttribute('data-testid') || '') + ' ' + e.tagName) && !/^(BUTTON|svg|path)$/i.test(e.tagName) && e.getAttribute('role') !== 'button');
  const d = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return [e.tagName.toLowerCase() + (e.getAttribute('data-testid') ? '[' + e.getAttribute('data-testid') + ']' : '') + '.' + cls(e).trim().split(/\s+/).slice(0, 2).join('.'), Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height), s.visibility + '/' + s.display + '/' + s.position, '"' + String(e.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 30) + '"'].join(' '); };
  const v = [...document.querySelectorAll('video')].filter(x => x.videoWidth)[0];
  return JSON.stringify({ found: hits.slice(0, 15).map(d), tracks: v && v.textTracks ? [...v.textTracks].map(t => t.kind + ':' + (t.label || t.language) + ':' + t.mode) : [] });
})()`));
export const scripts = (root = '') => ({ BUTTON: BUTTON(root), ENTRY: ENTRY(root), ENTRY_AUDIO: ENTRY_AUDIO(root), MENU: MENU(root), PROBE: PROBE(root), AT: AT(0), CAPTIONS: CAPTIONS() });

/** What a menu said, checked and sorted into subtitles and audio: {subs: [{label, on, i}], audio: [...]}. A menu that doesn't
 *  say which part a choice is in is taken as subtitles when it offers Off among its choices, or as `as` when it was reached by an
 *  entry of that kind (Prime Video's Audio list says nothing of being audio). */
export function menuOf(raw, as = '') {
  let all = []; try { all = JSON.parse(raw) || []; } catch {}
  const ok = all.filter(o => o && typeof o.label === 'string' && o.label.trim() && o.label.length <= 80 && Number.isInteger(o.i))
    .map(o => ({ i: o.i, label: o.label.replace(/\s+/g, ' ').trim(), on: !!o.on, part: o.part === 'subs' || o.part === 'audio' ? o.part : '' }));
  const parted = ok.some(o => o.part);
  if (!parted && as === 'audio') return { subs: [], audio: ok };
  const subs = parted ? ok.filter(o => o.part === 'subs') : ok.some(o => OFF.test(o.label)) || as === 'subs' ? ok : [];
  return { subs, audio: ok.filter(o => o.part === 'audio') };
}
/** A choice as a person reads it: a language code (Hulu's "en", "es-419") as the language's name; anything else as it is. */
export function languageOf(label) {
  const s = String(label || '').trim().replace(/\s*(\[CC\])\s*CC$/i, ' $1'); // (Disney+'s "English [CC]" carries a "CC" badge as well)
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/.test(s)) return s;
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(s) || s; } catch { return s; }
}
/** The answer the vehicle's player is given: the subtitles offered (Off apart) and audio, each with its id and whether it is on. */
export function choicesOf({ subs = [], audio = [] }, how) {
  const uniq = (l) => l.filter((x, i) => l.findIndex(y => y.id === x.id) === i);
  const s = uniq(subs.filter(x => !x.off)), a = uniq(audio);
  return { subs: s.map(({ id, label, on }) => ({ id, label, on: !!on })), audio: a.map(({ id, label, on }) => ({ id, label, on: !!on })), off: !s.some(x => x.on), how };
}

/** Subtitles for one service's player. `api`: its own commands, when it has them ({read, set(kind, id)}: page scripts);
 *  `video`/`prelude`: its video, for the text tracks; `stageOn`/`stageOff` and `size(it)` as for seeking (lib/seek.js). */
export function subtitler({ name, video, prelude = '', stageOn = '', stageOff = '', size, api = null, root = '', escape = true }) {
  const TRACKS = once(() => deep(`(() => { ${prelude} const v = (${video}) || null; if (!v || !v.textTracks) return '[]'; return JSON.stringify([...v.textTracks].map((t, i) => ({ i, kind: t.kind, label: t.label || t.language || '', on: t.mode === 'showing' })).filter(t => /subtitles|captions/.test(t.kind) && t.label)); })()`));
  const TRACK = (i) => deep(`(() => { ${prelude} const v = (${video}) || null; if (!v || !v.textTracks) return false; [...v.textTracks].forEach((t, n) => { if (/subtitles|captions/.test(t.kind)) t.mode = n === ${i} ? 'showing' : 'disabled'; }); return true; })()`);
  const press = async (it, at) => { const s = size(it); for (const [method, params] of [...inputOf({ t: 'down', x: at.x, y: at.y }, s), ...inputOf({ t: 'up', x: at.x, y: at.y }, s)]) await it.cdp.send(method, params).catch(() => {}); };
  const keys = async (it, k) => { for (const [method, params] of inputOf({ t: 'key', k })) await it.cdp.send(method, params).catch(() => {}); };
  // What get() answers once ok() holds, or after `ms` as it is then (the page asked every 100 ms rather than waited on for the whole time).
  const until = async (get, ok, ms) => { const end = Date.now() + ms; let v = await get(); while (!ok(v) && Date.now() < end) { await sleep(100); v = await get(); } return v; };
  // Where a control is once it has stopped moving (a menu that slides in, Hulu's, was pressed beside its choice): null when it isn't there.
  const steady = async (it, js) => { let a = null; for (let i = 0; i < 12; i++) { let b = null; try { b = JSON.parse(await evalIn(it, js)); } catch {} if (b && a && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1) return b; a = b; await sleep(100); } return a; };

  // The player's controls brought up (and, while it is recorded, its picture held still and put back after).
  async function overPlayer(it, fn) {
    const staged = !!it.filming, was = it.seeking;
    it.seeking = true; // (nothing lays the picture over the page again meanwhile: lib/webvideo.js restage)
    await evalIn(it, NO_TIPS);
    if (staged) { await holdStill(it); if (stageOff) await evalIn(it, stageOff); await sleep(250); }
    try {
      const { w, h } = size(it);
      for (const x of [w / 2 - 12, w / 2 + 12]) await it.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(x), y: Math.round(h / 2) }).catch(() => {});
      await sleep(500);
      return await fn();
    } finally {
      if (it.cdp) await mouseAway(it, size(it));
      if (staged && it.cdp && it.filming && stageOn) { await evalIn(it, stageOn); await sleep(200); }
      if (staged && it.cdp) await evalIn(it, STILL_OFF);
      it.seeking = was;
    }
  }
  // Its menu opened, read, and `fn(menu)` run while it is open; closed again after. Each control that may lead to it is tried
  // in turn (and a settings menu's entry for `want`, subtitles or audio, stepped into); one that showed no choices is pressed again to shut.
  // (`menu.via`: reached by such an entry, so what it lists is of that kind even unlabelled.)
  const withMenu = (it, fn, want = 'subs') => overPlayer(it, async () => {
    let cands = []; try { cands = JSON.parse(await evalIn(it, BUTTON(root))) || []; } catch {}
    if (!cands.length) { console.warn(`${name} subtitles: no subtitles or settings control found on its player; the page offers ${String(await evalIn(it, PROBE(root))).slice(0, 2500)}`); return fn(null); }
    const worked = (it.ccWorked || {})[want];
    if (worked) cands.sort((a, b) => (b.name === worked) - (a.name === worked));
    const shown = (m) => (want === 'audio' ? m.audio.length > 0 : m.subs.length > 0 || m.audio.length > 0);
    for (const b of cands) {
      // (Pressed once fully shown where it is pressed: Hulu's controls, still fading in, let a press go by and the menu never opened, 2026-12-08.)
      await until(() => evalIn(it, LIVE(b)), (v) => v === true, 1500);
      await press(it, b);
      let via = '', menu = await until(async () => menuOf(await evalIn(it, MENU(root))), shown, 700);
      if (!shown(menu)) {
        const e = await steady(it, (want === 'audio' ? ENTRY_AUDIO : ENTRY)(root));
        if (e) { await press(it, e); via = want; menu = await until(async () => menuOf(await evalIn(it, MENU(root)), via), shown, 700); }
      }
      if (!shown(menu)) { await press(it, b); await sleep(300); continue; }
      it.ccWorked = { ...it.ccWorked, [want]: b.name };
      menu.via = via;
      try { return await fn(menu); } finally {
        // (Closed by its own control, as a person would. Escape only if that didn't: in some players Escape leaves the player.)
        const open = async () => shown(menuOf(await evalIn(it, MENU(root)), via));
        const shut = (ms) => until(open, (o) => !o, ms);
        if (await shut(300)) { await press(it, b); await shut(400); }
        if (escape && await open()) { await keys(it, 'Escape'); await shut(300); }
        if (via && await open()) { await press(it, b); await shut(300); }
      }
    }
    console.warn(`${name} subtitles: none of its controls (${cands.map(b => b.name.split(' ')[0]).join(', ')}) showed ${want === 'audio' ? 'audio languages' : 'subtitles or languages'}; the page offers ${String(await evalIn(it, PROBE(root))).slice(0, 2500)}`);
    return fn(null);
  });

  async function read(it) {
    if (api) {
      let j = {}; try { j = JSON.parse(await evalIn(it, api.read)) || {}; } catch {}
      return choicesOf({ subs: (j.subs || []).map(x => ({ ...x, id: `n:${x.id}` })), audio: (j.audio || []).map(x => ({ ...x, id: `n:${x.id}` })) }, 'player');
    }
    const fromMenu = await withMenu(it, async (m) => m);
    if (fromMenu && (fromMenu.subs.length || fromMenu.audio.length)) {
      // (Subtitles reached through a settings entry, with no audio beside them: its audio languages are behind an entry of their own.)
      let audio = fromMenu.audio;
      if (fromMenu.via && !audio.length) { const a = await withMenu(it, async (m) => m, 'audio'); if (a) audio = a.audio; }
      const as = (x) => ({ id: `m:${x.label}`, label: languageOf(x.label), on: x.on, off: OFF.test(x.label) });
      return choicesOf({ subs: fromMenu.subs.map(as), audio: audio.map(as) }, 'menu');
    }
    let tracks = []; try { tracks = JSON.parse(await evalIn(it, TRACKS())) || []; } catch {}
    return choicesOf({ subs: tracks.map(t => ({ id: `t:${t.i}`, label: String(t.label).slice(0, 80), on: t.on })) }, tracks.length ? 'tracks' : '');
  }

  /** What the player offers: {subs, audio, off, how}. `key`: the title, so it is read again for another. */
  async function list(it, key, fresh = false) {
    const c = it.cc;
    if (!fresh && c && c.key === key && Date.now() - c.at < KEEP) return c.got;
    const got = await read(it);
    if (got.subs.length || got.audio.length) it.cc = { key, at: Date.now(), got }; // (nothing found is not kept: asked again next time)
    return got;
  }

  /** Choose subtitles (`kind` 'subs': an id from list(), or 'off') or an audio language (`kind` 'audio'). Answers list() as it is now. */
  async function choose(it, key, kind, id) {
    kind = kind === 'audio' ? 'audio' : 'subs';
    id = String(id || '');
    const now = await list(it, key);
    const all = kind === 'audio' ? now.audio : now.subs;
    if (!(id === 'off' && kind === 'subs') && !all.some(x => x.id === id)) throw Object.assign(new Error(`${name} doesn’t offer that.`), { status: 400 });
    let done = false;
    if (now.how === 'player' && api) {
      let want = id.slice(2);
      if (id === 'off') { let j = {}; try { j = JSON.parse(await evalIn(it, api.read)) || {}; } catch {} want = ((j.subs || []).find(x => x.off) || {}).id; }
      done = want != null && !!(await evalIn(it, api.set(kind, want)));
    } else if (now.how === 'tracks') {
      done = !!(await evalIn(it, TRACK(id === 'off' ? -1 : Number(id.slice(2)))));
    } else if (now.how === 'menu') {
      // (Tried again when it didn't take: a menu caught moving or closing missed now and then, Disney+'s, and took when asked again.)
      for (let n = 0; n < 3 && !done; n++) {
        if (n) { console.warn(`${name} subtitles: choosing ${kind} ${id} didn’t take; trying again (${n + 1} of 3)`); await sleep(500); }
        done = await withMenu(it, async (m) => {
        const part = m ? (kind === 'audio' ? m.audio : m.subs) : [];
        const hit = id === 'off' ? part.find(x => OFF.test(x.label)) : part.find(x => x.label === id.slice(2));
        if (!hit) return false;
        const at = await steady(it, AT(hit.i));
        if (!at) return false;
        await press(it, at);
        // (Checked while the menu is still up: not chosen, the choice's own click is tried; a menu that closed on choosing has taken it.)
        const still = async () => { const a = menuOf(await evalIn(it, MENU(root)), m.via); return { a, x: (kind === 'audio' ? a.audio : a.subs).find(y => y.label === hit.label) }; };
        const taken = (s) => !s.x || s.x.on;
        let s = await until(still, taken, 600);
        if (!taken(s)) { await evalIn(it, deep(`(() => { const e = (window.__tcCc || [])[${s.x.i}]; if (!e) return false; e.click(); return true; })()`)); s = await until(still, taken, 600); }
        if (s.x && !s.x.on) { console.warn(`${name} subtitles: pressing “${hit.label}” didn’t choose it; the menu shows ${JSON.stringify(s.a).slice(0, 1200)}`); return false; }
        // (Its menu shut on the press: a press beside the choice shuts it too, Hulu's, so the choice itself is asked, and pressed in the page if it isn't on.)
        if (!s.x && await evalIn(it, STATE(hit.i)) === 'off') {
          await evalIn(it, deep(`(() => { const e = (window.__tcCc || [])[${hit.i}]; if (!e) return false; e.click(); return true; })()`));
          if (await until(() => evalIn(it, STATE(hit.i)), (v) => v !== 'off', 600) === 'off') { console.warn(`${name} subtitles: “${hit.label}” isn’t on after pressing it (its menu shut)`); return false; }
        }
        return true;
      }, kind);
      }
    }
    if (!done) { console.warn(`${name} subtitles: choosing ${kind} ${id} didn’t take (read by ${now.how || 'nothing'})`); throw Object.assign(new Error(`${name}’s player didn’t take that. Try again.`), { status: 502 }); }
    // (What is on now, as chosen: the menu isn't opened again just to see it.)
    const mark = (l) => l.map(x => ({ ...x, on: x.id === id }));
    const got = kind === 'audio' ? { ...now, audio: mark(now.audio) } : { ...now, subs: mark(now.subs), off: id === 'off' };
    it.cc = { key, at: Date.now(), got };
    // Once a title, a moment after subtitles are turned on: where its captions are on the page, for the log.
    if (kind === 'subs' && id !== 'off' && it.ccSeen !== key) {
      it.ccSeen = key;
      setTimeout(async () => { if (it.cdp) console.warn(`${name} subtitles: after choosing ${id.slice(2)}, the page's captions are ${String(await evalIn(it, CAPTIONS())).slice(0, 2500)}`); }, 5000).unref();
    }
    return got;
  }
  return { list, choose };
}
