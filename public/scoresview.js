// What the Scores strip shows, worked out without the page (public/scores.js draws it; test/parsers-test.mjs checks it):
// which games lead a league, whose score is blurred, which league is at the strip's left edge, and which games go on which
// page in "A page at a time".

/** Is this team one of the person's favourites (`favs`: [{league, id}])? */
export const isFav = (favs, league, team) => !!team && (favs || []).some(f => f.league === league && String(f.id) === String(team.id));
/** A league's games as the strip lists them: as they came, or with "Favourites first" a favourite's games first (each
 *  group in the order it came). */
export function ordered(games, league, favs, favFirst) {
  const list = Array.isArray(games) ? games : [];
  if (!favFirst) return list.slice();
  const mine = (g) => (g.teams || []).some(t => isFav(favs, league, t));
  return [...list.filter(mine), ...list.filter(g => !mine(g))];
}
/** A score kept out of sight: with spoilers off, only those of games still being played. */
export const blurred = (game, spoilers) => !spoilers && !!game && game.state === 'in';
/** The team that lost a game that is over (dimmed): 0 or 1, or -1 for none (a draw, a game not over, a score that isn't a number). */
export function loser(game) {
  if (!game || game.state !== 'post' || !game.teams || game.teams.length !== 2) return -1;
  const [a, b] = game.teams.map(t => (/^\d+$/.test(String(t.score)) ? Number(t.score) : NaN));
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return -1;
  return a < b ? 0 : 1;
}
/** Which league's games are at the strip's left edge, scrolled `x` px (0 or less) along a run `half` px long that comes
 *  round again. `marks`: each league's start in the run, [{left, id}] in order. */
export function leagueAt(marks, x, half) {
  if (!marks || !marks.length) return null;
  const edge = half > 0 ? ((-x % half) + half) % half : -x;
  let cur = marks[marks.length - 1]; // (before the first mark: the last league, coming round)
  for (const m of marks) if (m.left <= edge + 4) cur = m;
  return cur.id;
}
/** "A page at a time": the games' widths (px) in order, in pages of whole games that fit `avail` px: [[i, …], …]. A game
 *  wider than the strip has a page to itself (it can't be split). */
export function pagesOf(widths, avail) {
  const pages = [];
  let page = [], used = 0;
  (widths || []).forEach((w, i) => {
    if (page.length && used + w > avail) { pages.push(page); page = []; used = 0; }
    page.push(i); used += w;
  });
  if (page.length) pages.push(page);
  return pages;
}
/** Every league's pages in turn, as [{league, page, of}]: `counts` is [{id, pages}]. */
export const pageSteps = (counts) => (counts || []).flatMap(c => Array.from({ length: c.pages }, (_, page) => ({ league: c.id, page, of: c.pages })));
/** The step `d` on from `i` of `n`, coming round at either end. */
export const stepOn = (i, d, n) => (n > 0 ? (((i + d) % n) + n) % n : 0);
/** How fast the strip moves, px a millisecond: about 60 px a second on a screen 1920 wide, in step with its width. */
export const speedFor = (width) => 0.06 * Math.max(320, Number(width) || 1920) / 1920;
