// Signing in to Spotify from a phone (spotify.html). The phone opens Spotify's own pages in
// its own browser: the person, signed in to their own Spotify, presses "Add device" on
// Spotify's pair page. This page just polls the server and shows how it's going — nothing of
// the person's passes through TesFlix.
import { $, askCode, clean } from './util.js';
const code = clean(new URLSearchParams(location.hash.slice(1)).get('c'));
const err = (t) => { $('err').textContent = t || ''; };
let finished = false, shownUrl = '', opened = false, timer = null, asking = false;

function render(r) {
  if (!r) return;
  if (r.state === 'error') { err(r.error || 'That code expired. Scan the code on the vehicle again.'); return; }
  err('');
  if (r.state === 'login') {
    $('step').textContent = !r.url ? 'Getting ready…' : opened ? 'Waiting for Spotify…' : 'Tap below, then press Add device on Spotify.';
    const go = $('go');
    if (r.url && r.url !== shownUrl) { shownUrl = r.url; go.href = r.url; }
    if (r.url) { go.hidden = false; $('cap').hidden = false; }
    return;
  }
  if (r.state === 'finishing') { $('step').textContent = 'Signed in. Setting up the player…'; $('go').hidden = true; $('cap').hidden = true; return; }
  if (r.state === 'done') { finished = true; $('ask').hidden = true; $('done').hidden = false; }
}

async function poll() {
  if (finished || asking) return; // (one question at a time: coming back to the page asks at once)
  asking = true;
  try {
    const r = await fetch(`/api/spotify/signin/${encodeURIComponent(code)}`, { headers: { accept: 'application/json' } });
    render(await r.json());
    if (r.status === 403) finished = true; // the code is over: asking again would only count against this network
  } catch { /* a dropped network: the next tick tries again */ }
  asking = false;
  clearTimeout(timer);
  if (!finished) timer = setTimeout(poll, 1800);
}

// Opening Spotify in a new tab keeps this page polling; coming back resumes at once.
$('go').addEventListener('click', () => { opened = true; });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !finished) { clearTimeout(timer); poll(); } });

if (code) poll(); else { $('step').textContent = 'Enter the code on the vehicle’s screen.'; askCode($('go')); }
