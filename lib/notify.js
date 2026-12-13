// Messages to the owner outside TesFlix. NOTIFY_URL is a webhook: each message is POSTed
// to it. A Discord webhook gets a card (title, text, fields, a link, a color per kind);
// ntfy gets plain text with a title; anything else gets JSON with text, content and
// message fields (Slack, Home Assistant, Gotify…). Nothing is sent unless NOTIFY_URL is set.
//   NOTIFY_EVENTS  which kinds are sent, comma separated (default: all of them)
//   NOTIFY_NAMES   1 puts people's Plex names in messages (default: left out, since the
//                  message passes through someone else's service)
export const KINDS = {
  friend: { label: 'A friend asks to be let in', color: 0x4c8dff },
  car: { label: 'A vehicle signs in', color: 0x3fb950 },
  source: { label: 'A source needs attention', color: 0xe5534b },
  update: { label: 'An update is out', color: 0x8b5cf6 },
  codes: { label: 'A lot of wrong codes', color: 0xf0883e },
};
const TEST_COLOR = 0x9aa4b2;

function target() {
  const raw = (process.env.NOTIFY_URL || '').trim();
  if (!raw) return null;
  try { const u = new URL(raw); if (u.protocol === 'https:' || u.protocol === 'http:') return u; } catch {}
  return null;
}
export const enabled = () => !!target();
export const misconfigured = () => !!(process.env.NOTIFY_URL || '').trim() && !target();
export const names = () => process.env.NOTIFY_NAMES === '1';

const asked = () => (process.env.NOTIFY_EVENTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
export const unknownEvents = () => asked().filter(k => !KINDS[k]);
export function events() {
  const list = asked().filter(k => KINDS[k]);
  return list.length ? list : Object.keys(KINDS);
}

export const isDiscord = (u) => /(^|\.)discord(app)?\.com$/i.test(u.hostname) && /^\/api\/(v\d+\/)?webhooks\//.test(u.pathname);
const isNtfy = (u) => /(^|\.)ntfy\./i.test(u.hostname) || /\/ntfy(\/|$)/i.test(u.pathname);
// Which service the webhook is, for Diagnostics (never the address: it's a secret).
export function service() {
  const u = target();
  return !u ? '' : isDiscord(u) ? 'Discord' : isNtfy(u) ? 'ntfy' : 'a webhook';
}

const clean = (s, max = 300) => String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').trim().slice(0, max);

// What is POSTed. n: { kind, title, message, link, fields: [[name, value]…], icon }
export function build(u, n) {
  const title = clean(n.title, 200) || 'TesFlix', message = clean(n.message, 1000);
  const fields = (n.fields || []).filter(f => f && f[1]).map(([name, value]) => [clean(name, 80), clean(value, 200)]);
  const link = n.link || '';
  if (isDiscord(u)) {
    return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      username: 'TesFlix',
      ...(n.icon ? { avatar_url: n.icon } : {}),
      allowed_mentions: { parse: [] }, // a name with @everyone in it pings nobody
      embeds: [{
        title, description: message, color: (KINDS[n.kind] || {}).color || TEST_COLOR,
        ...(link ? { url: link } : {}),
        fields: fields.map(([name, value]) => ({ name, value, inline: true })),
        footer: { text: 'TesFlix' }, timestamp: new Date().toISOString(),
      }],
    }) };
  }
  const extra = fields.map(([name, value]) => `${name}: ${value}`).join(' · ');
  const text = extra ? `${message} (${extra})` : message;
  if (isNtfy(u)) {
    return { headers: { 'Content-Type': 'text/plain; charset=utf-8', Title: title.replace(/[^\x20-\x7E]/g, ''), ...(n.kind === 'source' || n.kind === 'codes' ? { Priority: '4' } : {}), ...(link ? { Click: link } : {}) }, body: text };
  }
  return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, message: text, text: `${title}: ${text}`, content: `${title}: ${text}${link ? ` ${link}` : ''}`, url: link || undefined }) };
}

// Returns '' when sent, or why not.
export async function send(n) {
  const u = target();
  if (!u) return 'NOTIFY_URL isn’t set';
  try {
    const r = await fetch(u, { method: 'POST', ...build(u, n), signal: AbortSignal.timeout(10000) });
    return r.ok ? '' : `the address answered ${r.status}`;
  } catch (err) { return String(err.message || err).slice(0, 120); }
}

// Something happened: send it if that kind is switched on, and not the same thing again
// within `every` ms (key says what "the same thing" is).
const last = new Map();
export function event(n, { key = '', every = 0 } = {}) {
  if (!enabled() || !events().includes(n.kind)) return false;
  const k = `${n.kind}|${key}`, now = Date.now();
  if (every && last.has(k) && now - last.get(k) < every) return false;
  last.set(k, now);
  if (last.size > 500) for (const [x, at] of last) if (now - at > 24 * 3600e3) last.delete(x);
  send(n).then(why => { if (why) console.error(`Couldn’t send the notification: ${why}`); });
  return true;
}
