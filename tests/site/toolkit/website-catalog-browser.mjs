import {lowContrast} from '../layout/outline.mjs';
/** Explore browsing, legacy catalogue bookmarks and focused readers, in both hosted engines.
 * Existing gallery predicates/URL states remain tested; no old maturity bar or modal-sheet presentation is required.
 * Native fallback, hostile data, runtime/CSP, exact legacy filters/hash/history and current contrast remain hard gates.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, webkit } from '../npm-context.mjs';
import { builtSite, generatedDocument, startPreview } from '../built-site.mjs';
import { checkNavigationReceipt, configureNavigation, navigate, watchRoutes } from '../navigation.mjs';
import { longestStretch, VISUAL, WALL_LIMIT } from '../layout/walls.mjs';
import {toolkitBrowserChecks} from './toolkit-browser.mjs';

const site = await builtSite('cad-agent-catalog-browser-', { stdio: 'inherit' });   // CAD_AGENT_SITE, or a fresh build of HEAD
const dir = site.dir;
const { server, base, serverEvidence } = await startPreview(dir);
const engine = process.env.PLAYWRIGHT_BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(engine === chromium ? { channel: process.env.PLAYWRIGHT_CHANNEL === 'chromium' ? undefined : 'chrome', headless: true } : { headless: true });
watchRoutes(browser);
configureNavigation({ serverEvidence, generatedDocument: url => generatedDocument(dir, base, url) });
// Legacy filtering and reader behavior now share the compact Explore shell.
const problems = [];
const fail = (where, what) => problems.push(`${where}: ${what}`);

// `init`: a script to run before the page's own (to break something on purpose); `fails`: a page error it causes;
// `forced`: 'active' emulates forced colours (Windows High Contrast and the like).
// `trace`: keep a navigation trail (main-frame navigations, load events, the page's own history writes and clicks),
// written out only by `evidence` when a step fails (#754).
async function open(route, { width = 1366, height = 900, js = true, motion = 'no-preference', block = null, init = null, fails = null, forced = 'none', color = 'light', trace = false, touch = false, expected503 = null, where = 'Catalogue open' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, javaScriptEnabled: js, reducedMotion: motion, forcedColors: forced, colorScheme: color });
  const page = await context.newPage();
  const seen = [];
  const expectedUnavailable = url => expected503 && url === base + expected503;
  if (block) await page.route(`**${block}`, r => r.abort());
  page.on('console', m => { if (m.type() === 'error' && !/status of 404/.test(m.text()) && !(expectedUnavailable(m.location().url) && /503/.test(m.text())) && !(block && /gallery\.js|Failed to load|load failed|importing a module/i.test(m.text()))) seen.push(`console: ${m.text()}`); });
  page.on('pageerror', e => { if (!(fails && fails.test(e.message))) seen.push(`page error: ${e.message}`); });
  page.on('requestfailed', r => { if (!/ERR_ABORTED|cancelled/i.test(r.failure()?.errorText || '') && !(block && r.url().endsWith(block))) seen.push(`failed: ${r.url()}`); });
  page.on('response', r => { if (r.status() >= 400 && !(r.status() === 503 && expectedUnavailable(r.url()))) seen.push(`HTTP ${r.status()}: ${r.url()}`); });
  page.on('request', r => { if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) seen.push(`third party: ${r.url()}`); });
  if (js) await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`)));
  if (init) await page.addInitScript(init);
  // One clock (Date.now()) for the Node trail and the page's own log, so each pushState pairs with its framenavigated.
  const trail = [];
  if (trace) {
    const note = what => trail.push(`${Date.now()} ${what}`);
    page.on('framenavigated', f => { if (f === page.mainFrame()) note(`framenavigated ${f.url()}`); });
    page.on('domcontentloaded', () => note('domcontentloaded'));
    page.on('load', () => note('load'));
    const tracePrefix = 'catalogue browser test: ';
    page.on('console', message => {
      if (message.type() === 'debug' && message.text().startsWith(tracePrefix)) trail.push(message.text().slice(tracePrefix.length));
    });
    await page.addInitScript(prefix => {
      const log = window.__catalogTrace = [], note = what => {
        const line = `${Date.now()} ${what}`;
        log.push(line);
        console.debug(prefix + line); // Keep earlier document events if a recovery triggers a reload.
      };
      for (const name of ['pushState', 'replaceState']) {
        const write = history[name];
        history[name] = function (state, title, url) { note(`${name} ${url}`); return write.apply(this, arguments); };
      }
      addEventListener('popstate', () => note(`popstate ${location.href}`));
      // Capture phase: the click arrived (and on what); bubble phase: it got past the page's handlers, and whether one prevented it.
      const what = e => e.target?.closest?.('[data-scada-preview]')?.dataset.scadaPreview || e.target?.getAttribute?.('aria-label') || e.target?.localName;
      for (const name of ['cancel', 'close']) document.addEventListener(name, e => {
        if (e.target.matches?.('dialog')) note(`dialog ${name} open=${e.target.open}`);
      }, true);
      addEventListener('click', e => note(`click ${what(e)}`), true);
      addEventListener('click', e => note(`click handled ${what(e)} defaultPrevented=${e.defaultPrevented}`));
      addEventListener('pageshow', () => note(`pageshow ${location.href}`));
    }, tracePrefix);
  }
  await navigate(page, base + route, { waitUntil: 'networkidle' }, { where, javaScriptEnabled: js });
  if (js && !block && !fails && /^\/(?:explore|catalog)(?:[?#]|$)/.test(route)) await page.waitForSelector('cad-gallery[data-ready]', { timeout: 10000 }).catch(() => seen.push('the gallery did not start'));
  const done = async () => { for (const s of seen) fail(`${route} @${width}${js ? '' : ' no-JS'}`, s); await context.close(); };
  // On a failed step only: what the client believes the URL is, what the document says, its load state, the trail and a picture.
  // Readings it separates: a click that missed (no `click` entry, or another target); a handler that failed (click, no
  // pushState, a page error in `seen`) or wrote nothing because the URL was unchanged (`chips`/`checked` show the state);
  // the engine not reporting (a pushState and `inPage.href` without the change, `playwrightUrl` still with it); and a page
  // that stopped responding (`inPage.unavailable`). The page reads are bounded, so a hung page still fails in about 30 s.
  const evidence = async (where, error, {requests, inspectPage, readMetadata} = {}) => {
    const out = await mkdtemp(path.join(tmpdir(), 'cad-agent-catalog-wait-'));
    const record = inPage => writeFile(path.join(out, 'state.json'), JSON.stringify({ where, error: String(error?.message || error), route, playwrightUrl: page.url(), inPage, trail, seen, requests }, null, 2) + '\n');
    await record({ unavailable: 'not read yet' });   // the Node-side facts need no page
    let timer;
    const timedOut = new Promise(ok => { timer = setTimeout(() => ok({ unavailable: 'timed out after 5 s: the page did not answer' }), 5000); });
    const metadata = readMetadata?.();
    const inPage = await Promise.race([timedOut, Promise.all([page.evaluate(() => ({ href: location.href, readyState: document.readyState, history: history.length, trace: window.__catalogTrace || null,
      chips: [...document.querySelectorAll('[data-gallery-chips] button')].map(b => b.getAttribute('aria-label')),
      checked: [...document.querySelectorAll('cad-gallery input:checked')].map(b => `${b.name}=${b.value}`),
      focus: document.activeElement?.getAttribute('aria-label') || document.activeElement?.localName })), inspectPage ? page.evaluate(inspectPage) : undefined])
      .then(([state, detail]) => ({...state, detail})).catch(e => ({ unavailable: String(e) }))]);
    await Promise.race([timedOut, metadata]);
    clearTimeout(timer);
    await record(inPage);
    if (requests) console.error(JSON.stringify({where, inPage, trail, requests, seen}));
    if (!inPage.unavailable) await page.screenshot({ path: path.join(out, 'page.png'), fullPage: true, timeout: 5000 }).catch(() => {});
    console.error(`${where}: failure evidence in ${out}`);
  };
  return { page, done, evidence };
}
// Hidden from view but kept for screen readers (gallery.css: a 1 px clipped box), or not shown at all.
const offScreen = loc => loc.evaluate(el => { const r = el.getBoundingClientRect(); return !el.checkVisibility() || (r.width <= 1 && r.height <= 1); });
const visible = (page, sel = '[data-item]') => page.$$eval(sel, els => els.filter(e => e.checkVisibility()).map(e => e.id));
const query = page => new URL(page.url()).search;

async function sharedDiscoveryChecks() {
  const cases = [
    ['counterbores', '/docs/common-issues#issue-'],
    ['validate rendered', '/docs/rendered-motion'],
    ['download McMaster', '/skills/mcmaster-parts/SKILL'],
    ['twist printed', '/docs/compliant#try-it-the-torsion-snap-explorer'],
    ['disassembly', '/lessons/process/user-intent-and-requirements#treat-doesnt-block-disassembly-as-a-hard-requirement'],
    ['snap fits', '/docs/compliant'],
    ['pem-consumer-electronics-design-guide-2021', '/references/fasteners-and-hardware#pem-consumer-electronics-design-guide-2021'],
    ['pem-ce-guide-2021', '/references/fasteners-and-hardware#pem-consumer-electronics-design-guide-2021'],
    ['abbud-riveted-joints', '/references/unplaced#abbud-riveted-joints'],
  ];
  for (const width of [320, 1366]) for (const color of ['light', 'dark']) {
    const {page, done} = await open('/explore', {width, color});
    try {
      const box = page.getByRole('searchbox', {name: 'Search everything'});
      // Lazy images outside a phone's horizontal strip are checked after they are actually brought into view.
      const initialScroll = await page.evaluate(() => ({x:scrollX,y:scrollY,strip:document.querySelector('.discover-demos').scrollLeft}));
      const stripImages = page.locator('.discover-demos img');
      for (let i=0;i<await stripImages.count();i++) {
        const image = stripImages.nth(i);await image.scrollIntoViewIfNeeded();
        const handle = await image.elementHandle();
        try { await page.waitForFunction(img => img.complete && img.naturalWidth > 0, handle, {timeout:10000}); }
        catch { fail('Explore images', `${width}px ${color}: displayed image ${i} did not load`); }
        finally { await handle.dispose(); }
      }
      const images = await stripImages.evaluateAll(xs => xs.map(x => ({src:x.getAttribute('src'),loaded:x.complete && x.naturalWidth>0})));
      if (images.length !== 3 || images.some(x => !x.loaded || !x.src.startsWith('/'))) fail('Explore images', JSON.stringify(images));
      await page.evaluate(saved => {document.querySelector('.discover-demos').scrollLeft=saved.strip;scrollTo({left:saved.x,top:saved.y,behavior:'instant'});}, initialScroll);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const start = await box.boundingBox();
      if (!start || start.y > 400) fail('Explore', `${width}px ${color}: search starts below the first view`);
      const before = await page.evaluate(() => ({height: document.documentElement.scrollHeight, nodes: document.querySelectorAll('*').length,
        visible: [...document.querySelectorAll('[data-item]')].filter(x => x.checkVisibility()).length}));
      if (width >= 1100) { const wall = await page.evaluate(longestStretch, VISUAL); if (wall.worst > WALL_LIMIT) fail('Explore reading', JSON.stringify(wall)); }
      if (before.height > 7000 || before.nodes > 7300 || before.visible > 8) fail('Explore', `${width}px ${color}: unbounded default ${JSON.stringify(before)}`);
      for (const [q, href] of cases) {
        await box.fill(q);
        await page.waitForFunction(needle => [...document.querySelectorAll('[data-item] a')].some(a => a.closest('[data-item]').checkVisibility() && new URL(a.href).pathname.concat(new URL(a.href).hash).startsWith(needle)), href);
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) fail('Explore', `${width}px ${color}: ${q} overflows`);
      }
      await box.fill('counterbores');
      const pitfall=page.locator('.discover-results a[href^="/docs/common-issues#issue-"]').first();
      const target=await pitfall.getAttribute('href');
      // A real click can return after the destination commits but before its parser reaches this table row.
      // Bind the exact local destination and DOM readiness before testing its real (not merely present) anchor.
      await Promise.all([page.waitForURL(url=>url.origin===base&&url.pathname+url.hash===target,{waitUntil:'domcontentloaded'}),pitfall.click()]);
      const destination=page.locator('[id="'+decodeURIComponent(target.split('#')[1])+'"]');await destination.waitFor({state:'visible'});
      if (new URL(page.url()).origin !== base || new URL(page.url()).pathname+new URL(page.url()).hash!==target || !await destination.isVisible()) fail('Explore local destination', 'pitfall leaves preview or its real anchor stays hidden: '+target);
      await navigate(page, base + '/explore', undefined, { where: 'Explore return' });
      await page.waitForSelector('cad-gallery[data-ready]');
      await box.fill('agentcad');
      const roles = await page.locator('[data-item]').evaluateAll(xs => xs.filter(x => x.checkVisibility()).map(x => x.textContent));
      if (!roles.some(x => x.includes('Adoption: candidate')) || !roles.some(x => x.includes('Source: Read'))) fail('Explore', 'shared-URL adoption and evidence roles disappeared');
      await box.fill('zz-no-such-fixture-599');
      if ((await visible(page)).length || !await page.getByText('No matches. Try fewer words or clear the filters.', {exact:true}).isVisible()) fail('Explore', 'empty query retains stale matches or hides recovery');
      await page.getByRole('button', {name:'Clear search and filters'}).click();
      if (await box.inputValue() || !(await visible(page)).length) fail('Explore', 'clear does not recover');
      for (const q of ['counterbores','disassembly']) { await page.getByRole('link', {name:q,exact:true}).click(); await page.waitForURL(u => u.searchParams.get('q') === q); }
      await page.goBack(); if (await box.inputValue() !== 'counterbores') fail('Explore', 'Back lost the deliberate query');
      await page.goForward(); if (await box.inputValue() !== 'disassembly') fail('Explore', 'Forward lost the deliberate query');
    } finally { await done(); }
  }
  for (const options of [{js:false}, {block:'/kit/ui/gallery.js'}, {block:'/web/site.js'}]) {
    const {page, done} = await open('/explore', {width:320, ...options});
    try {
      if (await page.getByRole('link',{name:'Full catalogue',exact:true}).count()) fail('Explore fallback','competing catalogue entrance remains');
      if (await page.getByRole('searchbox').isVisible()) fail('Explore fallback', 'non-working search remains visible');
      if (await page.locator('[data-gallery-tabs]').isVisible() || await page.getByRole('checkbox').first().isVisible()) fail('Explore fallback', 'non-working type/topic filters remain visible');
      await page.locator('details[data-group=references] > summary').click();
      if (!await page.locator('a[href$="/references/unplaced#abbud-riveted-joints"]').isVisible()) fail('Explore fallback', 'unplaced source link is not browsable through its native group');
    } finally { await done(); }
  }
}
const firstResultTop=page=>page.evaluate(()=>{const el=[...document.querySelectorAll('[data-item]')].find(e=>e.checkVisibility());return el?el.getBoundingClientRect().top:null;});
const catalog=JSON.parse(await readFile(path.join(dir,'catalog.json'),'utf8'));
const tabOf=kind=>({demo:'demos',tool:'tools',project:'projects',library:'libraries',benchmark:'benchmarks',guide:'guides',lesson:'lessons',research:'research',skill:'skills',agent:'skills'})[kind];
const areaIndex=JSON.parse(await readFile(path.join(dir,'catalog/index.json'),'utf8'));
const domainFor=new Map(areaIndex.domains.flatMap(d=>(d.areas||[]).map(a=>[a.slug,d.slug])));
async function nativeGroups(page){for(const d of await page.locator('details[data-group]').all())await d.evaluate(el=>{el.open=true;});}
async function legacyChecks(){
 for(const color of ['light','dark']){
  const {page,done}=await open('/catalog',{width:1100,height:800,color});try{
   await page.evaluate(()=>document.fonts.ready);
   const initial=await page.evaluate(()=>({x:scrollX,y:scrollY}));
   for(const img of await page.locator('[data-item] .result-preview').all())if(await img.isVisible()){
    await img.scrollIntoViewIfNeeded();await img.evaluate(el=>el.complete&&el.naturalWidth>0?Promise.resolve():el.decode());
   }
   await page.evaluate(p=>scrollTo({left:p.x,top:p.y,behavior:'instant'}),initial);
   const wall=await page.evaluate(longestStretch,VISUAL);if(wall.worst>WALL_LIMIT)fail('legacy reading '+color,JSON.stringify(wall));
   if((await visible(page)).length!==8)fail('legacy default','expected eight preview rows without hiding full catalogue entries');
  }finally{await done();}
 }

 // Actual saved filter combinations, derived independently from the immutable public catalogue model.
 const matrix=catalog.items.filter(c=>['tool','project','library','guide','skill','demo'].includes(c.kind)).filter((c,i,a)=>a.findIndex(x=>x.kind===c.kind)===i);
 for(const seed of matrix){
  const q=new URLSearchParams({kind:tabOf(seed.kind),area:seed.areas[0],type:seed.type,status:seed.status,licence:seed.licence_family});
  if(seed.maturity)q.set('maturity',seed.maturity);if(seed.demo)q.set('demo','1');q.set('sort','maturity');
  const expected=catalog.items.filter(c=>tabOf(c.kind)===tabOf(seed.kind)&&c.type===seed.type&&c.status===seed.status&&c.licence_family===seed.licence_family&&(!seed.maturity||c.maturity===seed.maturity)&&(!seed.demo||c.demo)&&(c.areas.includes(seed.areas[0])||c.areas.some(a=>domainFor.get(a)===seed.areas[0]))).map(c=>c.id).sort();
  const {page,done}=await open('/catalog?'+q);try{
   const got=(await visible(page)).sort();if(JSON.stringify(got)!==JSON.stringify(expected))fail('legacy filter matrix',JSON.stringify({q:String(q),got,expected}));
   if(await page.locator('.mat-dots,.area-maturity,.key-scale').count())fail('legacy','maturity presentation remains');
   const controls=await page.locator('input[name=maturity]').evaluateAll(xs=>xs.filter(x=>x.checkVisibility()).length);if(controls)fail('legacy','maturity controls are visible');
   const top = await firstResultTop(page);
   if (top > 400) fail('legacy', `saved view ${page.url()} opens its first result at y=${top} (limit 400 px)`);
  }finally{await done();}
 }
 for(const anchor of ['tool','upstream','library','benchmark','docs','skills','agents','lessons','research',catalog.items.at(-1).id]){
  const {page,done,evidence}=await open('/catalog#'+anchor,{trace:true});try{
   const target=page.locator('[id="'+anchor+'"]');if(!await target.count()||!await target.evaluate(el=>el.closest('[data-item],[data-group]')?.checkVisibility()))fail('legacy hash','invisible '+anchor);
   const bookmark = await page.evaluate(() => location.href);
   assert.equal(new URL(bookmark).hash, '#'+anchor);
   const selected=await page.locator('[data-gallery-tabs] [aria-selected=true]').getAttribute('data-tab');
   await page.locator('[data-gallery-tabs] [data-tab="tools"]').click();await page.waitForURL(u=>u.searchParams.get('kind')==='tools');
   if (selected !== 'tools') {
    // Chromium can resolve goBack before Playwright observes this same-document traversal.
    await Promise.all([page.waitForURL(url => url.href === bookmark, {waitUntil:'commit'}), page.goBack()]);
    await page.waitForFunction(({anchor, selected}) => {
     const target = document.getElementById(anchor), group = target?.closest('details[data-group]');
     return document.querySelector('[data-gallery-tabs] [aria-selected=true]')?.dataset.tab === selected &&
       group?.dataset.group === selected && group.open && target.closest('[data-item],[data-group]').checkVisibility();
    }, {anchor, selected});
   }
  }catch(error){
   await evidence('legacy hash history #'+anchor, error, {inspectPage:() => ({
    selected:document.querySelector('[data-gallery-tabs] [aria-selected=true]')?.dataset.tab,
    openGroups:[...document.querySelectorAll('details[data-group][open]')].filter(g => g.checkVisibility()).map(g => g.dataset.group)
   })}).catch(e => console.error('Could not write legacy bookmark evidence: ' + e.message));
   throw error;
  }finally{await done();}
 }
 for(const config of [{js:false},{block:'/kit/ui/gallery.js'},{block:'/web/site.js'}]){
  const {page,done}=await open('/catalog?kind=tools&area=gears',config);try{
   await nativeGroups(page);const ids=(await visible(page)).sort(),expected=catalog.items.map(x=>x.id).sort();
   if(JSON.stringify(ids)!==JSON.stringify(expected))fail('legacy fallback '+JSON.stringify(config),JSON.stringify({missing:expected.filter(id=>!ids.includes(id)),unexpected:ids.filter(id=>!expected.includes(id)),groups:await page.locator('details[data-group]').evaluateAll(xs=>xs.map(e=>({group:e.dataset.group,open:e.open,visible:e.checkVisibility(),display:getComputedStyle(e).display}))),ready:await page.locator('cad-gallery').getAttribute('data-ready')}));
   if(await page.locator('[data-gallery-js]').evaluateAll(xs=>xs.some(x=>x.checkVisibility())))fail('legacy fallback','dead enhancement controls');
  }finally{await done();}
 }
 const {page,done}=await open('/catalog');try{
  await page.getByRole('searchbox',{name:'Search everything'}).fill('<b>x</b><img src=x>');
  if(await page.locator('img[src=x],cad-gallery b:text-is("x")').count())fail('URL injection','active search markup');
  await page.waitForURL(u=>u.searchParams.get('q')==='<b>x</b><img src=x>');
  if(!await page.locator('[data-gallery-chips]').textContent().then(x=>x.includes('<b>x</b><img src=x>')))fail('URL injection','query not plain text');
 }finally{await done();}
}
async function lifecycleChecks(){
 for(const late of [false,true]){
  const init=late?()=>{const media=window.matchMedia.bind(window);let thrown=false;window.matchMedia=q=>{if(!thrown&&/reduced-motion/.test(q)&&document.querySelector('cad-gallery')?.hasAttribute('data-ready')){thrown=true;throw Error('test: late gallery failure');}return media(q);};}:()=>{const toggle=Element.prototype.toggleAttribute;let thrown=false;Element.prototype.toggleAttribute=function(name,force){if(!thrown&&this.localName==='cad-gallery'&&name==='data-overview'){thrown=true;throw Error('test: early gallery failure');}return toggle.call(this,name,force);};};
  const {page,done}=await open('/catalog?kind=tools&area=gears',{init,fails:/test: (early|late) gallery failure/});try{
   await page.waitForSelector('cad-gallery[data-failed]');await nativeGroups(page);
   if((await visible(page)).length!==catalog.items.length)fail('gallery lifecycle','failure keeps a filtered view');
   if(await page.locator('[data-gallery-js]').evaluateAll(xs=>xs.some(x=>x.checkVisibility())))fail('gallery lifecycle','failure leaves enhancement controls active');
  }finally{await done();}
 }
}
async function interactionChecks(){
 const {page,done,evidence}=await open('/explore',{trace:true});try{
  const tabs=page.locator('[data-gallery-tabs] [data-tab]');await tabs.first().focus();await page.keyboard.press('ArrowRight');await page.waitForURL(u=>u.searchParams.get('kind')==='guides');
  if(await page.locator('[data-gallery-tabs] [aria-selected=true]').getAttribute('data-tab')!=='guides')fail('keyboard tabs','ArrowRight does not select guides');
  await page.keyboard.press('End');await page.waitForURL(u=>u.searchParams.get('kind')==='demos');await page.keyboard.press('Home');await page.waitForURL(u=>!u.searchParams.has('kind'));
  await page.locator('.discover-filter-options > summary').click();
  const box=page.locator('input[name=format][value=tool]');
  // Sample at the end of the real change event, before locator click can scroll a moving chip back under the pointer.
  await box.evaluate(el => {
   el.scrollIntoView({block:'center',behavior:'instant'});
   document.addEventListener('change', () => {
    const chip = document.querySelector('[aria-label="Remove filter: tool"]');
    const rect = chip.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    window.__chipAim = {x,y,onChip:document.elementFromPoint(x,y) === chip};
   }, {once:true});
  });
  await box.check();await page.waitForURL(u=>u.searchParams.get('format')==='tool');
  const chip=page.getByRole('button',{name:'Remove filter: tool',exact:true});if(!await chip.isVisible())fail('filter chip','label includes a count or is not removable');
  await page.locator('[data-gallery-sort]').selectOption('az');await page.waitForURL(u=>u.searchParams.get('sort')==='az');
  const aim = await page.evaluate(() => window.__chipAim);
  if (!aim?.onChip) throw new Error('The filter chip was outside the pointer target when the filter finished: ' + JSON.stringify(aim));
  await page.mouse.click(aim.x,aim.y);await page.waitForURL(u=>!u.searchParams.has('format'));
  await page.goBack();await box.waitFor();if(!await box.isChecked()||await page.locator('[data-gallery-sort]').inputValue()!=='az')fail('filter history','Back lost checkbox or sort');
  await page.locator('[data-group=guides] [data-gallery-more]').click();await page.waitForURL(u=>u.searchParams.get('kind')==='guides');
  const titles=await page.locator('[data-item]').evaluateAll(xs=>xs.filter(x=>x.checkVisibility()).map(x=>x.querySelector('.result-title').textContent.toLowerCase()));
  const expected=catalog.items.filter(x=>x.kind==='tool').map(x=>x.name.toLowerCase()).sort((a,b)=>a.localeCompare(b));
  if(JSON.stringify(titles)!==JSON.stringify(expected))fail('sort/filter','A–Z tool results disagree with catalogue');
  const projection=JSON.parse(await readFile(path.join(dir,'discovery.json'),'utf8')),total=projection.items.filter(x=>x.group==='guides').length;
  const line=await page.locator('[data-gallery-status]').textContent();if(line!==`${expected.length} of ${total} tools & guides`)fail('filtered count',line);
 }catch(error){await evidence('interaction',error).catch(e=>console.error('interaction: evidence not written: '+e.message));throw error;}finally{await done();}
}
async function detailsChecks(){
 for(const badRevision of [false,true]){
  const {page,done}=await open('/explore?q=holes');try{
   let fetched=0;await page.route('**/catalog.json',route=>{fetched++;const fixture=structuredClone(catalog);if(badRevision)fixture.revision='0'.repeat(40);else{const c=fixture.items.find(x=>x.id==='tool-holes');c.notes='<img src=x onerror=alert(1)> is inert source text';c.how='echo <script>alert(1)</script>';}
    return route.fulfill({contentType:'application/json',body:JSON.stringify(fixture)});});
   if(fetched)fail('details','eager catalogue request');
   const host=page.locator('details[data-catalogue-id="tool-holes"]');
   const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/catalog.json');await host.locator('summary').click();await response;
   if(badRevision){await page.waitForFunction(()=>{const el=document.querySelector('details[data-catalogue-id="tool-holes"]');return !!el.querySelector('[data-detail-fallback]')&&!el.hasAttribute('data-detail-loading');});if(await host.getAttribute('data-detail-ready')!==null||!await host.locator('[data-detail-fallback]').isVisible())fail('details','stale feed hides fallback or becomes ready');}
   else{await page.waitForSelector('details[data-catalogue-id="tool-holes"][data-detail-ready]');if(!await host.textContent().then(t=>t.includes('<img src=x onerror=alert(1)>')))fail('details','notes text lost');if(await host.locator('img[src=x],script').count())fail('details','source metadata became executable');}
   if(fetched!==1)fail('details','expected one bounded existing-feed fetch, got '+fetched);
  }finally{await done();}
 }
}
// A link to a command's recorded run lands on that command. The page has some 70 code blocks, so anything their copy
// buttons add to the height moves every later heading after the browser has gone to it. The last ones move most.
async function runLinkChecks(){
 const local=url=>{const u=new URL(url);return u.pathname+u.hash;};
 const html=await readFile(path.join(dir,'docs/command-runs.html'),'utf8');
 const runs=catalog.items.filter(i=>i.run&&new URL(i.run).pathname==='/docs/command-runs').map(i=>({id:i.id,to:local(i.run),at:html.indexOf(`id="${new URL(i.run).hash.slice(1)}"`)})).sort((a,b)=>a.at-b.at);
 assert.ok(runs.length>8&&runs.every(r=>r.at>0),'the page has the runs the catalogue links to');
 const late=[runs[runs.length>>1],...runs.slice(-3)];
 const landed=async(page,where)=>{
  await page.waitForFunction(()=>{const all=[...document.querySelectorAll('cad-copy')];return all.length&&all.every(e=>e.querySelector(':scope > .cad-copy-btn'));});
  const seen=await page.evaluate(async()=>{
   await document.fonts.ready;
   const target=document.getElementById(decodeURIComponent(location.hash.slice(1))),frame=()=>new Promise(requestAnimationFrame);
   // Still for 20 frames: a smooth scroll and the buttons' own measuring are over.
   for(let still=0,last=NaN,n=0;still<20&&n<600;n++){await frame();const y=target.getBoundingClientRect().top;still=Math.abs(y-last)<.1?still+1:0;last=y;}
   return{top:target.getBoundingClientRect().top,want:parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),header:document.querySelector('.site-header').getBoundingClientRect().bottom};
  });
  if(Math.abs(seen.top-seen.want)>2||seen.top<seen.header)fail('run link',`${where} is ${seen.top.toFixed(0)} px from the top, not ${seen.want} (header ends at ${seen.header.toFixed(0)})`);
 };
 for(const view of [{width:1366},{width:390,touch:true}]){
  for(const {to} of late){
   const {page,done}=await open(to,view);try{await landed(page,`${to} opened at ${view.width}px`);}finally{await done();}
  }
  for(const {id,to} of late.slice(-2)){
   const {page,done}=await open('/explore?q='+id.replace(/^tool-/,''),view);try{
    const host=page.locator(`details[data-catalogue-id="${id}"]`);await host.locator('summary').click();
    const link=host.getByRole('link',{name:'See a recorded run'});await link.waitFor();await link.focus();
    await Promise.all([page.waitForURL(base+to),page.keyboard.press('Enter')]);
    await landed(page,`${to} followed from ${id} at ${view.width}px`);
   }finally{await done();}
  }
 }
 // The cause itself: a page is as tall before its copy buttons as with them, also where a Mac's shorter label makes them narrower.
 const mac=()=>Object.defineProperty(navigator,'platform',{get:()=>'MacIntel'});
 for(const view of [{width:1366},{width:1280},{width:1024},{width:390,touch:true}])for(const route of ['/docs/command-runs','/docs/toolkit','/']){
  const tall=[];
  for(const how of [{block:'/kit/documents/copy.js'},{},{init:mac}]){
   const {page,done}=await open(route,{...view,...how});try{
    if(!how.block)await page.locator('cad-copy > .cad-copy-btn').first().waitFor();
    tall.push(await page.evaluate(()=>document.fonts.ready.then(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok(document.documentElement.scrollHeight)))))));
   }finally{await done();}
  }
  for(const [n,label] of [[1,'here'],[2,'on a Mac']])if(Math.abs(tall[n]-tall[0])>2)fail('copy buttons',`${route} at ${view.width}px goes from ${tall[0]} to ${tall[n]} px when they load ${label}`);
 }
}
async function readerChecks(){
 for(const width of [390,1366])for(const color of ['light','dark']){
  const {page,done}=await open('/docs/toolkit',{width,color});try{
   const nav=page.locator('cad-nav');if(width<1100)await nav.locator('.cad-nav-toggle').click();
   if(!await nav.locator('a[aria-current=page]').isVisible())fail('reader','current article missing from topic tree');
   const input = nav.getByRole('searchbox', { name: 'Filter topic pages' });
   // The topic filter stays disabled until the dynamically imported navigation component starts.
   await input.and(page.locator('input:enabled')).waitFor();
   const where = `${page.url()} at ${width}px ${color}`;
   // Start with a reader's choice as well as the current page's open ancestors.
   const closedTopic = nav.locator('[data-topic-tree] > details[data-topic]:not([open])').first();
   const selected = await closedTopic.getAttribute('data-topic');
   await closedTopic.locator(':scope > summary').click();
   const readFolds = () => nav.evaluate(tree => ({
    wrapperOpen: tree.querySelector(':scope > .cad-nav-fold').open,
    topics: [...tree.querySelectorAll('details[data-topic][open]')].map(group => group.dataset.topic).sort()
   }));
   const prior = await readFolds();
   if (!prior.topics.includes(selected)) fail('topic filter', `${where} did not open the selected topic ${selected}`);
   await input.fill('fasteners');if(!await nav.locator('details[data-topic="fasteners-and-hardware"]').isVisible())fail('topic filter','topic name does not match');
   await input.fill('zz-no-topic-603');if(!await nav.locator('.cad-nav-empty').textContent().then(x=>x.includes('No topics or pages match')))fail('topic filter','no empty result');
   await input.press('Escape');
   const restored = await readFolds();
   if (!prior.wrapperOpen || !restored.wrapperOpen) fail('reader', `${where} navigation wrapper open before filtering: ${prior.wrapperOpen}, after Escape: ${restored.wrapperOpen}`);
   if (JSON.stringify(prior.topics) !== JSON.stringify(restored.topics))
    fail('topic filter', `${where} had open topics ${JSON.stringify(prior.topics)} before filtering and ${JSON.stringify(restored.topics)} after Escape`);
   if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1))fail('reader','horizontal overflow');
   const stamp=await page.locator('.site-footer time').evaluate(t=>({datetime:t.dateTime,text:t.textContent}));if(!/^\d{4}-\d{2}-\d{2}T/.test(stamp.datetime)||!/(?:PST|PDT)/.test(stamp.text))fail('timestamp','lost recorded instant/Pacific label');
  }finally{await done();}
 }
 for(const config of [{js:false},{block:'/kit/documents/nav.js'},{block:'/web/site.js'}]){
  const {page,done}=await open('/docs/toolkit',{width:390,...config});try{
   await page.locator('cad-nav .cad-nav-toggle').click();if(!await page.locator('.explore-mobile-outline a').first().isVisible())fail('reader fallback','static article outline missing');
   const link=page.locator('.explore-mobile-outline a').first();await link.click();const hash=new URL(page.url()).hash;if(!hash||!await page.locator('[id="'+decodeURIComponent(hash.slice(1))+'"]').isVisible())fail('reader fallback','native outline target unavailable');
   if(config.js!==false&&!await page.locator('.cad-nav-filter').isDisabled())fail('reader fallback','nonworking filter is interactive');
  }finally{await done();}
 }
}
async function outlineThemeChecks(){
 for(const color of ['light','dark']){
  const {page,done}=await open('/docs/toolkit',{width:1600,color});try{
   const link=page.locator('.doc-rail a').filter({hasText:'Honest evidence'}).first();await link.scrollIntoViewIfNeeded();
   for(const state of ['normal','hover','focus','current']){
    if(state==='hover')await link.hover();
    if(state==='focus'){await page.keyboard.press('Tab');await link.focus();}
    if(state==='current')await link.evaluate(a=>a.setAttribute('aria-current','location'));
    await page.waitForTimeout(240);
    const low=await lowContrast(page,'.doc-rail');if(low.length)fail('reader outline '+color+' '+state,low.join('; '));
   }
   if(color==='dark'){
    await page.locator('.doc-rail').evaluate(el=>el.style.setProperty('--cad-nav-hover','#eef1e4'));await link.hover();await page.waitForTimeout(240);
    if(!(await lowContrast(page,'.doc-rail')).length)fail('outline negative control','pre-fix pale hover was not rejected');
   }
  }finally{await done();}
 }
}
async function catalogueNavigationControl() {
  const route = '/docs/vision', where = 'Catalogue open receipt control';
  const record = await checkNavigationReceipt(
    () => open(route + '?private-navigation-control#private-navigation-control', { block: route + '*', where }),
    { url: base + route, waitUntil: 'networkidle', where, dir, file: route + '.html' });
  assert.equal(record.generatedDocument.revision, catalog.revision);
  assert.equal(record.server.coversWindow, true);
  assert.equal(record.server.matchingCount, 0);
}
try{await sharedDiscoveryChecks();await legacyChecks();await lifecycleChecks();await interactionChecks();await detailsChecks();await runLinkChecks();await readerChecks();await outlineThemeChecks();await toolkitBrowserChecks({open,fail,engine:engine.name()});await catalogueNavigationControl();}
catch(error){
 // A browser that died takes every later step with it: one named finding, and the run still fails below (#889).
 if(!browser.isConnected())fail('Catalogue browser',`the browser closed before the run finished: ${String(error?.message??error).split('\n')[0]}`);
 else{if(problems.length)console.error(`Findings before the error:\n${problems.join('\n')}`);throw error;}
}   // a thrown step would otherwise hide them
finally{await browser.close();server.kill();await site.done();}
assert.deepEqual(problems,[],problems.join('\n'));
console.log(`Explore/catalogue/readers OK in ${engine.name()}`);
