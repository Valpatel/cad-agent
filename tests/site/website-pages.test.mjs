/** tools/site/compiler/site-pages.mjs: real outputs placed on doc pages from docs/pages.yaml, section cards, and long reference parts
 * folded (#179). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublication, pageSection, publicPath, requiredSources, selectPages, sourceSpec, validateRedirects } from '../../tools/site/publication.mjs';
import { CARDS_MIN, FOLD_LINES, FOLD_ROWS, codeColumns, fold, pagePlacer, sectionCards } from '../../tools/site/compiler/site-pages.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000002800000019008060000', 'hex');   // 640 x 400
const base = {
  pageFiles: new Set(['docs/a.md', 'docs/b.md']),
  tracked: ['docs/img/out.png', 'docs/img/two.png', 'software/cadagent/review/gates/motion.py', 'software/cadagent/simulation/fea/__init__.py', 'tools/draw.py', 'software/cadagent/webkit/assembly/part-table.js'],
  commandNames: new Set(['gates', 'site']), readBuf: async () => PNG, pageURL: f => '/' + f.replace(/\.md$/, ''),
};
const out = (o = {}) => ({ img: 'docs/img/out.png', shows: 'output', tool: 'cad-agent site', on: 'fixture', caption: 'Six gates pass.', alt: 'A table', ...o });
const drawn = (o = {}) => ({ img: 'docs/img/out.png', shows: 'diagram', drawn_by: 'tools/draw.py', tool: 'cadagent.review.gates.motion', on: 'fixture-2d', caption: 'Contact at 44.9 degrees.', alt: 'An arm', ...o });
const tile = (o = {}) => ({ ...out(), input: 'a STEP & its joints', output: 'a verdict', href: '#one', ...o });
const PAGE = '<h1 id="a">A</h1><p>Lead.</p><p>More.</p><h2 id="one">One</h2><p>First.</p><p>Second.</p><h2 id="two">Two</h2><pre>x</pre><h2 id="three">Three</h2><p>The file:</p><pre>y</pre>';

test('a band (hero and tiles) goes under the title and its first paragraph, each saying what its picture is', async () => {
  const place = pagePlacer({ ...base, spec: { 'docs/a.md': { hero: out(), band: [tile(), tile({ ...drawn(), input: 'a joint', output: 'the onset', href: 'docs/b.md#x' })] } } });
  const html = await place('docs/a.md', PAGE);
  assert.match(html, /^<h1 id="a">A<\/h1><p>Lead\.<\/p><section class="page-band"[^>]*><figure class="band-hero"><a class="fig-full" href="\/docs\/img\/out\.png"[^>]*><img src="\/docs\/img\/out\.png" width="640" height="400" alt="A table" decoding="async"><\/a>/);
  assert.match(html, /<figcaption><span class="fig-what"><b class="shows-output">Real output<\/b> of <code>cad-agent site<\/code>, on a test fixture in this repo\.<\/span> Six gates pass\.<\/figcaption>/);
  assert.match(html, /<a href="#one"><img [^>]*loading="lazy"[^>]*><span class="band-flow"><span class="band-input">a STEP &amp; its joints<\/span><span class="band-arrow" aria-hidden="true">→<\/span><code>cad-agent site<\/code><span class="band-arrow" aria-hidden="true">→<\/span><span class="band-output">a verdict<\/span><\/span>/);
  assert.match(html, /<a href="\/docs\/b#x">[^]*?<b class="shows-diagram">Diagram<\/b> of <code>cadagent\.review\.gates\.motion<\/code>, drawn by <code>tools\/draw\.py<\/code>, on a test fixture, drawn in 2D; tests hold its numbers to the real check\.<\/span> Contact at 44\.9 degrees\./);
  assert.match(html, /<\/section><p>More\.<\/p>/);
  // A lead that ends with ":" keeps the list it introduces: the band goes right under the title (#217 review).
  const colon = await place('docs/a.md', '<h1 id="a">A</h1><p>Every review walks this list:</p><ol><li>x</li></ol>' + PAGE.slice(PAGE.indexOf('<h2')));
  assert.match(colon, /^<h1 id="a">A<\/h1><section class="page-band"[^]*?<\/section><p>Every review walks this list:<\/p><ol>/);
  assert.equal(await place('docs/b.md', PAGE), PAGE, 'a page without an entry or pictures is untouched');
  const kit = await pagePlacer({ ...base, spec: { 'docs/b.md': { hero: out({ tool: 'kit/assembly/part-table.js' }) } } })('docs/b.md', PAGE);
  assert.match(kit, /<b class="shows-output">Real output<\/b> of <code>kit\/assembly\/part-table\.js<\/code>/, 'a web kit file is a tool, as the site publishes it');
  // A tile is one link: the Gyropup credit's own link would nest in it and split the tile (#217 review). The hero keeps it.
  const gyropup = await pagePlacer({ ...base, spec: { 'docs/a.md': { hero: out({ on: 'gyropup' }), band: [tile({ on: 'gyropup' }), tile()] } } })('docs/a.md', PAGE);
  for (const li of gyropup.match(/<li>[^]*?<\/li>/g)) assert.equal(li.match(/<a\b/g).length, 1, li);
  assert.match(gyropup, /<span class="band-caption">[^]*?, on Gyropup · MIT\.<\/span>/);
  assert.match(gyropup, /<figcaption>[^]*?, on <a href="https:\/\/gyropup\.com">Gyropup<\/a> · MIT\.<\/span>/);
});

test('figures go after their section\'s first paragraph, in YAML order, or under the heading when that paragraph introduces a block', async () => {
  const fig = (after, caption, o = {}) => ({ ...out({ caption, alt: caption }), after, ...o });
  const place = pagePlacer({ ...base, spec: { 'docs/a.md': { figures: [fig('one', 'F1'), fig('two', 'F2'), fig('one', 'F3'), fig('three', 'F4')] } } });
  const html = await place('docs/a.md', PAGE);
  assert.match(html, /<h2 id="one">One<\/h2><p>First\.<\/p><figure class="page-figure">[^]*?F1<\/figcaption><\/figure><figure class="page-figure">[^]*?F3<\/figcaption><\/figure><p>Second\.<\/p>/);
  assert.match(html, /<h2 id="two">Two<\/h2><figure class="page-figure">[^]*?F2<\/figcaption><\/figure><pre>x<\/pre>/, 'a section that opens with code: right under the heading');
  assert.match(html, /<h2 id="three">Three<\/h2><figure class="page-figure">[^]*?F4<\/figcaption><\/figure><p>The file:<\/p><pre>y<\/pre>/, '"The file:" stays with its block');
  assert.match(html, /<a class="fig-full" href="\/docs\/img\/out\.png" title="Open the full-size picture"><img /, 'each figure opens its full-size picture');
});

test('below: places a figure after the first block of its section that has the words, lists and code included', async () => {
  const page = '<h1 id="t">T</h1><h3 id="l">L</h3><ul><li><strong>Rule:</strong> cut &amp; check</li><li><ul><li>nested</li></ul></li></ul><p>Then <img src="/x.png" alt=""> more.</p>' +
    '<cad-copy><pre><code>a &lt; b\n</code></pre></cad-copy><h3 id="m">M</h3><p>Rule: cut &amp; check</p>';
  const fig = (below, caption) => ({ ...out({ caption, alt: caption }), after: 'l', below });
  const html = await pagePlacer({ ...base, spec: { 'docs/a.md': { figures: [fig('Rule: cut & check', 'B1'), fig('a < b', 'B2'), fig('more.', 'B3')] } } })('docs/a.md', page);
  assert.match(html, /<\/ul><\/li><\/ul><figure class="page-figure">[^]*?B1<\/figcaption><\/figure><p>Then/, 'after the whole list, nested lists and all');
  assert.match(html, /more\.<\/p><figure class="page-figure">[^]*?B3<\/figcaption><\/figure><cad-copy>/, 'an image in the paragraph does not end it');
  assert.match(html, /<\/cad-copy><figure class="page-figure">[^]*?B2<\/figcaption><\/figure><h3 id="m">/, 'code is a block too');
  await assert.rejects(pagePlacer({ ...base, spec: { 'docs/a.md': { figures: [fig('nested', 'X'), { ...fig('no such words', 'Y'), after: 'm' }] } } })('docs/a.md', page),
    /figures\[1\]: no paragraph, list, table or code block in its section has the words "no such words"/, 'only its own section is searched');
});

test('section cards: one per section with a picture, linking to it, once a page has CARDS_MIN of them; band pictures are not repeated', async () => {
  const img = (src, w = 640) => `<img src="/docs/img/${src}" width="${w}" height="400" alt="x">`;
  const page = `<h1 id="t">T</h1><p>Lead.</p><h2 id="a-b">A &amp; <code>b</code></h2><p>${img('out.png')}</p><h2 id="c">C</h2><p>Text.</p><h2 id="d">D</h2><p><img src="https://example.com/x.png" alt="badge">${img('two.png')}</p>`;
  const cards = sectionCards(page);
  assert.match(cards, /^<nav class="section-cards" aria-label="Sections with pictures"><ul><li><a href="#a-b"><img src="\/docs\/img\/out\.png" width="640" height="400" alt="" loading="lazy" decoding="async"><span>A &amp; b<\/span><\/a><\/li><li><a href="#d"><img src="\/docs\/img\/two\.png"/);
  assert.equal(cards.match(/<li>/g).length, 2, 'C has no picture; the remote badge is not one');
  assert.equal(sectionCards(page, { skip: new Set(['/docs/img/two.png']) }), '', `fewer than ${CARDS_MIN} left: no cards`);
  const placed = await pagePlacer({ ...base, spec: {} })('docs/b.md', page);
  assert.match(placed, /^<h1 id="t">T<\/h1><p>Lead\.<\/p><nav class="section-cards"/, 'cards come on every page, entry or not');
  const compact = pagePlacer({ ...base, spec: { 'docs/a.md': { cards: false } } });
  assert.equal(await compact('docs/a.md', page), page, 'a compact page keeps every authored image and section without duplicate cards');
  assert.equal(await compact('docs/b.md', page), placed, 'the setting does not suppress cards on another page');
  assert.equal(await pagePlacer({ ...base, spec: { 'docs/b.md': { cards: true } } })('docs/b.md', page), placed, 'explicit true retains normal cards');
  const compactWithHero = await pagePlacer({ ...base, spec: { 'docs/a.md': { cards: false, hero: out() } } })('docs/a.md', page);
  assert.match(compactWithHero, /class="page-band"/, 'suppressing cards still places configured figures');
  assert.doesNotMatch(compactWithHero, /section-cards/);
  const banded = await pagePlacer({ ...base, spec: { 'docs/a.md': { hero: out({ img: 'docs/img/two.png' }) } } })('docs/a.md', page);
  assert.doesNotMatch(banded, /section-cards/, 'the hero\'s picture is not a card again, and one card is too few');
});

test('the build stops on anything a reader could not trust', async () => {
  const fails = async (spec, why) => {
    const place = (() => { try { return pagePlacer({ ...base, spec }); } catch (e) { return e; } })();
    const err = place instanceof Error ? place : await place('docs/a.md', PAGE).then(() => null, e => e);
    assert.ok(err, `no error for ${why}`);
    assert.match(err.message, why);
  };
  await fails({ 'docs/c.md': { hero: out() } }, /docs\/c\.md: is not a published page/);
  await fails({ 'docs/a.md': null }, /docs\/a\.md: is not a mapping/);
  await fails({ 'docs/a.md': {} }, /places nothing/);
  await fails({ 'docs/a.md': { figures: [] } }, /places nothing/);
  await fails({ 'docs/a.md': { figure: [out({ after: 'one' })] } }, /unknown key figure \(one of hero, band, figures, cards\)/);
  for (const cards of ['false', 0, null, [], {}]) await fails({ 'docs/a.md': { cards } }, /cards: must be a boolean/);
  await fails({ 'docs/a.md': { band: [tile({ herf: '#one' }), tile()] } }, /band\[0\]: unknown key herf/);
  await fails({ 'docs/a.md': { hero: out({ img: 'docs/img/missing.png' }) } }, /not a committed picture/);
  await fails({ 'docs/a.md': { hero: out({ img: 'https://example.com/x.png' }) } }, /not a committed picture/);
  await fails({ 'docs/a.md': { hero: out({ tool: 'cad-agent nonsense' }) } }, /not a cad-agent command, a cadagent module, a web kit file \(kit\/…\) or a script under tools\//);
  await fails({ 'docs/a.md': { hero: out({ tool: 'cadagent.gates.motion' }) } }, /not a cad-agent command, a cadagent module, a web kit file \(kit\/…\) or a script under tools\//);
  await fails({ 'docs/a.md': { hero: out({ tool: 'kit/missing.js' }) } }, /not a cad-agent command, a cadagent module, a web kit file \(kit\/…\) or a script under tools\//);
  await fails({ 'docs/a.md': { hero: out({ tool: 'tools/missing.py' }) } }, /not a cad-agent command, a cadagent module, a web kit file \(kit\/…\) or a script under tools\//);
  await fails({ 'docs/a.md': { hero: out({ alt: '' }) } }, /hero: no alt/);
  await fails({ 'docs/a.md': { hero: out({ shows: 'render' }) } }, /shows is one of output, diagram/);
  await fails({ 'docs/a.md': { hero: out({ on: 'somewhere' }) } }, /on is one of gyropup/);
  await fails({ 'docs/a.md': { hero: out({ on: 'fixture-2d' }) } }, /a 2D drawing of a fixture is a diagram, not a real output/);
  await fails({ 'docs/a.md': { hero: drawn({ drawn_by: undefined }) } }, /a diagram says which script under tools\/ drew it/);
  await fails({ 'docs/a.md': { hero: drawn({ drawn_by: 'cad-agent site' }) } }, /a diagram says which script under tools\/ drew it/);
  await fails({ 'docs/a.md': { hero: out({ drawn_by: 'tools/draw.py' }) } }, /a real output is drawn by its tool/);
  await fails({ 'docs/a.md': { band: [tile({ href: 'docs/z.md' }), tile()] } }, /not a published page or an anchor/);
  await fails({ 'docs/a.md': { band: [tile({ href: '#nowhere' }), tile()] } }, /no heading with id nowhere on the page/);
  await fails({ 'docs/a.md': { band: [tile({ output: '' }), tile()] } }, /no output/);
  await fails({ 'docs/a.md': { band: [tile()] } }, /two to four tiles/);
  await fails({ 'docs/a.md': { figures: [out({ after: 'nope' })] } }, /no heading with id nope/);
  await fails({ 'docs/a.md': { figures: [out({ after: 'one', caption: '' })] } }, /no caption/);
  // #217 review: a key that is there is used, and a link names a heading.
  await fails({ 'docs/a.md': { hero: out(), figures: { after: 'one' } } }, /docs\/a\.md figures: is a list of figures/);
  await fails({ 'docs/a.md': { hero: out(), figures: 'one' } }, /docs\/a\.md figures: is a list of figures/);
  await fails({ 'docs/a.md': { hero: null, figures: [out({ after: 'one' })] } }, /docs\/a\.md hero: is not a mapping/);
  await fails({ 'docs/a.md': { hero: out(), band: null } }, /two to four tiles/);
  await fails({ 'docs/a.md': { figures: [out({ after: 'one', below: '' })] } }, /figures\[0\]: below is the words of the block/);
  await fails({ 'docs/a.md': { band: [tile({ href: '#fig' }), tile()] } }, /no heading with id fig on the page/);
});

test('a tile linking a heading on another page is checked once every page is placed', async () => {
  const place = pagePlacer({ ...base, spec: { 'docs/a.md': { band: [tile({ href: 'docs/b.md#x' }), tile({ href: 'docs/b.md#nope' })] } } });
  await place('docs/a.md', PAGE + '<p id="fig">A figure</p>');
  const pages = { 'docs/b.md': '<h1 id="b">B</h1><h2 id="x">X</h2><p id="nope">not a heading</p>' };
  assert.throws(() => place.checkLinks(f => pages[f]), /docs\/a\.md band\[1\]: no heading with id nope on docs\/b\.md/);
  pages['docs/b.md'] += '<h3 id="nope">Nope</h3>';
  place.checkLinks(f => pages[f]);
});

test('each code block carries its longest line, counted as a reader sees it', () => {
  const block = code => `<cad-copy><pre><code class="language-bash">${code}</code></pre></cad-copy>`;
  const cols = code => +codeColumns(block(code)).match(/^<cad-copy style="--cols:(\d+)"><pre><code class="language-bash">/)[1];
  assert.equal(cols('ab\nabcd\n'), 4);
  assert.equal(cols('a &lt; b &#39;'), 7, 'an entity is one character');
  assert.equal(cols('<b>ab</b> …'), 4, 'markup is none');
  assert.equal(cols('\tx'), 9, 'a tab is up to eight');
  assert.equal(codeColumns(block('a$&b\n')).replace(/ style="[^"]*"/, ''), block('a$&b\n'), 'the code is unchanged');
  assert.equal(codeColumns('<pre><code class="language-mermaid">a</code></pre>'), '<pre><code class="language-mermaid">a</code></pre>');
});

test('long tables and code blocks fold, with a summary of what is inside; short ones stay open', () => {
  const table = n => `<div class="table-scroll"><table><thead><tr><th>Part</th><th>Mass <code>g</code></th></tr></thead><tbody>${'<tr><td>a</td><td>1</td></tr>'.repeat(n)}</tbody></table></div>`;
  const code = (n, lang) => `<cad-copy><pre><code${lang ? ` class="language-${lang}"` : ''}>${'line\n'.repeat(n)}</code></pre></cad-copy>`;
  assert.equal(fold(table(FOLD_ROWS)), table(FOLD_ROWS));
  assert.equal(fold(table(FOLD_ROWS + 1)), `<details class="fold"><summary><span class="fold-kind">Table</span> ${FOLD_ROWS + 1} rows: Part, Mass g</summary>${table(FOLD_ROWS + 1)}</details>`);
  assert.equal(fold(code(FOLD_LINES, 'python')), code(FOLD_LINES, 'python'));
  assert.equal(fold(code(FOLD_LINES + 1, 'python')), `<details class="fold"><summary><span class="fold-kind">Code</span> ${FOLD_LINES + 1} lines of python</summary>${code(FOLD_LINES + 1, 'python')}</details>`);
  assert.match(fold(code(40)), /<summary><span class="fold-kind">Code<\/span> 40 lines<\/summary>/);
  const diagram = '<pre><code class="language-mermaid">' + 'a\n'.repeat(40) + '</code></pre>';
  assert.equal(fold(diagram), diagram, 'a diagram source is a picture, not reference text');
});

test('authored references open with one action and automatic folding is idempotent', () => {
  const table = '<div class="table-scroll"><table><tbody>' + '<tr><td>Equipment</td></tr>'.repeat(FOLD_ROWS + 1) + '</tbody></table></div>';
  const code = '<cad-copy><pre><code>' + 'parameter = 1\n'.repeat(FOLD_LINES + 1) + '</code></pre></cad-copy>';
  const nested = '<details><summary>Units</summary>' + code + '</details>';
  const authored = '<DETAILS data-label="A > B"><summary>Equipment and units</summary>' + table + nested + '</DETAILS>';
  assert.equal(fold(authored), authored, 'keep the authored title, table and intentional nested reference intact');
  const comment = '<!-- <details><summary>Example only</summary> -->';
  assert.equal(fold(comment + authored + table + code), comment + authored + fold(table) + fold(code),
    'comment markup does not hide the subsequent ordinary references from automatic folding');
  assert.equal(fold('<details-card>' + table + '</details-card>'), '<details-card>' + fold(table) + '</details-card>',
    'a similarly named custom element is not a native disclosure');
  const once = fold(table + code);
  assert.equal(fold(once), once, 'a second compiler pass must not introduce another click');
});


test('the real source selector keeps moved identities and rejects missing current sources', () => {
  const extras = ['THIRD_PARTY_NOTICES.md', 'CONTRIBUTING.md', '.github/SECURITY.md', 'SECURITY.md', 'docs/a b.md', 'docs/a\tb.md', 'docs/AGENTS.md'];
  const files = [...requiredSources, ...extras];
  assert.deepEqual(selectPages(files).map(p => p.file), [...requiredSources, 'docs/a b.md', 'docs/a\tb.md']);
  const cases = [
    ['.github/CONTRIBUTING.md', 'CONTRIBUTING.md', 'docs'],
    ['software/vendor/THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md', 'docs'],
    ['docs/mechanical/compliant.md', 'docs/compliant.md', 'docs'],
    ['docs/research/manufacturing/process-profiles.md', 'research/process-profiles.md', 'research'],
    ['docs/lessons/process/verify-from-source.md', 'lessons/process/verify-from-source.md', 'lessons'],
  ];
  for (const [source, identity, section] of cases) {
    assert.equal(publicPath(source), identity);
    assert.equal(pageSection(source).id, section);
    assert.throws(() => selectPages(files.filter(f => f !== source)), error => error.message.includes(`required published source ${source} is missing`));
  }
  assert.equal(pageSection('research/process-profiles.md'), null, 'a stale old root is not a source');
  assert.equal(pageSection('docs/research/references/README.md'), null, 'reference maintenance procedures remain source-only');
});

test('source aliases fail on duplicate public pages and ambiguous or incomplete metadata', () => {
  assert.throws(() => selectPages([...requiredSources, 'docs/compliant.md']), /duplicate public page docs\/compliant\.md/);
  const bad = mutate => { const spec = structuredClone(sourceSpec); mutate(spec); return () => createPublication(spec); };
  assert.throws(bad(spec => spec.files.push({ source: 'docs/other.md', public: 'docs/compliant.md' })), /duplicate page source or public identity/);
  assert.throws(bad(spec => spec.roots.push({ source: 'docs/research/nested', public: 'other' })), /ambiguous page source roots/);
  assert.throws(bad(spec => spec.roots = []), /needs schema 1, roots and files/);
  assert.throws(bad(spec => spec.unpublished = 'docs/private.md'), /must be an array/);
  assert.throws(bad(spec => spec.unpublished.push('docs/mechanical/compliant.md')), /contradictory unpublished source/);
  const spec = structuredClone(sourceSpec);
  spec.roots.push({ source: 'docs/absent', public: 'absent' });
  assert.throws(() => createPublication(spec).selectPages(requiredSources), /required published root docs\/absent is missing/);
});


test('redirect validation rejects malformed routes and live public aliases using real source identity', () => {
  const context = { tracked: requiredSources, pageFiles: new Set(requiredSources), moved: [], publicPath };
  const target = 'docs/lessons/README.md';
  for (const from of ['/lessons/gone.md', 'lessons/gone', 'web/site.css', 'lessons/*.md', 'lessons/:name.md',
    'lessons/../gone.md', 'lessons//gone.md', 'lessons/./gone.md'])
    assert.throws(() => validateRedirects([[from, target]], context), /without a leading slash/, from);
  for (const from of ['docs/compliant.md', 'CONTRIBUTING.md'])
    assert.throws(() => validateRedirects([[from, target]], context), /still a file in the repo/, from);
  assert.throws(() => validateRedirects([['lessons/old.md', target], ['lessons/old.md', target]], context), /listed twice/);
  assert.throws(() => validateRedirects([['lessons/old.md', 'docs/absent.md']], context), /not a published page/);
});

test('a physical source stub keeps its public redirect identity, and missing or mismatched rules fail', () => {
  const source = 'docs/lessons/03-mechanical-design-rules.md', identity = 'lessons/03-mechanical-design-rules.md';
  const target = 'docs/lessons/mechanical/design-rules.md';
  const context = { tracked: [...requiredSources, source], pageFiles: new Set(requiredSources), moved: [[source, target]], publicPath };
  assert.doesNotThrow(() => validateRedirects([[identity, target]], context));
  assert.throws(() => validateRedirects([], context), /add "lessons\/03-mechanical-design-rules\.md/);
  assert.throws(() => validateRedirects([[identity, 'docs/lessons/README.md']], context), /change its line/);
});

// Inert page-probe controls: no browser/site build/model is started by these tests.
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readerBoundaryGoto, readerBoundaryProblems } from './layout/outline.mjs';

class ReaderProbePage extends EventEmitter {
  calls = [];
  url() { return 'http://user:password@localhost:1234/docs/toolkit?secret=value#private'; }
  async goto(target, options) { this.calls.push({ target, options }); return this.navigate(); }
  async evaluate() { this.domCalls = (this.domCalls || 0) + 1; return { readyState: 'interactive', navReady: false,
    styles: [{ href: this.url(), disabled: false }], fonts: 'loading' }; }
  async screenshot(options) { this.imageOptions = options; return Buffer.from('inert screenshot control'); }
}
const probeRequest = i => ({ url: () => 'http://user:password@localhost:1234/request-' + i + '?secret=value#private',
  method: () => 'GET', resourceType: () => 'script', failure: () => ({ errorText: 'request failed' }) });
const probeContext = async t => {
  const evidence = await mkdtemp(path.join(tmpdir(), 'cad-agent-reader-inert-'));
  t.after(() => rm(evidence, { recursive: true, force: true }));
  return { evidence, viewport: { width: 1440, height: 900 }, states: [{ earlier: 'preserved' }], problems: ['earlier problem'] };
};
const noProbeListeners = page => assert.equal(page.eventNames().length, 0, 'every probe listener is detached');

test('reader navigation success preserves exact goto contract without capture or receipt work', async t => {
  const context = await probeContext(t), page = new ReaderProbePage(), response = {};
  page.navigate = () => response;
  assert.equal(await readerBoundaryGoto(page, 'http://localhost/docs/toolkit', context), response);
  assert.deepEqual(page.calls, [{ target: 'http://localhost/docs/toolkit', options: { waitUntil: 'networkidle' } }]);
  assert.equal(page.domCalls, undefined); assert.equal(page.imageOptions, undefined);
  assert.deepEqual(await readdir(context.evidence), []); noProbeListeners(page);
});

test('failed reader navigation writes bounded redacted partial evidence before caller close and rethrows original', async t => {
  const context = await probeContext(t), page = new ReaderProbePage(), original = new Error('Timeout 30000ms at ' + page.url());
  original.name = 'TimeoutError';
  page.navigate = () => {
    const requests = Array.from({ length: 100 }, (_, i) => probeRequest(i));
    for (const request of requests) {
      page.emit('request', request);
      page.emit('response', { url: request.url, status: () => 200, request: () => ({ isNavigationRequest: () => true }) });
      page.emit('console', { type: () => 'error', text: () => 'pending ' + request.url() + 'x'.repeat(1000) });
      page.emit('pageerror', new Error('failed ' + request.url()));
    }
    page.emit('requestfinished', requests[0]); page.emit('requestfailed', requests[1]);
    page.emit('domcontentloaded'); throw original;
  };
  let closed = false;
  try { await readerBoundaryGoto(page, page.url(), context); assert.fail('a navigation error became success'); }
  catch (error) {
    assert.equal(error, original);
    const text = await readFile(path.join(context.evidence, 'receipt.json'), 'utf8'), receipt = JSON.parse(text);
    assert.equal(closed, false, 'partial receipt already exists before caller closes page');
    assert.deepEqual(receipt.states[0], { earlier: 'preserved' }); assert.deepEqual(receipt.problems, ['earlier problem']);
    const failure = receipt.states[1].navigationFailure;
    assert.deepEqual(failure.viewport, context.viewport); assert.equal(failure.javaScriptEnabled, true);
    assert.equal(failure.pendingCount, 98); assert.equal(failure.pending.length, 22);
    for (const kind of ['responses', 'console', 'pageerror']) {
      assert.equal(failure.counts[kind], 100); assert.equal(failure.events[kind].length, 24);
    }
    assert.equal(failure.events.failed.length, 1); assert.equal(failure.events.lifecycle[0].name, 'domcontentloaded');
    assert.equal(failure.dom.readyState, 'interactive'); assert.equal(failure.dom.navReady, false);
    assert.equal(failure.screenshot, 'navigation-failure.png'); assert.ok(text.length < 40000);
    assert.doesNotMatch(text, /password|secret|private|user:/);
    assert.deepEqual(page.imageOptions, { type: 'png', fullPage: false, timeout: 1000 });
  } finally { closed = true; }
  noProbeListeners(page);
});

test('reader capture errors and oversized screenshot do not replace the navigation failure', async t => {
  const context = await probeContext(t), page = new ReaderProbePage(), original = new Error('original navigation');
  page.navigate = () => { throw original; };
  page.evaluate = () => { throw new Error('execution context destroyed'); };
  page.screenshot = async () => Buffer.alloc(2 * 1024 * 1024 + 1);
  await assert.rejects(readerBoundaryGoto(page, page.url(), context), error => error === original);
  const receipt = JSON.parse(await readFile(path.join(context.evidence, 'receipt.json'), 'utf8'));
  assert.match(receipt.states.at(-1).navigationFailure.captureErrors.join(' '), /DOM: execution context destroyed.*exceeded 2 MiB/);
  assert.equal(receipt.states.at(-1).navigationFailure.screenshot, undefined);
  assert.deepEqual((await readdir(context.evidence)).sort(), ['navigation-failure.json', 'receipt.json']); noProbeListeners(page);
});

test('a stalled diagnostic DOM read is bounded while the original navigation error remains authoritative', { timeout: 5000 }, async t => {
  const context = await probeContext(t), page = new ReaderProbePage(), original = new Error('original timeout');
  page.navigate = () => { throw original; }; page.evaluate = () => new Promise(() => {});
  await assert.rejects(readerBoundaryGoto(page, page.url(), context), error => error === original);
  const receipt = JSON.parse(await readFile(path.join(context.evidence, 'receipt.json'), 'utf8'));
  assert.match(receipt.states.at(-1).navigationFailure.captureErrors[0], /exceeded 1000 ms/); noProbeListeners(page);
});

test('the real reader probe retains partial state before close when post-navigation readiness throws', async t => {
  const page = new ReaderProbePage(), original = new Error('reader readiness timeout');
  let evidence, closed = false;
  t.mock.method(console, 'log', text => { if (text.startsWith('Reader boundary partial evidence: ')) evidence = text.slice('Reader boundary partial evidence: '.length); });
  t.after(async () => { if (evidence) await rm(evidence, { recursive: true, force: true }); });
  page.navigate = () => ({}); page.waitForSelector = async () => { throw original; };
  page.close = async () => {
    const receipt = JSON.parse(await readFile(path.join(evidence, 'receipt.json'), 'utf8'));
    assert.equal(receipt.states[0].probeFailure.error.message, original.message);
    assert.deepEqual(receipt.states[0].probeFailure.viewport, { width: 1440, height: 900 });
    noProbeListeners(page); closed = true;
  };
  await assert.rejects(readerBoundaryProblems({ newPage: async () => page }, 'http://localhost'), error => error === original);
  assert.equal(closed, true);
});

test('a disconnected page and unavailable receipt directory never mask the original reader navigation error', async t => {
  const context = await probeContext(t), page = new ReaderProbePage(), original = new Error('original navigation failure');
  context.evidence = path.join(context.evidence, 'missing');
  page.navigate = () => { throw original; }; page.url = () => { throw new Error('disconnected'); };
  const errors = []; t.mock.method(console, 'error', text => errors.push(text));
  await assert.rejects(readerBoundaryGoto(page, 'http://localhost/docs/toolkit', context), error => error === original);
  assert.equal(context.states.at(-1).navigationFailure.currentURL, '[unavailable URL]');
  assert.equal(errors.length, 1); assert.match(errors[0], /partial receipt unavailable/); noProbeListeners(page);
});

// #686: the suite's one navigation function and the part boundary that turns its failure into a finding.
import { configureNavigation, fetchThrough, inLanes, navigate, navigationFailure, ownContexts, partHandler, runPart, watchRoutes, watchTarget } from './navigation.mjs';

test('shared navigation passes the call site\'s exact arguments and does nothing else on success', async t => {
  const page = new ReaderProbePage(), response = {}, args = [];
  let inspections = 0;
  configureNavigation({ generatedDocument: () => { inspections++; } });
  t.after(() => configureNavigation());
  page.goto = async (...given) => { args.push(given); return response; };
  t.mock.method(console, 'log', () => assert.fail('a passing navigation printed evidence'));
  assert.equal(await navigate(page, 'http://localhost/a'), response);
  assert.equal(await navigate(page, 'http://localhost/b', { waitUntil: 'load', timeout: 30000 }), response);
  assert.deepEqual(args, [['http://localhost/a'], ['http://localhost/b', { waitUntil: 'load', timeout: 30000 }]]);
  assert.equal(inspections, 0);
  assert.equal(page.domCalls, undefined); assert.equal(page.imageOptions, undefined); noProbeListeners(page);
});

test('a fault in the navigation evidence is recorded and the original error is rethrown unchanged', async t => {
  const context = await probeContext(t), page = new ReaderProbePage(), original = new Error('page.goto: Timeout 30000ms exceeded.');
  page.navigate = () => { throw original; };
  const lines = []; t.mock.method(console, 'log', text => lines.push(text));
  await assert.rejects(navigate(page, 'http://localhost/docs/toolkit', undefined, { evidence: context.evidence, plantEvidenceFault: true }), error => error === original);
  const kept = navigationFailure(original);
  assert.equal(kept.error, original); assert.match(kept.evidence.evidenceError, /planted evidence-collection fault/);
  assert.equal(kept.evidence.error.message, original.message);
  assert.equal(JSON.parse(await readFile(path.join(context.evidence, 'navigation-failure.json'), 'utf8')).evidenceError, kept.evidence.evidenceError);
  assert.equal(lines.filter(line => line.startsWith('Navigation failure evidence: ')).length, 1); noProbeListeners(page);
});

test('blocked or broken generated HTML inspection preserves the partial receipt and original failure', { timeout: 5000 }, async t => {
  const context = await probeContext(t), page = new ReaderProbePage(), original = new Error('original navigation');
  page.navigate = () => { throw original; };
  t.after(() => configureNavigation());
  for (const inspect of [() => { throw new Error('/private/build/location'); }, () => new Promise(() => {})]) {
    configureNavigation({ generatedDocument: inspect, serverEvidence: async () => ({ matching: [] }) });
    await assert.rejects(navigate(page, page.url(), { waitUntil: 'load', timeout: 30000 }, { evidence: context.evidence }), err => err === original);
    const text = await readFile(path.join(context.evidence, 'navigation-failure.json'), 'utf8');
    const receipt = JSON.parse(text);
    assert.ok(receipt.generatedDocument.unavailable); assert.deepEqual(receipt.server.matching, []);
    assert.doesNotMatch(text, /password|secret|private|user:/); noProbeListeners(page);
  }
});

test('evidence code that throws outright still leaves the original error, known as a failed navigation', async t => {
  const page = new ReaderProbePage(), original = new Error('page.goto: Timeout 30000ms exceeded.');
  page.navigate = () => { throw original; };
  const lines = []; t.mock.method(console, 'log', text => lines.push(text));
  const broken = { get where() { throw new Error('evidence code broken on purpose'); } };
  const findings = await runPart('broken evidence', () => navigate(page, 'http://localhost/docs/toolkit', undefined, broken));
  assert.equal(navigationFailure(original).error, original); assert.match(navigationFailure(original).evidenceError, /broken on purpose/);
  assert.match(findings[0], /^broken evidence: a navigation failed, so this part stopped there: page\.goto: Timeout 30000ms exceeded\./);
  assert.match(findings[0], /no receipt \(evidence collection failed: Error: evidence code broken on purpose\)/);
  assert.match(lines.join('\n'), /Navigation failure evidence unavailable: Error: evidence code broken on purpose/); noProbeListeners(page);
});

test('a part stopped by a failed navigation reports it, closes only its own contexts, and other errors still throw', async t => {
  const open = new Set(), browser = { contexts: () => [...open], newContext: async () => {
    const context = { browser: () => browser, close: async () => { open.delete(context); } };
    open.add(context); return context;
  } };
  ownContexts(browser);
  const other = await browser.newContext();   // another lane's, opened outside the part
  const original = new Error('page.goto: Timeout 30000ms exceeded.\nCall log:\n  - navigating to "http://localhost/docs/toolkit", waiting until "load"');
  const page = new ReaderProbePage(); page.navigate = () => { throw original; };
  const lines = []; t.mock.method(console, 'log', text => lines.push(text));
  const findings = await runPart('fold', async () => {
    await browser.newContext();
    // raised through a caller's wrapper, as withDiagramPage does when its cleanup fails too
    try { await navigate(page, 'http://localhost/docs/toolkit'); }
    catch (error) { throw new AggregateError([error, new Error('close failed')], 'Diagram iteration failed', { cause: error }); }
  });
  t.after(() => rm(navigationFailure(original).receipt, { recursive: true, force: true }));
  assert.equal(findings.length, 1);
  assert.ok(findings[0].startsWith('fold: a navigation failed, so this part stopped there: page.goto: Timeout 30000ms exceeded.'));
  assert.match(findings[0], /navigating to "http:\/\/localhost\/docs\/toolkit"/); assert.match(findings[0], /raised as AggregateError: Diagram iteration failed/);
  assert.match(findings[0], /navigation evidence: \S*cad-agent-navigation-/); assert.match(findings[0], /closed 1 of 1 browser context/);
  assert.deepEqual(browser.contexts(), [other], 'only the part\'s own context is closed');
  assert.equal(navigationFailure(original).evidence.part, 'fold');
  const unrelated = new Error('an assertion in the part');
  await assert.rejects(runPart('theme', async () => { throw unrelated; }), error => error === unrelated);
});

test('a test-side fetch that fails in a route handler is its part\'s finding, its route aborted, and never retried', async t => {
  const original = new Error('route.fetch: socket hang up\n  - → GET http://localhost/docs/img/still.svg?broken-motion-control');
  let fetches = 0, aborted = null, handler;
  const route = { fetch: async () => { fetches++; throw original; }, abort: async code => { aborted = code; },
    request: () => ({ url: () => 'http://localhost/docs/img/still.svg?broken-motion-control', method: () => 'GET' }) };
  const lines = []; t.mock.method(console, 'log', text => lines.push(text));
  const findings = await runPart('README image motion', async () => {
    handler = partHandler(async r => { await fetchThrough(r); });
    await handler(route);   // as Playwright calls it: nothing the part awaits sees the rejection
    return ['an earlier finding'];
  });
  t.after(() => rm(navigationFailure(original).receipt, { recursive: true, force: true }));
  assert.equal(fetches, 1); assert.equal(aborted, 'failed');
  assert.equal(findings[0], 'an earlier finding');
  assert.ok(findings[1].startsWith('README image motion: a test-side fetch failed (the part went on): route.fetch: socket hang up'));
  assert.match(findings[1], /fetch evidence: \S*cad-agent-navigation-/);
  const receipt = JSON.parse(await readFile(path.join(navigationFailure(original).receipt, 'fetch-failure.json'), 'utf8'));
  assert.equal(receipt.part, 'README image motion'); assert.equal(receipt.url, 'http://localhost/docs/img/still.svg');
  assert.equal(lines.filter(line => line.startsWith('Fetch failure evidence: ')).length, 1);
  const other = new Error('a handler bug');
  await assert.rejects(partHandler(async () => { throw other; })(route), error => error === other);
  // Made outside any part, nothing records the failure: the handler must not swallow it.
  const unowned = new Error('route.fetch: socket hang up');
  const lost = { ...route, fetch: async () => { throw unowned; } };
  await assert.rejects(partHandler(async r => { await fetchThrough(r); })(lost), error => error === unowned);
  t.after(() => rm(navigationFailure(unowned)?.receipt ?? path.join(tmpdir(), 'none'), { recursive: true, force: true }));
});

test('a stall in one part is still printed when another part throws an ordinary error', async t => {
  const lines = []; t.mock.method(console, 'log', text => lines.push(String(text)));
  const page = new ReaderProbePage(), stalled = new Error('page.goto: Timeout 30000ms exceeded.\nCall log:\n  - navigating to "http://localhost/docs/toolkit", waiting until "load"');
  page.navigate = () => { throw stalled; };
  const ordinary = new Error('an assertion in another part');
  await assert.rejects(inLanes([
    ['fold', () => navigate(page, 'http://localhost/docs/toolkit')],
    ['theme', async () => { await new Promise(r => setTimeout(r, 50)); throw ordinary; }],
  ], { lanes: 2, label: 'test' }), error => error === ordinary);
  t.after(() => rm(navigationFailure(stalled).receipt, { recursive: true, force: true }));
  const log = lines.join('\n');
  assert.match(log, /Navigation failure evidence: .*"error":"page\.goto: Timeout 30000ms exceeded\."/);
  assert.match(log, /a part threw, so the run stops; 1 finding\(s\)[^]*- fold: a navigation failed, so this part stopped there: page\.goto: Timeout 30000ms exceeded\./);
});

test('inLanes runs at most the requested number of parts at once', async t => {
  t.mock.method(console, 'log', () => {});
  const twoStarted = Promise.withResolvers();
  const release = Promise.withResolvers();
  let active = 0, peak = 0;
  const parts = ['first', 'second', 'third', 'fourth'].map(name => [name, async () => {
    active++;
    peak = Math.max(peak, active);
    if (active === 2) twoStarted.resolve();
    await release.promise;
    active--;
    return [];
  }]);

  const run = inLanes(parts, { lanes: 2 });
  await twoStarted.promise;
  release.resolve();
  const { finished } = await run;
  assert.equal(peak, 2);
  assert.deepEqual(finished, [true, true, true, true]);
});

test('inLanes preserves input order for findings from parts that finish out of order', async t => {
  t.mock.method(console, 'log', () => {});
  const thirdStarted = Promise.withResolvers();
  const releaseFirst = Promise.withResolvers();
  const run = inLanes([
    ['first', async () => { await releaseFirst.promise; return ['first A', 'first B']; }],
    ['second', async () => ['second']],
    ['third', async () => { thirdStarted.resolve(); return ['third']; }],
  ], { lanes: 2 });

  // Starting the third part means the second has finished while the first is still waiting.
  await thirdStarted.promise;
  releaseFirst.resolve();
  const { found, finished } = await run;
  assert.deepEqual(found, [['first A', 'first B'], ['second'], ['third']]);
  assert.deepEqual(finished, [true, true, true]);
});

test('inLanes stops dispatch on error and waits for the part already running', async t => {
  t.mock.method(console, 'log', () => {});
  const peerStarted = Promise.withResolvers();
  const releasePeer = Promise.withResolvers();
  const failure = new Error('ordinary part failure');
  const started = [];
  let outcome;
  const run = inLanes([
    ['failing', async () => { started.push('failing'); await peerStarted.promise; throw failure; }],
    ['peer', async () => { started.push('peer'); peerStarted.resolve(); await releasePeer.promise; return []; }],
    ['queued', async () => { started.push('queued'); return []; }],
  ], { lanes: 2 }).then(value => { outcome = { value }; }, error => { outcome = { error }; });

  await peerStarted.promise;
  // Drain the failing part's promise reactions while its peer is still blocked.
  await new Promise(resolve => setImmediate(resolve));
  const beforeRelease = outcome;
  releasePeer.resolve();
  await run;
  assert.equal(beforeRelease, undefined, 'the run settled before its peer finished');
  assert.equal(outcome.error, failure);
  assert.deepEqual(started, ['failing', 'peer']);
});

test('a part deadline stops dispatch, cleans up its own contexts and waits for its running peer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'log', () => {});
  const live = new Set();
  const finishCleanup = Promise.withResolvers();
  const browser = { contexts: () => [...live], newContext: async () => {
    const context = { browser: () => browser, close: async () => {
      await finishCleanup.promise;
      live.delete(context);
    } };
    live.add(context);
    return context;
  } };
  ownContexts(browser);
  const other = await browser.newContext();
  const hung = Promise.withResolvers(), hungStarted = Promise.withResolvers();
  const quick = Promise.withResolvers(), peerStarted = Promise.withResolvers(), peer = Promise.withResolvers();
  const started = [];
  let result;
  const run = inLanes([
    ['stuck', async () => { started.push('stuck'); await browser.newContext(); hungStarted.resolve(); return hung.promise; }],
    ['quick', async () => { started.push('quick'); return quick.promise; }],
    ['peer', async () => { started.push('peer'); peerStarted.resolve(); return peer.promise; }],
    ['queued', async () => { started.push('queued'); return []; }],
  ], { lanes: 2, timeoutMs: 100 }).then(value => { result = value; }, error => { result = error; });

  await hungStarted.promise;
  t.mock.timers.tick(99);
  quick.resolve([]);
  await peerStarted.promise;
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  const closing = live.size;
  peer.resolve([]);
  await new Promise(resolve => setImmediate(resolve));
  const beforeCleanup = result;
  finishCleanup.resolve();
  await new Promise(resolve => setImmediate(resolve));
  const deadline = result;
  // Free the planted hang even if the deadline implementation regresses.
  hung.resolve([]);
  await run;
  assert.equal(closing, 2);
  assert.equal(beforeCleanup, undefined, 'the run settled before its cleanup finished');
  assert.match(deadline?.message ?? '', /stuck.*exceeded 100 ms/);
  assert.deepEqual(started, ['stuck', 'quick', 'peer']);
  assert.deepEqual([...live], [other], 'only the expired part’s context is closed');
});

test('the ordinary part limit preserves a recorded fetch failure if the part then hangs', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'log', () => {});
  const stuck = Promise.withResolvers(), afterFetch = Promise.withResolvers();
  const original = new Error('route.fetch: fixture closed');
  const route = { fetch: async () => { throw original; }, abort: async () => {},
    request: () => ({ url: () => 'http://localhost/fixture', method: () => 'GET' }) };
  let deadline;
  const part = runPart('fixture reader', async () => {
    await assert.rejects(fetchThrough(route), error => error === original);
    afterFetch.resolve();
    return stuck.promise;
  }).catch(error => { deadline = error; });
  await afterFetch.promise;
  const receipt = navigationFailure(original).receipt;
  t.after(() => rm(receipt, { recursive: true, force: true }));
  t.mock.timers.tick(25 * 60_000 - 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(deadline, undefined);
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  const failure = deadline;
  stuck.resolve([]);
  await part;
  assert.match(failure?.message ?? '', /fixture reader.*exceeded 1500000 ms/);
  assert.ok(failure.message.includes('route.fetch: fixture closed'));
  assert.ok(failure.message.includes(receipt));
});

test('a deadline in a peer is reported even when another part throws first', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lines = [];
  t.mock.method(console, 'log', message => lines.push(String(message)));
  const failure = new Error('original failure'), stuck = Promise.withResolvers();
  let result;
  const run = inLanes([
    ['failed assertion', async () => { throw failure; }],
    ['stuck peer', async () => stuck.promise],
  ], { timeoutMs: 100 }).catch(error => { result = error; });
  await new Promise(resolve => setImmediate(resolve));
  const beforeDeadline = result;
  t.mock.timers.tick(100);
  await new Promise(resolve => setImmediate(resolve));
  const afterDeadline = result;
  stuck.resolve([]);
  await run;
  assert.equal(beforeDeadline, undefined, 'the first error must wait for its peer');
  assert.equal(afterDeadline, failure);
  assert.match(lines.join('\n'), /stuck peer.*exceeded 100 ms/);
});

test('part failures include fetch evidence recorded by a route handler during cleanup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'log', () => {});
  for (const reason of ['ordinary error', 'deadline']) {
    const errors = [];
    const fetchFailure = async message => {
      const error = new Error(message);
      errors.push(error);
      await fetchThrough({ fetch: async () => { throw error; }, abort: async () => {},
        request: () => ({ url: () => 'http://localhost/fixture', method: () => 'GET' }) });
    };
    let closingRoute;
    const browser = { newContext: async () => ({ close: async () => closingRoute() }) };
    ownContexts(browser);
    const ready = Promise.withResolvers(), stuck = Promise.withResolvers();
    const part = runPart(reason, async () => {
      await browser.newContext();
      closingRoute = partHandler(() => fetchFailure('pending fetch failed during context shutdown'));
      await assert.rejects(fetchFailure('earlier fetch failed'));
      ready.resolve();
      if (reason === 'ordinary error') throw new Error('action stopped');
      return stuck.promise;
    }, { timeoutMs: 100 });
    const outcome = part.then(findings => findings.join('\n'), error => error.message);
    await ready.promise;
    if (reason === 'deadline') t.mock.timers.tick(100);
    const report = await outcome;
    stuck.resolve([]);
    assert.equal(errors.length, 2);
    for (const original of errors) {
      const receipt = navigationFailure(original).receipt;
      t.after(() => rm(receipt, { recursive: true, force: true }));
      assert.ok(report.includes(original.message), `${reason} dropped ${original.message}`);
      assert.ok(report.includes(receipt), `${reason} dropped the receipt path`);
    }
  }
});

test('a context arriving after a part deadline is closed and further opens are rejected', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const opening = Promise.withResolvers(), reply = Promise.withResolvers(), resumed = Promise.withResolvers();
  let calls = 0, closes = 0, lateError, nextError;
  const browser = { newContext: async () => { calls++; opening.resolve(); return reply.promise; } };
  ownContexts(browser);
  let deadline;
  const run = runPart('late context', async () => {
    try { await browser.newContext(); } catch (error) { lateError = error; }
    try { await browser.newContext(); } catch (error) { nextError = error; }
    resumed.resolve();
    return [];
  }, { timeoutMs: 50 }).catch(error => { deadline = error; });
  await opening.promise;
  t.mock.timers.tick(50);
  await new Promise(resolve => setImmediate(resolve));
  const beforeReply = deadline;
  reply.resolve({ close: async () => { closes++; } });
  await resumed.promise;
  await run;
  assert.match(beforeReply?.message ?? '', /late context.*exceeded 50 ms/);
  assert.equal(lateError, deadline);
  assert.equal(nextError, deadline);
  assert.equal(calls, 1);
  assert.equal(closes, 1);
});

test('after the run\'s first failures, a failed navigation keeps only its evidence line', async t => {
  t.after(() => configureNavigation());
  configureNavigation({ fullEvidenceLimit: 1 });
  t.mock.method(console, 'log', () => {});
  const failing = () => { const page = new ReaderProbePage(), error = new Error('page.goto: Timeout 30000ms exceeded.'); page.navigate = () => { throw error; }; return [page, error]; };
  const [first, firstError] = failing(), [second, secondError] = failing(), [planted, plantedError] = failing();
  for (const [page, error, diag] of [[first, firstError, {}], [second, secondError, {}], [planted, plantedError, { planted: true }]])
    await assert.rejects(navigate(page, 'http://localhost/docs/toolkit', undefined, diag), e => e === error);
  t.after(() => Promise.all([firstError, plantedError].map(e => rm(navigationFailure(e).receipt, { recursive: true, force: true }))));
  assert.ok(navigationFailure(firstError).receipt); assert.equal(first.imageOptions?.type, 'png');
  assert.equal(navigationFailure(secondError).receipt, null); assert.equal(second.domCalls, undefined); assert.equal(second.imageOptions, undefined);
  assert.match(navigationFailure(secondError).evidence.fullEvidence, /^skipped: the first 1 failures/);
  assert.ok(navigationFailure(plantedError).receipt, 'a planted control always keeps its evidence');
});

// #686: the route hop record. A planted handler that never answers and one that fulfils late run in a real browser
// (routeHopControls in website-browser.mjs); these pin that recording never changes what a handler or route does.
const routeTarget = () => {
  const target = { handlers: [], unrouted: [],
    route: async (url, handler) => { target.handlers.push({ url, handler }); },
    unroute: async (url, handler) => { target.unrouted.push({ url, handler }); target.handlers = target.handlers.filter(h => h.url !== url || (handler && h.handler !== handler)); },
    unrouteAll: async () => { target.handlers = []; } };
  return watchTarget(target);
};
/** A probe page whose route, unroute and unrouteAll are watched (and record what reached Playwright). */
const watchProbe = page => watchTarget(Object.assign(page, { unrouted: [], route: async () => {}, unroute: async (url, handler) => { page.unrouted.push({ url, handler }); }, unrouteAll: async () => {} }));
const hopRoute = ({ navigation = true, fetch, fulfill } = {}) => {
  const page = {}, request = { isNavigationRequest: () => navigation, url: () => 'http://user:pw@localhost/docs/toolkit?q#f', frame: () => ({ page: () => page }) };
  return { page, request, route: { request: () => request, fetch: fetch ?? (async () => ({ status: () => 200, body: async () => Buffer.from('four') })),
    fulfill: fulfill ?? (async () => 'fulfilled'), continue: async () => 'continued', abort: async () => 'aborted', fallback: async () => 'fell back' } };
};

test('a watched route handler and its route methods return and throw exactly what they would unwatched', async () => {
  const target = routeTarget(), seen = [], handlerError = new Error('handler bug'), fulfilError = new Error('route.fulfill: Target closed');
  const handler = async (route, request) => { seen.push([route, request]); const r = await route.fetch(); assert.equal(r.status(), 200); return route.fulfill({ response: r }); };
  await target.route('**/docs/*', handler);
  const wrapped = target.handlers[0].handler;
  assert.notEqual(wrapped, handler);
  // a request that is not a navigation goes straight to the handler: the same arguments, the same route methods
  const plain = hopRoute({ navigation: false }), plainFetch = plain.route.fetch;
  assert.equal(await wrapped(plain.route, plain.request), 'fulfilled');
  assert.deepEqual(seen[0], [plain.route, plain.request]); assert.equal(plain.route.fetch, plainFetch);
  // a navigation request: recorded, with the same result and the same errors
  const nav = hopRoute();
  assert.equal(await wrapped(nav.route, nav.request), 'fulfilled');
  const failing = hopRoute({ fulfill: async () => { throw fulfilError; } });
  await assert.rejects(wrapped(failing.route, failing.request), error => error === fulfilError);
  await target.route('**/throws', async () => { throw handlerError; });
  const thrown = hopRoute();
  await assert.rejects(target.handlers[1].handler(thrown.route, thrown.request), error => error === handlerError);
  const sync = new Error('sync'), syncRoute = hopRoute({ fetch: () => { throw sync; } });
  await assert.rejects(wrapped(syncRoute.route, syncRoute.request), error => error === sync);
  // unroute with the caller's own handler removes the wrapper Playwright was given
  await target.unroute('**/docs/*', handler);
  assert.deepEqual(target.unrouted, [{ url: '**/docs/*', handler: wrapped }]);
  assert.deepEqual(target.handlers.map(h => h.url), ['**/throws']);
});

test('the route hop of a stalled document is in its receipt, bounded, and a page without routes says so', async t => {
  t.mock.method(console, 'log', () => {});
  const stall = () => new Error('page.goto: Timeout 30000ms exceeded.');
  // routes watched, none registered: the document passed through no route handler
  const frame = {}, bareContext = routeTarget(), bare = watchProbe(Object.assign(new ReaderProbePage(), { context: () => bareContext, mainFrame: () => frame }));
  const document = { url: () => 'http://localhost/docs/toolkit', method: () => 'GET', resourceType: () => 'document', isNavigationRequest: () => true,
    frame: () => frame, timing: () => ({ startTime: 1, responseStart: -1 }) };
  const first = stall();
  bare.navigate = () => { bare.emit('request', document); throw first; };
  await assert.rejects(navigate(bare, 'http://localhost/docs/toolkit', undefined, { planted: true }), error => error === first);
  const one = navigationFailure(first);
  t.after(() => rm(one.receipt, { recursive: true, force: true }));
  assert.deepEqual(one.evidence.routing, { watched: true, page: [], context: [] });
  assert.equal(one.evidence.documents.length, 1);
  assert.deepEqual(one.evidence.documents[0].events, { request: true, response: false, requestfinished: false, requestfailed: false });
  assert.deepEqual(one.evidence.documents[0].timing, { startTime: 1, responseStart: -1 });
  assert.match(one.evidence.documents[0].route, /^no route on the page or its context/);
  assert.deepEqual(one.evidence.routeHops, []);
  // a context route took the document: its handler still running, its fetch resolved with the body size, at most 8 calls
  const context = routeTarget(), page = watchProbe(Object.assign(new ReaderProbePage(), { context: () => context }));
  const nav = hopRoute(), pageFrame = { page: () => page };
  Object.assign(nav.request, { frame: () => pageFrame, method: () => 'GET', resourceType: () => 'document', timing: () => ({}) });
  page.mainFrame = () => pageFrame;
  await context.route('**/docs/toolkit', async route => { await route.fetch(); for (let i = 0; i < 12; i++) await route.continue(); await new Promise(() => {}); });
  const second = stall();
  page.navigate = async () => {
    page.emit('request', nav.request);
    context.handlers[0].handler(nav.route, nav.request);
    await new Promise(ok => setImmediate(ok));
    throw second;
  };
  await assert.rejects(navigate(page, 'http://localhost/docs/toolkit', undefined, { planted: true }), error => error === second);
  const two = navigationFailure(second);
  t.after(() => rm(two.receipt, { recursive: true, force: true }));
  assert.deepEqual(two.evidence.routing, { watched: true, page: [], context: ['**/docs/toolkit'] });
  const hop = two.evidence.documents[0].route;
  assert.equal(hop.url, 'http://localhost/docs/toolkit');
  assert.equal(hop.handlers[0].pattern, '**/docs/toolkit'); assert.equal(hop.handlers[0].outcome, 'running'); assert.equal(hop.handlers[0].endedAtMs, null);
  assert.equal(hop.calls.length, 8); assert.equal(hop.callsDropped, 5);
  assert.deepEqual({ ...hop.calls[0], calledAtMs: 0, settledAtMs: 0 }, { method: 'fetch', calledAtMs: 0, settledAtMs: 0, outcome: 'resolved', status: 200, bodyBytes: 4 });
  assert.deepEqual(hop.calls.slice(1).map(c => [c.method, c.outcome]), Array(7).fill(['continue', 'resolved']));
  assert.deepEqual(two.evidence.routeHops, [], 'the hop is shown with its document, not twice');
  const written = JSON.parse(await readFile(path.join(two.receipt, 'navigation-failure.json'), 'utf8'));
  assert.deepEqual(written.documents[0].route, hop);
});

test('a watched unroute matches a regular expression by source and flags, as Playwright does, on a page and a context', async t => {
  t.mock.method(console, 'log', () => {});
  const context = routeTarget(), frame = {}, page = watchProbe(Object.assign(new ReaderProbePage(), { context: () => context, mainFrame: () => frame }));
  const handler = async route => route.continue(), other = async route => route.continue();
  await page.route(/\/docs\/a$/, handler); await page.route(/\/docs\/a$/i, handler); await context.route(/\/docs\/a$/, handler);
  // an equal RegExp object (not the same one) with the caller's own handler removes the wrapper Playwright holds
  await page.unroute(new RegExp('\\/docs\\/a$'), handler);
  await context.unroute(new RegExp('\\/docs\\/a$'), handler);
  assert.equal(page.unrouted.length, 1); assert.notEqual(page.unrouted[0].handler, handler, 'Playwright is given the wrapper it holds');
  assert.equal(String(page.unrouted[0].url), '/\\/docs\\/a$/');
  assert.equal(context.unrouted.length, 1); assert.equal(context.unrouted[0].handler, context.handlers[0].handler);
  // other flags, or another handler, are not the same route: passed on as given, and the record keeps the route
  await page.unroute(/\/docs\/a$/, other);
  assert.equal(page.unrouted[1].handler, other);
  const failed = new Error('page.goto: Timeout 30000ms exceeded.');
  page.navigate = () => { throw failed; };
  await assert.rejects(navigate(page, 'http://localhost/docs/a', undefined, { planted: true }), error => error === failed);
  t.after(() => rm(navigationFailure(failed).receipt, { recursive: true, force: true }));
  assert.deepEqual(navigationFailure(failed).evidence.routing, { watched: true, page: ['/\\/docs\\/a$/i'], context: [] });
});

test('a page whose routes are not watched is reported as not known, and a popup of a watched context is watched', async t => {
  t.mock.method(console, 'log', () => {});
  // watchRoutes: a context's pages, including one it opens by itself (a popup), are watched
  const contexts = [], browser = { newContext: async () => {
    const context = Object.assign(new EventEmitter(), { route: async () => {}, unroute: async () => {}, unrouteAll: async () => {},
      newPage: async () => Object.assign(new ReaderProbePage(), { context: () => context, route: async () => {}, unroute: async () => {}, unrouteAll: async () => {} }) });
    contexts.push(context); return context;
  } };
  watchRoutes(browser);
  const context = await browser.newContext(), frame = {};
  const popup = Object.assign(new ReaderProbePage(), { context: () => context, mainFrame: () => frame, route: async () => {}, unroute: async () => {}, unrouteAll: async () => {} });
  context.emit('page', popup);
  await popup.route('**/held*', async route => route.continue());
  const document = { url: () => 'http://localhost/held', method: () => 'GET', resourceType: () => 'document', isNavigationRequest: () => true, frame: () => frame, timing: () => ({}) };
  const one = new Error('page.goto: Timeout 30000ms exceeded.');
  popup.navigate = () => { popup.emit('request', document); throw one; };
  await assert.rejects(navigate(popup, 'http://localhost/held', undefined, { planted: true }), error => error === one);
  t.after(() => rm(navigationFailure(one).receipt, { recursive: true, force: true }));
  assert.deepEqual(navigationFailure(one).evidence.routing, { watched: true, page: ['**/held*'], context: [] });
  assert.match(navigationFailure(one).evidence.documents[0].route, /^no handler of the test process ran for it/);
  // a page nobody wrapped, on a watched context: "not known", never "no route"
  const stray = Object.assign(new ReaderProbePage(), { context: () => context, mainFrame: () => frame });
  const two = new Error('page.goto: Timeout 30000ms exceeded.');
  stray.navigate = () => { stray.emit('request', document); throw two; };
  await assert.rejects(navigate(stray, 'http://localhost/held', undefined, { planted: true }), error => error === two);
  t.after(() => rm(navigationFailure(two).receipt, { recursive: true, force: true }));
  const { routing, documents } = navigationFailure(two).evidence;
  assert.equal(routing.watched, false); assert.equal(routing.page, 'not known'); assert.deepEqual(routing.context, []);
  assert.match(routing.note, /not watched for this page/);
  assert.match(documents[0].route, /^not known: routes are not watched/);
});

test('the receipt keeps the events a document did get, and a handler that returned or threw before the failure', async t => {
  t.mock.method(console, 'log', () => {});
  const context = routeTarget(), page = watchProbe(Object.assign(new ReaderProbePage(), { context: () => context }));
  const pageFrame = { page: () => page };
  page.mainFrame = () => pageFrame;
  const nav = hopRoute();
  Object.assign(nav.request, { frame: () => pageFrame, method: () => 'GET', resourceType: () => 'document', timing: () => ({ responseStart: 3.4 }) });
  const redirected = { url: () => 'http://localhost/docs/other', method: () => 'GET', resourceType: () => 'document', isNavigationRequest: () => true,
    frame: () => pageFrame, timing: () => ({}), failure: () => ({ errorText: 'net::ERR_ABORTED' }) };
  await context.route('**/docs/toolkit', async route => { await route.continue(); });
  await context.route('**/docs/*', async () => { throw new Error('handler broke\nCall log:\n  - more'); });
  const failed = new Error('page.goto: Timeout 30000ms exceeded.');
  page.navigate = async () => {
    page.emit('request', nav.request);
    await context.handlers[0].handler(nav.route, nav.request);
    await context.handlers[1].handler(nav.route, nav.request).catch(() => {});
    page.emit('response', { url: () => 'http://localhost/docs/toolkit', status: () => 200, request: () => nav.request });
    page.emit('requestfinished', nav.request);
    page.emit('request', redirected); page.emit('requestfailed', redirected);
    throw failed;
  };
  await assert.rejects(navigate(page, 'http://localhost/docs/toolkit', undefined, { planted: true }), error => error === failed);
  t.after(() => rm(navigationFailure(failed).receipt, { recursive: true, force: true }));
  const [done, aborted] = navigationFailure(failed).evidence.documents;
  assert.deepEqual(done.events, { request: true, response: true, requestfinished: true, requestfailed: false });
  assert.equal(done.status, 200); assert.equal(done.timing.responseStart, 3);
  for (const key of ['requestAtMs', 'responseAtMs', 'finishedAtMs']) assert.ok(done[key] >= 0, `${key}: ${done[key]}`);
  assert.ok(done.responseAtMs >= done.requestAtMs && done.finishedAtMs >= done.responseAtMs);
  assert.equal(done.failedAtMs, null);
  assert.deepEqual(aborted.events, { request: true, response: false, requestfinished: false, requestfailed: true });
  assert.ok(aborted.failedAtMs >= 0); assert.equal(aborted.failure, 'net::ERR_ABORTED');
  const [returned, threw] = done.route.handlers;
  assert.deepEqual([returned.pattern, returned.outcome, threw.pattern, threw.outcome], ['**/docs/toolkit', 'returned', '**/docs/*', 'threw']);
  assert.ok(returned.endedAtMs >= returned.ranAtMs && threw.endedAtMs >= threw.ranAtMs);
  assert.equal(threw.error, 'handler broke'); assert.equal(returned.error, undefined);
  assert.deepEqual(done.route.calls.map(c => [c.method, c.outcome]), [['continue', 'resolved']]);
});

// #663: the prior filtered sample was internally consistent before the resized layout arrived.
import { readerOverflowSnapshot } from './layout/outline.mjs';
test('reader overflow readiness rejects stale viewport/layout/containment and captures the passing sample', t => {
  const mockGlobal=(name,value)=>{const old=Object.getOwnPropertyDescriptor(globalThis,name);Object.defineProperty(globalThis,name,{value,configurable:true});t.after(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name]);};
  const panel = { clientHeight:345, scrollHeight:345, hasAttribute:()=>false };
  const style = {position:'sticky',overscrollBehaviorY:'auto'};
  mockGlobal('document',{querySelector:()=>panel});
  mockGlobal('getComputedStyle',()=>style);
  mockGlobal('scrollY',300);
  mockGlobal('innerWidth',1440);
  mockGlobal('innerHeight',600);
  const expected={width:1440,height:600,overflow:true,position:'sticky'};
  assert.equal(readerOverflowSnapshot(expected),false,'preceding fitting layout must not settle resize');
  panel.clientHeight=968;panel.scrollHeight=1429;
  assert.equal(readerOverflowSnapshot(expected),false,'actual hosted transitional sample is rejected');
  style.overscrollBehaviorY='contain';panel.hasAttribute=()=>true;
  assert.equal(readerOverflowSnapshot(expected),false,'old tall max-height still exceeds requested viewport');
  panel.clientHeight=488;
  const sample=readerOverflowSnapshot(expected);
  assert.equal(sample.content,1429);assert.equal(sample.contain,'contain');assert.equal(sample.fits,false);
  panel.clientHeight=345;panel.scrollHeight=345;
  assert.equal(sample.height,488,'returned value is the captured sample, not a second layout read');
});


import { wideGeometryProblems } from './layout/wide.mjs';

// Fixed presentation examples, not CSS-derived expected values: a broad healthy layout and independent defects.
const wideFixture = (route, extra = {}) => ({
  route, viewport: { width: 3440, height: 1440 }, overflow: 0,
  shells: { header: { width: 3200 }, main: { width: 3200 } },
  ...extra,
});
test('wide geometry accepts a flexible shell with readable cards, bounded prose and a broad visual column', () => {
  for (const m of [
    wideFixture('/', { hero: { width: 3200, height: 646, loaded: true } }),
    wideFixture('/toolkit/scada/elements', { cards: Array.from({ length: 7 }, (_, i) => ({ x: i * 450, y: 400, width: 430 })) }),
    wideFixture('/docs/toolkit', { document: { width: 2600 }, paragraphs: [{ width: 760 }, { width: 120 }], table: { width: 2600 } }),
    wideFixture('/explore', { groupArea: { width: 3000 }, groups: Array.from({ length: 4 }, (_, i) => ({ x: i * 750, y: 400, width: 730 })) }),
  ]) assert.deepEqual(wideGeometryProblems(m), [], m.route);
});
test('wide geometry rejects the old narrow shell, three giant cards and a vertically stretched hero', () => {
  assert.match(wideGeometryProblems(wideFixture('/explore', { shells: { header: { width: 1240 }, main: { width: 1240 } } })).join(';'), /shell uses/);
  const cards = Array.from({ length: 3 }, (_, i) => ({ x: i * 1066, y: 400, width: 1040 }));
  const gallery = wideGeometryProblems(wideFixture('/toolkit/scada/elements', { cards })).join(';');
  assert.match(gallery, /gallery has 3 columns/);
  assert.match(gallery, /card widths/);
  assert.match(wideGeometryProblems(wideFixture('/', { hero: { width: 1486, height: 300, loaded: true } })).join(';'), /stops short/);
  assert.match(wideGeometryProblems(wideFixture('/', { hero: { width: 3344, height: 1672, loaded: true } })).join(';'), /artwork is/);
});
test('wide geometry rejects stretched prose, capped document visuals, overflow and missing measurements', () => {
  const doc = { document: { width: 2600 }, paragraphs: [{ width: 2600 }], table: { width: 880 } };
  const problems = wideGeometryProblems(wideFixture('/docs/toolkit', doc)).join(';');
  assert.match(problems, /narrative paragraphs/);
  assert.match(problems, /table frame/);
  assert.match(wideGeometryProblems(wideFixture('/docs/toolkit', { ...doc, document: { width: 880 } })).join(';'), /visual column/);
  assert.match(wideGeometryProblems(wideFixture('/explore', { overflow: 48 })).join(';'), /horizontal overflow/);
  assert.match(wideGeometryProblems(wideFixture('/', { shells: {}, hero: null })).join(';'), /missing main shell/);
  assert.match(wideGeometryProblems(wideFixture('/toolkit/scada/elements', { cards: [] })).join(';'), /gallery has 0 columns/);
  assert.match(wideGeometryProblems(wideFixture('/docs/toolkit', { document: { width: 2600 }, paragraphs: [], table: { width: 2600 } })).join(';'), /missing substantial/);
  const groups = Array.from({ length: 4 }, (_, i) => ({ x: i * 375, y: 400, width: 350 }));
  assert.match(wideGeometryProblems(wideFixture('/explore', { groups, groupArea: { width: 3000 } })).join(';'), /group row leaves/);
});
