// The name before TesFlix: what a vehicle's browser kept as tescast.* is copied to tesflix.* (core.js runs this
// first, before anything reads them). Once (a marker), never over a key that has a value, and the old keys stay:
// a page from an older version, after going back, still finds this screen's ids and preferences. Two tabs at
// once copy the same values. It imports nothing, so it runs before any other part of the app.
const MARK = 'tesflix.renamed';
export function copyOldKeys(s) {
  try {
    if (!s || s.getItem(MARK)) return;
    const keys = [];
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k && k.startsWith('tescast.')) keys.push(k); }
    for (const k of keys) { const to = 'tesflix.' + k.slice(8), v = s.getItem(k); if (v !== null && s.getItem(to) === null) s.setItem(to, v); }
    s.setItem(MARK, '1');
  } catch {} // (no storage, or full: tried again next time)
}
