// Checks the licence of everything the server depends on (package-lock.json, not the tools
// only used to develop it) against the list the project accepts. Run by CI and by
// `npm run licences`; it reads the lock file only, so nothing needs installing.
// A new dependency under a licence that isn't listed fails here: either it is added to
// ALLOWED on purpose, with a line in THIRD-PARTY.md, or another dependency is chosen.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const ALLOWED = ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'BlueOak-1.0.0', 'Unlicense', 'CC0-1.0', 'Python-2.0', 'MPL-2.0'];
/** The licence names in an expression such as "(Apache-2.0 AND BSD-3-Clause)". */
export const namesIn = (expr) => String(expr || '').replace(/[()]/g, ' ').split(/\s+(?:AND|OR|WITH)\s+|\s+/i).filter(Boolean);
/** [{name, licence}] for each dependency whose licence is missing or not accepted. */
export function refused(lock, allowed = ALLOWED) {
  const out = [];
  for (const [path, p] of Object.entries(lock.packages || {})) {
    if (!path || p.dev) continue;
    const names = namesIn(typeof p.license === 'object' && p.license ? p.license.type : p.license);
    if (!names.length || !names.every(n => allowed.includes(n))) out.push({ name: path.replace(/^.*node_modules\//, ''), licence: names.join(' ') || 'none stated' });
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lock = JSON.parse(fs.readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const bad = refused(lock);
  for (const b of bad) console.error(`not accepted: ${b.name} (${b.licence})`);
  console.log(bad.length ? `${bad.length} dependenc${bad.length === 1 ? 'y has' : 'ies have'} a licence the project doesn't accept. See CONTRIBUTING.md.` : `licences: all ${Object.keys(lock.packages).length - 1} dependencies accepted`);
  process.exit(bad.length ? 1 : 0);
}
