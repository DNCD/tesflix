// Phone side of signing a car in: Plex, then the car picks it up.
import { $, esc, clean, sleep } from './util.js';

const hash = new URLSearchParams(location.hash.slice(1));
const code = clean(hash.get('c'));
// Signing in on the same device as TesFlix (opened from its sign-in page): after
// Plex, send the person back to TesFlix instead of "your car signs in by itself".
try { if (hash.get('here') === '1') sessionStorage.setItem('tc-here', '1'); } catch {}
const here = (() => { try { return sessionStorage.getItem('tc-here') === '1'; } catch { return false; } })();
const backHere = '<p>Switch back to your TesFlix tab, or</p><a class="btn ph-btn press" href="/">Open TesFlix</a>';
history.replaceState(null, '', location.pathname); // keep the code out of history

const CROWN = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"></path></svg>';
function done(label, owner, linked) {
  $('app').innerHTML = `<header class="ph-head"><span class="ph-brand"><img src="favicon.svg" alt="">TesFlix</span></header>
    <div class="ph-done fade-in" role="status"><span class="tick" aria-hidden="true"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg></span>
    <h1>You’re in</h1>${here ? backHere : `<p>Your vehicle signs in by itself${label ? ` as <b>${esc(label)}</b>` : ''}.</p>`}
    ${linked ? '<span class="ph-chip">Plex library added</span>' : ''}
    ${owner ? `<span class="ph-chip owner">${CROWN}You’re the owner</span>` : ''}</div>`;
}
// A friend of the owner: in, or waiting for the owner to let them in.
function doneFriend(waiting) {
  $('app').innerHTML = `<header class="ph-head"><span class="ph-brand"><img src="favicon.svg" alt="">TesFlix</span></header>
    <div class="ph-done fade-in" role="status"><span class="tick${waiting ? ' wait' : ''}" aria-hidden="true">${waiting
      ? '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>'
      : '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>'}</span>
    <h1>${waiting ? 'Waiting to be let in' : 'You’re in'}</h1>
    ${here && !waiting ? backHere : `<p>${waiting ? 'Ask the server’s owner to switch you on in TesFlix: Settings → People. Your vehicle signs in once they do.' : 'Your vehicle signs in by itself.'}</p>`}</div>`;
}
const fail = (msg) => { $('err').textContent = msg; };

async function post(path) {
  const r = await fetch(`/api/auth/device/${code}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'TesFlix didn’t answer. Try again.');
  return j;
}

async function finishPlex() {
  $('buttons').hidden = true;
  $('lede').textContent = 'Finishing the Plex sign-in…';
  for (let i = 0; i < 60; i++) {
    try {
      const r = await post('plex/check');
      if (r.done) return r.friend ? doneFriend(r.waiting) : done(r.label, r.owner, r.linked);
    } catch (e) { fail(e.message); $('lede').textContent = ''; return; }
    await sleep(2000);
  }
  fail('Plex didn’t confirm the sign-in. Scan the code on the vehicle again.');
}

(async () => {
  if (hash.get('done') !== null) return done(hash.get('done'), hash.get('owner') === '1');
  if (hash.get('error')) { $('buttons').hidden = true; return fail(hash.get('error')); }
  if (code.length !== 8) { $('buttons').hidden = true; return fail('Scan the QR code on the vehicle’s screen to sign it in.'); }
  if (hash.get('p') === 'plex') return finishPlex();
  try {
    const r = await fetch(`/api/auth/device/${code}/info`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { $('buttons').hidden = true; return fail(j.error || 'That code expired. Scan the code on the vehicle again.'); }
    $('claim').hidden = !j.claimable; $('plex-cap').hidden = !j.claimable; // (only the first sign-in links the Plex library)
    $('guest').hidden = !!j.claimable;
  } catch { fail('Can’t reach your TesFlix server.'); }
  $('plex').onclick = async () => {
    $('plex').disabled = true; fail('');
    try { location.href = (await post('plex/start')).authUrl; }
    catch (e) { fail(e.message); $('plex').disabled = false; }
  };
})();
