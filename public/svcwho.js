// "Who's watching?" for the services played in the person's hidden Chrome (Disney+ and the rest: web.js; Netflix:
// netflix.js): the round picture at the top right of the service's page of ours, and the sheet it opens, in the look of
// Plex's own (profiles.js: its pictures, lock and keypad). The sheet opens at once, waiting, and fills when the service's
// page has been read. A profile with a lock gets TesFlix's own keypad; its digits go to the service's page and are kept
// nowhere. Whenever the profiles can't be read or a pick doesn't take, the service's own page is offered instead, so a
// change on its site leaves the pick on its own page, never a button that does nothing.
import { $, esc } from './util.js';
import { LOCK_SVG, PIN_KEYS, whoPic } from './profiles.js';

const PERSON = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8"></circle><path d="M4.5 20c1.2-3.8 4-5.6 7.5-5.6s6.3 1.8 7.5 5.6"></path></svg>';
/** The button: `me` ({name, pic}) as its picture, a plain person mark without one. `attr`: what its page knows it by. */
export const whoButton = (me, attr) => `<button class="who-btn svc-who" type="button" ${attr} aria-label="Profiles">${me && me.pic
  ? `<img class="who-btn-av" src="${esc(me.pic)}" alt="" data-name="${esc(me.name || '?')}">` : `<span class="who-btn-av svc-who-mark">${PERSON}</span>`}</button>`;

/** The sheet. `on.name`: the service's. `on.list()` resolves to [{name, pic, locked, on}], or null when they couldn't be read.
 *  `on.pick(p)` to 'ok', 'same' (nothing to change), {pin: digits} (its PIN is asked for), or null (it didn't take).
 *  `on.pin(p, digits)` to 'ok' or null; a wrong PIN throws with `wrong` set and its words as the message. Anything that throws
 *  with `refused` set (a film playing) is said in one line, with nothing else to do; any other failure offers the service's
 *  own page (`on.own()`), with what it said. `on.done(p)`: a pick took. `on.dismissed()`: put away with none. */
export function whoSheet(on) {
  const card = $('sheet-card');
  card.classList.add('compact');
  card.innerHTML = '<div class="ws"><h2 class="ws-h">Who’s watching?</h2><div class="ws-body"></div></div>';
  $('sheet').hidden = false;
  const root = card.firstElementChild, body = root.querySelector('.ws-body');
  let list = [], busy = false, settled = false, ended = false, pad = null;
  const alive = () => root.isConnected && !$('sheet').hidden;
  // (Put away from anywhere: its own buttons, a tap beside it, Escape, another sheet over it.)
  const end = () => { if (ended) return; ended = true; seen.disconnect(); document.removeEventListener('keydown', onKey); if (!settled && on.dismissed) on.dismissed(); };
  const seen = new MutationObserver(() => { if (!alive()) end(); });
  seen.observe($('sheet'), { attributes: true, attributeFilter: ['hidden'] });
  seen.observe(card, { childList: true });
  const close = () => { if (alive()) { $('sheet').hidden = true; card.innerHTML = ''; card.classList.remove('compact'); } end(); };
  const say = (html) => { pad = null; root.classList.remove('ws-pad'); body.innerHTML = html; };
  const waiting = () => say(`<ul class="who-list ws-list" aria-busy="true">${'<li><span class="who-av sk ws-sk"></span></li>'.repeat(3)}</ul>`);
  const elsewhere = (why) => say(`<p class="ws-say">${esc(why || `Choose on ${on.name}’s own page.`)}</p><button class="btn" type="button" data-ws-own>${esc(on.name)}’s page</button>`);
  const refused = (why) => say(`<p class="ws-say">${esc(why)}</p><button class="btn ghost" type="button" data-ws-close>Close</button>`);
  const failed = (err) => (err && err.refused ? refused(err.message) : elsewhere(err && err.message));
  const listed = () => say(`<ul class="who-list ws-list">${list.map((p, i) => `<li><button class="who-p${p.on ? ' on' : ''}" type="button" data-ws-p="${i}" aria-label="${esc(p.name)}${p.locked ? ', needs a PIN' : ''}">
    <span class="who-pic">${whoPic({ thumb: p.pic, title: p.name }, 'who-av')}${p.locked ? LOCK_SVG : ''}</span><span class="who-name">${esc(p.name)}</span></button></li>`).join('')}</ul>`);
  const took = (p) => { settled = true; close(); if (on.done) on.done(p); };

  async function load() {
    waiting();
    let l;
    try { l = await on.list(); } catch (err) { if (alive()) failed(err); return; }
    if (!alive()) return;
    list = Array.isArray(l) ? l : [];
    if (list.length) listed(); else elsewhere();
  }
  async function choose(i) {
    const p = list[i];
    if (!p || busy) return;
    busy = true;
    body.querySelectorAll('.who-p').forEach(b => { b.disabled = true; b.classList.toggle('ws-going', b.dataset.wsP === String(i)); });
    let r;
    try { r = await on.pick(p); } catch (err) { if (alive()) failed(err); return; } finally { busy = false; }
    if (!alive()) return;
    if (r === 'ok') took(p);
    else if (r === 'same') { settled = true; close(); }
    else if (r && r.pin) keypad(p, Math.max(4, Math.min(8, Number(r.pin) || 4)));
    else elsewhere();
  }
  // Its PIN, as Plex's is asked (profiles.js pinPad): dots, a keypad, a shake and its words when it is wrong.
  function keypad(p, n) {
    say(`<div class="pin-card ws-pin">${whoPic({ thumb: p.pic, title: p.name }, 'pin-av')}<h2>${esc(p.name)}’s PIN</h2>
      <div class="pin-dots">${'<span></span>'.repeat(n)}</div><p class="pin-msg" role="alert"></p>${PIN_KEYS}
      <button class="btn ghost" type="button" data-ws-back>Back</button></div>`);
    root.classList.add('ws-pad');
    let pin = '', checking = false;
    const dots = body.querySelector('.pin-dots'), msg = body.querySelector('.pin-msg');
    const draw = () => dots.querySelectorAll('span').forEach((d, k) => d.classList.toggle('on', k < pin.length));
    pad = async (k) => {
      if (checking) return;
      if (k === 'del') { pin = pin.slice(0, -1); draw(); return; }
      if (pin.length >= n) return;
      if (!pin) msg.textContent = '';
      pin += k; draw();
      if (pin.length < n) return;
      checking = true; dots.classList.add('ws-checking');
      let r;
      try { r = await on.pin(p, pin); }
      catch (err) {
        checking = false;
        if (!alive() || !dots.isConnected) return;
        if (!err || !err.wrong) return failed(err);
        dots.classList.remove('ws-checking'); dots.classList.add('shake', 'wrong');
        msg.textContent = err.message || 'Wrong PIN';
        setTimeout(() => { pin = ''; draw(); dots.classList.remove('shake', 'wrong'); }, 600);
        return;
      }
      checking = false;
      if (!alive()) return;
      if (r === 'ok') took(p); else elsewhere();
    };
  }
  const onKey = (e) => { if (!pad || !alive()) return; if (/^\d$/.test(e.key)) pad(e.key); else if (e.key === 'Backspace') pad('del'); };
  document.addEventListener('keydown', onKey);
  root.addEventListener('click', (e) => {
    const t = (a) => e.target.closest(`[data-${a}]`);
    const p = t('ws-p'), k = e.target.closest('.pin-key');
    if (p) choose(Number(p.dataset.wsP));
    else if (k && pad) pad(k.dataset.k);
    else if (t('ws-back')) load(); // (back to its profiles: its page is taken back to them too)
    else if (t('ws-own')) { settled = true; close(); on.own(); }
    else if (t('ws-close')) close();
  });
  load();
  return { close };
}
