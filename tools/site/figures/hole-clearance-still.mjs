/** Draw the still that <cad-hole-clearance> shows before its script loads, from the same code the live figure uses.
 *
 *   node tools/site/figures/hole-clearance-still.mjs            # write docs/img/fasteners/hole-clearance-explorer.svg
 *   node tools/site/figures/hole-clearance-still.mjs --check    # exit 1 if the committed still or the page's alt text is out of date
 *
 * The state is read from the element's attributes on the page, so the page, the still and the live demo start from the
 * same part; the alt text must quote the volume the check finds.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { readState, drawStill, inside } from '../../../software/cadagent/webkit/calculators/hole-clearance.js';
import { checkHoles } from '../../../software/cadagent/webkit/calculators/hole-clearance-model.js';

const root = path.resolve(import.meta.dirname, '../../..');
export const PAGE = 'docs/practice/common-issues.md';
export const STILL = 'docs/img/fasteners/hole-clearance-explorer.svg';

export function still(md = readFileSync(path.join(root, PAGE), 'utf8')) {
  const tag = md.match(/^<cad-hole-clearance\b([^>]*)>([\s\S]*?)<\/cad-hole-clearance>/m);
  if (!tag) throw new Error(`${PAGE}: no <cad-hole-clearance> element`);
  const attrs = Object.fromEntries([...tag[1].matchAll(/([a-z-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
  const state = readState(n => attrs[n] ?? null), before = inside(checkHoles({ ...state, order: 'before' })), problems = [];
  if (!tag[2].includes(`src="${path.relative(path.dirname(PAGE), STILL)}"`)) problems.push(`${PAGE}: the element does not show ${STILL}`);
  if (!(tag[2].match(/\balt="([^"]*)"/)?.[1] || '').includes(before)) problems.push(`${PAGE}: the still's alt text does not quote ${before}`);
  return { svg: drawStill(state) + '\n', problems };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { svg, problems } = still(), file = path.join(root, STILL);
  if (!process.argv.includes('--check')) { writeFileSync(file, svg); console.log(STILL); }
  else if (!existsSync(file) || readFileSync(file, 'utf8') !== svg) problems.push(`${STILL} is out of date: run node tools/site/figures/hole-clearance-still.mjs`);
  if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; } else if (process.argv.includes('--check')) console.log(`${STILL} is current`);
}
