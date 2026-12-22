/** Confidence on the site (#143): the level stored on each tool (docs/catalog.yaml `tools:`) and each rule
 * (docs/research/process-profiles.yaml), in the catalogue's files and on the area pages. Nothing is worked out again
 * here: `python -m cadagent.review.confidence` checks that each level is what its evidence supports. A tool or rule
 * without the field stops the build, so no page can leave one out in silence.
 */
import { LEVELS, mdText, one, plural } from './site-references.mjs';

const BLOB = 'https://github.com/Valpatel/cad-agent/blob/dev/';
const RULES_FILE = 'docs/research/process-profiles.yaml';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Each process of the rules file, and the area of docs/areas.yaml whose page shows its rules. */
export const PROCESS_AREA = { fdm: '3d-printing', sla: '3d-printing', sls: '3d-printing', mjf: '3d-printing',
  'injection-moulding': 'mould-design', 'sheet-metal': 'sheet-metal', cnc: 'cnc-machining' };

/** The stored block, checked to be there and readable. */
export function stored(conf, where) {
  const ok = conf && LEVELS.includes(conf.level) && Array.isArray(conf.sources) && Array.isArray(conf.tests)
    && (conf.level === 'unknown' ? conf.estimate === null : typeof conf.estimate === 'number');
  if (!ok) throw new Error(`${where}: no valid confidence {level, estimate, sources, tests}; write level unknown if nobody has assessed it`);
  return { ...conf, ...(conf.basis ? { basis: one(conf.basis) } : {}) };
}

/** `medium (0.7)`, or `unknown`. */
export const words = conf => conf.estimate === null ? conf.level : `${conf.level} (${conf.estimate})`;

/** How many of a list have each level, highest first, every level named. */
export const tally = list => Object.fromEntries([...LEVELS].reverse().map(k => [k, list.filter(x => x.confidence.level === k).length]));

/** area slug → its rules [{id, quantity, process, confidence}]. The file's formulas and shop tables have no process, so
 * they keep their confidence there and are not counted here. */
export function rulesByArea(profiles, areaSlugs) {
  const out = new Map();
  for (const r of profiles?.rules || []) {
    const slug = PROCESS_AREA[r.process];
    if (!slug || !areaSlugs.has(slug)) throw new Error(`${RULES_FILE}: ${r.id}: process ${r.process} has no area page (PROCESS_AREA in site-confidence.mjs)`);
    (out.get(slug) ?? out.set(slug, []).get(slug)).push({ id: r.id, quantity: one(r.quantity), process: r.process,
      confidence: stored(r.confidence, `${RULES_FILE}: ${r.id}`) });
  }
  return out;
}

const said = t => Object.entries(t).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ');
const evidence = c => [c.sources.length ? plural(c.sources.length, 'source') : 'no outside source', plural(c.tests.length, 'test')].join(', ');
const MEANS = 'High is about 0.9, medium 0.7 and low 0.4: a rough chance that the answer is right within its stated limits, not a '
  + 'measured rate. Unknown means nobody has assessed it yet. None of them says that a part will fit or hold.';

/** The confidence section of one area page, as { html, md }; empty when the area has no tool and no rule.
 * Every assessed tool and its level stay in view, side by side in the summary line, and only the reasons fold, so rating
 * more tools does not grow the page into a wall of text (tests/site/layout/walls.mjs).
 * `tools` are catalogue entries, `rules` from rulesByArea, `home(id)` the page of a source record. */
export function confidenceSection({ tools = [], rules = [], home = () => null }) {
  if (!tools.length && !rules.length) return { html: '', md: '' };
  const rated = rules.filter(r => r.confidence.level !== 'unknown')
    .sort((a, b) => LEVELS.indexOf(b.confidence.level) - LEVELS.indexOf(a.confidence.level) || (a.id < b.id ? -1 : 1));
  const badge = c => `<span class="refs-badge conf-${esc(c.level)}">${esc(words(c).replace(/[()]/g, ''))}</span>`;
  const source = id => home(id) ? `<a href="${esc(home(id))}">${esc(id)}</a>` : esc(id);
  const local = u => String(u).replace(/^https:\/\/cad-agent\.valpatel\.com/, '');
  const summary = [tools.length && `${plural(tools.length, 'tool')}: ${said(tally(tools))}.`,
    rules.length && `${plural(rules.length, 'rule')}: ${said(tally(rules))}.`].filter(Boolean);
  const tool = t => `<li><a href="${esc(local(t.doc || t.url))}"><code>${esc(t.name)}</code></a> ${badge(t.confidence)}`
    + (t.confidence.level === 'unknown' ? '' : ` ${esc(t.confidence.basis || '')} <span class="refs-meta">${esc(evidence(t.confidence))}${t.confidence.sources.length ? ': ' + t.confidence.sources.map(source).join(', ') : ''}</span>`) + '</li>';
  const known = tools.filter(t => t.confidence.level !== 'unknown'), unrated = tools.filter(t => t.confidence.level === 'unknown');
  const html = `<section class="refs-confidence" aria-labelledby="confidence"><h2 id="confidence">Confidence in our tools and rules</h2>`
    + `<p>${esc(summary.join(' '))} ${esc(MEANS)}</p>`
    + (known.length ? `<details><summary>${esc(plural(known.length, 'assessed tool'))}: ${known.map(t => `<code>${esc(t.name)}</code> ${badge(t.confidence)}`).join(' ')}</summary><ul class="refs-tools">${known.map(tool).join('')}</ul></details>` : '')
    + (unrated.length ? `<details><summary>${esc(plural(unrated.length, 'tool'))} nobody has assessed yet</summary><ul class="refs-tools">${unrated.map(tool).join('')}</ul></details>` : '')
    + (rated.length ? `<details><summary>${esc(plural(rated.length, 'assessed rule'))}</summary><ul class="refs-tools">${rated.map(r => `<li><code>${esc(r.id)}</code> ${badge(r.confidence)} ${esc(r.quantity)} `
      + `<span class="refs-meta">${r.confidence.sources.map(source).join(', ')}; ${esc(plural(r.confidence.tests.length, 'test'))}</span></li>`).join('')}</ul></details>` : '')
    + (rules.length ? `<p class="refs-note-line">Every rule, assessed or not, is in <a href="${BLOB}${RULES_FILE}">${RULES_FILE.split('/').pop()}</a>, and <code>cad-agent rules</code> prints its level.</p>` : '')
    + '</section>';
  const md = ['## Confidence in our tools and rules', '', `${summary.join(' ')} ${MEANS}`, '',
    ...tools.map(t => `- \`${t.name}\`: ${words(t.confidence)}${t.confidence.level === 'unknown' ? '' : `. ${mdText(t.confidence.basis || '')} (${evidence(t.confidence)}${t.confidence.sources.length ? ': ' + t.confidence.sources.map(s => `\`${s}\``).join(', ') : ''})`}`),
    ...rated.map(r => `- rule \`${r.id}\`: ${words(r.confidence)}; ${mdText(r.quantity)} (${r.confidence.sources.map(s => `\`${s}\``).join(', ')}; ${plural(r.confidence.tests.length, 'test')})`), ''].join('\n');
  return { html, md };
}
