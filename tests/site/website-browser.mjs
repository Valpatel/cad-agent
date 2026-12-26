import {lowContrast} from './layout/outline.mjs';
/** Load cad-agent.valpatel.com pages in a real browser, served the way Cloudflare Pages serves them (pretty URLs and
 * the _headers file, including the Content-Security-Policy), at phone and desktop widths.
 * Fails on console errors, CSP violations, failed or third-party requests, sideways scrolling, a phone header without
 * the Explore link or with overlapping visible controls, a hero animation that is not running (or still running under reduced motion), a catalogue
 * filter that hides results without saying so, and a diagram wider than the article column at 1100 px (the narrowest
 * width with the page tree), so no reader has to scroll a diagram sideways on a desktop, a wall of text: a stretch
 * of a page with nothing to look at longer than one and a half screens (tests/site/layout/walls.mjs, #179), and diagrams that
 * move the page while it loads or need script to show (#132: the build draws them). Also the page tree's fold on
 * phones with nav.js loaded, late, blocked, failing or off, and outline jumps (foldProblems and jumpProblems, below). */
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, webkit, expect } from './npm-context.mjs';
import { builtSite, generatedDocument, startPreview } from './built-site.mjs';
import { configureNavigation, fetchThrough, inLanes, navigate, navigationFailure, navigationRetries, ownContexts, partHandler, watchRoutes } from './navigation.mjs';
import { folderMapPath } from '../../tools/site/publication.mjs';
import { reducedHeroProblems, repositoryHeroProblems, homepageModelProblems, homepageViewerGateProblems, heroRecordingProblems, replayCardProblems, learningPictureProblems, homepageLateDrawProblems, resultImageMotionProblems } from './layout/motion.mjs';
import { outlineEntryState, scrollOutline, sameSectionOutlineProblems, readerBoundaryProblems, readerOutlineClickProblems, readerOverflowProblems, treeEdgeProblems } from './layout/outline.mjs';
import { VIEWPORT, VISUAL, WALL_CLEARED, WALL_LIMIT, longestStretch, plantedScript, longCitationProblems } from './layout/walls.mjs';
import { holeClearanceProblems } from './layout/hole-clearance.mjs';
import { wideLayoutProblems } from './layout/wide.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const site = await builtSite('cad-agent-website-browser-', { stdio: 'inherit' });   // CAD_AGENT_SITE, or a fresh build of HEAD
const dir = site.dir;
// This process's event-loop lag (#686): a starved test process times out a navigation its browser and server
// finished. Samples late by 20 ms or more, in a fixed ring; the interval never keeps the test alive. Declared here,
// before the parts run under this module's top-level await.
const testLag = [];
{
  let expected = Date.now() + 100;
  setInterval(() => {
    const now = Date.now(), late = now - expected;
    if (late >= 20) { testLag.push({ at: now, lateMs: late }); if (testLag.length > 2000) testLag.shift(); }
    expected = now + 100;
  }, 100).unref();
}
const { server, base, serverEvidence } = await startPreview(dir);
const engine = process.env.PLAYWRIGHT_BROWSER === 'webkit' ? webkit : chromium;
const launchOptions = engine === chromium ? { channel: process.env.PLAYWRIGHT_CHANNEL === 'chromium' ? undefined : 'chrome', headless: true } : { headless: true };
const browser = await engine.launch(launchOptions);
// Every navigation below goes through navigate (tests/site/navigation.mjs, #686): a failed one keeps the browser's and
// the preview server's record, and becomes a finding of its part (runPart, in inLanes) instead of ending the run.
ownContexts(browser);
watchRoutes(browser);   // a failed navigation's receipt says which route handler, if any, its document went through
configureNavigation({ serverEvidence, generatedDocument: url => generatedDocument(dir, base, url),
  testLag, fullEvidenceLimit: 5 });
// A reference area page (#323): the one route with the records' charts, table and filters (a small area, so the
// theme part's text walk stays short; the walls part measures every reference page).
const REFS = '/references/laser-cutting';
const ROUTES = ['/', '/explore', '/catalog', '/docs/compliant', '/docs/toolkit', '/README', '/research/landscape', '/agents/cad-resume',
  '/lessons/mechanical/design-rules', REFS, '/kit/files/file-viewer', '/missing-page'];
// /kit/model/viewer is the kit's project viewer: it needs a project's exports/view/view.json, so it is not a site page.
// The most a page with a diagram may move while it loads (#132; Google calls a page good under 0.1).
const DIAGRAM_SHIFT = 0.05;
// How many parts of this test (inLanes, tests/site/navigation.mjs) run at once, each in its own pages: two keep a 4-CPU CI runner busy
// without starving the checks that watch animations and scrolling.
const LANES = 2;
// The planted navigation stall (navigationStallControl, below): its part's name, its timeout, and what it saw.
const STALL_CONTROL = 'navigation stall control', STALL_MS = 1500;
const stallControl = { problems: [], requests: [] };
// The kit scripts web/site.js starts on every page.
const SITE_KIT = ['/kit/documents/diagrams.js', '/kit/documents/copy.js', '/kit/documents/nav.js'];
/** The torsion-snap and screw-boss explorers (#161) and the hole-clearance one (#104): what each one's page must show,
 * how to drive it, and the port and shared cases it must agree with in this engine. */
const EXPLORERS = [
  { tag: 'cad-torsion-snap', prefix: 'ts', route: '/docs/compliant', script: 'torsion-snap', still: 'docs/img/compliant/torsion-snap-explorer.svg',
    part: 'end', attr: 'points', vectors: /^torsion/, start: { verdict: 'PASS', strain: '1.11 %' },
    // the twist from 8° to 10°: past the 9.3° limit
    slider: { name: /^Twist at the lever/, presses: 4, spoken: /degrees/, verdict: 'FAIL', tile: ['strain', '1.38 %'] },
    radio: { label: 'One bar', changes: 'force', check: (before, after) => Math.abs(parseFloat(after) - parseFloat(before) / 2) < 0.011 },
    contrast: ['.ts-tile b', '.ts-note', '.ts-tile span:not(.ts-k)', ['[data-part=label-force]', 'fill']],
    shapes: [{ bars: '1', twist: '30', lever: '30', width: '12', thickness: '0.6' }, { length: '4', width: '12', thickness: '4', twist: '30', lever: '3' },
      { material: 'copa-polymaker-wet', repeated: '', twist: '0' }, {}],
    // the note for each shape: the first two twist far enough for the trapeze effect to matter
    notes: [/trapeze effect/, /trapeze effect/, /^Saint-Venant/, /^Saint-Venant/] },
  { tag: 'cad-printed-boss', prefix: 'pb', route: '/docs/screw-bosses', script: 'printed-boss', still: 'docs/img/fasteners/screw-boss-explorer.svg',
    part: 'torque', attr: 'd', vectors: /^(screwBoss|nutFactor|thread|bossHoop|preload|torqueFor)/, start: { verdict: 'PASS', strip: '767 N' },
    // the torque from 0.30 to 0.40 N m: past half the stripping torque
    slider: { name: /^Tightening torque/, presses: 10, spoken: /newton metres/, verdict: 'FAIL', tile: ['verdict-note', 'over-tightened'] },
    radio: { label: 'Lying on its side', part: 'layers', check: (before, after) => before !== after },
    contrast: ['.pb-tile b', '.pb-note', '.pb-tile span:not(.pb-k)', ['[data-part=label-strip]', 'fill']],
    shapes: [{ size: '50', outside: '20', engagement: '25', torque: '3', material: 'petg-bambu-hf' }, { size: '20', outside: '2.4', engagement: '1', torque: '0.02' },
      { size: '35', outside: '4', engagement: '3', torque: '2.5', axis: 'lying', material: 'pa6-cf20-polymaker-wet' }, {}] },
  { tag: 'cad-hole-clearance', prefix: 'hc', route: '/docs/common-issues', script: 'hole-clearance', still: 'docs/img/fasteners/hole-clearance-explorer.svg',
    // The report can list both the hole and its seat. Check the taller touch targets in all three panel layouts (#975).
    touchWidths: [320, 375, 700],
    part: 'inside', attr: 'd', port: 'hole-clearance-model.js', call: 'checkHoles',
    cases: v => v.cases.map(c => ({ args: [c.state], expected: { message: c.message, sizes: c.findings.map(f => f.intrusion_mm3) } })), fixture: 'hole-clearance.json',
    pick: r => ({ message: r.message, sizes: r.findings.map(f => f.intrusion_mm3) }),
    start: { verdict: 'FAIL', inside: '11.95 mm³', message: 'Holes clear: 1 of 2 openings (1 hole, 1 cone: countersinks, chamfers, drill points) have material inside' },
    // the rib from 3 to 4 mm off the axis: less of it inside, still a fail
    slider: { name: /^Rib, from the hole/, presses: 4, spoken: /millimetres/, verdict: 'FAIL', tile: ['gap', '1.70 mm'] },
    radio: { label: 'After: hole cut last', changes: 'verdict', check: (before, after) => before === 'FAIL' && after === 'PASS' },
    contrast: ['.hc-tile b', '.hc-note', '.hc-tile span:not(.hc-k)', '.hc-row p+p', ['[data-part=label-offset]', 'fill']],
    shapes: [{ screw: 'M3', offset: '1.75', overlap: '1.5' }, { screw: 'M3', offset: '1.75', overlap: '2.5' }, { seat: 'counterbore', screw: 'M5', offset: '6', overlap: '2.5' }, { seat: 'counterbore', screw: 'M5', offset: '0', overlap: '2.5' },
      { screw: 'M3', offset: '4.5', overlap: '0.5' }, {}],
    notes: [/The hole holds 12\.75 mm³/, /The hole holds 16\.44 mm³/, /not empty: it holds 0\.15 mm³/, /The hole holds/, /not empty/, /The hole holds 13\./] },
];

const problems = [];
try {
  // Pages with a diagram, for the diagram widths and the walls below.
  const diagramPages = [];
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    const rel = path.relative(dir, path.join(e.parentPath, e.name));
    if (!e.isFile() || !rel.endsWith('.html') || rel.startsWith('kit')) continue;
    const sources = ((await readFile(path.join(dir, rel), 'utf8')).match(/class="language-mermaid"|<pre class="mermaid"|<figure class="cad-diagram"/g) || []).length;
    if (sources) diagramPages.push(['/' + rel.replace(/\.html$/, '').split(path.sep).join('/'), sources]);
  }
  // Each part opens its own pages and returns what it found. LANES of them run at once (inLanes, tests/site/navigation.mjs), and their
  // problems are listed in this order whatever finishes first.
  const parts = [
    // First, so every later part shows that a stalled navigation no longer ends the run (stallControlProblems, below).
    [STALL_CONTROL, navigationStallControl],
    ['README image motion', () => repositoryHeroProblems(browser, base)],
    ['long citation reflow', () => longCitationProblems(browser, base)],
    ['wide layouts', () => wideLayoutProblems(browser, base)],
    ['header', headerProblems],          // painted text can collide even when the flex boxes and page do not overflow
    ['install link', installLinkProblems],   // a link to an install block lands on its command (#804), below
    ['phone first screen', phoneFirstScreenProblems],   // the whole hero recording above a phone's fold (#804), below
    ['demo way back', demoWayBackProblems],  // the kit's demo pages carry the site's top bar (#804), below
    ['cantilever', cantileverProblems],  // the snap-arm explorer on /docs/compliant (#137), below
    ['fold', foldProblems],              // the page tree's fold on phones, with and without nav.js (#134)
    ['outline visibility', () => sameSectionOutlineProblems(browser, base)],
    ['tree edge', () => treeEdgeProblems(browser, base)],   // no half row above the tree's search; the rail from 1366 px (#807)
    ['reader scroll boundary', async () => [...await readerBoundaryProblems(browser, base),
      ...await readerOutlineClickProblems(browser, base), ...await readerOverflowProblems(browser, base)]],
    ['jump', jumpProblems],              // outline jumps: released by the reader's wheel, not by a stall
    ['fourbar', fourbarProblems],        // the four-bar animator on /docs/linkages (#159), below
    ['fanCurve', fanCurveProblems],      // the fan-curve explorer on /docs/fans (#160), below
    ...EXPLORERS.map(x => [x.tag, () => explorerProblems(x)]),   // torsion snap and screw boss (#161), below
    ['hole clearance 3D', () => holeClearanceProblems(browser, base)],   // its 3D view, and the page without WebGL (#104)
    ['drawnDiagram', drawnDiagramProblems],  // diagrams drawn by the build: no shift, no script (#132), below
    ['theme', themeProblems],            // light and dark themes, the system's and the button's (#305), below
    // One part, not two: both press copy buttons, and the routes read the clipboard back (one clipboard per browser).
    ['routes and copy buttons', async () => {
      const problems = [];
      for (const width of [360, 1366]) for (const route of ROUTES) {
        const context = await browser.newContext({ viewport: { width, height: 800 } });
        if (engine === chromium) await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
        const page = await context.newPage();
        const seen = [];
        // A missing file shows up as an HTTP response below; the console's "status of 404" line repeats it, and on pages
        // without an icon link (the kit's) it is the browser's own /favicon.ico probe, which no page requested.
        page.on('console', m => { if (m.type() === 'error' && !/status of 404/.test(m.text())) seen.push(`console: ${m.text()}`); });
        page.on('pageerror', e => seen.push(`page error: ${e.message}`));
        page.on('requestfailed', r => seen.push(`failed: ${r.url()}`));
        page.on('response', r => { if (r.status() >= 400 && route !== '/missing-page') seen.push(`HTTP ${r.status()}: ${r.url()}`); });
        page.on('request', r => { if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) seen.push(`third party: ${r.url()}`); });
        await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`)));
        // The home page's 3D model: its box around the poster when the page has loaded (its stylesheets with it: WebKit can
        // fire DOMContentLoaded before they arrive and lay out an unstyled box no reader sees). three.js and the model only
        // start after the load event, so this is still the poster.
        if (route === '/') await page.addInitScript(() => addEventListener('load', () => {
          window.__posterBoxes = [...document.querySelectorAll('cad-model')].map(el => { const r = el.getBoundingClientRect(); return [r.width, r.height]; });
        }, { once: true }));
        const res = await navigate(page, base + route, { waitUntil: 'networkidle' });
        if (route === '/missing-page') { if (res.status() !== 404) seen.push(`status ${res.status()}`); }
        else if (res.status() !== 200) seen.push(`status ${res.status()}`);
        if (route === '/README') await page.waitForFunction(() => {
          const map = document.querySelector('img[src="/docs/img/hero/repository-map.svg"]');
          return map?.complete && map.naturalWidth > 0;
        }, null, { timeout: 15000 }).catch(() => seen.push('repository learning map did not load'));
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (overflow > 0) seen.push(`scrolls sideways by ${overflow}px`);
        if (!route.startsWith('/kit/')) {
          const visible = await page.locator('.site-header nav a[href="/explore"]').isVisible();
          if (!visible) seen.push('no Explore link in the header');
          if (!await page.locator('.site-header nav a[href="/docs/agent-workflow"]').isVisible()) seen.push('no For agents link in the header (#804)');
        }
        if (route === '/') {
          const names = await page.evaluate(() => document.getAnimations().map(a => a.animationName).filter(n => n?.startsWith('snap-')));
          if (names.length < 4) seen.push(`hero animations running: ${names.join(', ') || 'none'}`);
          // Both real project views remain deferred while the reader is at the learning hero.
          const early = await page.evaluate(() => performance.getEntriesByType('resource').filter(r => /three\.module|\/web\/models\/.*\.(json|bin)/.test(r.name)).map(r => r.name));
          if (early.length) seen.push(`model payload fetched at hero before a project was approached: ${early.join(', ')}`);
          const models = page.locator('cad-model');
          if (await models.count() !== 2) seen.push('See it run needs both real project viewers');
          let ready = 'ready';
          for (let i = 0; i < await models.count(); i++) {
            await models.nth(i).evaluate(el => { document.documentElement.style.scrollBehavior = 'auto'; el.scrollIntoView({block:'center'}); });
            const state = await page.waitForFunction(n => ['ready', 'error'].includes(document.querySelectorAll('cad-model')[n]?.dataset.state), i, {timeout:20000})
              .then(() => models.nth(i).evaluate(el => el.dataset.state === 'ready' ? 'ready' : el.dataset.error)).catch(() => 'never left the poster');
            if (state !== 'ready') { ready = state; seen.push(`project viewer ${i}: ${state}`); }
            const box = await models.nth(i).evaluate((el,n) => { const r=el.getBoundingClientRect(); return {now:[r.width,r.height],first:window.__posterBoxes?.[n]}; }, i);
            if (!box.first || box.now.some((v,k) => Math.abs(v-box.first[k])>.5)) seen.push(`project viewer ${i} resized when its poster became 3D`);
          }
          // The shift at every width, each with what moved, so a CI log says what it was and where any shift comes from.
          const { shift, moved, measured = true } = await page.evaluate(() => new Promise(done => {
            if (!PerformanceObserver.supportedEntryTypes?.includes('layout-shift')) return done({ shift: 0, moved: [], measured: false });
            let sum = 0; const moved = [];
            const name = n => !n ? '?' : n.nodeType !== 1 ? `${n.parentElement?.localName || '?'} text` : n.localName + (n.id ? '#' + n.id : '') + (n.classList[0] ? '.' + n.classList[0] : '');
            const rect = r => [r.x, r.y, r.width, r.height].map(Math.round).join(',');
            new PerformanceObserver(list => {
              for (const e of list.getEntries()) if (!e.hadRecentInput) {
                sum += e.value;
                moved.push(`${e.value.toFixed(3)} at ${Math.round(e.startTime)} ms: ${e.sources.map(x => `${name(x.node)} ${rect(x.previousRect)} -> ${rect(x.currentRect)}`).join('; ')}`);
              }
            }).observe({ type: 'layout-shift', buffered: true });
            setTimeout(() => done({ shift: sum, moved }), 200);
          }));
          if (shift > 0.05) seen.push(`layout shifts on the home page: ${shift.toFixed(3)} (${moved.join(' | ')})`);
          else if (measured) console.log(`  ${width}px /: layout shift ${shift.toFixed(3)}${moved.length ? `, under the 0.05 limit: ${moved.join(' | ')}` : ''}`);
          // Scrolled away, it draws nothing, even when the tab is hidden and shown again (#182 review).
          if (ready === 'ready') {
            await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo(0, 0); });
            await page.waitForTimeout(400);
            const before = await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); return [...document.querySelectorAll('cad-model')].map(el => el.frames); });
            await page.waitForTimeout(800);
            const drawn = await page.evaluate(ns => [...document.querySelectorAll('cad-model')].map((el,i) => el.frames-ns[i]), before);
            if (drawn.some(n => n > 1)) seen.push(`project viewers drew ${drawn.join(', ')} frames off screen after the tab came back`);
          }
        }
        if (route === '/catalog' && width === 1366) {
          await page.fill('[data-gallery-search]', 'zzzz-nothing-matches');
          if (!/No results match/.test(await page.textContent('[data-gallery-status]'))) seen.push('empty filter result is not announced');
          await page.fill('[data-gallery-search]', 'mit');
          const hits = await page.$$eval('[data-item]', cs => cs.filter(c=>c.checkVisibility()).map(c=>c.textContent.toLowerCase()+' '+c.getAttribute('data-search-extra')));
          if (!hits.length || hits.some(t => !/(^|[^\p{L}\p{N}])mit/u.test(t))) seen.push('"mit" matches inside other words');
        }
        if (route === REFS) await refsProblems(page, width, seen);
        if (route === '/' && width === 1366) {   // the OS tabs switch the checked guide link, with no script (#322)
          const shown = () => page.$$eval('.os-panel', ps => ps.filter(p => getComputedStyle(p).visibility === 'visible').map(p => p.querySelector('a').getAttribute('href')));
          if ((await shown()).join() !== '/docs/agent-workflow#install-unix') seen.push(`the install card opens on ${await shown()}, not macOS / Linux`);
          await page.click('label.os-tab[for="os-win"]');
          if ((await shown()).join() !== '/docs/agent-workflow#install-windows') seen.push('the Windows tab does not link to the checked PowerShell instructions');
          await page.click('label.os-tab[for="os-unix"]');
        }
        if ((route === '/' || route === '/docs/toolkit') && width === 360) {   // copy buttons: one click, exact text
          const block = page.locator(route === '/' ? 'cad-copy.agent-copy' : '.prose cad-copy').first();
          const button = block.locator('.cad-copy-btn');
          if (!(await button.isVisible())) seen.push('no visible copy button');
          else {
            const box = await button.boundingBox();
            if (box.height < 24 || box.width < 44) seen.push(`copy button too small to tap (${box.width}x${box.height})`);
            await page.evaluate(() => { window.__copied = null; document.addEventListener('cad-copy', e => { window.__copied = e.detail; }); });
            await button.click();
            const detail = await page.waitForFunction(() => window.__copied, null, { timeout: 3000 }).then(h => h.jsonValue()).catch(() => null);
            const expected = await block.evaluate(el => el.querySelector('pre').textContent.replace(/\n$/, ''));
            if (!detail) seen.push('copy button did nothing');
            else {
              if (detail.text !== expected) seen.push('copy button copied different text than the block shows');
              if (detail.text.includes('Copy')) seen.push('copied text includes the button label');
              const state = await button.getAttribute('data-state');
              if (!(detail.ok ? state === 'copied' : state === 'manual')) seen.push(`copy button state ${state} after ok=${detail.ok}`);
              if (engine === chromium && !detail.ok) seen.push('clipboard write failed in Chromium');
              if (detail.ok && engine === chromium && (await page.evaluate(() => navigator.clipboard.readText())) !== expected) seen.push('clipboard holds other text');
            }
            // A label is text, never markup (other projects may put user text in it).
            const label = await page.evaluate(() => {
              const el = document.createElement('cad-copy');
              el.setAttribute('label', '<img src=x onerror="window.__xss=1">Copy');
              el.innerHTML = '<pre>x</pre>';
              document.body.append(el);
              const btn = el.querySelector('.cad-copy-btn');
              const r = { text: btn.textContent, img: !!btn.querySelector('img') };
              el.remove();
              return r;
            });
            if (label.img || !label.text.includes('<img')) seen.push('copy label is parsed as HTML');
          }
        }
        if (route === '/docs/toolkit') {                    // page tree: a column on wide screens, a toggle on phones
          await settled(page);                         // the component and its styles must exist before reader input
          const nav = page.locator('cad-nav');
          // Nothing jumps while the page loads: the tree is styled and folded from the first paint (kit/documents/nav.css).
          // Settles in every engine: no shift at all is the goal, not a hang, and WebKit has no layout-shift entries.
          const shift = await page.evaluate(() => new Promise(done => {
            if (!PerformanceObserver.supportedEntryTypes?.includes('layout-shift')) return done(0);
            let sum = 0;
            new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) sum += e.value; })
              .observe({ type: 'layout-shift', buffered: true });
            setTimeout(() => done(sum), 200);
          }));
          if (shift > 0.05) seen.push(`layout shifts while loading: ${shift.toFixed(3)}`);
          if (width >= 1100) {
            // Exercise the tree's own outline at the last width before it moves to the right column.
            await page.setViewportSize({ width: 1365, height: 800 });
            const outlineEvidence = await mkdtemp(path.join(tmpdir(), 'cad-agent-outline-'));
            // Bounded diagnostics only; mark/scroll readiness and assertions remain unchanged.
            await page.evaluate(() => {
              const trace=[];window.__outlineTrace=trace;
              const save=event=>{trace.push({event,t:performance.now(),y:scrollY,hash:location.hash,current:[...document.querySelectorAll('cad-nav .cad-nav-outline a[aria-current=location]')].map(a=>a.hash)});if(trace.length>256)trace.shift();};
              for(const name of ['scroll','scrollend','hashchange','wheel','keydown'])addEventListener(name,()=>save(name),{passive:true});
              const nav=document.querySelector('cad-nav');
              nav.addEventListener('click',event=>{if(event.target.closest('.cad-nav-outline a'))save('outline-click');});
              new MutationObserver(ms=>{if(ms.some(m=>m.attributeName==='aria-current'))save('mark');}).observe(nav,{subtree:true,attributes:true,attributeFilter:['aria-current']});
            });
            const firstScroll = await scrollOutline(page, await page.evaluate(() => document.body.scrollHeight / 2));
            if (!firstScroll.ready) seen.push(`outline ${firstScroll.stage} was not delivered within 2000 ms`);
            const box = await nav.locator('.cad-nav-panel').boundingBox();
            if (!box || box.y < 0 || box.y > 200) seen.push(`page tree is not in view after scrolling (y=${box?.y})`);
            if (!(await nav.locator('.cad-nav-outline a[aria-current=location]').count())) seen.push('outline does not mark the section being read');
            // The marked entry stays in view inside the panel (the outline sits under the tree, below the panel's fold), even
            // when the reader had scrolled the panel back to its top.
            await nav.locator('.cad-nav-panel').evaluate(p => { p.scrollTop = 0; });
            const lastScroll = await scrollOutline(page, await page.evaluate(() => document.body.scrollHeight * 0.85));
            if (!lastScroll.ready) seen.push(`outline ${lastScroll.stage} was not delivered within 2000 ms`);
            const marked = await nav.locator('.cad-nav-panel').evaluate(outlineEntryState);
            await writeFile(path.join(outlineEvidence, 'state.json'), JSON.stringify({ firstScroll, lastScroll, marked }, null, 2) + '\n');
            if (!marked.inView) {
              seen.push('the marked outline entry is out of the panel\'s view');
              await page.screenshot({ path: path.join(outlineEvidence, 'after-measurement.png') });
            }
            // The last sections can never reach the reading line; following their links, with the site's smooth scrolling,
            // must still mark them once the scroll settles. Scrolling on releases the mark to the reading line.
            await page.evaluate(() => { document.documentElement.style.scrollBehavior = ''; scrollTo({ top: 0, behavior: 'instant' }); });
            const links = nav.locator('.cad-nav-outline a');
            // Until the page has not moved for 15 frames (a smooth scroll down a long page takes seconds).
            const settle = () => page.evaluate(() => new Promise(done => {
              let last = -1, still = 0;
              const tick = () => { if (scrollY === last) { if (++still > 15) return done(); } else { still = 0; last = scrollY; } requestAnimationFrame(tick); };
              tick(); setTimeout(done, 10000);
            }));
            for (const link of [links.nth((await links.count()) - 2), links.last()]) {
              await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
              await link.click();
              await settle();
              if ((await link.getAttribute('aria-current')) !== 'location') {
                seen.push(`following "${await link.textContent()}" (smooth scroll) does not mark it`);
                const diagnostic=await link.evaluate(a=>{
                  const id=decodeURIComponent(a.hash.slice(1)),target=document.getElementById(id),root=document.scrollingElement;
                  if(!target)return {viewport:{width:innerWidth,height:innerHeight},hash:location.hash,scrollY,targetMissing:id,trace:window.__outlineTrace};
                  const rect=el=>{const r=el?.getBoundingClientRect();return r?{top:r.top,bottom:r.bottom,height:r.height}:null;};
                  const px=(value,of)=>value.endsWith('%')?parseFloat(value)*of/100:parseFloat(value)||0;
                  const pad=px(getComputedStyle(root).scrollPaddingTop,root.clientHeight)+px(getComputedStyle(target).scrollMarginTop,0);
                  const expected=Math.max(0,Math.min(root.scrollHeight-innerHeight,scrollY+target.getBoundingClientRect().top-pad));
                  return {viewport:{width:innerWidth,height:innerHeight},hash:location.hash,scrollY,maxScroll:root.scrollHeight-innerHeight,target:{id,rect:rect(target)},current:[...document.querySelectorAll('cad-nav .cad-nav-outline a[aria-current=location]')].map(el=>({href:el.hash,text:el.textContent})),nearby:[...document.querySelectorAll('.prose h2[id],.prose h3[id]')].filter(el=>Math.abs(el.getBoundingClientRect().top-target.getBoundingClientRect().top)<400).map(el=>({id:el.id,rect:rect(el)})),smooth:{css:getComputedStyle(root).scrollBehavior,expectedY:expected,delta:scrollY-expected,lastScrollAgeMs:performance.now()-(window.__outlineTrace.filter(x=>x.event==='scroll').at(-1)?.t||0)},trace:window.__outlineTrace};
                });
                await writeFile(path.join(outlineEvidence,'smooth-'+decodeURIComponent((await link.getAttribute('href')).slice(1)).replace(/[^a-z0-9_-]/gi,'-')+'.json'),JSON.stringify(diagnostic,null,2));
                console.log('outline smooth-scroll failure evidence '+JSON.stringify(diagnostic));
              }
            }
            // A jump marks its heading until the reader scrolls on: jump to a middle heading, then scroll back until it sits
            // near the bottom of the window (still on screen, below the reading line). The section above is now being read.
            const middle = links.nth(Math.floor((await links.count()) / 2));
            await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; });   // an instant jump
            await middle.click();
            await settle();
            const id = decodeURIComponent((await middle.getAttribute('href')).slice(1));
            const back = await page.evaluate(i => innerHeight - 60 - document.getElementById(i).getBoundingClientRect().top, id);
            await page.mouse.move(700, 400);
            await page.mouse.wheel(0, -back);
            await settle();
            if ((await middle.getAttribute('aria-current')) === 'location') seen.push(`"${await middle.textContent()}" stays marked after the reader scrolls back`);
            await page.setViewportSize({ width, height: 800 });
            if (!(await nav.locator('.cad-nav-filter').isVisible())) seen.push('the filter is out of view');
            const filter = nav.locator('.cad-nav-filter');
            const beforeOpen=await nav.locator('details.cad-nav-group[open]').count();
            await filter.fill('zzzz-no-such-page');
            if (!/No (?:topics or )?pages match/.test(await nav.locator('.cad-nav-empty').textContent())) seen.push('filter with no match says nothing');
            await filter.press('Escape');
            const open = await nav.locator('details.cad-nav-group[open]').count();
            if (open !== beforeOpen) seen.push(`clearing the filter leaves ${open} groups open (was ${beforeOpen})`);
          } else {
            const toggle = nav.locator('.cad-nav-toggle');
            if (!(await toggle.isVisible())) seen.push('no Contents toggle on a narrow screen');
            else if (await nav.locator('.cad-nav-panel').isVisible()) seen.push('page tree is open before the toggle is pressed');
            else { await toggle.click(); if (!(await nav.locator('a[aria-current=page]').isVisible())) seen.push('toggle does not open the page tree'); }
          }
          // Keyboard users skip the header and the tree in one key press: after it, the next Tab is inside the article.
          await navigate(page, base + route);
          await settled(page);
          await page.keyboard.press('Tab');
          if ((await page.evaluate(() => document.activeElement?.className)) !== 'skip-link') seen.push('the first Tab stop is not "Skip to content"');
          await page.keyboard.press('Enter');
          await page.keyboard.press('Tab');
          if (!(await page.evaluate(() => !!document.activeElement?.closest('#main\\:content')))) seen.push('after "Skip to content", Tab does not land in the article');
          // A label is text, never markup (other projects may put user text in it).
          const injected = await page.evaluate(() => {
            const el = document.createElement('cad-nav');
            el.setAttribute('label', '<img src=x onerror="window.__xss=1">Pages');
            el.innerHTML = '<details class="cad-nav-group"><summary>x</summary><ul><li><a href="/">x</a></li></ul></details>';
            document.body.append(el);
            const r = !!el.querySelector('.cad-nav-toggle img');
            el.remove();
            return r;
          });
          if (injected) seen.push('nav label is parsed as HTML');
          // A bare tree (plain <details>, no kit classes) filters too, and says nothing when a page matches.
          const bare = await page.evaluate(() => {
            const el = document.createElement('cad-nav');
            el.innerHTML = '<details open><summary>G</summary><ul><li><a href="/a">Alpha page</a></li><li><a href="/b">Beta page</a></li></ul></details>';
            document.body.append(el);
            const input = el.querySelector('.cad-nav-filter');
            input.value = 'alpha'; input.dispatchEvent(new Event('input'));
            const r = { hidden: [...el.querySelectorAll('li')].filter(li => li.hidden).length, empty: el.querySelector('.cad-nav-empty').textContent };
            el.remove();
            return r;
          });
          if (bare.hidden !== 1 || bare.empty) seen.push(`a bare tree does not filter: ${JSON.stringify(bare)}`);
          // A flat tree (no groups): the script opens the current page's group, never the fold itself, so on a phone it
          // stays closed (#209 review).
          const flat = await page.evaluate(() => {
            const el = document.createElement('cad-nav');
            el.innerHTML = '<ul><li><a href="/a">Alpha</a></li><li><a href="/b" aria-current="page">Beta</a></li></ul>';
            document.body.append(el);
            const open = el.querySelector(':scope > details.cad-nav-fold')?.open;
            el.remove();
            return open;
          });
          if (flat === undefined) seen.push('a flat tree gets no fold');
          else if (flat !== width >= 1100) seen.push(`a flat tree's fold is ${flat ? 'open' : 'closed'} at ${width}px`);
        }
        if (route === '/docs/compliant') {
          const href = await page.locator('.feedback a.button').getAttribute('href').catch(() => null);
          const u = href && new URL(href);
          if (!u || u.hostname !== 'github.com' || u.searchParams.get('template') !== 'feedback.yml' || !u.searchParams.get('page')?.endsWith('/docs/compliant'))
            seen.push(`feedback link does not open the prefilled form: ${href}`);
        }
        if (route === '/') {
          for (const [selector, label] of [
            ['.site-header .pill-link', 'GitHub'], ['.hero-actions .button.quiet', 'GitHub'],
            ['.hero-run-title > a', "Gyropup's turret playground"],
          ]) {
            const link = page.locator(selector);
            const arrow = link.locator('svg.external-link-arrow[aria-hidden="true"][focusable="false"]');
            if (await link.and(page.getByRole('link', { name: label, exact: true })).count() !== 1 ||
                await arrow.count() !== 1 || !await arrow.isVisible()) {
              seen.push(`missing external-link arrow or incorrect link name: ${selector}`);
            } else if (selector === '.site-header .pill-link' && !await paintsNortheastArrow(page, arrow)) {
              seen.push('the shared external-link marker does not paint a northeast arrow');
            }
          }
        }
        for (const s of seen) problems.push(`${width}px ${route}: ${s}`);
        await context.close();
      }
      // No text under a copy button (#126): every page with code, at mouse and touch widths around the kit's breakpoints,
      // idle and right after a copy on the page with the most code (the "Copied" label is wider than "Copy").
      const codePages = [];
      for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
        const rel = path.relative(dir, path.join(e.parentPath, e.name));
        if (!e.isFile() || !rel.endsWith('.html') || rel.startsWith('kit')) continue;
        const pres = ((await readFile(path.join(dir, rel), 'utf8')).match(/<pre\b/g) || []).length;
        if (pres) codePages.push(['/' + rel.replace(/\.html$/, '').split(path.sep).join('/'), pres]);
      }
      const busiest = codePages.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([r]) => r).reverse();
      const covered = () => {
        const out = [];
        for (const el of document.querySelectorAll('cad-copy')) {
          const btn = el.querySelector(':scope > .cad-copy-btn'), pre = el.querySelector(':scope > pre');
          if (!btn || !pre || !btn.offsetWidth) continue;
          const b = btn.getBoundingClientRect(), p = pre.getBoundingClientRect();
          const view = [p.left + pre.clientLeft, p.top + pre.clientTop, p.left + pre.clientLeft + pre.clientWidth, p.top + pre.clientTop + pre.clientHeight];
          const walk = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
          for (let n; (n = walk.nextNode());) {
            const range = document.createRange();
            range.selectNodeContents(n);
            const hit = [...range.getClientRects()].find(q => {
              const l = Math.max(q.left, view[0]), t = Math.max(q.top, view[1]), r = Math.min(q.right, view[2]), btm = Math.min(q.bottom, view[3]);
              return r - l >= 1 && btm - t >= 1 && r > b.left + 1 && l < b.right - 1 && btm > b.top + 1 && t < b.bottom - 1;
            });
            if (hit && n.textContent.trim()) { out.push(`"${n.textContent.trim().split('\n')[0].slice(0, 40)}" under the ${b.width.toFixed(0)}px button`); break; }
          }
        }
        return out;
      };
      await runtimeErrorControl();
      problems.push(...await fontReadyProblems(covered));
      for (const [width, touch] of [[360, true], [520, true], [768, true], [600, false], [800, false], [1366, false]]) {
        const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: touch });   // touch: pointer: coarse
        if (engine === chromium) await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
        const page = await context.newPage();
        const where = `${width}px ${touch ? 'touch' : 'mouse'}`;
        const runtimeErrors = [];
        let phase = 'navigation';
        const collectRuntime = await watchRuntimeErrors(page, runtimeErrors, () => phase);
        for (const route of busiest) {
          phase = `navigate ${route}`;
          await navigate(page, base + route, { waitUntil: 'load' });
          await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
          for (const c of await page.evaluate(covered)) problems.push(`${where} ${route}: ${c}`);
          await collectRuntime(`navigate ${route}`); // save this document's ErrorEvents before the next navigation
        }
        phase = 'copy button';
        await page.locator('cad-copy > .cad-copy-btn').first().click();
        await page.waitForFunction(() => document.querySelector('cad-copy > .cad-copy-btn')?.dataset.state !== 'idle');
        for (const c of await page.evaluate(covered)) problems.push(`${where} ${busiest.at(-1)} after copying: ${c}`);
        if (width === 768 || width === 1366) {
          // Planted blocks (review of #130), so the site's content does not decide whether this can fail. A probe block
          // learns where the text area ends and how wide a character is; then 41 copies of one line, each in a column
          // 1.5 px wider than the last, sweep the line's end 60 px across the button's edge, so no band of a few pixels
          // (a label a little wider than the room) is missed. All wrapped by enhance(); then every button pressed (the
          // wider labels); then a stylesheet that arrives late and makes the button bigger.
          phase = 'planted copy boundaries';
          // A rooted page promise does not root Playwright's separate serialization promise.
          // Start the probe once, then read plain terminal state without awaiting a promise through CDP.
          await page.evaluate(() => {
            const probe = window.__cadCopyBoundaryProbe = { status: 'running' };
            probe.task = (async () => {
              const { enhance } = await import('/kit/documents/copy.js');
              const frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
              const box = document.createElement('div');
              box.id = 'planted';
              document.querySelector('article, main, body').append(box);
              const probe = Object.assign(document.createElement('div'), { style: 'width:520px' });
              probe.append(Object.assign(document.createElement('pre'), { textContent: 'x'.repeat(10) }));
              box.append(probe);
              enhance(probe);
              await frames();
              const pre = probe.querySelector('pre'), cs = getComputedStyle(pre), range = document.createRange();
              range.selectNodeContents(pre.firstChild);
              const char = range.getBoundingClientRect().width / 10;
              const text = pre.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
              const line = 'x'.repeat(Math.floor(text / char));
              box.replaceChildren();
              for (let i = 0; i <= 40; i++) {
                const col = Object.assign(document.createElement('div'), { style: `width:${490 + i * 1.5}px` });
                col.append(Object.assign(document.createElement('pre'), { textContent: line }));
                box.append(col);
              }
              enhance(box);
              return 'copy-boundary-complete';
            })();
            probe.task.then(value => { probe.value = value; probe.status = 'complete'; },
              error => { probe.error = String(error?.stack || error); probe.status = 'failed'; });
          });
          const probeErrors = [];
          try {
            const deadline = performance.now() + 10000;
            for (;;) {
              const state = await page.evaluate(() => {
                const probe = window.__cadCopyBoundaryProbe;
                if (!probe) throw new Error('copy-boundary probe lost its root');
                return { status: probe.status, value: probe.value, error: probe.error };
              });
              assert(performance.now() < deadline, 'copy-boundary probe did not complete within 10000 ms');
              if (state.status === 'failed') throw new Error('copy-boundary probe failed: ' + state.error);
              if (state.status === 'complete') { assert.equal(state.value, 'copy-boundary-complete'); break; }
              assert.equal(state.status, 'running', 'unknown copy-boundary probe state');
              await new Promise(resolve => setTimeout(resolve, 25));
            }
          } catch (error) { probeErrors.push(error); }
          try {
            await page.evaluate(() => { delete window.__cadCopyBoundaryProbe; });
          } catch (error) { probeErrors.push(error); }
          if (probeErrors.length) throw new AggregateError(probeErrors,
            'copy-boundary probe or cleanup failed: ' + probeErrors.map(error => String(error)).join('; '));
          const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
          await settle();
          for (const c of await page.evaluate(covered)) problems.push(`${where} planted, idle: ${c}`);
          phase = 'planted copied labels';
          await page.evaluate(() => { for (const b of document.querySelectorAll('#planted .cad-copy-btn')) b.click(); });
          await page.waitForFunction(() => [...document.querySelectorAll('#planted .cad-copy-btn')].every(b => b.dataset.state !== 'idle'));
          await settle();
          for (const c of await page.evaluate(covered)) problems.push(`${where} planted, after copying: ${c}`);
          phase = 'late button stylesheet';
          await page.addStyleTag({ content: 'cad-copy>.cad-copy-btn{font-size:15px;padding:.3em 1.2em}' });
          await settle();
          for (const c of await page.evaluate(covered)) problems.push(`${where} planted, late stylesheet: ${c}`);
        }
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        await collectRuntime('copy, planted boundaries and late stylesheet');
        if (runtimeErrors.length) {
          const evidence = await mkdtemp(path.join(tmpdir(), 'cad-agent-copy-layout-'));
          const subsequentState = await page.evaluate(() => ({ width: innerWidth, height: innerHeight,
            buttons: document.querySelectorAll('cad-copy > .cad-copy-btn').length,
            planted: document.querySelectorAll('#planted cad-copy').length }));
          await writeFile(path.join(evidence, 'runtime.json'), JSON.stringify({ errors: runtimeErrors, subsequentState }, null, 2) + '\n');
          await page.screenshot({ path: path.join(evidence, 'runtime.png') });
          for (const error of runtimeErrors) problems.push(`${where} copy layout, ${error.phase}: ${error.message} (state and subsequent paint: ${evidence})`);
        }
        await context.close();
      }
      return problems;
    }],
    ['homepage model lifecycle', () => homepageModelProblems(browser, base)],
    ['homepage viewer scroll gate', () => homepageViewerGateProblems(browser, base)],
    ['hero recording swap', () => heroRecordingProblems(browser, base)],
    ['replay card swap', () => replayCardProblems(browser, base)],
    ['learning image motion', () => learningPictureProblems(browser, base)],
    ['late model allocation rollback', () => homepageLateDrawProblems(browser, base)],
    ['computed image reduced motion', () => resultImageMotionProblems(browser, base)],
    ['reduced motion', async () => {
      const problems = [];
      const reduced = await browser.newPage({ reducedMotion: 'reduce' });
      await navigate(reduced, base + '/');
      await settled(reduced);
      const still = await reduced.evaluate(() => document.getAnimations().filter(a => a.animationName?.startsWith('snap-')).length);
      if (still) problems.push(`reduced motion: ${still} hero animations still running`);
      // The model stands still (no turntable, so no Pause button) until the reader drags it.
      for (const model of await reduced.locator('cad-model').all()) {
        await model.evaluate(el => { document.documentElement.style.scrollBehavior='auto'; el.scrollIntoView({block:'center'}); });
        await reduced.waitForFunction(src => document.querySelector(`cad-model[src="${src}"]`)?.dataset.state === 'ready', await model.getAttribute('src'), {timeout:20000})
          .catch(() => problems.push('reduced motion: a project viewer did not load'));
      }
      const turning = await reduced.evaluate(() => [...document.querySelectorAll('cad-model .cad-model-ui button')].filter(b => !b.hidden && b.textContent === 'Pause turning').length);
      if (turning) problems.push('reduced motion: the 3D model turns by itself');
      await reduced.close();
      problems.push(...await reducedHeroProblems(browser, base));
      return problems;
    }],
    ['diagram widths', async () => {
      const problems = [];
      // Every diagram fits at the narrowest desktop width. The five concise hierarchy overviews also fit a phone:
      // document overflow alone misses a clipped branch inside the diagram's own horizontal scroller.
      const OVERVIEWS = new Set(['/docs/mechanical/README', '/docs/practice/README', '/docs/examples/README',
        '/research/agent-workflow/README', '/research/manufacturing/README']);
      const DETAILS = new Set(diagramPages.map(([route]) => route).filter(route => route.startsWith('/repo/folders/')));
      const PHONE_PAGES = new Set([...OVERVIEWS, ...DETAILS]);
      let phoneControlsDone = false;
      for (const route of OVERVIEWS) if (!diagramPages.some(([r]) => r === route))
        problems.push(`${route}: the overview diagram is not published`);
      // Pages whose diagrams are being redrawn in an open PR. One that fits again fails the test, so it leaves this list.
      const KNOWN_WIDE = new Map();
      // Headless Chrome hides scrollbars; a desktop browser with classic ones has up to 17px less, so keep that much spare.
      for (const width of [1100, 360]) {
      const SCROLLBAR = width === 1100 ? 17 : 0;
      // In both themes: each block is drawn twice (#305), and the page shows the drawing for its theme.
      for (const colorScheme of ['light', 'dark']) {
      const wide = await browser.newPage({ viewport: { width, height: 900 }, colorScheme });
      for (const [route, sources] of diagramPages.sort()) {
        if (width === 360 && !PHONE_PAGES.has(route)) continue;
        await navigate(wide, base + route);
        await settled(wide);
        await wide.waitForFunction(n => document.querySelectorAll('.cad-diagram').length >= n &&
          [...document.querySelectorAll('.cad-diagram')].every(f => f.dataset.state === 'ready' || f.dataset.state === 'error'),
          sources, { timeout: 20000 }).catch(() => problems.push(`${width}px ${route}: diagrams did not finish rendering`));
        const drawn = await wide.$$eval('.cad-diagram', fs => fs.filter(f => f.dataset.state === 'ready' && f.querySelector('svg')).length);
        if (drawn !== sources) problems.push(`${width}px ${route}: ${drawn} of ${sources} diagrams rendered`);
        // The drawing's own width against the room inside its view (scrollWidth is never below clientWidth, so it cannot
        // show how much spare there is).
        // A view without a drawing failed to render; the count above reports it.
        // Detailed maps retain natural-size labels on phones and expose every branch through the shared scroller.
        // Concise overview pages still fit outright; every page still obeys the unchanged desktop fit limit.
        if (width === 360 && DETAILS.has(route)) {
          problems.push(...await folderMapPhoneProblems(wide, `${width}px ${colorScheme} ${route}`));
          if (!phoneControlsDone) {
            problems.push(...await folderMapPhoneControls(wide));
            phoneControlsDone = true;
          }
          continue;
        }
        const over = (await wide.$$eval('.cad-diagram .cad-diagram-view', views => views.filter(v => v.querySelector('svg') && v.getClientRects().length).map(v => {
          const cs = getComputedStyle(v), room = v.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
          return { w: Math.ceil(v.querySelector('svg').getBoundingClientRect().width), room };
        }))).filter(d => d.w > d.room - SCROLLBAR + 1);
        if (KNOWN_WIDE.has(route)) { if (!over.length) problems.push(`${route} now fits: remove it from KNOWN_WIDE`); continue; }
        for (const d of over) problems.push(`${width}px ${colorScheme} ${route}: a diagram is ${d.w}px wide; the column has ${d.room}px, less ${SCROLLBAR}px for a scrollbar (top-down, at most three boxes per row)`);
      }
      await wide.close();
      }
      }
      return problems;
    }],
    ['walls', async () => {
      const problems = [];
      // Walls of text (#179): on every page at 1366 x 800, the longest stretch of content with no picture, diagram, demo
      // or render stays under WALL_LIMIT (1.5 screens). WALLS is the backlog, each page with the issue that breaks it up;
      // it only shrinks: a page not on it must pass, and one on it that measures under WALL_CLEARED must leave it.
      const WALLS = new Map([
        // #146 adds the snap-arm explorer.
        ['/docs/compliant', 146],
        // #179 slice 3 and #122: real outputs for the rest.
        ...['/CONTRIBUTING', '/THIRD_PARTY_NOTICES', '/docs/agent-workflow', '/docs/design-process-plan',
          '/docs/pcb', '/docs/review-packet', '/docs/vision', '/docs/volume-precision',
          '/lessons/electronics/pcb-evidence-and-review', '/lessons/mechanical/design-rules',
          '/lessons/mechanical/enclosure-features', '/lessons/process/agent-process', '/lessons/process/verify-from-source',
          '/lessons/review/verification-and-evidence', '/lessons/simulation/simulation-and-material',
          '/lessons/wiring/cables-connectors-and-routing', '/research/agent-toolkits-2026-10',
          '/research/fea-and-process-tools', '/research/landscape', '/skills/cad-pr-review/SKILL',
          '/skills/cad-work-tracking/SKILL', '/skills/design-process/SKILL', '/skills/mcmaster-parts/SKILL'].map(r => [r, 179]),
      ]);
      // The list only shrinks: its length is pinned here, so a page can join it only with a visible edit to this number,
      // and each page that leaves it brings the number down with it.
      const WALLS_LEFT = 24;
      if (WALLS.size !== WALLS_LEFT) problems.push(`walls: WALLS has ${WALLS.size} pages and WALLS_LEFT says ${WALLS_LEFT}: ${WALLS.size < WALLS_LEFT ? `lower WALLS_LEFT to ${WALLS.size}` : 'the backlog only shrinks; fix the page instead'}`);
      const sitePages = [];
      for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
        const rel = path.relative(dir, path.join(e.parentPath, e.name));
        if (e.isFile() && rel.endsWith('.html') && !rel.startsWith('kit') && rel !== '404.html')
          sitePages.push('/' + rel.replace(/(^|\/)index\.html$|\.html$/, '').split(path.sep).join('/'));
      }
      for (const route of WALLS.keys()) if (!sitePages.includes(route)) problems.push(`walls: ${route} is not a page; remove it from WALLS`);
      const reader = await browser.newPage({ viewport: VIEWPORT });
      // Layout shifts while each page loads, for the pages with a diagram (#132): Chrome reports them, WebKit does not.
      await reader.addInitScript(() => {
        window.__shift = 0;
        if (PerformanceObserver.supportedEntryTypes?.includes('layout-shift'))
          new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shift += e.value; })
            .observe({ type: 'layout-shift', buffered: true });
      });
      const withDiagrams = new Set(diagramPages.map(([r]) => r));
      await navigate(reader, base + '/docs/compliant', { waitUntil: 'load' });
      // The measure itself, on planted articles of known geometry, so a broken measure cannot pass every page.
      for (const [name, { got, want }] of Object.entries(await reader.evaluate(plantedScript())))
        if (Math.abs(got - want) > 1) problems.push(`walls: the planted "${name}" article measures ${got}px, not ${want}px`);
      for (const route of sitePages.sort()) {
        await navigate(reader, base + route, { waitUntil: 'load' });
        await reader.waitForFunction(() => !document.querySelector('pre.mermaid, code.language-mermaid') &&
          [...document.querySelectorAll('.cad-diagram')].every(f => f.dataset.state === 'ready' || f.dataset.state === 'error'), null, { timeout: 20000 })
          .catch(() => problems.push(`walls ${route}: diagrams did not finish rendering`));
        await reader.evaluate(() => document.fonts.ready);
        if (withDiagrams.has(route)) {
          const shift = await reader.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(window.__shift)))));
          if (shift > DIAGRAM_SHIFT) problems.push(`1366px ${route}: the page moved by ${shift.toFixed(3)} while it loaded (limit ${DIAGRAM_SHIFT}; diagrams are drawn by the build)`);
        }
        const wall = await reader.evaluate(longestStretch, VISUAL);
        const where = `${wall.worst}px with nothing to look at, ${wall.from}-${wall.to}px into the page, after "${wall.after}"`;
        if (WALLS.has(route)) { if (wall.worst < WALL_CLEARED) problems.push(`walls ${route}: ${where}, well under ${WALL_LIMIT}px: remove it from WALLS (#${WALLS.get(route)})`); }
        else if (wall.worst > WALL_LIMIT) problems.push(`walls ${route}: ${where}; the limit is ${WALL_LIMIT}px. Add a real output, diagram or demo there, or fold the long reference parts into <details>`);
      }
      await reader.close();
      return problems;
    }],
    ['wide screens', async () => {
      const problems = [];
      // Very wide screens: the outline moves to its own column on the right and keeps marking the section being read.
      const wider = await browser.newPage({ viewport: { width: 1600, height: 900 } });
      await navigate(wider, base + '/docs/toolkit');
      await settled(wider);
      await wider.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo(0, document.body.scrollHeight / 2); });
      await wider.waitForTimeout(300);
      if (!(await wider.locator('.doc-rail').isVisible())) problems.push('1600px: no "On this page" column');
      else if (!(await wider.locator('.doc-rail a[aria-current=location]').count())) problems.push('1600px: the right-hand outline does not mark the section');
      if (await wider.locator('cad-nav .cad-nav-outline').isVisible()) problems.push('1600px: the outline shows twice');
      await wider.close();
      // A big screen, where several last sections cannot reach the reading line: each outline link followed with the
      // site's smooth scrolling marks its own section once the scroll settles (#123 review: 21 of 59 were wrong).
      const big = await browser.newPage({ viewport: { width: 2560, height: 1440 } });
      await navigate(big, base + '/docs/explore');
      await settled(big);
      const rail = big.locator('.doc-rail a');
      const n = await rail.count();
      for (let i = Math.max(0, n - 4); i < n; i++) {
        await big.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        await rail.nth(i).click();
        await big.evaluate(() => new Promise(done => {
          let last = -1, still = 0;
          const tick = () => { if (scrollY === last) { if (++still > 15) return done(); } else { still = 0; last = scrollY; } requestAnimationFrame(tick); };
          tick(); setTimeout(done, 10000);
        }));
        const marked = await big.locator('.doc-rail a[aria-current=location]').allTextContents();
        const want = await rail.nth(i).textContent();
        if (marked.join() !== want) problems.push(`2560px /docs/explore: following "${want}" marks "${marked.join()}"`);
      }
      // Typing in the filter does not move the page, so it must not release a jump (the space used to). Jump to a section
      // that cannot reach the reading line and is not the last: released, the mark would fall to the last one on screen.
      for (const i of [n - 2, n - 3]) {
        await big.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        await rail.nth(i).click();
        await big.evaluate(() => new Promise(done => {
          let last = -1, still = 0;
          const tick = () => { if (scrollY === last) { if (++still > 15) return done(); } else { still = 0; last = scrollY; } requestAnimationFrame(tick); };
          tick(); setTimeout(done, 10000);
        }));
        const kept = await rail.nth(i).textContent();
        await big.locator('.cad-nav-filter').fill('');
        await big.locator('.cad-nav-filter').pressSequentially('vi e');
        await big.waitForTimeout(150);
        const after = await big.locator('.doc-rail a[aria-current=location]').allTextContents();
        if (after.join() !== kept) problems.push(`2560px /docs/explore: typing in the filter moved the mark from "${kept}" to "${after}"`);
        await big.locator('.cad-nav-filter').press('Escape');
      }
      // At the very end of the page the column <cad-nav> sits in has ended above the window's bottom: the panel shrinks to
      // the room left rather than sliding up, so its filter stays where it sticks, below the header (#230: one more page
      // in the tree pushed it under the header, and typing in it scrolled the page).
      const atEnd = await big.evaluate(async () => {
        scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const panel = document.querySelector('cad-nav .cad-nav-panel');
        return { top: panel.getBoundingClientRect().top, stick: parseFloat(getComputedStyle(panel).top) };
      });
      if (atEnd.top < atEnd.stick - 1) problems.push(`2560px /docs/explore: at the page's end the page tree's panel slid up to ${Math.round(atEnd.top)}px, above where it sticks (${atEnd.stick}px)`);
      await big.close();
      // The same jumps through the tree's own outline, in a window tall enough that several sections cannot reach the
      // reading line (review 3: at 1365x900 only the last one cannot, and the bottom rule marks it anyway).
      const tall = await browser.newPage({ viewport: { width: 1365, height: 1600 } });
      await navigate(tall, base + '/docs/explore');
      await settled(tall);
      const unreachable = await tall.evaluate(() => {
        const line = Math.min(innerHeight / 3, 220), max = document.documentElement.scrollHeight - innerHeight;
        return [...document.querySelectorAll('cad-nav .cad-nav-outline a')].map((a, i) => [i, document.getElementById(decodeURIComponent(a.hash.slice(1)))])
          .filter(([, h]) => h && h.getBoundingClientRect().top + scrollY - line > max).map(([i]) => i);
      });
      if (unreachable.length < 2) problems.push(`1365x1600 /docs/explore: only ${unreachable.length} section(s) cannot reach the reading line; pick a page where several cannot`);
      const outline = tall.locator('cad-nav .cad-nav-outline a');
      for (const i of unreachable) {
        await tall.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        // Reveal the link first with the page's smooth scrolling off, then put it back. Otherwise Playwright's own reveal
        // before the press is a smooth scroll in WebKit (0 to 662 px here), its stability check passes while that scroll
        // is still starting, and the release lands on the panel, so the link is never followed (#775). The jump the
        // click starts is still the page's smooth scroll, which is what this checks.
        await tall.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; });
        await outline.nth(i).scrollIntoViewIfNeeded();
        await tall.evaluate(() => { document.documentElement.style.scrollBehavior = ''; });
        await outline.nth(i).click();
        await tall.evaluate(() => new Promise(done => {
          let last = -1, still = 0;
          const tick = () => { if (scrollY === last) { if (++still > 15) return done(); } else { still = 0; last = scrollY; } requestAnimationFrame(tick); };
          tick(); setTimeout(done, 10000);
        }));
        if ((await outline.nth(i).getAttribute('aria-current')) !== 'location')
          problems.push(`1365x1600 /docs/explore: following "${await outline.nth(i).textContent()}" (smooth scroll) does not mark it`);
      }
      await tall.close();
      // A wheel over the page tree scrolls the page when the tree has nothing to scroll (review 3: the panel trapped it).
      // Every group is folded first, so the panel is still a scroll container but has nothing to scroll whatever the
      // number of pages. The open Docs group alone outgrew 1080 px when the vision page arrived (#148); from 1366 px the
      // tree leaves out the page's outline.
      const desk = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
      await navigate(desk, base + '/docs/toolkit');
      await settled(desk);
      const panel = await desk.locator('cad-nav .cad-nav-panel').evaluate(p => {
        for (const group of p.querySelectorAll('details')) group.open = false;
        const r = p.getBoundingClientRect(), cs = getComputedStyle(p);
        return { fits: p.scrollHeight <= p.clientHeight + 1, scroller: /auto|scroll/.test(cs.overflowY), x: r.left + r.width / 2, y: r.top + 60 };
      });
      if (!panel.fits) problems.push('1920px /docs/toolkit: with every group folded the tree still overflows its panel');
      if (!panel.scroller) problems.push('1920px /docs/toolkit: the tree panel is no longer a scroll container, so this check tests nothing');
      await desk.mouse.move(panel.x, panel.y);
      await desk.mouse.wheel(0, 300);
      await desk.waitForTimeout(400);
      if ((await desk.evaluate(() => scrollY)) < 100) problems.push('1920px /docs/toolkit: a wheel over the page tree does not scroll the page');
      await desk.close();
      return problems;
    }],
  ];
  const { found, finished } = await inLanes(parts, { lanes: LANES, label: engine.name() });
  // the run's classified stall retries (#686), counted in one place even when the run passes
  const retries = navigationRetries();
  console.log(`${engine.name()}: navigation stall retries (#686): ${retries.filter(r => r.outcome === 'retrying').length} retried, ` +
    `${retries.filter(r => r.outcome === 'passed on retry').length} passed on retry, ${retries.filter(r => r.outcome === 'failed again on retry').length} failed again, ` +
    `${retries.filter(r => r.outcome === 'not retried: run limit reached').length} refused at the run's limit` +
    (retries.length ? '\n' + retries.map(r => `- ${r.outcome}: ${r.url} (${r.where ?? r.part ?? 'no part'}); first attempt evidence ${r.firstAttempt.receipt ?? 'in its evidence line'}`).join('\n') : ''));
  problems.push(...await stallControlProblems(parts, found, finished));
  for (const [i, list] of found.entries()) if (parts[i][0] !== STALL_CONTROL) problems.push(...list);
  assert.deepEqual(problems, []);
  console.log(`${engine.name()}: ${ROUTES.length} routes at 360 and 1366 px under the site CSP PASS`);
} finally {
  await browser.close();
  server.kill();
  stallControl.hold?.close();
  await site.done();
}

/** A link to /docs/agent-workflow#install-unix or #install-windows (the home page's install card links them) shows
 * the command on arrival, at phone and desktop widths, and so does changing the address's # part on the page (#804).
 * The block's summary lands below the sticky header, which takes two rows (89-97 px) on phones (site.css
 * scroll-padding-top). Planted controls: the same page without a # part keeps both blocks closed, so an open block
 * here comes from the address, not from a block left open in the page; and at 480 px the desktop's 90 px scroll
 * padding puts the summary under the 97 px header, which the check reports. Also the 404 page's feedback link names
 * the missing address. */
async function installLinkProblems() {
  const problems = [];
  const block = (page, id) => page.evaluate(id => {
    const d = document.getElementById(id), code = d?.querySelector('pre');
    const r = code?.getBoundingClientRect(), s = d?.querySelector('summary')?.getBoundingClientRect();
    const header = document.querySelector('.site-header').getBoundingClientRect().bottom;
    return { open: !!d?.open, shown: !!r && r.height > 0 && r.top >= 0 && r.top < innerHeight - 60, clear: !!s && s.top >= header - 0.5,
      under: s ? `summary at ${Math.round(s.top)} px, header to ${Math.round(header)} px` : 'no summary' };
  }, id);
  const say = b => `the block is ${b.open ? 'open' : 'closed'} and its command ${b.shown ? 'shows' : 'is not on the screen'}`;
  for (const [width, height] of [[390, 844], [480, 800], [1366, 800]]) {
    for (const id of ['install-unix', 'install-windows']) {   // arrival: a fresh page for each link
      const page = await browser.newPage({ viewport: { width, height } });
      try {
        await navigate(page, `${base}/docs/agent-workflow#${id}`);
        const b = await block(page, id);
        if (!b.open || !b.shown) problems.push(`${width}px #${id}: on arrival ${say(b)}`);
        if (!b.clear) problems.push(`${width}px #${id}: on arrival the header covers the block (${b.under})`);
      } finally { await page.close(); }
    }
    const page = await browser.newPage({ viewport: { width, height } });
    try {
      await navigate(page, base + '/docs/agent-workflow');
      const control = [await block(page, 'install-unix'), await block(page, 'install-windows')];
      if (control.some(b => b.open)) problems.push(`${width}px: an install block is open without a link to it, so this check tests nothing`);
      await page.evaluate(() => { location.hash = 'install-windows'; });
      await page.waitForFunction(() => document.getElementById('install-windows').open, null, { timeout: 3000 }).catch(() => {});
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const changed = await block(page, 'install-windows');
      if (!changed.open || !changed.shown) problems.push(`${width}px: after the # part changed to install-windows ${say(changed)}`);
      if (!changed.clear) problems.push(`${width}px: after the # part changed the header covers the block (${changed.under})`);
    } finally { await page.close(); }
  }
  {   // planted: the one-row header's padding under the two-row header
    const page = await browser.newPage({ viewport: { width: 480, height: 800 } });
    try {
      await navigate(page, base + '/docs/agent-workflow');
      await page.addStyleTag({ content: ':root{scroll-padding-top:90px!important}' });
      await page.evaluate(() => { location.hash = 'install-unix'; });
      await page.waitForFunction(() => document.getElementById('install-unix').open, null, { timeout: 3000 }).catch(() => {});
      await page.evaluate(() => new Promise(requestAnimationFrame));
      if ((await block(page, 'install-unix')).clear) problems.push('planted control: a 90 px scroll padding under the 97 px header was not caught, so the header check tests nothing');
    } finally { await page.close(); }
  }
  problems.push(...await installBackProblems(), ...await installReloadProblems());
  const missing = await browser.newPage({ viewport: { width: 800, height: 600 } });
  try {
    await navigate(missing, base + '/no-such-page?x=1');
    const href = await missing.locator('.site-footer a[data-feedback-here]').getAttribute('href');
    const named = href && new URL(href).searchParams.get('page');
    if (named !== base + '/no-such-page?x=1') problems.push(`404 page: the feedback link names ${named}, not the missing address`);
  } finally { await missing.close(); }
  return problems;
}

// The browser may animate its restore (the site scrolls smoothly): wait until 20 frames in a row hold still, and
// past the 1.5 s hold.
function settledPlace(page) {
  return page.evaluate(() => new Promise(done => {
    let last = -1, still = 0;
    const start = performance.now();
    const tick = () => { if (scrollY === last) { if (++still >= 20 && performance.now() - start > 1700) return done(scrollY); } else { still = 0; last = scrollY; } requestAnimationFrame(tick); };
    tick(); setTimeout(() => done(scrollY), 5000);
  }));
}

/** A reload requested as Page Down finishes should keep the settled reading position. */
async function installReloadProblems() {
  const problems = [];
  const check = async planted => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    try {
      await navigate(page, base + '/docs/agent-workflow#install-unix');
      const block = page.locator('#install-unix[open]');
      await block.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const start = await settledPlace(page);
      // Reload in the scrollend turn. Waiting for the test process here could give the
      // old trailing 200 ms save time to run, even though the reader reloaded immediately.
      await page.evaluate(({ start, planted }) => {
        if (planted) addEventListener('pagehide', () => sessionStorage.removeItem('cad-agent:reader-reload'), { once: true });
        document.addEventListener('scrollend', () => {
          if (scrollY < start + 100) return;
          sessionStorage.setItem('testInstallReloadY', String(scrollY));
          location.reload();
        });
      }, { start, planted });
      await Promise.all([page.waitForEvent('load'), page.keyboard.press('PageDown')]);
      await block.waitFor();
      const left = await page.evaluate(() => Number(sessionStorage.getItem('testInstallReloadY')));
      if (left < start + 100) throw new Error(`Page Down did not move the reader before reload: ${start} → ${left}px`);
      return { left, back: await settledPlace(page) };
    } finally { await page.close(); }
  };
  const { left, back } = await check(false);
  if (Math.abs(back - left) > 3) problems.push(`390px reload after Page Down: left at ${left}px, restored to ${back}px`);
  // WebKit restored this sequence natively. Chromium reproduces the old history-only loss.
  if (engine === chromium) {
    const planted = await check(true);
    if (Math.abs(planted.back - planted.left) <= 3) problems.push('Planted history-only control preserved the position, so the quick reload check tests nothing');
  }
  return problems;
}

/** Real Back trips must keep the reader's place within 3 px. Exercise restoration before
 * the install handler separately by running both the current and old handlers in that order.
 * A changed fragment during the hold must still take the reader to the new target. */
async function installBackProblems() {
  const problems = [];
  const trip = async (id, delta, { variant = 'native', jump = null } = {}) => {
    const restoreFirst = variant === 'restore-first' || variant === 'old-arrival';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      const workflow = base + '/docs/agent-workflow';
      await navigate(page, restoreFirst ? workflow : workflow + '#' + id);
      if (restoreFirst) await page.evaluate(async id => {
        // Only the ordered controls prepare their history entry. Run the site's hash handler
        // (including its departure tracking) without scheduling native fragment navigation.
        await document.fonts.ready;
        document.documentElement.style.scrollBehavior = 'auto';
        history.replaceState(history.state, '', '#' + id);
        dispatchEvent(new HashChangeEvent('hashchange'));
      }, id);
      await page.locator(`#${id}[open]`).waitFor();
      // Opening the block and seeing its initial position does not mean the first render has
      // finished: WebKit has moved 732 -> 1032 -> 732 on the next frame (#930). Let that
      // initial arrival settle before the ordered controls request their one departure scroll.
      // Native Back and changed-fragment journeys still keep their original timing.
      if (restoreFirst) await settledPlace(page);
      const { left, start, samples } = await page.evaluate(async ({ delta, restoreFirst, id }) => {
        const scroller = document.scrollingElement;
        const sample = () => ({
          y: scrollY, top: scroller.scrollTop, scroller: scroller.tagName,
          height: scroller.scrollHeight, client: scroller.clientHeight, viewport: innerHeight,
          targetTop: document.getElementById(id).getBoundingClientRect().top,
        });
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        const start = scrollY;
        const samples = restoreFirst ? [sample()] : [];
        scrollBy({ top: delta, behavior: 'instant' });
        if (restoreFirst) samples.push(sample());
        await frame();
        if (restoreFirst) samples.push(sample());
        await frame();
        if (restoreFirst) samples.push(sample());
        return { left: scrollY, start, samples };
      }, { delta, restoreFirst, id });
      if (restoreFirst && Math.abs(left - start - delta) > 3) {
        throw new Error(`Install control (${variant}): expected ${start + delta}px; before, immediate and two frames: ${JSON.stringify(samples)}`);
      }
      await navigate(page, base + '/toolkit');
      if (variant !== 'native') await page.route(base + '/web/site.js', partHandler(async route => {
        const response = await route.fetch();
        let body = await response.text();
        const replace = (from, to) => {
          if (!body.includes(from)) throw new Error(`install control (${variant}): missing ${from}`);
          body = body.replace(from, to);
        };
        if (restoreFirst) {
          replace('\nopenTarget();', "\naddEventListener('pageshow', () => { window.__installArrival = openTarget; }, { once: true });");
          if (variant === 'old-arrival') replace('history.state?.cadReaderY', 'undefined');
        } else {
          replace('location.hash !== at || ', '');
        }
        await route.fulfill({ response, body });
      }));
      await page.goBack({ waitUntil: 'load' });
      let arrival;
      if (restoreFirst) {
        await page.waitForFunction(() => typeof window.__installArrival === 'function');
        arrival = await page.evaluate(id => {
          const target = document.getElementById(id), saved = history.state?.cadReaderY;
          if (!Number.isFinite(saved) || target.open) throw new Error('Expected a saved place and a closed install block before arrival');
          scrollTo({ top: saved, behavior: 'instant' });
          const before = scrollY;
          window.__installArrival();
          return { before, after: scrollY, open: target.open };
        }, id);
      }
      if (jump) await page.evaluate(to => { location.hash = to; }, jump);
      const back = await settledPlace(page);
      const open = await page.evaluate(id => document.getElementById(id)?.open, id);
      const landed = jump ? await page.evaluate(to => {
        const t = document.getElementById(to), s = (t?.matches('details') ? t.querySelector('summary') : t)?.getBoundingClientRect(), header = document.querySelector('.site-header').getBoundingClientRect().bottom;
        return { top: s ? Math.round(s.top) : null, shown: !!s && s.top >= header - 0.5 && s.top < innerHeight - 60 };
      }, jump) : null;
      return { left, back, open, landed, arrival };
    } finally { await page.close(); }
  };
  for (const id of ['install-unix', 'install-windows']) for (const delta of [300, -200]) {
    const t = await trip(id, delta);
    if (Math.abs(t.back - t.left) > 3) problems.push(`390px Back to #${id} (scrolled ${delta} px from arrival): back at ${t.back} px, left at ${t.left} px`);
    if (!t.open) problems.push(`390px Back to #${id}: the block is closed again`);
  }
  for (const variant of ['restore-first', 'old-arrival']) {
    const { left, back, arrival } = await trip('install-unix', 300, { variant });
    if (Math.abs(arrival.before - left) > 3 || !arrival.open) {
      problems.push(`390px Back (${variant}): did not open the block from the reader's restored place: ${JSON.stringify({ left, arrival })}`);
    }
    const heldAtArrival = Math.abs(arrival.after - left) <= 3, heldAfterSettling = Math.abs(back - left) <= 3;
    const shouldHold = variant === 'restore-first';
    if (heldAtArrival !== shouldHold || heldAfterSettling !== shouldHold) {
      problems.push(`390px Back (${variant}): left at ${left}px, handler landed at ${arrival.after}px and settled at ${back}px`);
    }
  }
  // A new # part right after Back (a link or a script, inside the 1.5 s hold) lands on its target; the hold lets go.
  // #install is the section's heading, well above the place the reader left.
  const jumped = await trip('install-unix', 300, { jump: 'install' });
  if (!jumped.landed.shown) problems.push(`390px Back to #install-unix, then #install: the heading is at ${jumped.landed.top} px, not on the screen below the header (page at ${jumped.back} px)`);
  const held = await trip('install-unix', 300, { variant: 'ignore-hash', jump: 'install' });
  if (held.landed.shown) problems.push('planted control: a hold that ignores a new # part still let #install land, so the # check tests nothing');
  return problems;
}

/** At a phone's visible height under its browser bars (390x664 and 360x640), the hero's whole recording is on the first screen,
 * and the hero reads in its one order: headline, lede, actions, recording, in the source and on the screen (#804).
 * Planted control: the same page with 60 px more lede pushes the picture past the fold, and the check says so. */
async function phoneFirstScreenProblems() {
  const problems = [];
  const measure = async (planted, [width, height] = [390, 664]) => {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
    try {
      await navigate(page, base + '/');
      if (planted) await page.addStyleTag({ content: '.learning-hero .intro{padding-bottom:60px}' });
      return await page.evaluate(async () => {
        await document.fonts.ready;
        const parts = ['.learning-hero .pixel-title', '.learning-hero .intro', '.learning-hero .hero-actions', '.hero-run .run-media img'].map(s => document.querySelector(s));
        const tops = parts.map(e => e.getBoundingClientRect().top);
        const sourceOrder = parts.every((e, i) => !i || parts[i - 1].compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING);
        const img = parts[3].getBoundingClientRect();
        return { tops: tops.map(Math.round), sourceOrder, screenOrder: tops.every((t, i) => !i || t > tops[i - 1]), img: [Math.round(img.top), Math.round(img.bottom)], fold: innerHeight, wide: document.documentElement.scrollWidth > innerWidth };
      });
    } finally { await page.close(); }
  };
  for (const size of [[390, 664], [360, 640]]) {   // 320x568 is not asked to fit: the actions alone fill that screen
    const seen = await measure(false, size), at = size.join('x');
    if (!seen.sourceOrder || !seen.screenOrder) problems.push(`${at}: the hero is not headline, lede, actions, recording in both the source and on the screen (tops ${seen.tops.join(', ')})`);
    if (seen.img[0] < 0 || seen.img[1] > seen.fold) problems.push(`${at}: the recording runs ${seen.img[0]}-${seen.img[1]} px, past the ${seen.fold} px first screen`);
    if (seen.wide) problems.push(`${at}: the page scrolls sideways`);
  }
  const control = await measure(true);
  if (control.img[1] <= control.fold) problems.push(`planted control: 60 px more lede left the recording at ${control.img[1]} px, inside the fold, so this check tests nothing`);
  return problems;
}

/** The toolkit's demo pages (the build-guide and original-file viewers) show the site's top bar, so a reader can get
 * back into the site (#804). The kit stays generic: a viewer reads its host's <root>/site/nav.json (ui/appnav.js) only
 * when its address carries nav=1, and this site's Toolkit cards link it so. Checked at phone and desktop widths: the
 * bar's links are the header's destinations and its name leads home, nothing of the viewer starts under it, and it
 * polls nothing (live reload is for `cad-agent site --serve`). Planted controls: the same page without nav=1 asks for
 * no nav.json and logs no console error, as a project that copies the kit would see; and a host without nav.json
 * gets no bar. */
async function demoWayBackProblems() {
  const problems = [];
  const DEMOS = { 'build guide': ['/kit/model/viewer.html?guide=/web/toolkit/assembly/guide.json', '#hud'], 'file viewer': ['/kit/files/file-viewer.html?file=/web/toolkit/pump-manifold.stl', '#file-viewer'],
    // #798; its first element is the page header, so the header (not the stage below it) must clear the bar (#809).
    'robot replay': ['/kit/simulation/examples/gyropup-v2/viewer.html', '.replay-page-header'] };
  // #811: the cards link the featured turret guide; the rail bench keeps its published URL, unlinked, and still gets
  // the bar with nav=1, but no card has to link it.
  DEMOS['featured build guide'] = ['/kit/model/viewer.html?guide=/kit/assembly/examples/gyropup-turret/guide.json', '#hud'];
  const UNLINKED = new Set(['build guide']);
  const optIn = demo => demo + (demo.includes('?') ? '&' : '?') + 'nav=1';
  const WANT = ['/', '/explore', '/toolkit', '/docs/agent-workflow'];
  const open = async (route, width, { noNavFile = false } = {}) => {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    const bad = [], navRequests = [];
    page.on('response', r => { if (r.status() >= 400) bad.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    page.on('console', m => { if (m.type() === 'error') bad.push('console: ' + m.text()); });
    page.on('request', r => {
      const p = new URL(r.url()).pathname;
      if (p.startsWith('/_cadagent/')) bad.push('polled ' + p);
      if (p === '/site/nav.json') navRequests.push(p);
    });
    let answered = null;
    if (noNavFile) {
      let done; answered = new Promise(resolve => { done = resolve; });
      await page.route(base + '/site/nav.json', partHandler(async route => { await route.fulfill({ status: 404, body: '' }); done(); }));
    }
    await navigate(page, base + route);
    return { page, bad, navRequests, answered };
  };
  const ready = page => page.waitForFunction(() => document.body.dataset.ready === '1' || window.__fileViewer?.root.dataset.state === 'ready', null, { timeout: 30000 }).catch(() => {});
  // The Toolkit cards link the demos with the opt-in.
  {
    const page = await browser.newPage({ viewport: { width: 1366, height: 800 } });
    try {
      await navigate(page, base + '/toolkit');
      const hrefs = await page.evaluate(() => [...document.querySelectorAll('a[href^="/kit/model/viewer.html"], a[href^="/kit/files/file-viewer.html"], a[href^="/kit/simulation/"]')].map(a => a.getAttribute('href')));
      // Linked demos must be linked with nav=1; an unlinked one (#811: the rail) must not be linked at all.
      const linkProblems = hrefs => Object.entries(DEMOS).flatMap(([name, [route]]) => UNLINKED.has(name)
        ? (hrefs.some(h => h.includes(route)) ? [`/toolkit: still links the ${name} rail (${route})`] : [])
        : (hrefs.includes(optIn(route)) ? [] : [`/toolkit: no link to the ${name} with nav=1 (${hrefs.join(', ') || 'none'})`]));
      problems.push(...linkProblems(hrefs));
      // Planted control: a /toolkit page that links the rail is reported.
      if (!linkProblems([...hrefs, optIn(DEMOS['build guide'][0])]).some(p => p.startsWith('/toolkit: still links the build guide rail')))
        problems.push('planted control: a /toolkit link to the unlinked rail was not reported, so this check tests nothing');
    } finally { await page.close(); }
  }
  const readBar = (page, viewer) => page.evaluate(viewer => {
    const nav = document.querySelector('nav.appnav');
    if (!nav) return null;
    const r = nav.getBoundingClientRect(), v = document.querySelector(viewer)?.getBoundingClientRect();
    return { bottom: r.bottom, viewerTop: v ? v.top : null, links: [...nav.querySelectorAll('a')].map(a => new URL(a.href).pathname),
      themed: nav.classList.contains('themed'), inner: nav.scrollWidth - nav.clientWidth };
  }, viewer);
  const underBar = bar => bar.viewerTop === null || bar.viewerTop < bar.bottom - 1;
  for (const [name, [demo, viewer]] of Object.entries(DEMOS)) {
    const route = optIn(demo);
    for (const width of [390, 1366]) {
      const { page, bad } = await open(route, width);
      try {
        await page.locator('nav.appnav').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
        const bar = await readBar(page, viewer);
        if (!bar) { problems.push(`${name} ${width}px: no top bar back into the site`); continue; }
        const resolved = await Promise.all(bar.links.map(async p => { const r = await page.request.get(base + p); return new URL(r.url()).pathname; }));
        if (JSON.stringify(resolved) !== JSON.stringify(WANT)) problems.push(`${name} ${width}px: the bar leads to ${resolved.join(', ')}, not ${WANT.join(', ')}`);
        if (underBar(bar)) problems.push(`${name} ${width}px: the viewer starts at ${bar.viewerTop} px, under the ${bar.bottom} px bar`);
        // #807: the kit's pages carry its theme, so the bar takes its colours; at 390 px its tabs fit without scrolling.
        if (!bar.themed) problems.push(`${name} ${width}px: the bar keeps its dark colours, not the page's theme`);
        if (bar.inner > 0) problems.push(`${name} ${width}px: the bar's tabs scroll ${bar.inner} px sideways inside it`);
        if (bad.length) problems.push(`${name} ${width}px: ${[...new Set(bad)].join('; ')}`);
        // Planted control (#809): the replay page with no body padding under the bar must be reported.
        if (name === 'robot replay' && width === 390) {
          await page.addStyleTag({ content: 'body.has-appnav{padding-top:0!important}' });
          const planted = await readBar(page, viewer);
          if (!planted || !underBar(planted)) problems.push(`planted control: ${name} with no body padding under the bar was not reported (${JSON.stringify(planted)}), so this check tests nothing`);
        }
      } finally { await page.close(); }
    }
    // Without the opt-in: a project that copies the kit; nothing asks for nav.json and nothing is logged.
    {
      const { page, bad, navRequests } = await open(demo, 1366);
      try {
        await ready(page);
        if (await page.locator('nav.appnav').count()) problems.push(`${name} without nav=1: a top bar shows`);
        if (navRequests.length) problems.push(`${name} without nav=1: ${navRequests.length} request(s) for site/nav.json`);
        if (bad.length) problems.push(`${name} without nav=1: ${[...new Set(bad)].join('; ')}`);
      } finally { await page.close(); }
    }
    // A host without nav.json, opted in: no bar (its one 404 is the host's).
    {
      const { page, answered, bad } = await open(route, 1366, { noNavFile: true });
      try {
        await ready(page);
        await answered; await page.evaluate(() => new Promise(done => setTimeout(done, 0)));
        if (await page.locator('nav.appnav').count()) problems.push(`${name} with nav=1 on a host without site/nav.json: a top bar shows`);
        // The one 404 for nav.json, and its one console line, are all that went wrong (#807). The line may come after
        // the answer: wait for it (2 s at most), then a moment more for any other.
        for (const end = Date.now() + 2000; !bad.some(b => b.startsWith('console: ')) && Date.now() < end;) await page.waitForTimeout(50);
        await page.waitForTimeout(200);
        const logged = bad.filter(b => b.startsWith('console: ')), other = bad.filter(b => !b.startsWith('console: ') && b !== '404 /site/nav.json');
        if (other.length || logged.length !== 1 || !/404/.test(logged[0] || ''))
          problems.push(`${name} with nav=1 on a host without site/nav.json: wanted only the nav.json 404 and its one console error, got ${JSON.stringify(bad)}`);
      } finally { await page.close(); }
    }
  }
  return problems;
}

/** Sample the shared header marker at its painted size, using the clear corner as the theme background. */
async function paintsNortheastArrow(page, arrow) {
  const png = await arrow.screenshot();
  return page.evaluate(async encoded => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + encoded;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    const pixels = [];
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
      const i = 4 * (y * image.width + x);
      // The first pixel is the clear corner of the icon. Relative contrast works in either theme.
      if ([0, 1, 2].some(c => Math.abs(data[i + c] - data[c]) >= 48)) pixels.push([x, y]);
    }
    if (!pixels.length) return false;
    const xs = pixels.map(([x]) => x), ys = pixels.map(([, y]) => y);
    const left = Math.min(...xs), top = Math.min(...ys);
    const width = Math.max(...xs) - left + 1, height = Math.max(...ys) - top + 1;
    let rightArm = 0, leftArm = 0, rising = 0, falling = 0;
    for (const [x, y] of pixels) {
      const u = (x - left + .5) / width, v = (y - top + .5) / height;
      if (v > 1 / 3 && v < 2 / 3) {
        if (u > .7) rightArm++;
        if (u < .3) leftArm++;
      }
      if (u > .2 && u < .8 && v > .2 && v < .8) {
        if ((u - .5) * (v - .5) < 0) rising++;
        if ((u - .5) * (v - .5) > 0) falling++;
      }
    }
    // A northeast arrow's vertical arm is on the right, and its central shaft rises from left to right.
    // Compare groups of painted pixels so individual antialiased edges may vary.
    return rightArm > 1.5 * leftArm && rising > 1.5 * falling;
  }, png.toString('base64'));
}

/** Measure the text and images as well as each control's box. Flex shrinking used to leave the wordmark's text
 * outside its box, overlapping Catalogue while the document reported zero overflow (#104). Check both sides of
 * old and current responsive boundaries, not only the conventional 360 px phone used by the route checks. */
async function headerProblems() {
  const problems = [];
  const evidence = await mkdtemp(path.join(tmpdir(), 'cad-agent-header-'));
  const requiredControls = ['.wordmark', 'nav a[href="/explore"]', 'nav a[href="/toolkit"]', 'nav a[href="/docs/agent-workflow"]', 'nav .pill-link', '.theme-toggle'];
  const widths = [320, 340, 359, 360, 361, 379, 380, 381, 390, 409, 410, 411, 429, 430, 431,
    459, 479, 480, 481, 600, 759, 760, 761, 800, 850, 900, 999, 1000, 1001, 1049, 1050, 1051, 1366];
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 850 }, colorScheme });
    try {
      await navigate(page, base + '/catalog');
      await page.evaluate(() => document.fonts.ready);
      const measure = () => page.evaluate(requiredControls => {
        const out = [];
        const shown = el => {
          if (!el || !el.getBoundingClientRect().width || !el.getBoundingClientRect().height) return false;
          if (getComputedStyle(el).visibility !== 'visible') return false;
          for (let ancestor = el; ancestor; ancestor = ancestor.parentElement) {
            const style = getComputedStyle(ancestor);
            if (style.display === 'none' || Number(style.opacity) === 0) return false;
          }
          return true;
        };
        for (const selector of requiredControls) {
          if (!shown(document.querySelector('.site-header ' + selector))) out.push(`missing visible ${selector}`);
        }
        const controls = [...document.querySelectorAll('.site-header .wordmark,.site-header nav a,.site-header button')].filter(shown);
        const boxes = controls.map(el => {
          const rects = [el.getBoundingClientRect()];
          // Buttons contain an intentionally clipped screen-reader label; their visible SVG has its own box.
          if (el.tagName !== 'BUTTON') {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) if (walker.currentNode.textContent.trim()) {
              const range = document.createRange();
              range.selectNodeContents(walker.currentNode);
              rects.push(...range.getClientRects());
            }
          }
          for (const image of [...el.querySelectorAll('img,svg')].filter(shown)) {
            rects.push(image.getBoundingClientRect());
            if (image.tagName === 'IMG' && (!image.complete || !image.naturalWidth)) out.push('wordmark image did not load');
          }
          return { label: el.getAttribute('aria-label') || el.textContent.trim(),
            left: Math.min(...rects.map(r => r.left)), right: Math.max(...rects.map(r => r.right)),
            top: Math.min(...rects.map(r => r.top)), bottom: Math.max(...rects.map(r => r.bottom)) };
        });
        for (const box of boxes) if (box.left < 0 || box.right > innerWidth) out.push(`${box.label} extends outside the viewport`);
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          const verticalOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          const gap = Math.max(a.left, b.left) - Math.min(a.right, b.right);
          if (verticalOverlap > 1 && gap < 4) out.push(`${a.label} / ${b.label}: visible gap ${gap.toFixed(2)}px (need 4px)`);
        }
        const mark = document.querySelector('.wordmark img');
        return { problems: out, boxes, width: innerWidth, fonts: document.fonts.status,
          viewportMediaMatches: matchMedia(`(width: ${innerWidth}px)`).matches,
          narrowMarkMediaMatches: matchMedia('(max-width:360px)').matches,
          markDisplay: mark ? getComputedStyle(mark).display : null,
          icons: [...document.querySelectorAll('.theme-toggle svg')].map(el => {
            const rect = el.getBoundingClientRect();
            return { name: el.getAttribute('class'), display: getComputedStyle(el).display,
              left: rect.left, right: rect.right, width: rect.width, height: rect.height };
          }) };
      }, requiredControls);
      // Capture the requested viewport's paint before reading its geometry. A failed 320px WebKit frame
      // reported the preceding 390px rectangles, while its following PNG already painted the fitting header.
      // This is one paint per case, never a wait/retry until the header fits; every real bound stays strict.
      const paintedMeasure = async name => {
        const beforePaint = await measure();
        await writeFile(path.join(evidence, `${name}-${colorScheme}-before-paint.json`), JSON.stringify(beforePaint, null, 2));
        await page.screenshot({ path: path.join(evidence, `${name}-${colorScheme}.png`) });
        const found = await measure();
        await writeFile(path.join(evidence, `${name}-${colorScheme}.json`), JSON.stringify({ ...found, beforePaint }, null, 2));
        assert.equal(found.width, page.viewportSize().width, 'the painted header uses the requested viewport');
        assert.equal(found.viewportMediaMatches, true, 'the painted CSS viewport matches the measured width');
        return found;
      };
      for (const width of widths) {
        await page.setViewportSize({ width, height: 850 });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const found = await paintedMeasure(String(width));
        problems.push(...found.problems.map(p => `header ${width}px ${colorScheme}: ${p}`));
      }
      // The primary discovery destination is part of the contract, not merely a box with fitting text.
      const primary = page.locator('.site-header nav a[href="/explore"]');
      await primary.evaluate(a => a.setAttribute('href', '/catalog'));
      try {
        const wrong = await paintedMeasure('wrong-primary-destination');
        if (!wrong.problems.includes('missing visible nav a[href="/explore"]'))
          problems.push(`header ${colorScheme}: an obsolete primary destination was accepted`);
      } finally { await page.locator('.site-header nav a[href="/catalog"]').evaluate(a => a.setAttribute('href', '/explore')); }
      // A hidden header keeps all its geometry: prove that geometry alone cannot satisfy the visible-control guard.
      for (const [property, value] of [['visibility', 'hidden'], ['opacity', '0']]) {
        const previous = await page.locator('.site-header').evaluate((el, [property, value]) => {
          const old = [el.style.getPropertyValue(property), el.style.getPropertyPriority(property)];
          el.style.setProperty(property, value, 'important');
          return old;
        }, [property, value]);
        try {
          const hidden = await paintedMeasure(`hidden-${property}`);
          const missing = hidden.problems.filter(p => p.startsWith('missing visible '));
          if (missing.length !== requiredControls.length || requiredControls.some(selector => !missing.includes(`missing visible ${selector}`))) {
            problems.push(`header ${colorScheme}: ${property} control accepted invisible navigation`);
          }
        } finally {
          await page.locator('.site-header').evaluate((el, [property, value, priority]) => {
            if (value) el.style.setProperty(property, value, priority);
            else el.style.removeProperty(property);
          }, [property, ...previous]);
        }
      }
      // An invisible SVG must stay invisible even if an engine reports a cached box for it.
      // Only this deliberately hidden icon gets a substituted geometry method; the visible control below is real.
      const hiddenClass = await page.locator('.theme-toggle svg').evaluateAll(icons =>
        icons.find(el => getComputedStyle(el).display === 'none')?.getAttribute('class'));
      assert(['sun', 'moon'].includes(hiddenClass), 'the theme toggle must have one hidden icon');
      const hiddenIcon = page.locator(`.theme-toggle svg.${hiddenClass}`);
      await hiddenIcon.evaluate(el => {
        Object.defineProperty(el, 'getBoundingClientRect', { configurable: true,
          value: () => ({ left: innerWidth + 40, right: innerWidth + 58, top: 0, bottom: 18, width: 18, height: 18 }) });
      });
      try {
        const hidden = await paintedMeasure('hidden-icon-geometry');
        if (hidden.problems.length) problems.push(`header ${colorScheme}: hidden-icon geometry was treated as painted content`);
      } finally { await hiddenIcon.evaluate(el => { delete el.getBoundingClientRect; }); }
      const visibleIcon = page.locator('.theme-toggle svg').filter({ visible: true }).first();
      const oldStyle = await visibleIcon.getAttribute('style');
      try {
        await visibleIcon.evaluate(el => { el.style.transform = `translateX(${innerWidth * 2}px)`; });
        const escaped = await paintedMeasure('visible-icon-control');
        if (!escaped.problems.some(p => p.endsWith('extends outside the viewport')))
          problems.push(`header ${colorScheme}: visible escaped icon was accepted inside the viewport`);
      } finally {
        await visibleIcon.evaluate((el, oldStyle) => {
          if (oldStyle === null) el.removeAttribute('style'); else el.setAttribute('style', oldStyle);
        }, oldStyle);
      }
    } finally { await page.close(); }
  }
  return problems;
}

/** Chromium can dispatch a ResizeObserver ErrorEvent without Playwright emitting pageerror. Keep both channels.
 * The in-page queue is drained before another document replaces it and after bounded frame settling. Do not
 * suppress the event, and label collection time separately from the pageerror listener's actual action phase. */
async function watchRuntimeErrors(page, errors, phase) {
  page.on('pageerror', error => errors.push({ channel: 'pageerror', phase: phase(), url: page.url(),
    message: error.message, stack: error.stack }));
  await page.addInitScript(() => {
    window.__cadWindowErrors = [];
    window.addEventListener('error', event => window.__cadWindowErrors.push({ channel: 'window.error',
      url: location.href, at: performance.now(), message: event.message || `Error event on ${event.target?.nodeName || 'window'}`,
      filename: event.filename, line: event.lineno, column: event.colno, stack: event.error?.stack,
      target: event.target?.nodeName, resource: event.target?.src || event.target?.href || null }), true);
  });
  return async collectedAfter => {
    const queued = await page.evaluate(() => {
      if (!Array.isArray(window.__cadWindowErrors)) throw new Error('window error collector is missing');
      return window.__cadWindowErrors.splice(0);
    });
    errors.push(...queued.map(error => ({ ...error, phase: `collected after ${collectedAfter}` })));
  };
}

async function runtimeErrorControl() {
  const context = await browser.newContext();
  try {
    const page = await context.newPage(), errors = [];
    const collect = await watchRuntimeErrors(page, errors, () => 'planted ErrorEvent control');
    await navigate(page, 'about:blank');
    await collect('empty control document');
    assert.equal(errors.length, 0);
    await page.evaluate(() => dispatchEvent(new ErrorEvent('error', { message: 'planted-window-error' })));
    await collect('planted ErrorEvent');
    assert(errors.some(error => error.channel === 'window.error' && error.message === 'planted-window-error'),
      'the actual runtime collector must reject a window ErrorEvent without relying on Playwright pageerror');
    assert(errors.every(error => error.message === 'planted-window-error'), 'unexpected error in collector control');
  } finally { await context.close(); }
}

/** Exercise the real copy component when font readiness resolves during observer delivery. This is a controlled
 * scheduling regression, not a reconstruction of the historical public warning. Its late stylesheet and overlap
 * check are the existing copy consumer's; none of the product callbacks or error events is suppressed. */
async function fontReadyProblems(covered) {
  const out = [], errors = [];
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  let phase = 'navigation';
  const collectRuntime = await watchRuntimeErrors(page, errors, () => phase);
  try {
    await page.addInitScript(() => {
      // Some supported Chromium builds expose document.fonts without a global FontFaceSet constructor.
      // Plant that absence in this isolated control, then use the actual object's prototype chain.
      if (!Reflect.deleteProperty(window, 'FontFaceSet') || 'FontFaceSet' in window)
        throw new Error('font control could not remove the optional global constructor');
      let fontPrototype = Object.getPrototypeOf(document.fonts);
      while (fontPrototype && !Object.getOwnPropertyDescriptor(fontPrototype, 'ready'))
        fontPrototype = Object.getPrototypeOf(fontPrototype);
      const descriptor = fontPrototype && Object.getOwnPropertyDescriptor(fontPrototype, 'ready');
      if (!descriptor?.get || !descriptor.configurable) throw new Error('font readiness cannot be controlled');
      const boundary = window.__cadFontBoundary = { reads: 0, releases: 0, armed: false, styleApplied: false };
      boundary.waiting = new Promise(resolve => { boundary.resolve = resolve; });
      Object.defineProperty(fontPrototype, 'ready', { ...descriptor, get() {
        if (this !== document.fonts) return descriptor.get.call(this);
        boundary.reads++;
        return boundary.waiting;
      } });
      const Native = ResizeObserver;
      window.ResizeObserver = class extends Native {
        constructor(callback) {
          super((entries, observer) => {
            if (boundary.armed && boundary.styleApplied && !boundary.releases &&
                entries.some(entry => entry.target.closest('cad-copy'))) {
              boundary.releases++;
              boundary.resolve(document.fonts);
            }
            callback.call(observer, entries, observer);
          });
        }
      };
    });
    await navigate(page, base + '/docs/toolkit', { waitUntil: 'networkidle' });
    const before = await page.evaluate(() => ({ reads: window.__cadFontBoundary.reads,
      copies: document.querySelectorAll('cad-copy > pre').length, releases: window.__cadFontBoundary.releases }));
    assert(before.copies > 0 && before.reads >= before.copies, 'real copy components must subscribe to held font readiness');
    assert.equal(before.releases, 0);
    phase = 'font readiness during copy observer delivery';
    await page.evaluate(() => {
      window.__cadFontBoundary.armed = true;
      requestAnimationFrame(() => {
        const style = document.createElement('style');
        style.textContent = 'cad-copy>.cad-copy-btn{font-size:15px;padding:.3em 1.2em}';
        document.head.append(style);
        window.__cadFontBoundary.styleApplied = true;
      });
    });
    await page.waitForFunction(() => window.__cadFontBoundary.releases === 1, null, { timeout: 3000 });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    for (const problem of await page.evaluate(covered)) out.push(`font ready: ${problem}`);
    await collectRuntime('controlled font readiness');
    // Keep the original responsive navigation contract alongside the copy geometry.
    const fold = page.locator('details.cad-nav-fold');
    assert.equal(await fold.evaluate(element => element.open), true);
    phase = 'font control, wide to narrow';
    await page.setViewportSize({ width: 375, height: 900 });
    await page.waitForFunction(() => !document.querySelector('details.cad-nav-fold')?.open, null, { timeout: 2000 });
    await page.locator('.cad-nav-toggle').click();
    assert.equal(await fold.evaluate(element => element.open), true);
    phase = 'font control, reader choice across resize';
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.setViewportSize({ width: 375, height: 900 });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.equal(await fold.evaluate(element => element.open), true);
    for (const problem of await page.evaluate(covered)) out.push(`font ready, narrow: ${problem}`);
    assert.equal(await page.evaluate(() => window.__cadFontBoundary.releases), 1);
  } catch (error) { out.push(`font-ready control action: ${error.stack || error}`); }
  finally {
    try {
      await collectRuntime('font control and responsive actions');
      if (errors.length) {
        const evidence = await mkdtemp(path.join(tmpdir(), 'cad-agent-copy-font-ready-'));
        await writeFile(path.join(evidence, 'runtime.json'), JSON.stringify({ errors }, null, 2) + '\n');
        await page.screenshot({ path: path.join(evidence, 'runtime.png') });
        for (const error of errors) out.push(`font-ready ${error.channel}, ${error.phase}: ${error.message} (subsequent paint: ${evidence})`);
      }
    } finally { await context.close(); }
  }
  return out;
}

/** The planted stall (#686): a server that accepts the connection and never answers, reached with a short timeout
 * passed for this control only, so it costs seconds, not 30. First a stall with a fault planted in the evidence
 * collection (the original error must still come back, with the fault recorded), then the stall itself, left to end
 * the part as a real one would. stallControlProblems, after all the parts, checks the finding, the receipt and that
 * every later part still ran, and consumes the finding; anything missing fails the run. */
async function navigationStallControl() {
  const hold = stallControl.hold = createServer(socket => {
    socket.unref();
    socket.once('data', data => {
      const line = String(data).split('\r\n')[0];
      stallControl.requests.push({ at: Date.now(), line });
      if (line.includes(' /fetch-control/')) socket.destroy();   // the test-side fetch's hang-up: read, then closed unanswered
    });
    socket.on('error', () => {});
  });
  hold.unref();
  await new Promise((ok, fail) => { hold.once('error', fail); hold.listen(0, '127.0.0.1', ok); });
  const held = stallControl.url = `http://127.0.0.1:${hold.address().port}/navigation-control/held`;
  const context = stallControl.context = await browser.newContext({ viewport: { width: 360, height: 800 }, javaScriptEnabled: false });
  const page = await context.newPage();
  let caught;
  try { await navigate(page, held + '?fault=planted', { waitUntil: 'load', timeout: STALL_MS }, { where: 'planted evidence fault', plantEvidenceFault: true, planted: true }); }
  catch (error) { caught = error; }
  const fault = navigationFailure(caught);
  // A test-side fetch that fails (route.fetch: socket hang up, #686): the part must report it and go on. The page's
  // request is aborted, so its navigation fails at once; that expected navigation failure is caught here. A page of
  // its own: in Chromium, page.route on a page whose navigation is still held waits for that navigation.
  const hangup = stallControl.fetchURL = `http://127.0.0.1:${hold.address().port}/fetch-control/hangup`;
  const fetcher = await context.newPage();
  await fetcher.route(hangup, partHandler(async route => { await fetchThrough(route); stallControl.problems.push('the planted fetch hang-up was answered'); }));
  try { await navigate(fetcher, hangup, { waitUntil: 'load', timeout: STALL_MS }, { where: 'planted fetch hang-up', planted: true }); } catch { /* expected */ }
  if (caught?.name !== 'TimeoutError' || !caught.message.startsWith(`page.goto: Timeout ${STALL_MS}ms exceeded`) || fault?.error !== caught)
    stallControl.problems.push(`a fault in the evidence replaced or lost the original navigation error: ${String(caught?.message).split('\n')[0]}`);
  else if (!/planted evidence-collection fault/.test(fault.evidence?.evidenceError ?? '') || !fault.receipt)
    stallControl.problems.push('a fault in the evidence was not recorded in a receipt');
  await routeHopControls(context);
  // The stall itself, not caught here: the part must end on it and report it.
  await navigate(page, held, { waitUntil: 'load', timeout: STALL_MS }, { where: 'planted navigation stall, 360px, JavaScript disabled', viewport: { width: 360, height: 800 }, javaScriptEnabled: false, planted: true });
  stallControl.problems.push('the planted navigation stall loaded');
  return [];
}

/** Two planted route hops (#686), each on a page of its own in the stall control's context, against the preview
 * server: a route handler that never answers the document, and one that fetches it, then fulfils only once the
 * navigation has failed (released by the receipt's planted after-failure action, so the order is fixed, not timed).
 * Each receipt must say which route the page had, that the handler ran, what it called and how that settled, and that
 * the page saw no response. Both handlers are released and their pages closed before this returns. */
async function routeHopControls(context) {
  const say = problem => stallControl.problems.push(`route hop control: ${problem}`);
  const failed = async (name, page, target, diag = {}) => {
    try { await navigate(page, target, { waitUntil: 'load', timeout: STALL_MS }, { where: `planted route hop: ${name}`, planted: true, ...diag }); }
    catch (error) {
      const evidence = navigationFailure(error)?.evidence;
      if (!evidence) { say(`${name}: the failed navigation kept no evidence: ${String(error?.message).split('\n')[0]}`); return null; }
      const document = Array.isArray(evidence.documents) ? evidence.documents.find(d => d.url === new URL(target).origin + new URL(target).pathname) : null;
      if (!document) { say(`${name}: the receipt has no row for the document: ${JSON.stringify(evidence.documents).slice(0, 400)}`); return null; }
      if (!evidence.routing?.watched || !evidence.routing.page.length) say(`${name}: the receipt lost the page's route: ${JSON.stringify(evidence.routing)}`);
      if (document.events?.request !== true) say(`${name}: the receipt lost which events the document got: ${JSON.stringify(document.events)}`);
      return { evidence, document, route: document.route };
    }
    say(`${name}: the navigation loaded`);
    return null;
  };
  // 1. The handler is called and never answers: the page's request is held by Playwright for the whole timeout.
  let release;
  const gate = new Promise(ok => { release = ok; });
  const never = await context.newPage();
  const neverURL = `${base}/docs/toolkit`;
  await never.route(neverURL, async route => { await gate; await route.abort('aborted').catch(() => {}); });
  const one = await failed('a handler that never answers', never, neverURL);
  if (one && (one.evidence.generatedDocument?.file !== '/docs/toolkit.html' || !/^[0-9a-f]{64}$/.test(one.evidence.generatedDocument?.sha256) ||
      !/^[0-9a-f]{40}$/.test(one.evidence.generatedDocument?.revision)))
    say('the unserved Toolkit navigation lost its generated HTML or build revision');
  if (one && one.document.events?.response !== false) say(`a handler that never answers: the page saw a response: ${JSON.stringify(one.document.events)}`);
  if (one && (typeof one.route !== 'object' || one.route.handlers?.[0]?.outcome !== 'running' || one.route.calls?.length !== 0))
    say(`a handler that never answers: the receipt does not show a running handler with no calls: ${JSON.stringify(one.route).slice(0, 400)}`);
  // 2. The handler fetches the page at once, then fulfils only after the navigation has failed.
  let fetched, fulfilled, letFulfil;
  const fulfilNow = new Promise(ok => { letFulfil = ok; });
  const fetchedOnce = new Promise(ok => { fetched = ok; });
  const slow = await context.newPage();
  const slowURL = `${base}/docs/linkages`;
  await slow.route(slowURL, async route => {
    let response;
    try { response = await route.fetch(); } catch (error) { say(`a late fulfil: the handler's fetch failed: ${error.message}`); await route.abort().catch(() => {}); fetched(); return; }
    fetched();
    await fulfilNow;
    fulfilled = route.fulfill({ response });
    await fulfilled.catch(() => {});
  });
  const two = await failed('a fulfil after the failure', slow, slowURL, { afterFailure: async () => {
    await fetchedOnce; letFulfil();
    await new Promise(ok => setTimeout(ok, 0));   // the handler's turn to call fulfill
    await fulfilled?.catch(() => {});
  } });
  if (two) {
    const [fetch, fulfil] = two.route?.calls ?? [];
    if (fetch?.method !== 'fetch' || fetch.outcome !== 'resolved' || fetch.status !== 200 || !(fetch.bodyBytes > 0))
      say(`a late fulfil: the receipt does not show the handler's fetch resolved with a 200 and its body size: ${JSON.stringify(fetch)}`);
    if (fulfil?.method !== 'fulfill' || fulfil.outcome === 'pending' || !(fulfil.calledAtMs >= two.evidence.elapsedMs))
      say(`a late fulfil: the receipt does not show a fulfil called after the failure and settled: ${JSON.stringify(fulfil)} (failed at ${two.evidence.elapsedMs} ms)`);
  }
  release(); letFulfil();
  await Promise.all([never.close(), slow.close()]);
}

async function stallControlProblems(parts, found, finished) {
  const out = [...stallControl.problems], i = parts.findIndex(([name]) => name === STALL_CONTROL);
  const finding = found[i]?.find(f => f.includes('page.goto: Timeout')), fetched = found[i]?.find(f => f.includes('route.fetch:'));
  if (found[i]?.length !== 2 || !finding?.startsWith(`${STALL_CONTROL}: a navigation failed, so this part stopped there: page.goto: Timeout ${STALL_MS}ms exceeded`) || !finding.includes(stallControl.url))
    out.push(`its finding does not keep the original message and URL: ${JSON.stringify(found[i]).slice(0, 600)}`);
  if (!fetched?.startsWith(`${STALL_CONTROL}: a test-side fetch failed (the part went on): route.fetch: `) || !fetched.includes(stallControl.fetchURL))
    out.push(`the failed test-side fetch is not its own finding with the original message and URL: ${JSON.stringify(found[i]).slice(0, 600)}`);
  try {
    const record = JSON.parse(await readFile(path.join(fetched.match(/fetch evidence: (\S+)/)[1], 'fetch-failure.json'), 'utf8'));
    if (record.part !== STALL_CONTROL || record.url !== stallControl.fetchURL || typeof record.server?.coversWindow !== 'boolean' || !record.server.window)
      out.push(`the fetch receipt lost the part, URL or the server's record: ${JSON.stringify(record).slice(0, 400)}`);
  } catch (error) { out.push(`no fetch receipt: ${error.message}`); }
  const receipt = finding?.match(/navigation evidence: (\S+)/)?.[1];
  let evidence;
  try { evidence = JSON.parse(await readFile(path.join(receipt, 'navigation-failure.json'), 'utf8')); }
  catch (error) { out.push(`no receipt: ${error.message}`); }
  if (evidence) {
    const held = evidence.pending?.find(r => r.type === 'document' && r.url === stallControl.url);
    if (evidence.part !== STALL_CONTROL || evidence.url !== stallControl.url || !held || held.status !== undefined || evidence.committed?.sinceBegan !== false)
      out.push(`the receipt lost the browser's record of the pending document: ${JSON.stringify({ part: evidence.part, url: evidence.url, pending: evidence.pending, committed: evidence.committed }).slice(0, 400)}`);
    const document = Array.isArray(evidence.documents) ? evidence.documents.find(d => d.url === stallControl.url) : null;
    if (!document || document.events?.response !== false || !/^no route on the page or its context/.test(document.route))
      out.push(`the receipt does not say the held document got no response and passed through no route handler: ${JSON.stringify(evidence.documents).slice(0, 400)}`);
    if (evidence.generatedDocument?.unavailable !== 'requested URL belongs to another origin')
      out.push('the preview build was attributed to the separate holding server');
    if (typeof evidence.server?.coversWindow !== 'boolean' || !evidence.server.window || !Array.isArray(evidence.server.matchingFirst) || !(evidence.server.lag?.maxMs >= 0))
      out.push(`the receipt lost the preview server's record: ${JSON.stringify(evidence.server).slice(0, 400)}`);
    if (!(evidence.testProcessLag?.maxMs >= 0) || evidence.engine?.name !== engine.name() || !evidence.engine.version || evidence.evidenceError)
      out.push(`the receipt lost the test process's lag, the engine or its own completeness: ${JSON.stringify({ lag: evidence.testProcessLag, engine: evidence.engine, evidenceError: evidence.evidenceError })}`);
  }
  if (!stallControl.requests.some(r => r.line === 'GET /navigation-control/held HTTP/1.1'))
    out.push(`the held request never reached the holding server, so the stall was not the one planted: ${JSON.stringify(stallControl.requests)}`);
  if (browser.contexts().includes(stallControl.context)) out.push('the part stopped by the stall left its browser context open');
  const skipped = parts.filter((_, k) => k !== i && !finished[k]).map(([name]) => name);
  if (skipped.length) out.push(`parts after the stall did not finish: ${skipped.join(', ')}`);
  return out.map(problem => `failed to reject planted navigation stall: ${problem}`);
}

/** Wait for the page as its reader sees it, the state the checks read: loaded, the site's kit scripts and `modules` (a
 * page's own, such as its demo's) run or failed, then painted. Not for a quiet network: Playwright discourages
 * networkidle, and WebKit on CI once waited 30 s for it on a page that had loaded (/docs/vision, #154). Importing a
 * module the page has already asked for makes no second request and settles once the module has run. The page's own
 * .then on it (site.js starting the diagrams) may still be queued then in Chrome, where the load event does not wait
 * for dynamic imports (#225 review), so a task turn and the two frames of painted() follow. */
async function settled(page, ...modules) {
  const kit = await page.evaluate(urls => Promise.race([Promise.allSettled(urls.map(u => import(u))).then(() => 'ran'),
    new Promise(ok => setTimeout(ok, 15000, 'stuck'))]).then(r => new Promise(ok => setTimeout(ok, 0, r))), [...SITE_KIT, ...modules]);
  if (kit !== 'ran') throw new Error(`${page.url()}: the kit scripts neither ran nor failed within 15 s`);
  await painted(page);
}

/** Stylesheets and fonts in, then two frames. With JavaScript off, Playwright can still run code in the page, but not
 * wait on a promise there. In WebKit, document.fonts.ready waits for the load event, which there waits for the page's
 * dynamic imports (nav.js, held back in foldProblems), so the fonts' status is what counts. */
function painted(page, js = true) {
  return !js ? page.waitForTimeout(150) :
    page.waitForFunction(() => [...document.querySelectorAll('link[rel=stylesheet]')].every(l => l.sheet) && document.fonts.status === 'loaded',
      null, { timeout: 10000 }).then(() => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))));
}

/** The fan-curve explorer (the kit's <cad-fan-curve>) on /docs/fans, at phone and desktop widths, under the site CSP:
 * the fan vectors run again in this browser engine; the element replaces its still at exactly the reserved size (no
 * layout shift), and on a desktop its live chart puts the operating point where the still has it; its panel never
 * overflows, also after the controls change; every control has a label; the keyboard on the system slider moves the
 * point into the stall region and the tiles say so; the voltage and arrangement radios, pressed and held the way a
 * person presses them (#211), change the curve and the verdict; the hover line reads both curves; its tile text fits;
 * its colours keep their contrast in light and dark; its status line speaks after an input but not on page load; no
 * console or CSP errors. */
async function fanCurveProblems() {
  const out = [], route = '/docs/fans';
  const frames = (page, count = 3) => page.evaluate(count => new Promise(done => {
    let n = 0;
    const next = () => (++n >= count ? done() : requestAnimationFrame(next));
    requestAnimationFrame(next);
  }), count);
  // a press that lasts a few frames, as a person's does, on the label of a radio (#211: a quick click hides a redraw)
  const hold = async (page, locator) => {
    await locator.hover();
    await page.mouse.down();
    await frames(page, 3);
    await page.mouse.up();
  };
  const contrast = (page, selector, attr = 'color') => page.evaluate(([sel, at]) => {
    const rgb = c => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const lum = c => { const [r, g, b] = rgb(c).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const el = document.querySelector(sel);
    let bg = el, back = 'rgba(0, 0, 0, 0)';
    while (bg && /rgba\(.*, 0\)|transparent/.test(back = getComputedStyle(bg).backgroundColor)) bg = bg.parentElement;
    const fore = at === 'color' ? getComputedStyle(el).color : getComputedStyle(el).fill;
    const [l1, l2] = [lum(fore), lum(back)].sort((x, y) => y - x);
    return (l1 + 0.05) / (l2 + 0.05);
  }, [selector, attr]);
  const overflow = demo => demo.locator('.fc-panel').evaluate(p => {
    const box = p.getBoundingClientRect();
    return { over: p.scrollHeight - p.clientHeight, out: [...p.querySelectorAll('*')].filter(n => n.getClientRects().length &&
      n.getBoundingClientRect().bottom > box.bottom + 0.5 && getComputedStyle(n).position !== 'absolute').length };
  });
  const vectors = JSON.parse(await readFile(path.join(root, 'tests/fixtures/formula-vectors.json'), 'utf8'));
  const fans = vectors.cases.filter(c => /^fan|^systemCoefficient$/.test(c.js) && !c.raises);
  const still = await readFile(path.join(root, 'docs/img/thermal/fan-curve-explorer.svg'), 'utf8');
  const stillPoint = still.match(/data-part="point" cx="([\d.]+)" cy="([\d.]+)"/).slice(1).join();
  for (const width of [360, 1366]) {
    const height = {};
    for (const script of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const seen = [], say = s => seen.push(s);
      page.on('console', m => { if (m.type() === 'error' && script) say(`console: ${m.text()}`); });
      page.on('pageerror', e => say(`page error: ${e.message}`));
      await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`)));
      if (!script) await page.route('**/kit/calculators/fan-curve.js', r => r.abort());
      await navigate(page, base + route);
      await settled(page, '/kit/calculators/fan-curve.js');
      const demo = page.locator('cad-fan-curve');
      await demo.scrollIntoViewIfNeeded();
      height[script] = (await demo.boundingBox())?.height;
      if (!script) {
        const img = await demo.locator(':scope > img').evaluate(i => i.complete && i.naturalWidth > 0).catch(() => false);
        if (!img) say('no still image before the script loads');
      } else if (!(await demo.locator('svg [data-part=point]').count())) say('the live chart did not render');
      else {
        if (width === 1366) {
          // the port in this engine, on the fan golden vectors (the Node test runs them in V8 only): bit for bit
          const wrong = await page.evaluate(async cases => {
            const fx = await import('/kit/calculators/formulas.js');
            return cases.filter(c => JSON.stringify(fx[c.js](...c.args)) !== JSON.stringify(c.expected)).map(c => c.js);
          }, fans);
          if (wrong.length) say(`the port differs from the Python in this engine on ${wrong.length} fan vectors: ${wrong.slice(0, 3).join('; ')}`);
          const live = await demo.locator('[data-part=point]').evaluate(c => [c.getAttribute('cx'), c.getAttribute('cy')].join());
          if (live !== stillPoint) say(`the live chart's operating point (${live}) is not the still's (${stillPoint})`);
        }
        const panel = await overflow(demo);
        if (panel.over > 0 || panel.out) say(`the panel overflows (${panel.over}px, ${panel.out} elements)`);
        const unlabelled = await demo.evaluate(d => [...d.querySelectorAll('input')].filter(i => !i.labels?.length).map(i => i.name));
        if (unlabelled.length) say(`controls without a label: ${unlabelled.join(', ')}`);
        const tile = k => demo.locator(`[data-out=${k}]`).textContent();
        const status = () => demo.locator('.fc-status').textContent();
        if (await status()) say('the status line spoke before anyone touched the demo');
        if ((await tile('flow')) !== '150 m³/h' || (await tile('verdict')) !== 'Clear of stall') say(`the default reads ${await tile('flow')}, ${await tile('verdict')}`);
        // the page follows the reader's system and the theme button (#305); the element follows the page
        // (the button is pressed from script, so the keyboard focus the steps below use stays where it is; the theme pass
        // presses it for real)
        const themed = async t => page.waitForFunction(([el, want]) => el.dataset.theme === want, [await demo.elementHandle(), t], { timeout: 3000 }).then(() => true, () => false);
        await page.emulateMedia({ colorScheme: 'dark' });
        if (!(await themed('dark'))) say('the demo stayed light on a dark page');
        await page.evaluate(() => document.querySelector('.theme-toggle').click());   // the reader picks light
        if (!(await themed('light'))) say('the demo did not follow the theme button to light');
        await page.evaluate(() => document.querySelector('.theme-toggle').click());   // and back to dark, the system's
        if (!(await themed('dark'))) say('the demo did not follow the theme button back to dark');
        for (const theme of ['light', 'dark']) {
          await demo.evaluate((d, t) => d.setAttribute('theme', t), theme);
          if ((await demo.getAttribute('data-theme')) !== theme) say(`theme="${theme}" is not applied`);
          for (const [sel, at, min] of [['cad-fan-curve .fc-tile b', 'color', 4.5], ['cad-fan-curve .fc-note', 'color', 4.5],
            ['cad-fan-curve .fc-tile span:not(.fc-k)', 'color', 4.5], ['cad-fan-curve [data-part=point-label]', 'fill', 4.5]]) {
            const ratio = await contrast(page, sel, at);
            if (!(ratio >= min)) say(`${theme}: ${sel} has a contrast of ${ratio.toFixed(2)}, under ${min}`);
          }
        }
        await demo.evaluate(d => d.removeAttribute('theme'));
        await page.emulateMedia({ colorScheme: 'light' });
        if (!(await themed('light'))) say('the demo stayed dark after the system went light');
        // the tiles' words fit for every kind of result (one line each at desktop width, cut with an ellipsis if not)
        for (const attrs of [['16', '2', '4', 'parallel'], ['8', '60', '4', 'series'], ['12', '25', '2', 'parallel'], ['12', '60', '1', 'parallel'], ['12', '12', '1', 'parallel']]) {
          const cut = await demo.evaluate((d, a) => {
            ['fan', 'system', 'count', 'arrangement'].forEach((k, i) => d.setAttribute(k, a[i]));
            return [...d.querySelectorAll('.fc-tile b, .fc-tile span')].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent);
          }, attrs);
          if (cut.length) say(`${attrs}: tile text cut off: ${cut.join('; ')}`);
          const after = await overflow(demo);
          if (after.over > 0 || after.out) say(`${attrs}: the panel overflows (${after.over}px, ${after.out} elements)`);
        }                                                                               // ends on the page's state
        // the keyboard: the system slider from 12 to 25 Pa at 100 m³/h puts one fan in its stall region
        const slider = page.getByRole('slider', { name: /^System: pressure drop/ });
        await slider.focus();
        for (let i = 0; i < 13; i++) await slider.press('ArrowRight');
        if (!/pascals/.test(await slider.getAttribute('aria-valuetext') || '')) say('the system slider has no spoken value');
        if ((await tile('flow')) !== '112 m³/h' || (await tile('verdict')) !== 'In stall') say(`25 Pa reads ${await tile('flow')}, ${await tile('verdict')}, not 112 m³/h in stall`);
        if ((await demo.locator('[data-out=verdict-tile]').getAttribute('data-verdict')) !== 'poor') say('the stall verdict is not marked as a warning');
        // two fans: in parallel each still stalls; in series the pair runs clear (radios pressed and held)
        const fansSlider = page.getByRole('slider', { name: /^Fans/ });
        await fansSlider.focus();
        await fansSlider.press('ArrowRight');
        await hold(page, demo.locator('label', { hasText: 'Series' }));
        if (!(await page.getByRole('radio', { name: 'Series' }).isChecked()) || (await tile('flow')) !== '148 m³/h' || (await tile('verdict')) !== 'Clear of stall')
          say(`two in series at 25 Pa read ${await tile('flow')}, ${await tile('verdict')}, not 148 m³/h clear of stall`);
        await hold(page, demo.locator('label', { hasText: 'Parallel' }));
        if ((await tile('flow')) !== '140 m³/h' || (await tile('verdict')) !== 'In stall') say(`two in parallel at 25 Pa read ${await tile('flow')}, ${await tile('verdict')}`);
        if (!(await demo.locator('[data-part=single]').count())) say('with two fans, one fan\'s curve is not drawn');
        const curve = await demo.locator('[data-part=fan]').getAttribute('points');
        await hold(page, demo.locator('label', { hasText: '16 V' }));
        if ((await demo.locator('[data-part=fan]').getAttribute('points')) === curve || !(await page.getByRole('radio', { name: '16 V' }).isChecked())) say('the 16 V curve did not replace the 12 V one');
        const moved = await overflow(demo);
        if (moved.over > 0 || moved.out) say(`after the controls changed, the panel overflows (${moved.over}px, ${moved.out} elements)`);
        // the hover line reads the fan and the system at the flow under the pointer
        const chart = await demo.locator('.fc-figure svg').boundingBox();
        await page.mouse.move(chart.x + chart.width * 0.5, chart.y + chart.height * 0.5);
        await frames(page, 2);
        const hover = await demo.locator('[data-part=hover]').evaluate(g => ({ shown: g.getAttribute('visibility'), text: g.querySelector('text').textContent }));
        if (hover.shown !== 'visible' || !/^\d+ m³\/h: fan (–|[\d.]+ Pa) · system [\d.]+ Pa$/.test(hover.text)) say(`the hover line reads "${hover.text}" (${hover.shown})`);
        await page.waitForFunction(() => document.querySelector('cad-fan-curve .fc-status')?.textContent,
          null, { timeout: 3000 }).catch(() => say('the status line does not announce the result after an input'));
        const after = (await demo.boundingBox())?.height;
        if (!(Math.abs(after - height[script]) < 0.5)) say(`the explorer changed height with its controls (${height[script]}px, then ${after}px)`);
      }
      for (const s of seen) out.push(`${width}px ${route} fan curve${script ? '' : ' (before its script)'}: ${s}`);
      await page.close();
    }
    if (!(Math.abs(height.true - height.false) < 0.5)) out.push(`${width}px fan curve: ${height.false}px tall before its script, ${height.true}px after`);
  }
  // Over 700 ms (the announcement delay) with no input, the polite live region stays empty on page load.
  const quiet = await browser.newPage();
  await navigate(quiet, base + route);
  await settled(quiet, '/kit/calculators/fan-curve.js');
  await quiet.waitForTimeout(800);
  if (await quiet.locator('cad-fan-curve .fc-status').textContent()) out.push('the fan-curve status line spoke on page load');
  await quiet.close();
  return out;
}

/** One of EXPLORERS on its page, at phone and desktop widths, under the site CSP: its golden vectors run again in this
 * engine; it replaces its still at exactly the reserved size (no layout shift), and on a desktop its live figure has
 * the still's geometry; its panel never overflows and its tile text fits, for the default and for extreme settings;
 * every control has a label; the keyboard on a slider changes the verdict; a radio pressed and held the way a person
 * presses it (#211) changes the result; its colours keep their contrast in light and dark, and it stays light on the
 * light site; its status line speaks after an input but not on page load; no console or CSP errors. */
async function explorerProblems(x) {
  const out = [], { tag, prefix: px, route } = x, name = tag.replace(/^cad-/, '');
  const frames = (page, count = 3) => page.evaluate(count => new Promise(done => {
    let n = 0;
    const next = () => (++n >= count ? done() : requestAnimationFrame(next));
    requestAnimationFrame(next);
  }), count);
  const hold = async (page, locator) => {
    await locator.hover();
    await page.mouse.down();
    await frames(page, 3);
    await page.mouse.up();
  };
  const contrast = (page, selector, attr = 'color') => page.evaluate(([sel, at]) => {
    const rgb = c => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const lum = c => { const [r, g, b] = rgb(c).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const el = document.querySelector(sel);
    let bg = el, back = 'rgba(0, 0, 0, 0)';
    while (bg && /rgba\(.*, 0\)|transparent/.test(back = getComputedStyle(bg).backgroundColor)) bg = bg.parentElement;
    const fore = at === 'color' ? getComputedStyle(el).color : getComputedStyle(el).fill;
    const [l1, l2] = [lum(fore), lum(back)].sort((a, b) => b - a);
    return (l1 + 0.05) / (l2 + 0.05);
  }, [selector, attr]);
  const overflow = demo => demo.locator(`.${px}-panel`).evaluate(p => {
    const box = p.getBoundingClientRect();
    return { over: p.scrollHeight - p.clientHeight, out: [...p.querySelectorAll('*')].filter(n => n.getClientRects().length &&
      n.getBoundingClientRect().bottom > box.bottom + 0.5 && getComputedStyle(n).position !== 'absolute').length };
  });
  const vectors = JSON.parse(await readFile(path.join(root, 'tests/fixtures', x.fixture || 'formula-vectors.json'), 'utf8'));
  const cases = x.cases ? x.cases(vectors) : vectors.cases.filter(c => x.vectors.test(c.js) && !c.raises);
  const still = await readFile(path.join(root, x.still), 'utf8');
  const stillPart = still.match(new RegExp(`data-part="${x.part}" ${x.attr}="([^"]*)"`))?.[1];
  const touch = (x.touchWidths || []).map(width => ({ width, hasTouch: true }));
  for (const { width, hasTouch = false } of [{ width: 360 }, { width: 1366 }, ...touch]) {
    const height = {};
    for (const script of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch });
      const seen = [], say = s => seen.push(s);
      page.on('console', m => { if (m.type() === 'error' && script) say(`console: ${m.text()}`); });
      page.on('pageerror', e => say(`page error: ${e.message}`));
      await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`)));
      if (!script) await page.route(`**/kit/calculators/${x.script}.js`, r => r.abort());
      await navigate(page, base + route);
      await settled(page, `/kit/calculators/${x.script}.js`);
      const demo = page.locator(tag);
      await demo.scrollIntoViewIfNeeded();
      height[script] = (await demo.boundingBox())?.height;
      if (!script) {
        const img = await demo.locator(':scope > img').evaluate(i => i.complete && i.naturalWidth > 0).catch(() => false);
        if (!img) say('no still image before the script loads');
      } else if (!(await demo.locator(`svg [data-part=${x.part}]`).count())) say('the live figure did not render');
      else {
        if (width === 1366) {
          // the port in this engine, on its golden vectors (the Node test runs them in V8 only): bit for bit
          const got = await page.evaluate(async ([cs, port, call]) => {
            const fx = await import(`/kit/calculators/${port}`);
            return cs.map(c => JSON.stringify(fx[call || c.js](...c.args)));
          }, [cases, x.port || 'formulas.js', x.call]);
          const wrong = cases.filter((c, i) => (x.pick ? JSON.stringify(x.pick(JSON.parse(got[i]))) : got[i]) !== JSON.stringify(c.expected)).map(c => c.js || x.call);
          if (cases.length < 20) say(`only ${cases.length} vectors`);
          if (wrong.length) say(`the port differs from the Python in this engine on ${wrong.length} vectors: ${wrong.slice(0, 3).join('; ')}`);
          const live = await demo.locator(`[data-part=${x.part}]`).getAttribute(x.attr);
          if (live !== stillPart) say(`the live figure's ${x.part} (${live}) is not the still's (${stillPart})`);
        }
        const panel = await overflow(demo);
        if (panel.over > 0 || panel.out) say(`the panel overflows (${panel.over}px, ${panel.out} elements)`);
        const unlabelled = await demo.evaluate(d => [...d.querySelectorAll('input, select')].filter(i => !i.labels?.length).map(i => i.name));
        if (unlabelled.length) say(`controls without a label: ${unlabelled.join(', ')}`);
        const tile = k => demo.locator(`[data-out=${k}]`).textContent();
        const status = () => demo.locator(`.${px}-status`).textContent();
        if (await status()) say('the status line spoke before anyone touched the demo');
        for (const [k, want] of Object.entries(x.start)) if ((await tile(k)) !== want) say(`the default reads ${k} ${await tile(k)}, not ${want}`);
        // the page follows the reader's system and the theme button (#305); the element follows the page
        // (the button is pressed from script, so the keyboard focus the steps below use stays where it is; the theme pass
        // presses it for real)
        const themed = async t => page.waitForFunction(([el, want]) => el.dataset.theme === want, [await demo.elementHandle(), t], { timeout: 3000 }).then(() => true, () => false);
        await page.emulateMedia({ colorScheme: 'dark' });
        if (!(await themed('dark'))) say('the demo stayed light on a dark page');
        await page.evaluate(() => document.querySelector('.theme-toggle').click());   // the reader picks light
        if (!(await themed('light'))) say('the demo did not follow the theme button to light');
        await page.evaluate(() => document.querySelector('.theme-toggle').click());   // and back to dark, the system's
        if (!(await themed('dark'))) say('the demo did not follow the theme button back to dark');
        for (const theme of ['light', 'dark']) {
          await demo.evaluate((d, t) => d.setAttribute('theme', t), theme);
          if ((await demo.getAttribute('data-theme')) !== theme) say(`theme="${theme}" is not applied`);
          for (const c of x.contrast) {
            const [sel, at] = Array.isArray(c) ? c : [c, 'color'];
            const ratio = await contrast(page, `${tag} ${sel}`, at);
            if (!(ratio >= 4.5)) say(`${theme}: ${sel} has a contrast of ${ratio.toFixed(2)}, under 4.5`);
          }
        }
        await demo.evaluate(d => d.removeAttribute('theme'));
        await page.emulateMedia({ colorScheme: 'light' });
        if (!(await themed('light'))) say('the demo stayed dark after the system went light');
        // the panel holds and the tiles' words fit for extreme settings (the last is the page's own)
        const original = await demo.evaluate(d => Object.fromEntries([...d.attributes].map(a => [a.name, a.value])));
        for (const [i, shape] of x.shapes.entries()) {
          const cut = await demo.evaluate((d, [a, o]) => {
            for (const k of d.constructor.observedAttributes) if (k !== 'theme') {
              if (k in a) d.setAttribute(k, a[k]); else if (k in o) d.setAttribute(k, o[k]); else d.removeAttribute(k);
            }
            return [...d.querySelectorAll('[class$=-tile] b, [class$=-tile] span')].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent);
          }, [shape, original]);
          if (cut.length) say(`${JSON.stringify(shape)}: tile text cut off: ${cut.join('; ')}`);
          const note = x.notes?.[i] && await demo.locator(`.${px}-note`).textContent();
          if (note && !x.notes[i].test(note)) say(`${JSON.stringify(shape)}: the note reads "${note}", not ${x.notes[i]}`);
          const after = await overflow(demo);
          if (after.over > 0 || after.out) say(`${JSON.stringify(shape)}: the panel overflows (${after.over}px, ${after.out} elements)`);
        }
        // the keyboard on a slider changes the verdict
        const slider = page.getByRole('slider', { name: x.slider.name });
        await slider.focus();
        for (let i = 0; i < x.slider.presses; i++) await slider.press('ArrowRight');
        if (!x.slider.spoken.test(await slider.getAttribute('aria-valuetext') || '')) say('the slider has no spoken value');
        if ((await tile('verdict')) !== x.slider.verdict || (await tile(x.slider.tile[0])) !== x.slider.tile[1])
          say(`after the slider: ${await tile('verdict')}, ${x.slider.tile[0]} ${await tile(x.slider.tile[0])}`);
        if ((await demo.locator('[data-out=verdict-tile]').getAttribute('data-verdict')) !== 'fail') say('the fail is not marked');
        // a radio, pressed and held
        const read = () => x.radio.changes ? tile(x.radio.changes) : demo.locator(`[data-part=${x.radio.part}]`).getAttribute('d');
        const before = await read();
        await hold(page, demo.locator('label', { hasText: x.radio.label }));
        if (!(await page.getByRole('radio', { name: x.radio.label }).isChecked()) || !x.radio.check(before, await read()))
          say(`pressing "${x.radio.label}" did not change the result (${before}, then ${await read()})`);
        const moved = await overflow(demo);
        if (moved.over > 0 || moved.out) say(`after the controls changed, the panel overflows (${moved.over}px, ${moved.out} elements)`);
        await page.waitForFunction(sel => document.querySelector(sel)?.textContent, `${tag} .${px}-status`, { timeout: 3000 })
          .catch(() => say('the status line does not announce the result after an input'));
        const after = (await demo.boundingBox())?.height;
        if (!(Math.abs(after - height[script]) < 0.5)) say(`the explorer changed height with its controls (${height[script]}px, then ${after}px)`);
      }
      for (const s of seen) out.push(`${width}px ${route} ${name}${script ? '' : ' (before its script)'}: ${s}`);
      await page.close();
    }
    if (!(Math.abs(height.true - height.false) < 0.5)) out.push(`${width}px ${name}: ${height.false}px tall before its script, ${height.true}px after`);
  }
  const quiet = await browser.newPage();
  await navigate(quiet, base + route);
  await settled(quiet, `/kit/calculators/${x.script}.js`);
  await quiet.waitForTimeout(800);
  if (await quiet.locator(`${tag} .${px}-status`).textContent()) out.push(`the ${name} status line spoke on page load`);
  await quiet.close();
  return out;
}

/** Diagrams drawn by the build (#132, tools/site/compiler/site-diagrams.mjs). Drawn in the reader's browser, a diagram near the top
 * moved the page twice as it loaded (0.58 on /lessons/process/agent-process at 360 px, 0.10 on /docs/style-guide at
 * 1366 px); Google calls a page good under 0.1. On the pages below, at phone and desktop widths: the layout shift while
 * the page loads stays under DIAGRAM_SHIFT (Chrome; WebKit does not report shifts), the diagrams show with script off,
 * each the same size as with script on (so the script changes no diagram, anywhere on the page, in either engine), the
 * sideways-scroll hint shows exactly when its diagram overflows, without script too, and no page downloads Mermaid
 * (DIAGRAM_SHIFT is set at the top, with the routes). */
async function drawnDiagramProblems() {
  const out = await diagramNavigationControl();
  const PAGES = ['/docs/toolkit', '/docs/style-guide', '/docs/vision', '/lessons/process/agent-process',
    ...['.agents/skills/cad-motion-validation/README.md', 'software/cadagent/README.md', 'docs/img/motion/README.md', 'tests/README.md']
      .map(file => '/' + folderMapPath(file).replace(/\.md$/, ''))];
  // the figures the page shows: each block is drawn in both themes and the page's CSS hides the other one (#305)
  const boxes = page => page.$$eval('.cad-diagram', figs => figs.filter(f => getComputedStyle(f).display !== 'none').map(f => {
    const r = f.getBoundingClientRect(), svg = f.querySelector('.cad-diagram-view svg')?.getBoundingClientRect();
    const view = f.querySelector('.cad-diagram-view'), hint = f.querySelector('.cad-diagram-hint');
    return { state: f.dataset.state, box: [r.width, r.height].map(n => Math.round(n * 2) / 2), svg: svg && [svg.width, svg.height],
      overflows: view.scrollWidth > view.clientWidth + 1, hint: hint.getBoundingClientRect().height > 0 && getComputedStyle(hint).display !== 'none',
      clipped: hint.scrollHeight > hint.clientHeight + 1 };
  }));
  for (const [width, colorScheme] of [[320, 'light'], [360, 'light'], [1366, 'light'], [360, 'dark'], [1366, 'dark']]) for (const route of PAGES) {
    const where = `${width}px ${colorScheme} ${route}`;
    const { before, stillThemes, phoneProblems } = await withDiagramPage({ viewport: { width, height: 800 }, javaScriptEnabled: false, colorScheme }, async off => {
      await navigate(off, base + route, { waitUntil: 'load', timeout: 30000 }, { where: `${where}, JavaScript disabled`, viewport: { width, height: 800 }, javaScriptEnabled: false });
      await off.evaluate(() => document.fonts.ready);
      return { before: await boxes(off),
        phoneProblems: width <= 360 && route.startsWith('/repo/folders/') ? await folderMapPhoneProblems(off, `${where}, JavaScript disabled`) : [],
        stillThemes: await off.$$eval('.cad-diagram', figs => figs.filter(f => getComputedStyle(f).display !== 'none').map(f => f.dataset.theme)) };
    });
    out.push(...phoneProblems);
    if (stillThemes.some(t => t !== colorScheme)) out.push(`${where}: without script, it shows diagrams drawn for ${[...new Set(stillThemes)].join(' and ')}`);
    const { runtime, after, shift } = await withDiagramPage({ viewport: { width, height: 800 }, colorScheme }, async page => {
      const runtime = [];
      page.on('request', r => { if (/mermaid\.min\.js/.test(r.url())) runtime.push(r.url()); });
      await page.addInitScript(() => {
        window.__shift = 0;
        if (PerformanceObserver.supportedEntryTypes?.includes('layout-shift'))
          new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shift += e.value; })
            .observe({ type: 'layout-shift', buffered: true });
      });
      // Measured once the kit has adopted every drawn figure and none is being drawn again, so a Mermaid download, if
      // any, has happened (not at networkidle: in WebKit on CI it never came on /docs/vision, #154).
      await navigate(page, base + route, { waitUntil: 'load', timeout: 30000 }, { where: `${where}, JavaScript enabled`, viewport: { width, height: 800 }, javaScriptEnabled: true });
      await settled(page);
      await page.waitForFunction(() => !document.querySelector('pre.mermaid, code.language-mermaid') &&
        [...document.querySelectorAll('.cad-diagram')].every(f => f.dataset.state === 'ready' || f.dataset.state === 'error'), null, { timeout: 20000 })
        .catch(() => out.push(`${where}: diagrams did not finish drawing`));
      return { runtime, after: await boxes(page), shift: await page.evaluate(() => window.__shift) };
    });
    if (!before.length) { out.push(`${where}: no diagram on the page`); continue; }
    if (shift > DIAGRAM_SHIFT) out.push(`${where}: the page moved by ${shift.toFixed(3)} while it loaded (limit ${DIAGRAM_SHIFT})`);
    if (runtime.length) out.push(`${where}: downloaded Mermaid (${runtime.length}x), though the build drew every diagram`);
    before.forEach((b, i) => {
      if (b.state !== 'ready' || !b.svg || b.svg[0] < 100 || b.svg[1] < 30) out.push(`${where}: diagram ${i + 1} does not show without script (${JSON.stringify(b)})`);
      const a = after[i];
      if (!a || a.box.join() !== b.box.join()) out.push(`${where}: diagram ${i + 1} is ${b.box.join(' x ')} px without script and ${a?.box.join(' x ')} px with it`);
      for (const [label, m] of [['without script', b], ['with script', a]])
        if (m && m.hint !== m.overflows) out.push(`${where}: diagram ${i + 1} ${m.overflows ? 'overflows' : 'fits'} but its scroll hint is ${m.hint ? 'shown' : 'hidden'} ${label}`);
        else if (m?.hint && m.clipped) out.push(`${where}: diagram ${i + 1}'s scroll hint is cut off ${label}`);
    });
  }
  return out;
}

/** Real phone reader contract: labels keep their drawn size, the page fits, and wide drawings remain reachable. */
async function folderMapPhoneProblems(page, where) {
  const problems = [];
  const documentWidth = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  if (documentWidth.scroll > documentWidth.width + 1) problems.push(`${where}: the document scrolls sideways`);
  const views = page.locator('.cad-diagram-view');
  let checkedKeyboard = false;
  for (let i = 0; i < await views.count(); i++) {
    const view = views.nth(i);
    if (!await view.isVisible()) continue;
    const measured = await view.evaluate(v => {
      const svg = v.querySelector('svg'), hint = v.closest('.cad-diagram').querySelector('.cad-diagram-hint');
      const wide = v.scrollWidth > v.clientWidth + 1;
      const shown = !!hint && hint.getBoundingClientRect().height > 0 && getComputedStyle(hint).display !== 'none';
      const scale = svg ? svg.getBoundingClientRect().width / svg.viewBox.baseVal.width : 0;
      const start = v.scrollLeft;
      v.scrollLeft = v.scrollWidth;
      const reachesEnd = v.scrollLeft >= v.scrollWidth - v.clientWidth - 1;
      const lastPixel = svg && svg.getBoundingClientRect().right <= v.getBoundingClientRect().right + 1;
      v.scrollLeft = start;
      return { wide, shown, scale, reachesEnd, lastPixel, focusable: v.tabIndex === 0,
        named: !!v.getAttribute('aria-label'), scrollable: ['auto', 'scroll'].includes(getComputedStyle(v).overflowX),
        clippedHint: shown && hint.scrollHeight > hint.clientHeight + 1 };
    });
    if (Math.abs(measured.scale - 1) > 0.01) problems.push(`${where}: diagram ${i + 1} shrinks its labels or has no drawing`);
    if (measured.wide !== measured.shown || measured.clippedHint) problems.push(`${where}: diagram ${i + 1} has a missing or clipped scroll hint`);
    if (!measured.focusable || !measured.named || !measured.scrollable) problems.push(`${where}: diagram ${i + 1} is not an accessible horizontal scroller`);
    if (measured.wide && (!measured.reachesEnd || !measured.lastPixel)) problems.push(`${where}: diagram ${i + 1} cannot expose its last branch`);
    // Native keyboard access is exercised once on each wide detail page, in both themes. Every drawing's full
    // range is checked above; this does not synthesize scrolling in place of the keyboard interaction.
    if (measured.wide && measured.focusable && measured.scrollable && !checkedKeyboard) {
      checkedKeyboard = true;
      await view.evaluate(v => { v.scrollLeft = 0; });
      // Reveal the target before focusing it, so native vertical focus scrolling does not overlap this key test.
      await view.scrollIntoViewIfNeeded();
      // The trace starts before the focus, so the focus and the key stay next to each other as the check always had them.
      const trace = await keyboardTraceStart(view);
      if (trace.error) problems.push(`${where}: the keyboard check could not start its record in the page (${trace.error})`);
      else {
        await view.focus();
        await page.keyboard.press('ArrowRight');
        const result = await keyboardVerdict(view, trace);
        if (result.verdict === 'pending') problems.push(`${where}: the page did not answer for 30 s after ArrowRight`);
        else if (result.verdict === 'still') {
          problems.push(`${where}: the focused diagram does not scroll with ArrowRight within 1000 ms (${result.detail})`);
          await keyboardFailureEvidence(page, view, where, { ...trace, verdict: result });
        }
      }
      await view.evaluate(v => { window.__cadKeyboardTrace?.stop(); delete window.__cadKeyboardTrace; v.scrollLeft = 0; v.blur(); });
    }
  }
  return problems;
}

/** Whether the focused view scrolled within 1000 ms of the key, on the page's own clock (performance.now).
 *
 * It passes ('scrolled') if and only if the page's own record shows scrollLeft above 0 no later than 1000 ms after the
 * key: the time of the view's first scroll event that leaves it above 0, or the time of a read made in the page (the
 * value read first, then performance.now(), in one page task) that saw it above 0, whichever is earlier. Both times
 * can only be at or after the scroll itself, so a scroll that starts after the bound can never pass. The key's time is
 * the page's own record of the ArrowRight keydown; with page JavaScript disabled the page's listeners do not run, so
 * the bound starts at the trace, read just before the focus (earlier, so stricter). Nothing here asks the page to draw:
 * the record is listeners and reads only, so the page keeps the rendering cadence a reader's page would have. It fails ('still') once the page's clock is
 * past the bound with no such record, or when the earliest record is past the bound. When a reply arrives no longer
 * matters: measured on the test process's clock, the bound also counted each reply's trip back, and in WebKit with the
 * other lane's load one evaluate took over 900 ms to answer, so the check failed although the page had scrolled within
 * 40 ms (#719). A page that gives no answer for 30 s is 'pending', reported as its own finding. */
async function keyboardVerdict(view, trace) {
  let result = { verdict: 'pending' }, earliestRead = null;
  const polls = [];
  await expect.poll(async () => {
    const sent = Date.now();
    const s = await view.evaluate(v => {
      const t = window.__cadKeyboardTrace;
      const left = v.scrollLeft, now = performance.now();   // the value first, so its time is at or after it
      return { now, left, listening: !!t?.listening, keyAt: t?.keyAt ?? null, firstScrollAt: t?.firstScrollAt ?? null };
    });
    if (s.left > 0) earliestRead ??= s.now;
    if (polls.length < 40) polls.push({ sent, received: Date.now(), pageNow: Math.round(s.now), left: s.left, keyAt: s.keyAt, firstScrollAt: s.firstScrollAt });
    const start = s.keyAt ?? trace.pageNow, bound = start + 1000;
    const seen = [s.firstScrollAt, earliestRead].filter(t => t !== null);
    const at = seen.length ? Math.min(...seen) : null;
    if (at === null && s.now < bound) return 'pending';
    const from = s.keyAt !== null ? 'the key' : 'just before the focus';
    result = at !== null && at <= bound ? { verdict: 'scrolled', ms: Math.round(at - start) }
      : { verdict: 'still', detail: `${at === null ? 'no scroll by' : `first seen scrolled at ${Math.round(at - start)} ms, after`} 1000 ms from ${from} on the page's clock${
        s.listening ? '' : '; page JavaScript off, from reads in the page only'}` };
    return result.verdict;
  }, { timeout: 30000, intervals: [100] }).not.toBe('pending').catch(() => {});
  return { ...result, polls };
}

/** The page's own record for the keyboard check above (#719), started before the focus: the time of the ArrowRight
 * keydown and the time of the view's first scroll event that leaves it above 0, which the verdict reads; and, for the
 * failure evidence only, the key, focus and scroll events the page sees (scrolls of any
 * element or of the document), with the view's and the window's position at each, until the check removes the
 * listeners. With page JavaScript disabled the listeners do not run (`listening` is false) and the record is empty.
 * Listeners only: no animation-frame loop or other work that would make the page draw frames it would not draw for a
 * reader, so a scroll that waits for a rendering update shows as it would for them. Whether the page was blocked can be
 * read afterwards only from the gaps between recorded event times and the test process's lag, not from frames. */
function keyboardTraceStart(view) {
  return view.evaluate(v => {
    const name = e => !e ? null : e === v ? 'the diagram view' : e === document ? 'document' : e === window ? 'window'
      : `${e.tagName?.toLowerCase()}${e.id ? '#' + e.id : ''}${typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).join('.') : ''}`;
    const t0 = performance.now(), events = [], controller = new AbortController(), signal = controller.signal;
    const log = e => { if (events.length < 60) events.push({ type: e.type, key: e.key, ms: Math.round(performance.now() - t0), trusted: e.isTrusted,
      target: name(e.target), prevented: e.defaultPrevented, active: name(document.activeElement), scrollLeft: v.scrollLeft, window: [scrollX, scrollY] }); };
    for (const type of ['keydown', 'keyup']) window.addEventListener(type, log, { signal });   // bubbling: after the page's own handlers
    for (const type of ['focusin', 'focusout']) window.addEventListener(type, log, { capture: true, signal });
    document.addEventListener('scroll', log, { capture: true, signal });   // scroll does not bubble; capture sees every scroller's
    const trace = window.__cadKeyboardTrace = { events, name, stop: () => controller.abort(), listening: false, keyAt: null, firstScrollAt: null };
    window.addEventListener('keydown', e => { if (e.key === 'ArrowRight') trace.keyAt ??= performance.now(); }, { capture: true, signal });
    v.addEventListener('scroll', () => { if (v.scrollLeft > 0) trace.firstScrollAt ??= performance.now(); }, { signal });
    // Whether this page runs listeners at all (not with page JavaScript disabled).
    const probe = () => { trace.listening = true; };
    v.addEventListener('cad-keyboard-probe', probe, { once: true, signal }); v.dispatchEvent(new Event('cad-keyboard-probe'));
    return { pageNow: performance.now(), at: new Date().toISOString(), active: name(document.activeElement), scrollLeft: v.scrollLeft, window: [scrollX, scrollY],
      tabindex: v.getAttribute('tabindex'), visualViewportScale: visualViewport?.scale ?? null, devicePixelRatio };
  }).catch(error => ({ error: error.message }));
}

async function keyboardFailureEvidence(page, view, where, before) {
  // At most this many failures in a run get the full evidence (3 s of waiting and a receipt each); the rest get the
  // snapshot at the failure only, so a regression that fails every check still ends inside the job's time limit.
  // Constants and counters live here and on globalThis, not in module variables: the parts run inside this module's
  // top-level await, before a declaration below them is initialised.
  const KEYBOARD_EVIDENCE_LIMIT = 5;
  try {
    const at = () => view.evaluate(v => {
      const cs = getComputedStyle(v), trace = window.__cadKeyboardTrace;
      return { at: new Date().toISOString(), scrollLeft: v.scrollLeft, scrollWidth: v.scrollWidth, clientWidth: v.clientWidth, active: trace?.name(document.activeElement),
        viewFocused: document.activeElement === v, focusVisible: v.matches(':focus-visible'), documentFocused: document.hasFocus(),
        overflowX: cs.overflowX, scrollBehavior: cs.scrollBehavior, rootScrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
        scrollSnapType: cs.scrollSnapType, window: [scrollX, scrollY], box: v.getBoundingClientRect().toJSON(), events: trace?.events ? [...trace.events] : null };
    });
    const atFailure = await at();
    // Event-loop lag of this test process over the last 5 s, to place the failure against the other lane's load.
    const testProcessLag = testLag.filter(l => l.at >= Date.now() - 5000);
    // The planted controls below always keep their evidence and do not use up the slots meant for real failures.
    const kept = where.startsWith('planted ') ? 0 : globalThis.__cadKeyboardEvidenceKept = (globalThis.__cadKeyboardEvidenceKept ?? 0) + 1;
    if (kept > KEYBOARD_EVIDENCE_LIMIT) {
      console.log(`Diagram keyboard failure evidence (${where}): full evidence skipped after ${KEYBOARD_EVIDENCE_LIMIT} failures; at the failure ${JSON.stringify({ before, atFailure, testProcessLag })}`);
      return;
    }
    // Only evidence; the check above has already failed. Does the drawing still move, late (a slow or stalled scroll
    // animation), or only once something makes the page paint again, or never (no scroll was started)? The repaint is a
    // change to the view's outline, put back after. Its limit: movedAfterRepaintMs set means "did not move for 2 s, then
    // moved within 1 s of the outline change"; it cannot tell a repaint that released the scroll from one that came at
    // the moment the scroll would have come anyway.
    const moved = timeout => {
      const from = Date.now();
      return expect.poll(() => view.evaluate(v => v.scrollLeft), { timeout }).toBeGreaterThan(0).then(() => Date.now() - from, () => null);
    };
    const lateMs = await moved(2000);
    let afterRepaintMs = null;
    if (lateMs === null) {
      const old = await view.evaluate(v => { const old = v.style.outlineOffset; v.style.outlineOffset = '5px'; return old; });
      try { afterRepaintMs = await moved(1000); }
      finally { await view.evaluate((v, old) => { v.style.outlineOffset = old; }, old); }
    }
    const siteRevision = JSON.parse(await readFile(path.join(dir, 'version.json'), 'utf8')).revision;
    const after = await at();
    const receipt = { where, url: page.url(), engine: browser.browserType().name(), browserVersion: browser.version(), siteRevision,
      helper: 'folderMapPhoneProblems keyboard check: focus, keyboard.press ArrowRight, keyboardVerdict (scrollLeft > 0 within 1000 ms of the key on the page clock)',
      before, atFailure, testProcessLag, movedLaterMs: lateMs, movedAfterRepaintMs: afterRepaintMs, after };
    const out = await mkdtemp(path.join(tmpdir(), 'cad-agent-diagram-keyboard-'));
    await writeFile(path.join(out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    console.log(`Diagram keyboard failure evidence (${where}): ${out} ${JSON.stringify({ before, atFailure: { ...atFailure, events: undefined },
      testProcessLag, movedLaterMs: lateMs, movedAfterRepaintMs: afterRepaintMs, events: after.events })}`);
  } catch (error) { console.log(`Diagram keyboard failure evidence (${where}) could not be kept: ${error.message}`); }
}

/** Counterexamples on an actual wide map: a screenshot that merely fits is not enough. */
async function folderMapPhoneControls(page) {
  const out = [], view = page.locator('.cad-diagram-view:visible').first();
  const original = await view.evaluate(v => ({ style: v.getAttribute('style'), tab: v.getAttribute('tabindex'),
    svgStyle: v.querySelector('svg').getAttribute('style') }));
  if (!await view.evaluate(v => v.scrollWidth > v.clientWidth + 1)) return ['phone scroller control needs an actual wide drawing'];
  for (const [fault, expected] of [['shrink', 'shrinks its labels'], ['focus', 'not an accessible'],
    ['overflow', 'not an accessible'], ['keyboard', 'does not scroll with ArrowRight'], ['late', 'does not scroll with ArrowRight']]) {
    try {
      await view.evaluate((v, fault) => {
        if (fault === 'shrink') v.querySelector('svg').style.width = `${v.querySelector('svg').viewBox.baseVal.width / 2}px`;
        if (fault === 'focus') v.tabIndex = -1;
        if (fault === 'overflow') v.style.overflowX = 'hidden';
        if (fault === 'keyboard') {
          v.__phoneControl = e => { if (e.key === 'ArrowRight') e.preventDefault(); };
          v.addEventListener('keydown', v.__phoneControl);
        }
        // Pins the bound: the key does not scroll, and the drawing moves 1500 ms later, which must still fail.
        if (fault === 'late') {
          v.__phoneControl = e => { if (e.key === 'ArrowRight') { e.preventDefault(); v.__phoneLate ??= setTimeout(() => { v.scrollLeft = 40; }, 1500); } };
          v.addEventListener('keydown', v.__phoneControl);
        }
      }, fault);
      const result = await folderMapPhoneProblems(page, `planted ${fault}`);
      if (!result.some(p => p.includes(expected))) out.push(`phone reader failed to reject planted ${fault}`);
    } finally {
      await view.evaluate((v, original) => {
        const restore = (element, name, value) => value === null ? element.removeAttribute(name) : element.setAttribute(name, value);
        restore(v, 'style', original.style); restore(v, 'tabindex', original.tab);
        restore(v.querySelector('svg'), 'style', original.svgStyle);
        if (v.__phoneControl) { v.removeEventListener('keydown', v.__phoneControl); delete v.__phoneControl; }
        if (v.__phoneLate) { clearTimeout(v.__phoneLate); delete v.__phoneLate; }
        v.scrollLeft = 0; v.blur();
      }, original);
    }
  }
  out.push(...await folderMapPhoneProblems(page, 'restored phone reader'));
  return out;
}

/** A failed iteration owns this context, not the other browser-test lane's pages. */
async function withDiagramPage(options, action, open = options => browser.newContext(options)) {
  const context = await open(options);
  let failed = false, failure;
  try { return await action(await context.newPage(), context); }
  catch (error) { failed = true; failure = error; throw error; }
  finally {
    try { await context.close(); }
    catch (cleanup) {
      if (failed) throw new AggregateError([failure, cleanup], `Diagram iteration failed: ${failure.message}; context cleanup failed: ${cleanup.message}`, { cause: failure });
      throw cleanup;
    }
  }
}

/** A real stylesheet stays pending through a short fixture timeout; the ordinary checks keep their 30 seconds. The
 * shared navigation (tests/site/navigation.mjs) must keep the browser's and the server's record of it and rethrow
 * Playwright's own TimeoutError. */
async function diagramNavigationControl() {
  const out = [], sentinel = await browser.newContext();
  let owned, release, held = false, caught, failed = false, failure;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    const neighbor = await sentinel.newPage();
    await navigate(neighbor, base + '/docs/style-guide', { waitUntil: 'load', timeout: 30000 }, { where: 'diagnostic neighbor, JavaScript enabled' });
    out.push(...await diagramCleanupControl(neighbor));
    try {
      await withDiagramPage({ viewport: { width: 360, height: 800 }, javaScriptEnabled: false, colorScheme: 'dark' }, async (page, context) => {
        owned = context;
        await context.route('**/web/site.css', async route => {
          held = true;
          await gate;
          await route.continue().catch(() => {}); // the owned context is closed after the expected navigation failure
        });
        await navigate(page, base + '/docs/style-guide?navigation-control=held', { waitUntil: 'load', timeout: 3000 }, { where: '360px dark /docs/style-guide, JavaScript disabled', viewport: { width: 360, height: 800 }, javaScriptEnabled: false, planted: true });
      });
    } catch (error) { caught = error; }
    const record = navigationFailure(caught), evidence = record?.evidence;
    if (!held) out.push('diagram navigation control did not reach the actual held stylesheet');
    if (!evidence?.pending.some(r => r.url.endsWith('/web/site.css')) || evidence.viewport?.width !== 360 ||
        !evidence.where.includes('dark') || !evidence.where.includes('JavaScript disabled') ||
        !evidence.dom?.styles?.some(s => s.path === '/web/site.css' && !s.sheet) || caught?.name !== 'TimeoutError' || record.error !== caught) {
      out.push('diagram navigation control lost the actual pending resource, iteration, DOM state or original error');
    }
    if (evidence?.url.includes('?')) out.push('diagram navigation diagnostics include query parameters');
    // The server's side of the same failure: it received and answered the document in full while the browser held
    // its stylesheet, so the record tells a browser-side stall from a server-side one (#686). (The stylesheet's own
    // absence is not asserted: the other lane's pages request the same path meanwhile.)
    const doc = evidence?.server?.matching?.at(-1);
    if (!doc || doc.status !== 200 || !doc.finishedAt || !/^[0-9a-f]{64}$/.test(doc.sha256 ?? '') || !(doc.receivedAt >= evidence.began) ||
        !evidence.server.keepAlive || evidence.server.coversWindow !== true || !evidence.server.coverage || !(evidence.server.openSockets >= 0) || !(evidence.testProcessLag?.maxMs >= 0)) {
      out.push(`diagram navigation control lost the preview server's record of the document: ${JSON.stringify(evidence?.server ?? null).slice(0, 400)}`);
    }
    const generated = evidence?.generatedDocument;
    if (!generated?.sha256 || generated.file !== '/docs/style-guide.html' || generated.sha256 !== doc?.responseBody?.sha256 ||
        generated.bytes !== doc?.responseBody?.bytes) out.push('generated style guide bytes differ from the matching preview response');
    if (browser.contexts().includes(owned)) out.push('diagram navigation failure retained its owned context');
    if (await neighbor.evaluate(() => document.readyState) !== 'complete') out.push('diagram cleanup disrupted another context');
  } catch (error) { failed = true; failure = error; throw error; }
  finally {
    release();
    const closed = await Promise.allSettled([owned, sentinel].filter(Boolean).map(context => Promise.resolve().then(() => context.close())));
    const errors = closed.filter(result => result.status === 'rejected').map(result => result.reason);
    if (errors.length) {
      if (failed) errors.unshift(failure);
      else if (caught) errors.unshift(caught); // retain the fixture's navigation evidence if its fallback cleanup fails
      if (errors.length === 1) throw errors[0];
      throw new AggregateError(errors, `Diagram control failed: ${errors.map(error => error.message).join('; ')}`, { cause: errors[0] });
    }
  }
  return out;
}

/** Plant API failures on real, privately owned contexts; the original failure and other lane must survive cleanup. */
async function diagramCleanupControl(neighbor) {
  const out = [];
  for (const mode of ['page setup', 'action and cleanup', 'cleanup only']) {
    const context = await browser.newContext(), close = context.close.bind(context), newPage = context.newPage.bind(context);
    const original = new Error(`planted ${mode} action failure`), cleanup = new Error(`planted ${mode} close failure`);
    original.navigation = { where: 'cleanup control' };
    let caught;
    try {
      if (mode === 'page setup') context.newPage = async () => { throw original; };
      else context.close = async () => { await close(); throw cleanup; };
      try {
        await withDiagramPage({}, async () => { if (mode === 'action and cleanup') throw original; }, async () => context);
      } catch (error) { caught = error; }
      if (mode === 'action and cleanup') {
        if (!(caught instanceof AggregateError) || caught.cause !== original || caught.errors[0] !== original ||
            caught.errors[1] !== cleanup || caught.cause.navigation !== original.navigation ||
            !caught.message.includes(original.message) || !caught.message.includes(cleanup.message)) {
          out.push('diagram cleanup lost the original failure, navigation evidence or cleanup error');
        }
      } else if (caught !== (mode === 'page setup' ? original : cleanup)) {
        out.push(`diagram ${mode} control lost its original error`);
      }
      if (browser.contexts().includes(context)) out.push(`diagram ${mode} failure retained its owned context`);
      if (await neighbor.evaluate(() => document.readyState) !== 'complete') out.push(`diagram ${mode} cleanup disrupted another context`);
    } finally {
      context.close = close; context.newPage = newPage;
      await close();
    }
  }
  return out;
}

/** A reference area page (#323, tools/site/compiler/site-references.mjs, web/references.js): the filters appear with the script,
 * narrow the table and keep the URL; a chart bar filters; a record linked by its id shows even when the URL filters it
 * away; and the table scrolls in its own box, so a phone never scrolls the page sideways. */
async function refsProblems(page, width, seen) {
  const shown = () => page.$$eval('.refs-table tbody tr', rs => rs.filter(r => !r.hidden).length);
  const total = await page.$$eval('.refs-table tbody tr', rs => rs.length);
  if (!(await page.locator('.refs-filters').isVisible())) return seen.push('the reference filters did not appear');
  if (await shown() !== total) seen.push(`the table opens on ${await shown()} of ${total} rows`);
  if (width !== 1366) {
    const box = await page.$eval('.refs-table-wrap', el => [el.scrollWidth > el.clientWidth, getComputedStyle(el).overflowX]);
    if (!box[0] || box[1] !== 'auto') seen.push(`at ${width}px the table does not scroll in its own box (${box})`);
    return;
  }
  await page.selectOption('select[data-key="evidence"]', 'read');
  const read = await shown();
  if (!(read > 0 && read < total)) seen.push(`filtering on read sources shows ${read} of ${total} rows`);
  if (!/evidence=read/.test(page.url())) seen.push(`the URL does not keep the filter: ${page.url()}`);
  if (!new RegExp(`^${read} of ${total} records$`).test(await page.textContent('.refs-count'))) seen.push(`the count says "${await page.textContent('.refs-count')}"`);
  await page.fill('input[data-key="q"]', 'zzzz-nothing-matches');
  if (await shown() !== 0) seen.push('a search that matches nothing still shows rows');
  await page.click('.refs-clear');
  await page.waitForFunction(n => [...document.querySelectorAll('.refs-table tbody tr')].filter(r => !r.hidden).length === n, total, { timeout: 2000 }).catch(() => seen.push('Clear does not show every row again'));
  await page.click('.refs-chart a[data-filter="licence"]');
  const lic = await page.$eval('select[data-key="licence"]', s => s.value);
  if (!lic || (await shown()) >= total) seen.push(`a chart bar does not filter the table (licence "${lic}")`);
  // A link to one catalogued record, with a filter that hides it: the record still shows.
  const id = await page.$eval('.refs-table tbody tr[data-evidence="snippet-only"]', r => r.id);
  await page.waitForLoadState('networkidle');      // nothing of this page still loading for the next goto to abort
  await navigate(page, `${page.url().split('?')[0].split('#')[0]}?evidence=read#${id}`, { waitUntil: 'networkidle' });
  if (await page.$eval(`[id="${id}"]`, r => r.hidden)) seen.push(`#${id} is hidden by the URL's filter`);
}

/** The light and dark themes (#305) on the site's main pages, at phone and desktop widths: the page follows the
 * system's preference, and the header's button overrides it, is remembered on the next page and forgets the choice
 * when it matches the system again; in each theme every visible piece of text keeps its contrast against what is
 * behind it (4.5:1, 3:1 for large text), the page shows only the diagrams drawn for its theme, and nothing scrolls
 * sideways. Text on pictures or gradients, inside the kit's own demos and 3D viewers and in the drawings is skipped
 * here: the demos and diagrams have their own checks above. */
async function themeProblems() {
  const out = [];
  const ROUTES = ['/', '/explore', '/catalog', '/docs/compliant', '/docs/toolkit', '/README', '/research/landscape', '/lessons/mechanical/design-rules', REFS, '/missing-page'];
  // Every visible text run's contrast against the colour behind it: the first opaque background up its ancestors,
  // with the translucent ones (and each stop of a gradient) on the way composited over it; skipped where a picture is
  // behind. Colours are resolved by the browser itself (a 1 px canvas), so oklab() and color-mix() read right. Inputs'
  // placeholders are checked against the input, and `extra` (a selector) adds elements whose own text to check.
  const state = page => page.evaluate(() => ({
    scheme: getComputedStyle(document.documentElement).colorScheme, chosen: document.documentElement.dataset.theme ?? null,
    pressed: document.querySelector('.theme-toggle')?.getAttribute('aria-pressed') ?? null,
    shown: document.querySelector('.theme-toggle') && !document.querySelector('.theme-toggle').hidden,
    background: getComputedStyle(document.body).backgroundColor,
    diagrams: [...new Set([...document.querySelectorAll('.cad-diagram')].filter(f => getComputedStyle(f).display !== 'none').map(f => f.dataset.theme))],
    sideways: document.documentElement.scrollWidth - innerWidth,
  }));
  for (const width of [320, 1366]) {
    for (const system of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: system });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      for (const route of ROUTES) for (const how of ['system', 'button']) {
        const theme = how === 'system' ? system : system === 'dark' ? 'light' : 'dark', where = `${width}px ${route}, ${theme} (${how}, system ${system})`;
        await navigate(page, base + route, { waitUntil: 'load' });
        await settled(page);
        if (how === 'button') {
          // Sample any copy-button colour transitions, not only their endpoints. A wall-clock wait can miss
          // unreadable intermediate colours, and busy runners may not have advanced their animation frames yet.
          await page.evaluate(() => {
            document.querySelector('.theme-toggle').click();
            window.__copyThemeTransitions = [...document.querySelectorAll('.cad-copy-btn')]
              .flatMap(el => el.getAnimations())
              .filter(a => ['color', 'background-color'].includes(a.transitionProperty));
            window.__copyThemeTransitions.forEach(a => a.pause());
          });
          for (const fraction of [0, .25, .5, .75, 1]) {
            await page.evaluate(f => window.__copyThemeTransitions.forEach(a => {
              a.currentTime = Number(a.effect.getTiming().duration) * f;
            }), fraction);
            for (const l of await lowContrast(page, '.cad-copy-btn')) out.push(`${where}: low contrast during theme change (${fraction}): ${l}`);
          }
          await page.evaluate(() => {
            window.__copyThemeTransitions.forEach(a => a.finish());
            delete window.__copyThemeTransitions;
          });
          await page.waitForTimeout(400);                 // past the copy buttons' 0.15 s colour transition
        }
        const st = await state(page);
        if (!st.shown) out.push(`${where}: no theme button`);
        if (st.scheme !== theme) out.push(`${where}: the page's color-scheme is ${st.scheme}`);
        if (st.pressed !== String(theme === 'dark')) out.push(`${where}: the button's aria-pressed is ${st.pressed}`);
        const bg = st.background.match(/\d+/g).slice(0, 3).map(Number), dark = bg.every(v => v < 60);
        if (dark !== (theme === 'dark')) out.push(`${where}: the page background is ${st.background}`);
        if (st.diagrams.some(t => t !== theme)) out.push(`${where}: shows diagrams drawn for ${st.diagrams.join(' and ')}`);
        if (st.sideways > 0) out.push(`${where}: scrolls sideways by ${st.sideways}px`);
        for (const l of await lowContrast(page)) out.push(`${where}: low contrast: ${l}`);
        // the copy buttons' other states (kit/documents/copy.js): "Copied", and "manual", the fallback ("Press Ctrl+C") when the
        // clipboard refuses; measured with the buttons' colour transition off, so the state's own colours are read
        for (const s of ['copied', 'manual']) {
          if (!(await page.evaluate(st => { const b = [...document.querySelectorAll('.cad-copy-btn')];
            b.forEach(x => { x.dataset.was = x.dataset.state ?? ''; x.style.transition = 'none'; x.dataset.state = st; }); return b.length; }, s))) break;
          for (const l of await lowContrast(page, '.cad-copy-btn')) out.push(`${where}: low contrast, copy button ${s}: ${l}`);
          await page.evaluate(() => document.querySelectorAll('.cad-copy-btn').forEach(x => { if (x.dataset.was) x.dataset.state = x.dataset.was; else delete x.dataset.state; delete x.dataset.was; x.style.transition = ''; }));
        }
        if (how === 'button') {
          // remembered on the next page (kit/ui/theme.js runs ahead of the stylesheets: tests/site/website-theme.test.mjs)
          await navigate(page, base + '/docs/toolkit', { waitUntil: 'load' });
          const next = await state(page);
          if (next.chosen !== theme || next.scheme !== theme) out.push(`${where}: the choice is not kept on the next page (${next.chosen}, ${next.scheme})`);
          // pressed again, the page is back on the system's theme and the choice is forgotten
          await page.click('.theme-toggle');
          await page.waitForTimeout(400);                 // past the copy buttons' 0.15 s colour transition
          const back = await state(page), kept = await page.evaluate(() => { try { return localStorage.getItem('cad-theme'); } catch { return 'unreadable'; } });
          if (back.scheme !== system || back.chosen !== null || kept !== null) out.push(`${where}: pressed again, the page is ${back.scheme} with ${back.chosen} chosen and ${kept} kept`);
        }
      }
      if (errors.length) out.push(`${width}px system ${system}: page errors: ${errors.join('; ')}`);
      await context.close();
    }
  }
  return out;
}

/** The snap-arm explorer (the kit's <cad-cantilever>) on /docs/compliant, at phone and desktop widths, under the site
 * CSP: it replaces its still at exactly the reserved size (no layout shift) and its first live frame is the still,
 * however late the script arrives, its panel never overflows, every control has a label, the keyboard moves a slider
 * and the strain follows, the print direction flips the verdict, it animates, pauses on request and carries on from
 * there, holds still under reduced motion, and its status line speaks after an input but not on page load, with no
 * console errors. */
async function cantileverProblems() {
  const out = [];
  const beam = page => page.locator('cad-cantilever [data-part=beam]').getAttribute('points');
  // The beam the script first draws (the still's shape, from drawCantilever) and the first frame it renders over it.
  // Both happen in the same task, so the observer sees them before any animation frame.
  const firstFrame = () => new MutationObserver((records, observer) => {
    const r = records.find(m => m.attributeName === 'points' && m.target.dataset?.part === 'beam');
    if (r) { window.ccFirstFrame = { still: r.oldValue, live: r.target.getAttribute('points') }; observer.disconnect(); }
  }).observe(document, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['points'] });
  const firstFrameProblem = async page => {
    const first = await page.evaluate(() => window.ccFirstFrame);
    return !first ? 'the first live frame was not seen' :
      first.still !== first.live ? 'the first live frame is not the still: the beam jumps when the script takes over' : null;
  };
  // A run of animation frames, not a wait: a throttled runner can sit 300 ms without one.
  const frames = (page, count = 10) => page.evaluate(count => new Promise(done => {
    let n = 0;
    const next = () => (++n >= count ? done() : requestAnimationFrame(next));
    requestAnimationFrame(next);
  }), count);
  for (const width of [360, 1366]) {
    const height = {};
    for (const script of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const seen = [], say = s => seen.push(s);
      page.on('console', m => { if (m.type() === 'error' && script) say(`console: ${m.text()}`); });   // without the script: its blocked load
      page.on('pageerror', e => say(`page error: ${e.message}`));
      await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`)));
      await page.addInitScript(firstFrame);
      if (!script) await page.route('**/kit/calculators/cantilever.js', r => r.abort());
      await navigate(page, base + '/docs/compliant');
      await settled(page, '/kit/calculators/cantilever.js');
      const demo = page.locator('cad-cantilever');
      await demo.scrollIntoViewIfNeeded();
      height[script] = (await demo.boundingBox())?.height;
      if (!script) {
        const img = await demo.locator(':scope > img').evaluate(i => i.complete && i.naturalWidth > 0).catch(() => false);
        if (!img) say('no still image before the script loads');
      } else if (!(await demo.locator('svg [data-part=beam]').count())) say('the live figure did not render');
      else {
        const jump = await firstFrameProblem(page);
        if (jump) say(jump);
        const panel = await demo.locator('.cc-panel').evaluate(p => {
          const box = p.getBoundingClientRect();
          return { over: p.scrollHeight - p.clientHeight, out: [...p.querySelectorAll('*')].filter(n => n.getClientRects().length &&
            n.getBoundingClientRect().bottom > box.bottom + 0.5 && getComputedStyle(n).position !== 'absolute').length };
        });
        if (panel.over > 0 || panel.out) say(`the panel overflows (${panel.over}px, ${panel.out} elements)`);
        const unlabelled = await demo.evaluate(d => [...d.querySelectorAll('input, select')].filter(i => !i.labels?.length).map(i => i.name));
        if (unlabelled.length) say(`controls without a label: ${unlabelled.join(', ')}`);
        const before = await beam(page);                 // it starts once it is on screen (an IntersectionObserver)
        await page.waitForFunction(p => document.querySelector('cad-cantilever [data-part=beam]').getAttribute('points') !== p,
          before, { timeout: 3000 }).catch(() => say('the beam is not animating'));
        const strain = async () => parseFloat(await demo.locator('[data-out=strain]').textContent());
        const status = () => demo.locator('.cc-status').textContent();
        if (await status()) say('the status line spoke before anyone touched the demo');
        const s0 = await strain();
        const slider = page.getByRole('slider', { name: /^Deflection at the hook/ });
        await slider.focus();
        for (let i = 0; i < 4; i++) await slider.press('ArrowRight');
        if (!((await strain()) > s0)) say(`the keyboard on the deflection slider did not raise the strain (${s0} → ${await strain()})`);
        if (!/millimetres$/.test(await slider.getAttribute('aria-valuetext') || '')) say('the slider has no spoken value');
        if ((await demo.locator('[data-out=verdict]').textContent()) !== 'PASS') say('the default arm does not pass flat on the bed');
        await page.getByLabel('Upright (across the layers)').check();
        if ((await demo.locator('[data-out=verdict]').textContent()) !== 'FAIL') say('printing the arm upright does not fail it');
        // Pause the way a person does, with a press that lasts a few frames. WebKit drops the click of a press whose
        // node the page replaces before the release. The demo used to rewrite the button's label on every frame, so in
        // WebKit a held press never paused it, and a quick test click failed only when a frame fell inside it (#211).
        await demo.locator('.cc-play').hover();
        await page.mouse.down();
        await frames(page, 3);
        await page.mouse.up();
        // The click handler pauses and draws the paused frame itself, so the label reads Play once the click lands.
        const stopped = await page.waitForFunction(() => document.querySelector('cad-cantilever .cc-play')?.textContent === 'Play',
          null, { timeout: 3000 }).then(() => true, () => false);
        const paused = await beam(page);
        await frames(page);
        if (!stopped) say('the pause button does not stop it: a press held for 3 frames was not a click');
        else if ((await beam(page)) !== paused) say('the pause button does not stop it: the beam moves while paused');
        // Play carries on from the frame on screen (full deflection), not from wherever a page clock has got to.
        // Not paused, the click below would pause it instead: that failure is already reported once.
        const resumed = stopped && await page.evaluate(() => {
          const d = document.querySelector('cad-cantilever');
          d.querySelector('.cc-play').click();                    // renders in the click handler, before any frame
          return d.querySelector('[data-part=beam]').getAttribute('points');
        });
        if (stopped && resumed !== paused) say('Play does not carry on from the paused frame');
        await page.waitForFunction(() => document.querySelector('cad-cantilever .cc-status')?.textContent,
          null, { timeout: 3000 }).catch(() => say('the status line does not announce the result after an input'));
      }
      for (const s of seen) out.push(`${width}px /docs/compliant demo${script ? '' : ' (before its script)'}: ${s}`);
      await page.close();
    }
    if (!(Math.abs(height.true - height.false) < 0.5)) out.push(`${width}px demo: ${height.false}px tall before its script, ${height.true}px after`);
  }
  // The script arriving late (after the hold of a cycle timed from navigation) still takes over without a jump.
  const late = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await late.addInitScript(firstFrame);
  await late.route('**/kit/calculators/cantilever.js', async r => { await new Promise(ok => setTimeout(ok, 2600)); await r.continue(); });
  await navigate(late, base + '/docs/compliant');
  await settled(late, '/kit/calculators/cantilever.js');
  const lateJump = await firstFrameProblem(late);
  if (lateJump) out.push(`1366px /docs/compliant demo, its script 2.6 s late: ${lateJump}`);
  await late.close();
  const reduced = await browser.newPage({ reducedMotion: 'reduce' });
  await navigate(reduced, base + '/docs/compliant');
  await settled(reduced, '/kit/calculators/cantilever.js');
  const first = await beam(reduced);
  await reduced.waitForTimeout(800);                 // past the status line's 700 ms announcement delay (below)
  if (!first || (await beam(reduced)) !== first || (await reduced.locator('cad-cantilever .cc-play').textContent()) !== 'Play')
    out.push('reduced motion: the demo is animating');
  // Over 700 ms (the announcement delay) since the element drew, with no input: the polite live region stays empty,
  // so a screen reader does not read the result out of context on page load.
  if (await reduced.locator('cad-cantilever .cc-status').textContent())
    out.push('the status line spoke on page load, with nobody touching the demo');
  await reduced.close();
  return out;
}

/** The four-bar animator (the kit's <cad-fourbar>) on /docs/linkages, at phone and desktop widths, under the site CSP:
 * the port reproduces the Python's golden vectors in this browser engine too; the element replaces its still at exactly
 * the reserved size (no layout shift) and its first live frame is the still, however late the script arrives; its
 * panel never overflows; every control has a label; it animates, pauses and carries on from the paused frame; the
 * keyboard on a slider changes the class, and a non-Grashof linkage stops at its limits (locked, mu 0) instead of
 * jumping; the assembly switches; its colours keep their contrast in light and dark; it holds still under reduced
 * motion; and its status line speaks after an input but not on page load, with no console errors. */
async function fourbarProblems() {
  const out = [], route = '/docs/linkages';
  const crank = page => page.locator('cad-fourbar [data-part=crank]').getAttribute('points');
  const firstFrame = () => new MutationObserver((records, observer) => {
    const r = records.find(m => m.attributeName === 'points' && m.target.dataset?.part === 'crank');
    if (r) { window.fbFirstFrame = { still: r.oldValue, live: r.target.getAttribute('points') }; observer.disconnect(); }
  }).observe(document, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['points'] });
  const firstFrameProblem = async page => {
    const first = await page.evaluate(() => window.fbFirstFrame);
    return !first ? 'the first live frame was not seen' :
      first.still !== first.live ? 'the first live frame is not the still: the crank jumps when the script takes over' : null;
  };
  const frames = (page, count = 10) => page.evaluate(count => new Promise(done => {
    let n = 0;
    const next = () => (++n >= count ? done() : requestAnimationFrame(next));
    requestAnimationFrame(next);
  }), count);
  // Pause the way a person does, with a press that lasts a few frames: WebKit drops the click of a press whose node the
  // page replaces before the release, and the demo used to rewrite the button's label on every frame (#211; the
  // compliant block says more). A quick click passes then, unless a frame falls inside it.
  const hold = async (page, locator) => {
    await locator.hover();
    await page.mouse.down();
    await frames(page, 3);
    await page.mouse.up();
  };
  // WCAG contrast of an element's text against the element's background (the nearest one that is not transparent)
  const contrast = (page, selector, attr = 'color') => page.evaluate(([sel, at]) => {
    const rgb = c => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const lum = c => { const [r, g, b] = rgb(c).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const el = document.querySelector(sel);
    let bg = el, back = 'rgba(0, 0, 0, 0)';
    while (bg && /rgba\(.*, 0\)|transparent/.test(back = getComputedStyle(bg).backgroundColor)) bg = bg.parentElement;
    const fore = at === 'color' ? getComputedStyle(el).color : getComputedStyle(el).fill;
    const [l1, l2] = [lum(fore), lum(back)].sort((x, y) => y - x);
    return (l1 + 0.05) / (l2 + 0.05);
  }, [selector, attr]);
  const vectors = JSON.parse(await readFile(path.join(root, 'tests/fixtures/formula-vectors.json'), 'utf8'));
  const four = vectors.cases.filter(c => ['grashof', 'fourbarAngles', 'transmissionAngle', 'fourbarInputLimits'].includes(c.js));
  for (const width of [360, 1366]) {
    const height = {};
    for (const script of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const seen = [], say = s => seen.push(s);
      page.on('console', m => { if (m.type() === 'error' && script) say(`console: ${m.text()}`); });
      page.on('pageerror', e => say(`page error: ${e.message}`));
      await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`)));
      await page.addInitScript(firstFrame);
      if (!script) await page.route('**/kit/calculators/fourbar.js', r => r.abort());
      await navigate(page, base + route);
      await settled(page, '/kit/calculators/fourbar.js');
      const demo = page.locator('cad-fourbar');
      await demo.scrollIntoViewIfNeeded();
      height[script] = (await demo.boundingBox())?.height;
      if (!script) {
        const img = await demo.locator(':scope > img').evaluate(i => i.complete && i.naturalWidth > 0).catch(() => false);
        if (!img) say('no still image before the script loads');
      } else if (!(await demo.locator('svg [data-part=crank]').count())) say('the live figure did not render');
      else {
        // the port in this engine, on the four-bar golden vectors (the Node test runs them in V8 only)
        if (width === 1366) {
          const wrong = await page.evaluate(async ([cases, tol]) => {
            const fx = await import('/kit/calculators/formulas.js'), bad = [];
            const near = (g, w, t, angles) => {
              if (typeof w === 'number') {
                if (typeof g !== 'number') return false;
                const d = Math.abs(g - w), apart = angles ? Math.min(d, Math.abs(d - 2 * Math.PI)) : d;
                return apart <= Math.max(t.abs, t.rel * (angles ? Math.max(1, Math.abs(w)) : Math.abs(w)));
              }
              if (w && typeof w === 'object') return !!g && Object.keys(w).every(k => near(g[k], w[k], t, angles));
              return g === w;
            };
            for (const c of cases) if (!near(fx[c.js](...c.args), c.expected, c.tolerance || tol, c.angles)) bad.push(`${c.js}(${c.args})`);
            return bad;
          }, [four, vectors.tolerance]);
          if (wrong.length) say(`the port differs from the Python in this engine on ${wrong.length} vectors: ${wrong.slice(0, 3).join('; ')}`);
        }
        const jump = await firstFrameProblem(page);
        if (jump) say(jump);
        const panel = await demo.locator('.fb-panel').evaluate(p => {
          const box = p.getBoundingClientRect();
          return { over: p.scrollHeight - p.clientHeight, out: [...p.querySelectorAll('*')].filter(n => n.getClientRects().length &&
            n.getBoundingClientRect().bottom > box.bottom + 0.5 && getComputedStyle(n).position !== 'absolute').length };
        });
        if (panel.over > 0 || panel.out) say(`the panel overflows (${panel.over}px, ${panel.out} elements)`);
        const unlabelled = await demo.evaluate(d => [...d.querySelectorAll('input')].filter(i => !i.labels?.length).map(i => i.name));
        if (unlabelled.length) say(`controls without a label: ${unlabelled.join(', ')}`);
        const before = await crank(page);
        await page.waitForFunction(p => document.querySelector('cad-fourbar [data-part=crank]').getAttribute('points') !== p,
          before, { timeout: 3000 }).catch(() => say('the crank is not turning'));
        const status = () => demo.locator('.fb-status').textContent();
        if (await status()) say('the status line spoke before anyone touched the demo');
        if ((await demo.locator('[data-out=class]').textContent()) !== 'Crank-rocker') say('the default linkage is not a crank-rocker');
        // the page follows the reader's system and the theme button (#305); the element follows the page
        // (the button is pressed from script, so the keyboard focus the steps below use stays where it is; the theme pass
        // presses it for real)
        const themed = async t => page.waitForFunction(([el, want]) => el.dataset.theme === want, [await demo.elementHandle(), t], { timeout: 3000 }).then(() => true, () => false);
        await page.emulateMedia({ colorScheme: 'dark' });
        if (!(await themed('dark'))) say('the demo stayed light on a dark page');
        await page.evaluate(() => document.querySelector('.theme-toggle').click());   // the reader picks light
        if (!(await themed('light'))) say('the demo did not follow the theme button to light');
        await page.evaluate(() => document.querySelector('.theme-toggle').click());   // and back to dark, the system's
        if (!(await themed('dark'))) say('the demo did not follow the theme button back to dark');
        for (const theme of ['light', 'dark']) {
          await demo.evaluate((d, t) => d.setAttribute('theme', t), theme);
          if ((await demo.getAttribute('data-theme')) !== theme) say(`theme="${theme}" is not applied`);
          for (const [sel, at, min] of [['cad-fourbar .fb-tile b', 'color', 4.5], ['cad-fourbar .fb-note', 'color', 4.5],
            ['cad-fourbar [data-part=label-input]', 'fill', 3], ['cad-fourbar [data-part=pill]', 'fill', 3]]) {
            const ratio = await contrast(page, sel, at);
            if (!(ratio >= min)) say(`${theme}: ${sel} has a contrast of ${ratio.toFixed(2)}, under ${min}`);
          }
        }
        await demo.evaluate(d => d.removeAttribute('theme'));
        await page.emulateMedia({ colorScheme: 'light' });
        if (!(await themed('light'))) say('the demo stayed dark after the system went light');
        // the tiles' words fit for every kind of linkage (one line each at desktop width, cut with an ellipsis if not)
        for (const links of [[80, 40, 120, 100], [80, 100, 40, 120], [150, 70, 70, 10], [100, 80, 70, 60], [150, 10, 10, 20], [40, 120, 80, 100]]) {
          const cut = await demo.evaluate((d, lengths) => {
            ['crank', 'coupler', 'rocker', 'ground'].forEach((k, i) => d.setAttribute(k, lengths[i]));
            return [...d.querySelectorAll('.fb-tile b, .fb-tile span')].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent);
          }, links);
          if (cut.length) say(`${links}: tile text cut off: ${cut.join('; ')}`);
        }                                                                               // ends on the page's linkage
        // the other assembly, on the page's crank-rocker, paused: the coupler moves to where the ghost was. Not on a
        // rocking input, which dwells at its limits, where the two assemblies meet: paused there, nothing moves.
        await demo.evaluate(d => d.querySelector('.fb-play').click());     // pause, so the frames compare (the press: below)
        if ((await demo.locator('.fb-play').textContent()) !== 'Play') say('the demo was not playing before the assembly switch, so a click started it');
        const coupler = await demo.locator('[data-part=coupler]').getAttribute('points');
        await page.getByLabel('Crossed').check();
        const ghost = await demo.locator('[data-part=ghost]').getAttribute('points');
        if ((await demo.locator('[data-part=coupler]').getAttribute('points')) === coupler || !ghost) say('switching the assembly changed nothing');
        await demo.getByRole('radio', { name: 'Open', exact: true }).check();
        await demo.locator('.fb-play').click();                                         // play again
        // the keyboard: the crank to its longest makes the linkage non-Grashof, and the input then rocks between limits
        const slider = page.getByRole('slider', { name: /^Crank a/ });
        await slider.focus();
        await slider.press('End');
        if (!/millimetres$/.test(await slider.getAttribute('aria-valuetext') || '')) say('the slider has no spoken value');
        const cls = await demo.locator('[data-out=class]').textContent(), travel = await demo.locator('[data-out=travel]').textContent();
        if (cls !== 'Triple rocker' || travel !== '±104.5°') say(`a 150 mm crank gives ${cls}, ${travel}, not a triple rocker rocking ±104.5°`);
        if (!(await demo.locator('[data-part=no-close]').count()) || !(await demo.locator('[data-part=chart-no-close]').count()))
          say('where the links cannot close is not marked');
        if (width === 1366) {
          // it stops at a limit: the input reads ±104.5° and the linkage is locked (mu 0) before it turns back
          const locked = await page.waitForFunction(() => {
            const fig = document.querySelector('cad-fourbar');
            return /^θ₂ -?104\.5°$/.test(fig.querySelector('[data-part=label-input]').textContent) &&
              fig.querySelector('[data-part=label-mu]').textContent === 'locked · μ 0°';
          }, null, { timeout: 12000, polling: 'raf' }).then(() => true, () => false);
          if (!locked) say('the triple rocker never stops at its limit, locked');
          const beyond = await page.evaluate(() => new Promise(done => {
            let worst = 0, n = 0;
            const tick = () => {
              const t = parseFloat(document.querySelector('cad-fourbar [data-part=label-input]').textContent.replace(/^θ₂ /, ''));
              worst = Math.max(worst, Math.abs(t));
              if (++n < 120) requestAnimationFrame(tick); else done(worst);
            };
            requestAnimationFrame(tick);
          }));
          if (beyond > 104.5) say(`the input went to ${beyond}°, past its limit`);
        }
        await frames(page);
        await hold(page, demo.locator('.fb-play'));
        // The click handler pauses and draws the paused frame itself, so the label reads Play once the click lands.
        const stopped = await page.waitForFunction(() => document.querySelector('cad-fourbar .fb-play')?.textContent === 'Play',
          null, { timeout: 3000 }).then(() => true, () => false);
        const paused = await crank(page);
        await frames(page);
        if (!stopped) say('the pause button does not stop it: a press held for 3 frames was not a click');
        else if ((await crank(page)) !== paused) say('the pause button does not stop it: the crank moves while paused');
        // Not paused, the click below would pause it instead: that failure is already reported once.
        const resumed = stopped && await page.evaluate(() => {
          const d = document.querySelector('cad-fourbar');
          d.querySelector('.fb-play').click();
          return d.querySelector('[data-part=crank]').getAttribute('points');
        });
        if (stopped && resumed !== paused) say('Play does not carry on from the paused frame');
        await page.waitForFunction(() => document.querySelector('cad-fourbar .fb-status')?.textContent,
          null, { timeout: 3000 }).catch(() => say('the status line does not announce the result after an input'));
      }
      for (const s of seen) out.push(`${width}px ${route} four-bar${script ? '' : ' (before its script)'}: ${s}`);
      await page.close();
    }
    if (!(Math.abs(height.true - height.false) < 0.5)) out.push(`${width}px four-bar: ${height.false}px tall before its script, ${height.true}px after`);
  }
  const late = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await late.addInitScript(firstFrame);
  await late.route('**/kit/calculators/fourbar.js', async r => { await new Promise(ok => setTimeout(ok, 2600)); await r.continue(); });
  await navigate(late, base + route);
  await settled(late, '/kit/calculators/fourbar.js');
  const lateJump = await firstFrameProblem(late);
  if (lateJump) out.push(`1366px ${route} four-bar, its script 2.6 s late: ${lateJump}`);
  await late.close();
  const reduced = await browser.newPage({ reducedMotion: 'reduce' });
  await navigate(reduced, base + route);
  await settled(reduced, '/kit/calculators/fourbar.js');
  const first = await crank(reduced);
  await reduced.waitForTimeout(800);                 // past the status line's 700 ms announcement delay
  if (!first || (await crank(reduced)) !== first || (await reduced.locator('cad-fourbar .fb-play').textContent()) !== 'Play')
    out.push('reduced motion: the four-bar is moving');
  if (await reduced.locator('cad-fourbar .fb-status').textContent()) out.push('the four-bar status line spoke on page load');
  await reduced.close();
  return out;
}

/** The page tree's fold (#134) on /docs/toolkit, at phone and desktop widths, with nav.js as it is, slow (held back until
 * the first paint is measured), blocked, failing (it throws) and with no script at all. Phones: a closed native
 * <details> that a click, Enter or Space opens and closes, before or without the script. Wide screens: no toggle, and
 * the tree on screen (hit-tested: Playwright's own WebKit visibility check calls anything inside a closed <details>
 * hidden), staying in view as the page scrolls, so the <details> does not box the sticky panel in. Nothing moves when
 * the script arrives, and the script never closes a fold the reader opened. */
async function foldProblems() {
  const out = [];
  // Every box the fold could move, in page coordinates (inside the panel, relative to its content: on a wide screen the
  // script may scroll the panel to show this page, which moves nothing).
  const boxes = () => {
    const panel = document.querySelector('cad-nav .cad-nav-panel'), p = panel.getBoundingClientRect();
    // The nav and the article grow with the article's diagrams as they render: their place and width, not height.
    const box = (sel, inPanel, sized = true) => {
      const el = document.querySelector(sel);
      if (!el || !el.getClientRects().length) return null;
      const r = el.getBoundingClientRect(), y = inPanel ? r.top - p.top + panel.scrollTop : r.top + scrollY;
      return [r.left, y, r.width, ...sized ? [r.height] : []].map(v => Math.round(v * 2) / 2).join(',');
    };
    return { nav: box('cad-nav', false, false), toggle: box('cad-nav .cad-nav-toggle'), panel: box('cad-nav .cad-nav-panel'),
      filter: box('cad-nav .cad-nav-filter'), group: box('cad-nav .cad-nav-group > summary', true),
      current: box('cad-nav a[aria-current=page]', true), title: box('.prose h1'), article: box('.doc-main', false, false) };
  };
  // On screen for a reader: it has a box and is what the point at its middle hits (after scrolling it into the panel's
  // view, away from the filter at the top).
  const shows = sel => {
    const el = document.querySelector(sel);
    if (!el?.getClientRects().length) return false;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 24), r.top + r.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  };
  for (const width of [360, 1366]) for (const mode of ['script', 'slow', 'blocked', 'failing', 'none']) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, javaScriptEnabled: mode !== 'none' });
    const page = await context.newPage();
    const seen = [], say = s => seen.push(s);
    let arrive;
    const held = new Promise(ok => { arrive = ok; });
    if (mode === 'slow') await page.route('**/kit/documents/nav.js', async r => { await held; await r.continue(); });
    if (mode === 'blocked') await page.route('**/kit/documents/nav.js', r => r.abort());
    if (mode === 'failing') await page.route('**/kit/documents/nav.js', r => r.fulfill({ contentType: 'text/javascript', body: 'throw new Error("nav.js fails on purpose")' }));
    await navigate(page, base + '/docs/toolkit', { waitUntil: mode === 'slow' ? 'domcontentloaded' : 'load', timeout: 30000 }, { where: `fold ${width}px ${mode}`, viewport: { width, height: 800 }, javaScriptEnabled: mode !== 'none' });
    const js = mode !== 'none';
    // nav.js has run or failed (with JavaScript off, Playwright cannot wait on a promise in the page; held back, it
    // has not arrived, and the rest of the page settles first: its diagrams render while nav.js is held back).
    if (js && mode !== 'slow') await settled(page);
    if (mode === 'slow') await page.waitForFunction(() => !document.querySelector('pre.mermaid, code.language-mermaid') &&
      [...document.querySelectorAll('.cad-diagram')].every(f => f.dataset.state === 'ready' || f.dataset.state === 'error'), null, { timeout: 20000 })
      .catch(() => say('diagrams did not finish rendering'));
    await painted(page, js);
    const nav = page.locator('cad-nav'), toggle = nav.locator('.cad-nav-toggle'), fold = nav.locator('details.cad-nav-fold');
    const open = () => fold.evaluate(d => d.open);
    if (!(await fold.count())) say('no <details class="cad-nav-fold"> around the tree');
    else if (width < 1100) {
      if (!(await toggle.isVisible())) say('no "Pages and contents" toggle');
      else if (await open() || await page.evaluate(shows, 'cad-nav a[aria-current=page]')) say('the tree is open before the toggle is pressed');
      else {
        await toggle.click();
        if (!(await open()) || !(await page.evaluate(shows, 'cad-nav a[aria-current=page]'))) say('a tap on the toggle does not open the tree');
        await toggle.click();
        if (await open()) say('a second tap does not close it');
        await toggle.focus();
        await page.keyboard.press('Enter');
        if (!(await open()) || !(await page.evaluate(shows, 'cad-nav a[aria-current=page]'))) say('Enter on the toggle does not open the tree');
        await page.keyboard.press('Space');
        if (await open()) say('Space on the toggle does not close it');
        await page.keyboard.press('Space');
        if (!(await open())) say('Space on the toggle does not open it');
      }
    } else {
      if ((await toggle.isVisible()) || (await toggle.evaluate(t => t.getClientRects().length))) say('a toggle shows on a wide screen');
      if (!(await page.evaluate(shows, 'cad-nav .cad-nav-group > summary'))) say('the tree is not on screen');
      if (!(await page.evaluate(shows, 'cad-nav a[aria-current=page]'))) say('this page is not on screen in the tree');
      const filter = await page.evaluate(shows, 'cad-nav .cad-nav-filter');
      if (filter !== (mode !== 'none')) say(filter ? 'a filter shows that cannot work without script' : 'the filter is not on screen');
      await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo(0, document.body.scrollHeight / 2); });
      await painted(page, js);
      const y = await nav.locator('.cad-nav-panel').evaluate(p => p.getBoundingClientRect().top);
      if (!(y >= 0 && y <= 200)) say(`the tree scrolls away with the page (its top at ${Math.round(y)}px), so the fold boxes the sticky panel in`);
      await page.evaluate(() => { scrollTo(0, 0); document.documentElement.style.scrollBehavior = ''; });
    }
    if (mode === 'slow' && await fold.count()) {
      // The reader opens the tree on a phone before the script has arrived; when it does, the tree stays open and
      // nothing on the page moves (the boxes from the first paint, with the fold as the reader left it).
      if (width < 1100) {
        if (!(await open())) await toggle.click();
        if (!(await open())) say('the toggle does not open the tree before the script arrives');
      }
      await page.evaluate(() => scrollTo(0, 0));
      const before = await page.evaluate(boxes);
      arrive();
      await page.waitForFunction(() => customElements.get('cad-nav'), null, { timeout: 10000 });
      await painted(page);
      await page.evaluate(() => scrollTo(0, 0));
      const after = await page.evaluate(boxes);
      for (const k of Object.keys(before)) if (before[k] !== after[k]) say(`the ${k} moved when the script arrived: ${before[k]} -> ${after[k]}`);
      if (width < 1100 && !(await open())) say('the script closed the tree the reader had opened');
      if (width >= 1100 && !(await open())) say('the script did not open the fold on a wide screen (browsers without ::details-content need it)');
      // Chrome's own measure over the whole load, the reader's taps excluded (hadRecentInput).
      const shift = await page.evaluate(() => new Promise(done => {
        if (!PerformanceObserver.supportedEntryTypes?.includes('layout-shift')) return done(0);
        let sum = 0;
        new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) sum += e.value; }).observe({ type: 'layout-shift', buffered: true });
        setTimeout(() => done(sum), 200);
      }));
      if (shift > 0.05) say(`layout shift ${shift.toFixed(3)} with the script late (the limit is 0.05)`);
    }
    for (const s of seen) out.push(`${width}px /docs/toolkit fold, nav.js ${{ script: 'loaded', slow: 'late', blocked: 'blocked', failing: 'failing', none: 'off (no script)' }[mode]}: ${s}`);
    await context.close();
  }
  // The window crossing the breakpoint: the fold the script opened for a wide window closes again on a phone, and one
  // the reader opened on a phone stays open through a wide window and back.
  const turn = await browser.newPage({ viewport: { width: 1366, height: 800 } });
  const runtimeErrors = [];
  let phase = 'navigation';
  const collectRuntime = await watchRuntimeErrors(turn, runtimeErrors, () => phase);
  await navigate(turn, base + '/docs/toolkit');
  await settled(turn);
  const isOpen = () => turn.locator('details.cad-nav-fold').evaluate(d => d.open, null, { timeout: 2000 }).catch(() => null);
  const resizeFailure = async (message, observedOpen) => {
    // Keep the failed observation before taking a screenshot: a later paint can have different responsive styles.
    const state = await turn.evaluate(() => {
      const fold = document.querySelector('details.cad-nav-fold');
      return { width: innerWidth, height: innerHeight, open: fold?.open,
        display: fold && getComputedStyle(fold).display, readyState: document.readyState };
    });
    const evidence = await mkdtemp(path.join(tmpdir(), 'cad-agent-nav-fold-'));
    await writeFile(path.join(evidence, 'resize.json'), JSON.stringify({ message, observedOpen, runtimeErrors, subsequentState: state }, null, 2) + '\n');
    await turn.screenshot({ path: path.join(evidence, 'resize.png') });
    out.push(`${message} (state and subsequent paint: ${evidence})`);
  };
  phase = 'wide to narrow';
  await turn.setViewportSize({ width: 360, height: 800 });
  await turn.waitForFunction(() => !document.querySelector('details.cad-nav-fold')?.open, null, { timeout: 2000 }).catch(() => {});
  const afterNarrow = await isOpen();
  if (afterNarrow !== false) await resizeFailure('1366 -> 360px: the fold the script opened for the wide window stays open on the phone', afterNarrow);
  phase = 'reader choice across resize';
  await turn.locator('.cad-nav-toggle').click();
  await turn.setViewportSize({ width: 1366, height: 800 });
  await turn.waitForTimeout(100);                               // a frame at each width, so the script sees both
  await turn.setViewportSize({ width: 360, height: 800 });
  await turn.waitForTimeout(100);
  const afterReturn = await isOpen();
  if (afterReturn !== true) await resizeFailure('360 -> 1366 -> 360px: the fold the reader opened was closed', afterReturn);
  // Printed from a wide window, where the script opened the fold: the tree does not print, and on paper wide enough for
  // the site's grid (landscape A3, 1500 px) the article keeps the width, not the tree's empty column (#209 review).
  for (const w of [1366, 1500]) {
    phase = `print at ${w}px`;
    await turn.setViewportSize({ width: w, height: 800 });
    await turn.emulateMedia({ media: 'print' });
    const paper = await turn.evaluate(() => ({ nav: getComputedStyle(document.querySelector('cad-nav')).display,
      article: document.querySelector('.doc-main').getBoundingClientRect().width, rail: document.querySelector('.doc-rail')?.getClientRects().length || 0 }));
    if (paper.nav !== 'none') out.push(`print at ${w}px: the page tree prints`);
    if (paper.article < 600) out.push(`print at ${w}px: the article prints ${Math.round(paper.article)}px wide`);
    if (paper.rail) out.push(`print at ${w}px: the "On this page" column prints`);
    await turn.emulateMedia({ media: 'screen' });
  }
  await turn.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await collectRuntime('navigation, resize and print');
  if (runtimeErrors.length) await resizeFailure(`navigation resize runtime errors: ${runtimeErrors.map(e => `${e.phase}: ${e.message}`).join('; ')}`, await isOpen());
  await turn.close();
  // No link text around the filter pill while the tree is scrolled (#134): with a link under the filter's top edge, the
  // points just inside the pill's box at its rounded corners, and in the strips above and below it, hit the panel's cover.
  const desk = await browser.newPage({ viewport: { width: 1366, height: 800 } });
  await navigate(desk, base + '/docs/toolkit');
  await settled(desk);
  const corners = await desk.locator('cad-nav .cad-nav-panel').evaluate(panel => {
    for (const g of panel.querySelectorAll('details')) g.open = true;
    const f = panel.querySelector('.cad-nav-filter');
    const under = () => { const r = f.getBoundingClientRect(); return [...panel.querySelectorAll('a')].find(a => { const q = a.getBoundingClientRect(); return q.top < r.top + 2 && q.bottom > r.top + 2; }); };
    for (panel.scrollTop = 40; !under() && panel.scrollTop < panel.scrollHeight - panel.clientHeight; panel.scrollTop += 7);
    if (!under()) return 'no link ever scrolls under the filter, so this check tests nothing';
    const r = f.getBoundingClientRect(), top = panel.getBoundingClientRect().top;
    const hits = [[r.left + 1.5, r.top + 1.5], [r.right - 1.5, r.top + 1.5], [r.left + 1.5, r.bottom - 1.5], [r.right - 1.5, r.bottom - 1.5],
      [r.left + r.width / 2, top + 1.5], [r.left + r.width / 2, r.bottom + 4]]          // and the strips above and below it
      .map(([x, y]) => document.elementFromPoint(x, y)).filter(h => h?.closest('a'));
    return hits.length ? `link text shows in ${hits.length} place(s) around the filter: ${hits.map(h => h.closest('a').textContent).join(', ')}` : '';
  });
  if (corners) out.push(`1366px /docs/toolkit, the tree scrolled: ${corners}`);
  await desk.close();
  return out;
}

/** Jumps through the outline on a big screen (2560 x 1440, /docs/explore, the site's smooth scrolling), with the input
 * a desktop browser would give simulated, since headless browsers will not let a real wheel interrupt a smooth scroll
 * (#123 review 4):
 * - a wheel over the rail partway through the jump, and the page scroll it makes, releases it: the mark
 *   follows the reading line, not the heading the reader turned away from;
 * - a wheel that only scrolls the tree (it can still scroll that way) leaves the jump marked;
 * - actual wheel containment at the tree boundary is tested by readerBoundaryProblems; a sidebar wheel no longer
 *   physically chains into the parent, so synthesizing it followed by forced article scroll would invent input;
 * - a jump whose scroll stalls for 300 ms partway (a frame slow to paint, #158) still marks its heading once it lands. */
async function jumpProblems() {
  const out = [];
  const page = await browser.newPage({ viewport: { width: 2560, height: 1440 } });
  await navigate(page, base + '/docs/explore');
  await settled(page);
  const settle = () => page.evaluate(() => new Promise(done => {
    let last = -1, still = 0;
    const tick = () => { if (scrollY === last) { if (++still > 15) return done(); } else { still = 0; last = scrollY; } requestAnimationFrame(tick); };
    tick(); setTimeout(done, 10000);
  }));
  const partway = () => page.evaluate(() => new Promise(ok => { const go = () => scrollY > 2000 ? ok() : requestAnimationFrame(go); go(); setTimeout(ok, 3000); }));
  const marked = async () => (await page.locator('.doc-rail a[aria-current=location]').allTextContents()).join();
  // What the nav marks with no jump: the last outline heading above the reading line, or at the very bottom the last on screen.
  const reading = () => page.evaluate(() => {
    const line = Math.min(innerHeight / 3, 220), root = document.documentElement;
    const heads = [...document.querySelectorAll('.doc-rail a')].map(a => document.getElementById(decodeURIComponent(a.hash.slice(1))));
    let h = heads.filter(x => x.getBoundingClientRect().top <= line).at(-1);
    if (root.scrollTop + innerHeight >= root.scrollHeight - 2) h = heads.filter(x => { const t = x.getBoundingClientRect().top; return t >= -2 && t < innerHeight - 8; }).at(-1) || h;
    return h?.textContent.trim() ?? '';
  });
  // Where a jump to the heading ends: below the page's 90 px scroll padding, as far as the page scrolls.
  const end = id => page.evaluate(i => { const r = document.documentElement; return Math.min(r.scrollHeight - r.clientHeight, scrollY + document.getElementById(i).getBoundingClientRect().top - 90); }, id);
  const rail = page.locator('.doc-rail a'), n = await rail.count();
  // A heading far enough down that "partway" (2000 px) is well before the jump ends.
  const far = await page.evaluate(() => [...document.querySelectorAll('.doc-rail a')].findIndex(a =>
    document.getElementById(decodeURIComponent(a.hash.slice(1))).getBoundingClientRect().top + scrollY > 5000));
  if (far < 0) { await page.close(); return ['2560px /docs/explore: no heading 5000 px down, so the jump checks test nothing']; }
  const target = rail.nth(far), id = decodeURIComponent((await target.getAttribute('href')).slice(1)), name = await target.textContent();
  for (const [where, sel] of [['rail', '.doc-rail a[href="#' + encodeURIComponent(id) + '"]']]) {
    await page.evaluate(() => { scrollTo({ top: 0, behavior: 'instant' }); document.querySelector('cad-nav .cad-nav-panel').scrollTop = 0; });
    await settle();
    await target.click();
    await partway();
    await page.evaluate(s => {
      document.querySelector(s).dispatchEvent(new WheelEvent('wheel', { deltaY: -800, bubbles: true, cancelable: true }));
      scrollBy({ top: -800, behavior: 'instant' });            // the scroll the wheel makes, which stops the smooth one
    }, sel);
    await settle();
    if (Math.abs((await page.evaluate(() => scrollY)) - (await end(id))) < 200) out.push(`2560px /docs/explore: the wheel over the ${where} did not stop the jump to "${name}", so this check tests nothing`);
    else if ((await marked()) !== (await reading())) out.push(`2560px /docs/explore: a wheel over the ${where} during the jump to "${name}" leaves "${await marked()}" marked, not "${await reading()}"`);
  }
  // A wheel the tree takes: every group open so the tree scrolls, and scrolled halfway so it can scroll up.
  await page.evaluate(() => {
    scrollTo({ top: 0, behavior: 'instant' });
    const p = document.querySelector('cad-nav .cad-nav-panel');
    for (const g of p.querySelectorAll('details')) g.open = true;
    p.scrollTop = (p.scrollHeight - p.clientHeight) / 2;
  });
  await settle();
  if (!(await page.evaluate(() => { const p = document.querySelector('cad-nav .cad-nav-panel'); return p.scrollTop > 100; })))
    out.push('2560px /docs/explore: the tree cannot scroll with every group open, so the wheel-over-the-tree check tests nothing');
  await target.click();
  await partway();
  await page.evaluate(() => {
    const p = document.querySelector('cad-nav .cad-nav-panel'), b = p.getBoundingClientRect();
    const a = [...p.querySelectorAll('a')].find(x => { const r = x.getBoundingClientRect(); return r.top > b.top + 80 && r.bottom < b.bottom; });
    a.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    p.scrollTop -= 100;                                         // it scrolls the tree; the page's jump goes on
  });
  await settle();
  if ((await marked()) !== name) out.push(`2560px /docs/explore: a wheel that only scrolls the tree releases the jump to "${name}" ("${await marked()}" marked)`);
  // A stalled jump, to a heading that cannot reach the reading line (released, the mark would fall to the last one on
  // screen): partway, the scroll stops for 300 ms while timers run, then goes on a frame at a time to where it ends.
  const unreachable = [];
  for (let i = 0; i < n - 1; i++) {
    const h = decodeURIComponent((await rail.nth(i).getAttribute('href')).slice(1));
    if (await page.evaluate(x => { const r = document.documentElement; return scrollY + document.getElementById(x).getBoundingClientRect().top - Math.min(innerHeight / 3, 220) > r.scrollHeight - r.clientHeight; }, h)) unreachable.push(i);
  }
  if (!unreachable.length) out.push('2560px /docs/explore: every heading but the last reaches the reading line; pick a page where some cannot');
  for (const i of unreachable) {
    const link = rail.nth(i), h = decodeURIComponent((await link.getAttribute('href')).slice(1)), want = await link.textContent();
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await settle();
    await link.click();
    await partway();
    await page.evaluate(async x => {
      scrollTo({ top: scrollY, behavior: 'instant' });          // the smooth scroll stops here
      const from = scrollY;
      await new Promise(r => setTimeout(r, 300));               // the stall
      const r = document.documentElement, to = Math.min(r.scrollHeight - r.clientHeight, scrollY + document.getElementById(x).getBoundingClientRect().top - 90);
      for (let k = 1; k <= 8; k++) { scrollTo({ top: from + (to - from) * k / 8, behavior: 'instant' }); await new Promise(f => requestAnimationFrame(f)); }
    }, h);
    await settle();
    if ((await marked()) !== want) out.push(`2560px /docs/explore: the jump to "${want}", stalled 300 ms partway, marks "${await marked()}"`);
  }
  await page.close();
  return out;
}
