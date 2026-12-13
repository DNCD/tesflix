// The PlayStation sign-in page (psn.html).
import { $, askCode, clean } from './util.js';
const code = clean(new URLSearchParams(location.hash.slice(1)).get('c'));
const err = (t) => { $('err').textContent = t || ''; $('err2').textContent = t || ''; };
if (!code) { askCode($('ask').querySelector('.ph-lede')); $('open').hidden = true; }
else (async () => {
  try {
    const r = await fetch(`/api/pair/${encodeURIComponent(code)}/psn`);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'That code expired. Scan the code on the vehicle again.');
    $('open').href = j.login;
  } catch (e) { err(e.message); $('open').removeAttribute('href'); }
})();
// Step 2 as soon as the sign-in opens (it opens in a new tab).
const toBack = () => { $('ask').hidden = true; $('back').hidden = false; };
$('open').onclick = () => { if ($('open').getAttribute('href') !== '#') setTimeout(toBack, 300); };
$('again').onclick = () => { window.open($('open').href, '_blank', 'noopener'); };
$('paste').onclick = async () => {
  try { const t = (await navigator.clipboard.readText()).trim(); if (!t) throw new Error(); $('link').value = t; send(); }
  catch { err('Long-press the box below and choose Paste.'); $('link').focus(); }
};
// Pasting into the box sends it straight away.
$('link').addEventListener('paste', () => setTimeout(send, 50));
$('link').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
let sending = false;
async function send() {
  const url = $('link').value.trim();
  if (!url || sending) return;
  sending = true; err('');
  $('paste').disabled = true;
  try {
    const r = await fetch(`/api/pair/${encodeURIComponent(code)}/psn`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'TesFlix didn’t answer. Try again.');
    $('back').hidden = true; $('done').hidden = false;
  } catch (e) { err(e.message); } finally { sending = false; $('paste').disabled = false; }
}
