/** Confidence on the site (#143): a tool or rule without it stops the build, and the catalogue and area pages show the
 * stored level. The committed levels themselves are held by tests/review/test_confidence.py. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { YAML } from '../npm-context.mjs';
import { confidenceSection, rulesByArea, stored, tally, words } from '../../../tools/site/compiler/site-confidence.mjs';
import { builtSite } from '../built-site.mjs';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const UNKNOWN = { level: 'unknown', estimate: null, sources: [], tests: [] };
const MEDIUM = { level: 'medium', estimate: 0.7, sources: ['some-guide'], tests: ['tests/a/test_a.py::test_x'], basis: 'One <b>guide</b>.' };

test('a missing or malformed confidence stops the build and names the entry', () => {
  assert.deepEqual(stored(UNKNOWN, 'x'), UNKNOWN);
  for (const bad of [undefined, null, {}, { ...UNKNOWN, level: 'certain' }, { ...UNKNOWN, estimate: 0.5 }, { ...MEDIUM, estimate: null },
    { level: 'low', estimate: 0.4, tests: [] }]) assert.throws(() => stored(bad, 'tools.new-command'), /tools\.new-command: no valid confidence/);
  const areas = new Set(['3d-printing']);
  assert.throws(() => rulesByArea({ rules: [{ id: 'r1', process: 'fdm', quantity: 'wall' }] }, areas), /r1: no valid confidence/);
  assert.throws(() => rulesByArea({ rules: [{ id: 'r2', process: 'casting', confidence: UNKNOWN }] }, areas), /casting has no area page/);
});

test('an area section states every tool, the counts and the evidence, escaped', () => {
  const tools = [{ name: 'cad-agent good', url: 'https://cad-agent.valpatel.com/docs/x', confidence: MEDIUM }, { name: 'cad-agent new', url: '/docs/y', confidence: UNKNOWN }];
  const rules = rulesByArea({ rules: [{ id: 'fdm-a', process: 'fdm', quantity: 'wall', confidence: MEDIUM }, { id: 'fdm-b', process: 'fdm', quantity: 'gap', confidence: UNKNOWN }] },
    new Set(['3d-printing'])).get('3d-printing');
  assert.deepEqual(tally(rules), { high: 0, medium: 1, low: 0, unknown: 1 });
  assert.equal(words(MEDIUM), 'medium (0.7)');
  const { html, md } = confidenceSection({ tools, rules, home: id => `/references/a#${id}` });
  assert.match(html, /2 tools: 1 medium, 1 unknown\. 2 rules: 1 medium, 1 unknown\./);
  assert.match(html, /cad-agent new<\/code><\/a> <span class="refs-badge conf-unknown">unknown/);
  // each assessed tool and its level stay in view; its reasons fold, and so do the unknown tools, so an area is no wall of text
  assert.match(html, /<details><summary>1 assessed tool: <code>cad-agent good<\/code> <span class="refs-badge conf-medium">medium 0\.7<\/span><\/summary><ul/);
  assert.match(html, /cad-agent good<\/code><\/a> <span class="refs-badge conf-medium">medium 0\.7<\/span> One /);
  assert.match(html, /<details><summary>1 tool nobody has assessed yet<\/summary><ul class="refs-tools"><li><a href="\/docs\/y">/);
  assert.ok(html.indexOf('cad-agent good') < html.indexOf('nobody has assessed yet</summary>') && !/<details open/.test(html));
  assert.ok(!confidenceSection({ tools: tools.slice(0, 1) }).html.includes('nobody has assessed yet</summary>'));
  assert.ok(html.includes('One &lt;b&gt;guide&lt;/b&gt;.') && !html.includes('<b>guide') && html.includes('href="/references/a#some-guide"'));
  assert.match(md, /- `cad-agent good`: medium \(0\.7\)/);
  assert.match(md, /- `cad-agent new`: unknown\n/);
  assert.deepEqual(confidenceSection({}), { html: '', md: '' });
});

test('the built catalogue, area files and area pages show the stored confidence', async t => {
  const { dir, done } = await builtSite('cad-agent-confidence-site-');         // CAD_AGENT_SITE, or a fresh build of HEAD
  t.after(done);
  const json = async f => JSON.parse(await readFile(path.join(dir, f), 'utf8'));
  const [catalog, index, explore, area, areaMd] = [await json('catalog.json'), await json('catalog/index.json'), await readFile(path.join(dir, 'explore.html'), 'utf8'),
    await readFile(path.join(dir, 'references/fasteners-and-hardware.html'), 'utf8'), await readFile(path.join(dir, 'references/fasteners-and-hardware.md'), 'utf8')];
  const tools = catalog.items.filter(i => i.kind === 'tool');
  assert.ok(tools.length && tools.every(x => x.confidence?.level), 'every tool entry carries it');
  assert.ok(catalog.items.every(i => i.kind === 'tool' || !i.confidence), 'only our tools do');
  assert.ok(catalog.fields.confidence);
  const [snap, holes] = ['tool-snapfit', 'tool-holes'].map(id => tools.find(x => x.id === id).confidence);
  assert.deepEqual([snap.level, snap.estimate, snap.sources], ['medium', 0.7, ['covestro-snapfit']]);
  assert.deepEqual([holes.level, holes.estimate], ['low', 0.4]);
  const catalogue = await readFile(path.join(dir, 'catalog.html'), 'utf8');
  assert.ok(catalogue.includes('Confidence: low (0.4). Our own method'), 'the entry says why');
  for (const page of [explore, catalogue]) {
    assert.equal((page.match(/Command · Confidence: /g) || []).length, tools.length, 'each command row states it');
    assert.match(page, /Command · Confidence: medium \(0\.7\)/);
  }
  assert.match(area, /cad-agent holes<\/code><\/a> <span class="refs-badge conf-low">low 0\.4/);
  assert.match(areaMd, /- `cad-agent holes`: low \(0\.4\)/);
  // the counts add up to the tools placed in the area and to every rule of the file
  const areas = index.domains.flatMap(d => d.areas), sum = o => Object.values(o).reduce((a, b) => a + b, 0);
  for (const a of areas) {
    assert.equal(sum(a.confidence.tools), a.kinds.tool || 0, a.slug);
    assert.deepEqual((await json(`catalog/${a.slug}.json`)).confidence, a.confidence, a.slug);
  }
  const rules = YAML.parse(await readFile(path.join(ROOT, 'docs/research/process-profiles.yaml'), 'utf8')).rules;
  assert.equal(areas.reduce((n, a) => n + (a.confidence.rules ? sum(a.confidence.rules) : 0), 0), rules.length);
});
