// Media inspector. Runs in the page itself, before the page's own scripts, on every site and in
// every frame. It notes what the page gives the system's media controls (the Media Session: title,
// artist, pictures, position, the buttons it answers) and what it plays through (audio and video
// elements, Web Audio), and shows it in a panel in the corner of the top page. Nothing leaves the
// page: "Copy report" puts the lot on the clipboard as text.
(() => {
  if (window.__mediaInspector) return;
  window.__mediaInspector = true;
  const top = window.top === window, t0 = performance.now();
  const S = { meta: null, state: 'none', position: null, actions: {}, sets: 0, log: [], contexts: [], pics: {}, frames: {} };
  const handlers = {}; // what the page answers each button with, kept so the panel's buttons can press them
  const els = new Set();
  const at = () => ((performance.now() - t0) / 1000).toFixed(1) + 's';
  const where = top ? '' : `[frame ${location.host}] `;
  let dirty = true;
  const note = (text) => { const line = `${at()} ${where}${text}`; if (top) { S.log.push(line); if (S.log.length > 200) S.log.shift(); dirty = true; } else { try { window.top.postMessage({ __mi: 1, log: line }, '*'); } catch {} } };
  const tell = () => { if (!top) { try { window.top.postMessage({ __mi: 1, frame: location.href.slice(0, 120), snap: snap() }, '*'); } catch {} } dirty = true; };

  // ---- What the page gives the media controls
  const art = (a) => ({ src: String(a.src || ''), sizes: String(a.sizes || ''), type: String(a.type || '') });
  const metaOf = (m) => m ? { title: m.title, artist: m.artist, album: m.album, artwork: [...(m.artwork || [])].map(art) } : null;
  try {
    const MS = MediaSession.prototype;
    const d = Object.getOwnPropertyDescriptor(MS, 'metadata');
    Object.defineProperty(MS, 'metadata', { configurable: true, get() { return d.get.call(this); }, set(v) {
      S.meta = metaOf(v); S.sets++;
      note(v ? `title and pictures set: "${v.title}" · ${S.meta.artwork.length} picture(s)${S.meta.artwork.length ? ' (' + S.meta.artwork.map(a => `${a.sizes || 'no size'} ${a.type || 'no type'}`).join(', ') + ')' : ''}` : 'title and pictures cleared');
      for (const a of S.meta ? S.meta.artwork : []) probe(a.src);
      d.set.call(this, v); tell();
    } });
    const p = Object.getOwnPropertyDescriptor(MS, 'playbackState');
    Object.defineProperty(MS, 'playbackState', { configurable: true, get() { return p.get.call(this); }, set(v) { if (v !== S.state) note(`state: ${v}`); S.state = v; p.set.call(this, v); tell(); } });
    const sp = MS.setPositionState;
    MS.setPositionState = function (o) { S.position = o ? { duration: o.duration, position: o.position, playbackRate: o.playbackRate } : null; S.posAt = performance.now(); if (!S.position || !S.posNoted) { S.posNoted = !!S.position; note(S.position ? `position given (length ${Math.round(o.duration)} s)` : 'position cleared'); } dirty = true; return sp.apply(this, arguments); };
    const sa = MS.setActionHandler;
    MS.setActionHandler = function (name, fn) { const on = typeof fn === 'function'; handlers[name] = on ? fn : null; if (!!S.actions[name] !== on) note(`${on ? 'answers' : 'no longer answers'} "${name}"`); S.actions[name] = on; tell(); return sa.apply(this, arguments); };
  } catch (err) { note('could not watch the media session: ' + err.message); }

  // ---- A picture: its real size, its type, and whether another page may read it
  const stopped = new Set(); // addresses this page's own content policy wouldn't let the check fetch
  addEventListener('securitypolicyviolation', (e) => { if (e.blockedURI) stopped.add(String(e.blockedURI).split('?')[0]); }, true);
  function probe(src) {
    if (!src || S.pics[src]) return;
    const r = S.pics[src] = { real: '…', served: '…', open: '…' };
    const im = new Image();
    im.onload = () => { r.real = `${im.naturalWidth}x${im.naturalHeight}`; tell(); };
    im.onerror = () => { r.real = 'did not load'; tell(); };
    im.src = src;
    fetch(src, { mode: 'cors', credentials: 'omit', cache: 'force-cache' })
      .then((f) => { r.open = 'yes'; r.served = `${f.headers.get('content-type') || 'no type'}${f.headers.get('content-length') ? ', ' + Math.round(f.headers.get('content-length') / 1024) + ' KB' : ''}`; tell(); })
      .catch(() => setTimeout(() => { const mine = stopped.has(String(src).split('?')[0]) || [...stopped].some(u => { try { return new URL(u).origin === new URL(src, location.href).origin; } catch { return false; } }); r.open = mine ? 'not checked (the rules of this page stop the inspector fetching it)' : 'no (or needs the sign-in)'; r.served = mine ? 'not checked' : 'not readable'; tell(); }, 50));
  }

  // ---- What it plays through
  try {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { if (!els.has(this)) { els.add(this); note(`<${this.tagName.toLowerCase()}> asked to play${this.isConnected ? '' : ' (not on the page: made in script)'}`); } return play.apply(this, arguments); };
    for (const name of ['AudioContext', 'webkitAudioContext']) {
      const C = window[name]; if (!C) continue;
      window[name] = new Proxy(C, { construct(T, args) { const c = new T(...args); S.contexts.push(c); note('Web Audio started'); return c; } });
    }
  } catch {}
  const srcOf = (e) => { if (e.srcObject) { try { return 'a live stream (' + e.srcObject.getTracks().map(t => t.kind).join(' + ') + ')'; } catch { return 'a live stream'; } } const s = e.currentSrc || e.src || ''; return !s ? 'nothing' : s.startsWith('blob:') ? 'a blob (made in the page)' : s.startsWith('data:') ? 'data in the page' : (() => { try { return new URL(s).host; } catch { return s.slice(0, 40); } })(); };
  const elsNow = () => { for (const e of document.querySelectorAll('video, audio')) els.add(e); return [...els].filter(e => e.isConnected || !e.paused).map(e => ({ tag: e.tagName.toLowerCase(), onPage: e.isConnected, playing: !e.paused && !e.ended, muted: e.muted || e.volume === 0, at: Math.round(e.currentTime || 0), length: isFinite(e.duration) ? Math.round(e.duration) : null, picture: e.videoWidth ? `${e.videoWidth}x${e.videoHeight}` : 'none', loop: e.loop, from: srcOf(e) })); };
  const snap = () => ({ meta: S.meta, state: S.state, position: S.position, actions: Object.keys(S.actions).filter(k => S.actions[k]), sets: S.sets, pics: S.pics, elements: elsNow(), webAudio: S.contexts.map(c => c.state) });

  if (!top) { setInterval(tell, 2000); return; }
  addEventListener('message', (e) => { const d = e.data; if (!d || d.__mi !== 1) return; if (d.log) { S.log.push(d.log); if (S.log.length > 200) S.log.shift(); } if (d.frame) S.frames[d.frame] = d.snap; dirty = true; });

  // ---- The panel (top page only). Built node by node: some sites allow no HTML from text.
  const report = () => ({ page: location.href, at: new Date().toISOString(), browser: navigator.userAgent, thisPage: snap(), frames: S.frames, log: S.log });
  const text = (r) => {
    const out = [`Media inspector · ${r.page}`, r.at, ''];
    const part = (name, s) => {
      out.push(`== ${name}`);
      out.push(s.meta ? `Title: ${s.meta.title || '(none)'}   Artist: ${s.meta.artist || '(none)'}   Album: ${s.meta.album || '(none)'}` : 'Title: nothing given to the media controls');
      out.push(`State: ${s.state}   Set ${s.sets} time(s)   Position: ${s.position ? `${Math.round(s.position.position || 0)} of ${Math.round(s.position.duration || 0)} s` : 'not given'}`);
      out.push(`Buttons answered: ${s.actions.join(', ') || 'none'}`);
      out.push(`Pictures: ${s.meta && s.meta.artwork.length ? '' : 'none'}`);
      for (const a of s.meta ? s.meta.artwork : []) { const p = s.pics[a.src] || {}; out.push(`  said ${a.sizes || 'no size'} ${a.type || 'no type'} · really ${p.real || '?'} · served as ${p.served || '?'} · open to other pages: ${p.open || '?'}`, `    ${a.src}`); }
      out.push(`Plays through: ${s.elements.length ? '' : 'no audio or video element'}${s.webAudio.length ? ` · Web Audio (${s.webAudio.join(', ')})` : ''}`);
      for (const e of s.elements) out.push(`  <${e.tag}> ${e.playing ? 'playing' : 'paused'}${e.muted ? ', silent' : ''}${e.loop ? ', looping' : ''} · ${e.onPage ? 'on the page' : 'made in script'} · picture ${e.picture} · ${e.at}${e.length != null ? ' of ' + e.length : ''} s · from ${e.from}`);
      out.push('');
    };
    part('This page', r.thisPage);
    for (const [f, s] of Object.entries(r.frames)) if (s && (s.meta || s.elements.length || s.webAudio.length)) part(`Frame ${f}`, s);
    out.push('== What happened', ...r.log.slice(-60));
    return out.join('\n');
  };
  let host = null, body = null, open = false, pill = null, card = null, box = null, drawn = '', mini = false, bar = null;
  // Where it is now: what the page last said, moved on by the time since (as the system's own card does it);
  // with nothing said, the playing element's own clock.
  const posNow = () => {
    const p = S.position;
    if (p && isFinite(p.duration) && p.duration > 0) { const run = S.state !== 'paused' && S.state !== 'none' ? (performance.now() - (S.posAt || 0)) / 1000 * (p.playbackRate || 1) : 0; return { t: Math.max(0, Math.min(p.duration, (p.position || 0) + run)), d: p.duration, said: true }; }
    const e = [...els].find(x => !x.paused && isFinite(x.duration) && x.duration > 0);
    return e ? { t: e.currentTime, d: e.duration, said: false } : null;
  };
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, '0')}`;
  function drawBar() {
    if (!bar) return;
    const p = posNow();
    bar.wrap.style.display = p ? 'flex' : 'none';
    if (!p) return;
    bar.a.textContent = clock(p.t); bar.b.textContent = clock(p.d);
    bar.fill.style.width = `${Math.min(100, p.t / p.d * 100)}%`;
    bar.wrap.title = p.said ? 'From the position the page gave the media controls' + (handlers.seekto ? '. Click to move there.' : '') : 'The page gave no position: this is its playing element';
  }
  const el = (tag, css, txt) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (txt != null) e.textContent = txt; return e; };
  const active = () => !!(S.meta || S.sets || els.size || S.contexts.length || Object.keys(S.frames).length);
  const BTN = [['previoustrack', '⏮', 'Previous'], ['seekbackward', '⏪', 'Back'], ['play', '▶', 'Play'], ['pause', '⏸', 'Pause'], ['stop', '⏹', 'Stop'], ['seekforward', '⏩', 'Forward'], ['nexttrack', '⏭', 'Next']];
  const px = (a) => { const n = parseInt(String(a.sizes || '').split('x')[0], 10); return isFinite(n) ? n : 0; };
  // The card: the picture the controls would most likely take (the largest), the words, and a button for each
  // thing the page answers. Pressing one calls the page's own handler, as the system's controls (or a steering wheel) would.
  function drawCard() {
    const m = S.meta, arts = m ? m.artwork.slice().sort((x, y) => px(y) - px(x)) : [], names = Object.keys(S.actions).filter(k => S.actions[k]);
    const key = JSON.stringify([m, names, S.state, S.pics, mini]);
    if (key === drawn) return;
    drawn = key;
    card.replaceChildren();
    const side = mini ? 104 : 96;
    const row = el('div', 'display:flex;gap:14px;align-items:center');
    const pic = el('div', `flex:none;min-width:${arts.length ? 0 : side}px;max-width:${Math.round(side * 1.9)}px;height:${side}px;border-radius:${mini ? 14 : 10}px;background:#1f2633;display:grid;place-items:center;overflow:hidden;color:#6b7689;font:600 11px system-ui,sans-serif;text-align:center`, arts.length ? '' : 'no picture');
    if (arts.length) { const im = el('img', `height:${side}px;width:auto;max-width:${Math.round(side * 1.9)}px;object-fit:contain;display:block`); im.alt = ''; im.addEventListener('error', () => { pic.replaceChildren(); pic.textContent = 'picture did not load'; }); im.src = arts[0].src; pic.appendChild(im); }
    const words = el('div', 'min-width:0;flex:1');
    words.append(el('div', `font:600 ${mini ? 19 : 15}px system-ui,sans-serif;color:#f1f3f6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`, m ? (m.title || '(no title)') : 'Nothing given to the media controls'),
      el('div', 'font:13px system-ui,sans-serif;color:#98a1b3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis', m ? [m.artist, m.album].filter(Boolean).join(' · ') : ''),
      mini ? '' : el('div', 'font:12px system-ui,sans-serif;color:#6b7689;margin-top:2px', S.state));
    // The bar: the time, how far along, the length. A click on it asks the page to move there, if the page answers that.
    const wrap = el('div', 'display:flex;gap:8px;align-items:center;margin-top:8px;font:600 11px system-ui,sans-serif;color:#d7dce5;font-variant-numeric:tabular-nums');
    const track = el('div', `flex:1;height:${mini ? 8 : 6}px;border-radius:99px;background:#283040;overflow:hidden;cursor:${handlers.seekto ? 'pointer' : 'default'}`), fill = el('div', 'height:100%;width:0;border-radius:99px;background:#f1f3f6');
    track.appendChild(fill);
    track.addEventListener('click', (e) => { const p = posNow(), fn = handlers.seekto; if (!p || !fn) return; const r = track.getBoundingClientRect(), to = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * p.d; note(`asked to move to ${clock(to)} from the inspector`); try { fn({ action: 'seekto', seekTime: to }); } catch (err) { note('"seekto" threw: ' + err.message); } });
    bar = { wrap, a: el('span', 'min-width:30px', '0:00'), b: el('span', 'min-width:30px;text-align:right', '0:00'), fill };
    wrap.append(bar.a, track, bar.b);
    words.appendChild(wrap);
    drawBar();
    const btns = el('div', `display:flex;gap:${mini ? 10 : 6}px;flex-wrap:wrap;margin-top:${mini ? 10 : 8}px`);
    // Mini: the three a system's card shows (back, the one that fits what is playing, next). Full: every one the page answers.
    const middle = S.state === 'playing' ? (S.actions.pause ? 'pause' : 'stop') : 'play';
    for (const [name, sign, label] of BTN) {
      if (!S.actions[name] || (mini && !['previoustrack', middle, 'nexttrack'].includes(name))) continue;
      const b = el('button', `all:unset;cursor:pointer;min-width:${mini ? 46 : 34}px;height:${mini ? 36 : 30}px;padding:0 6px;border-radius:${mini ? 18 : 8}px;background:#283040;color:#f1f3f6;font:${mini ? 17 : 15}px system-ui,sans-serif;text-align:center`, sign);
      b.title = `${label} (calls the page's own "${name}")`;
      b.addEventListener('click', () => { const fn = handlers[name]; if (!fn) return; note(`pressed "${name}" from the inspector`); try { fn({ action: name }); } catch (err) { note(`"${name}" threw: ${err.message}`); } });
      btns.appendChild(b);
    }
    if (!mini) for (const name of names.filter(n => !BTN.some(([k]) => k === n))) btns.appendChild(el('span', 'height:30px;line-height:30px;padding:0 8px;border-radius:8px;border:1px solid #283040;color:#98a1b3;font:12px system-ui,sans-serif', name));
    if (!names.length) btns.appendChild(el('span', 'color:#6b7689;font:12px system-ui,sans-serif', 'answers no buttons'));
    words.appendChild(btns);
    row.append(pic, words);
    card.appendChild(row);
    if (arts.length && !mini) {
      const strip = el('div', 'display:flex;gap:10px;flex-wrap:wrap;margin-top:10px');
      for (const a of arts) {
        const p = S.pics[a.src] || {}, cell = el('div', 'display:flex;gap:6px;align-items:center');
        const t = el('img', 'height:36px;width:auto;max-width:72px;border-radius:5px;object-fit:contain;background:#1f2633'); t.alt = ''; t.src = a.src;
        cell.append(t, el('span', 'font:11px/1.3 ui-monospace,Consolas,monospace;color:#98a1b3;white-space:pre', `${a.sizes || 'no size'} ${a.type || 'no type'}\nreally ${p.real || '…'}`));
        strip.appendChild(cell);
      }
      card.appendChild(strip);
    }
  }
  function build() {
    if (host || !document.documentElement) return;
    host = el('div', 'all:initial;position:fixed;left:12px;bottom:12px;z-index:2147483647;font:13px/1.45 system-ui,Segoe UI,sans-serif;color:#f1f3f6');
    const root = host.attachShadow({ mode: 'open' });
    pill = el('button', 'all:unset;cursor:pointer;background:#111827;color:#f1f3f6;border:1px solid #374151;border-radius:999px;padding:6px 12px;font:600 12px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.4)', 'Media');
    box = el('div', 'display:none;width:min(560px,calc(100vw - 24px));max-height:min(78vh,720px);background:#0d1016;border:1px solid #283040;border-radius:12px;box-shadow:0 16px 48px rgba(0,0,0,.6);overflow:hidden;flex-direction:column');
    const bar = el('div', 'display:flex;gap:8px;align-items:center;padding:8px 10px;border-bottom:1px solid #283040;background:#151a23;cursor:move;touch-action:none;user-select:none');
    bar.title = 'Drag to move';
    bar.appendChild(el('b', 'flex:1;font:600 13px system-ui,sans-serif', 'Media inspector'));
    const btn = (label, fn) => { const b = el('button', 'all:unset;cursor:pointer;padding:4px 10px;border-radius:8px;background:#283040;color:#f1f3f6;font:600 12px system-ui,sans-serif', label); b.addEventListener('click', fn); b.addEventListener('pointerdown', (e) => e.stopPropagation()); bar.appendChild(b); return b; };
    const copy = btn('Copy report', async () => { try { await navigator.clipboard.writeText(text(report())); copy.textContent = 'Copied'; } catch { copy.textContent = 'Could not copy'; } setTimeout(() => { copy.textContent = 'Copy report'; }, 1500); });
    btn('Clear log', () => { S.log.length = 0; dirty = true; });
    const view = btn('Mini', () => { mini = !mini; view.textContent = mini ? 'Full' : 'Mini'; view.title = mini ? 'Show the report too' : 'Show only the player'; body.style.display = mini ? 'none' : ''; box.style.width = mini ? 'min(440px,calc(100vw - 24px))' : 'min(560px,calc(100vw - 24px))'; box.style.borderRadius = mini ? '20px' : '12px'; card.style.borderBottom = mini ? '0' : '1px solid #283040'; card.style.padding = mini ? '16px' : '12px'; drawn = ''; drawCard(); });
    view.title = 'Show only the player';
    btn('Hide', () => { open = false; box.style.display = 'none'; pill.style.display = ''; });
    card = el('div', 'padding:12px;border-bottom:1px solid #283040');
    body = el('pre', 'margin:0;padding:10px 12px;overflow:auto;white-space:pre-wrap;word-break:break-word;font:12px/1.5 ui-monospace,Consolas,monospace;color:#d7dce5;flex:1');
    box.append(bar, card, body);
    pill.addEventListener('click', () => { open = true; box.style.display = 'flex'; pill.style.display = 'none'; dirty = true; });
    // The panel goes wherever its bar is dragged, kept inside the window.
    let grab = null;
    const place = (x, y) => { const r = host.getBoundingClientRect(); host.style.left = Math.max(0, Math.min(innerWidth - Math.min(r.width, innerWidth), x)) + 'px'; host.style.top = Math.max(0, Math.min(innerHeight - 40, y)) + 'px'; host.style.bottom = 'auto'; };
    bar.addEventListener('pointerdown', (e) => { const r = host.getBoundingClientRect(); grab = { dx: e.clientX - r.left, dy: e.clientY - r.top }; bar.setPointerCapture(e.pointerId); e.preventDefault(); });
    bar.addEventListener('pointermove', (e) => { if (grab) place(e.clientX - grab.dx, e.clientY - grab.dy); });
    const drop = () => { grab = null; };
    bar.addEventListener('pointerup', drop);
    bar.addEventListener('pointercancel', drop);
    root.append(pill, box);
    document.documentElement.appendChild(host);
  }
  setInterval(() => {
    build();
    if (!host) return;
    if (!host.isConnected) document.documentElement.appendChild(host); // (a page that redraws itself whole)
    if (pill) pill.textContent = S.meta ? `Media · ${S.state}` : active() ? 'Media' : 'Media · nothing yet';
    if (open && card) { drawCard(); drawBar(); }
    if (open && body && !mini) { const y = body.scrollTop; body.textContent = text(report()); body.scrollTop = y; dirty = false; }
  }, 500);
})();
