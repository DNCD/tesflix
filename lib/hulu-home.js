// Hulu's pages, read as data. Its web app draws each hub page (/hub/home, /hub/tv, /hub/movies) from its own catalogue
// service, discover.hulu.com/content/v5/view_hubs/<hub>, which gives a page's rows ("collections") and their titles
// ("views", each naming the series or film it is for) in one answer, a few rows filled at a time. READ_JS, run in its
// page, asks for the page with every row filled at once (its own service, the person's own sign-in); the pure reader
// homeOf() checks, filters and sizes what it gave. (Seen signed in, 2026-12-07: about 50 rows in about a second.)
//
// What is kept: series and films. Networks, genres and other hubs' tiles are dropped. My Stuff is drawn from another
// answer (hubs/watch-later) and is read off the page.

// Run in Hulu's page: {rows: [{title, theme, items: [{kind, id, name, and its banner's (about, big, logo) or its tile (wide)}]}]}
// as a JSON string, or null when this page isn't one of its hubs.
export const READ_JS = String.raw`(async () => {
  try {
    const m = /^\/hub\/([a-z0-9-]{1,40})\/?$/.exec(location.pathname);
    if (!m) return null;
    const r = await fetch('https://discover.hulu.com/content/v5/view_hubs/' + m[1] + '?schema=3&enhanced_collections_limit=60&limit=50', { credentials: 'include' });
    if (!r.ok) return null;
    const j = await r.json();
    const rows = (j.components || []).filter(c => c && c._type === 'collection').map(c => {
      const banner = /video/i.test(c.theme || '');
      return { title: c.name || '', theme: c.theme || '',
        items: (c.items || []).filter(x => /^(series|movie)$/.test((x.metrics_info || {}).target_type)).map(x => {
          const mi = x.metrics_info || {}, v = x.visuals || {}, art = v.artwork || {}, at = (k) => ((art[k] || {}).image || {}).path || '';
          const t = { kind: mi.target_type || '', id: mi.target_id || '', name: v.headline || mi.target_name || '' };
          if (banner) Object.assign(t, { about: v.body || '', big: at('horizontal') || at('horizontal_tile'), logo: at('horizontal_title') });
          else t.wide = at('horizontal_tile') || at('horizontal');
          return t;
        }) };
    });
    return JSON.stringify({ rows });
  } catch { return null; }
})()`;

const CTRL = /[\u0000-\u001f\u200b-\u200f\u2066-\u2069]/g;
const str = (v, max) => (typeof v === 'string' ? v.replace(CTRL, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KIND = { series: 'series', movie: 'movie' };
// A title's own page on Hulu, by its own id (/series/<id>, /movie/<id>: what its tiles link to).
export const linkOf = (kind, id) => (KIND[kind] && UUID.test(String(id)) ? `/${KIND[kind]}/${String(id).toLowerCase()}` : '');
// Hulu's pictures come from its own picture servers, made to order by an operations list. Only what its own pages ask for is
// reliably made in time (others time out, 408): tiles at 600, banners at 1920, logos trimmed as png (tried 2026-12-07: of
// 1,366 tiles at 600, 3 failed; of 103 upright posters, 73 at 480 failed). `logo`: a title's logo, as its pages ask for one.
export const pic = (v, w, logo = false) => {
  try {
    const u = new URL(String(v));
    if (u.protocol !== 'https:' || !/^img\d?\.hulu\.com$/.test(u.hostname) || !/^\/user\/v3\/(artwork|editorial)\/[\w-]{1,40}$/i.test(u.pathname)) return '';
    const bucket = u.searchParams.get('base_image_bucket_name'), image = u.searchParams.get('base_image');
    if (!/^[\w-]{1,40}$/.test(bucket || '') || !/^[\w.-]{1,100}$/.test(image || '')) return '';
    const size = w > 1000 ? 1920 : 600;
    const ops = encodeURIComponent(JSON.stringify(logo ? [{ resize: '1000x300|max' }, { trim: '(0,0,0,0)' }, { format: 'png' }] : [{ resize: `${size}x${size}|max` }, { format: 'webp' }]));
    return `https://${u.hostname}${u.pathname}?base_image_bucket_name=${bucket}&base_image=${image}&operations=${ops}`;
  } catch { return ''; }
};

/** What READ_JS gave (a JSON string or the parsed object), checked and cut to size:
 *  {hero: [{id, title, about, art, logo}], rows: [{title, shape, items: [{id, title, kind, art}]}]}, or null. */
export function homeOf(raw) {
  try { if (typeof raw === 'string') raw = JSON.parse(raw); } catch { return null; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rows)) return null;
  const ok = (r) => r && typeof r === 'object' && Array.isArray(r.items);
  const BANNER = /video/i, NOT_TITLES = /circle|logo|text/i;
  // (its banner: the rows drawn as a moving picture across the page, "Spotlight" on Home, one title each, "For You" on TV)
  const hero = [], heroSeen = new Set();
  for (const r of raw.rows.filter(r => ok(r) && BANNER.test(String(r.theme || '')))) for (const t of r.items) {
    const id = linkOf(t && t.kind, t && t.id), title = str(t && t.name, 200), art = pic(t && (t.big || t.wide), 1920);
    if (hero.length < 8 && id && title && art && !heroSeen.has(id) && heroSeen.add(id)) hero.push({ id, title, about: str(t.about, 400), art, logo: pic(t.logo, 1000, true) });
  }
  const rows = raw.rows.slice(0, 60).map(r => {
    if (!ok(r) || BANNER.test(String(r.theme || '')) || NOT_TITLES.test(String(r.theme || ''))) return null;
    const seen = new Set(); // (its upright rows drawn wide too: its upright posters are seldom made in time)
    const items = r.items.slice(0, 300).map(t => {
      const id = linkOf(t && t.kind, t && t.id), title = str(t && t.name, 200), art = pic(t && t.wide, 600);
      return id && title && art && !seen.has(id) && seen.add(id) ? { id, title, kind: t.kind === 'movie' ? 'movie' : 'show', art } : null;
    }).filter(Boolean);
    return { title: str(r.title, 120), shape: 'wide', items };
  }).filter(r => r && r.title && r.items.length);
  return { hero, rows };
}
