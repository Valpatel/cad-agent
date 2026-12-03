import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { chromium, webkit } from '../site/npm-context.mjs';
import { serveWebkit } from './webkit-server.mjs';
const html = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/kit/assembly/part-table.css"><style>body{margin:16px;background:#fffaf2;color:#243f3a;font-family:system-ui}main{max-width:900px;margin:auto}table{min-width:640px}h1{font-size:24px}</style><main><h1>Fixture parts</h1><div id="progress"></div><div class="cad-table-scroll"><table id="parts"><caption>Assembly parts</caption><thead><tr><th scope="col" data-sort="text">Part</th><th scope="col" data-sort="number">Quantity</th><th scope="col" data-sort="number">Cost</th></tr></thead><tbody>
<tr data-part-key="a" data-part-label="Bolt 10"><td>Bolt 10</td><td data-sort-value="2">2 pieces</td><td data-sort-value="10">$10.00</td></tr>
<tr data-part-key="b" data-part-label="Bolt 2"><td>Bolt 2</td><td data-sort-value="10">10 pieces</td><td data-sort-value="2">$2.00</td></tr>
<tr data-part-key="c" data-part-label="Plate"><td>Plate</td><td data-sort-value="">Not specified</td><td data-sort-value="">Not priced</td></tr>
<tr data-part-key="d" data-part-label="Rod"><td>Rod</td><td data-sort-value="1">1 piece<small>buy one length<br>cut 4 per length</small></td><td data-sort-value="2">$2.00<small>per piece</small></td></tr>
</tbody><tfoot><tr><td>Total</td><td>13 known pieces</td><td>$14 known</td></tr></tfoot></table></div></main><script type="module">
import {createPartTracker} from '/kit/assembly/part-tracker.js';import {enhancePartTable,mountProgressTools} from '/kit/assembly/part-table.js';
window.tracker=createPartTracker({project:'fixture'});window.progressTools=mountProgressTools(document.getElementById('progress'),tracker);
window.tableAPI=enhancePartTable(document.getElementById('parts'),{printable:{project:'Fixture project',revision:'fixture-v1',notice:'Unqualified fixture'},pageSize:location.search?'2':0,tracker,statuses:[{id:'ordered',label:'Ordered'},{id:'inHand',label:'In hand'}]});document.body.dataset.ready='true';
</script></html>`;
const site = await serveWebkit(new Map([['/fixture', (_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(html); }]]));
const engine = process.env.PLAYWRIGHT_BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(engine === chromium ? { channel: process.env.PLAYWRIGHT_CHANNEL === 'chromium' ? undefined : 'chrome', headless: true } : { headless: true });
const errors = [], out = process.env.TEST_OUTPUT || '/tmp/cad-agent-part-table'; await mkdir(out, { recursive: true });
try {
  const noScript = await browser.newContext({ javaScriptEnabled: false });
  const baseline = await noScript.newPage();
  await baseline.goto(site.url + '/fixture');
  assert.deepEqual(await baseline.locator('thead th[scope="col"]').allTextContents(), ['Part', 'Quantity', 'Cost']);
  assert.equal(await baseline.locator('tbody tr').count(), 4);
  await noScript.close();
  const context = await browser.newContext(), page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  const visit = async page => { await page.goto(site.url + '/fixture'); await page.waitForFunction(() => document.body.dataset.ready === 'true'); };
  const ids = () => page.locator('tbody tr').evaluateAll(rows => rows.map(row => row.dataset.partKey));
  await page.goto(site.url + '/fixture?pagination'); await page.waitForFunction(() => document.body.dataset.ready === 'true');
  assert.deepEqual(await page.locator('thead th').evaluateAll(cells => cells.map(cell => cell.scope)),
    ['col', 'col', 'col', 'col', 'col']);
  const scopes = await page.evaluate(async () => {
    const { enhancePartTable } = await import('/kit/assembly/part-table.js');
    const host = document.createElement('div');
    host.innerHTML = '<table><thead><tr><th>Part</th><th colspan="2" scope="colgroup">Orders</th><td></td></tr></thead><tbody><tr><th scope="row">Bolt</th><td>2</td><td>1</td><td></td></tr></tbody></table>';
    const table = host.querySelector('table');
    const read = () => [...table.querySelectorAll('thead tr:first-child > *, tbody th')].map(cell => cell.getAttribute('scope'));
    const api = enhancePartTable(table);
    const mounted = read();
    api.dispose();
    const restored = read();
    table.tHead.insertRow().innerHTML = '<th></th><th>Ordered</th><th>Received</th><th></th>';
    const grouped = enhancePartTable(table);
    const multiRow = read();
    grouped.dispose();
    return { mounted, restored, multiRow };
  });
  assert.deepEqual(scopes.mounted, ['col', 'colgroup', null, 'row']);
  assert.deepEqual(scopes.restored, [null, 'colgroup', null, 'row']);
  assert.deepEqual(scopes.multiRow, scopes.restored);
  const snap = scope => page.evaluate(scope => window.tableAPI.snapshot(scope), scope);
  const annotated=(await snap('all')).rows.find(row=>row[0]==='d');assert.equal(annotated[2],'1 piece\nbuy one length\ncut 4 per length');assert.equal(annotated[3],'$2.00\nper piece');
  assert.equal((await snap('matched')).rows.length, 4, 'pagination must not truncate printable matches');
  await page.getByRole('button', {name:'Next page of Assembly parts'}).click();
  await page.getByRole('checkbox', {name:'Ordered: Plate',exact:true}).check();
  const beforePrint = await page.locator('tbody').innerHTML();
  const checklist = page.waitForEvent('popup');
  await page.getByRole('button', {name:'Print checklist',exact:true}).click();
  const printed = await checklist; await printed.waitForLoadState();
  assert.equal(await printed.locator('tbody tr[data-print-part]').count(), 4);
  assert.match(await printed.locator('body').textContent(), /Fixture project.*fixture-v1/);
  assert.match(await printed.locator('tbody tr[data-print-part]').nth(2).textContent(), /☑/);
  assert.equal(await page.locator('tbody tr[hidden]').count(), 2);
  assert.equal(await page.locator('tbody').innerHTML(), beforePrint, 'printing preserves live rows, page and checklist state');
  await printed.evaluate(async ({url,data}) => {
    const {renderPartChecklist}=await import(url);
    data.rows=Array.from({length:75},(_,i)=>[`part-${String(i+1).padStart(3,'0')}`,`Long assembly component ${i+1} with source-specific description`,String(i+1),'$2.00','☑','☐']);data.total=75;
    renderPartChecklist(document,data);
  }, {url:site.url+'/kit/assembly/part-table.js',data:await snap('all')});
  await printed.emulateMedia({media:'print'});
  for (const format of ['A4','Letter']) {
    const landscape=await printed.evaluate(()=>document.body.dataset.printOrientation==='landscape');
    const paperWidth=(landscape?(format==='A4'?297:279.4):(format==='A4'?210:215.9))-24;
    await printed.setViewportSize({width:Math.floor(paperWidth/25.4*96),height:900});
    const compact=await printed.locator('th,td[data-print-kind=number],td[data-print-kind=status]').evaluateAll(cells=>cells.map(cell=>{const range=document.createRange();range.selectNodeContents(cell);const lines=[...range.getClientRects()],box=cell.getBoundingClientRect();return {text:cell.textContent,lines:lines.length,within:lines.every(line=>line.left>=box.left&&line.right<=box.right)};}));
    assert.ok(compact.every(cell=>cell.lines===1&&cell.within),JSON.stringify(compact.filter(cell=>cell.lines!==1||!cell.within)));
    if(engine===chromium)await printed.pdf({path:`${out}/checklist-${format}.pdf`,format,landscape,printBackground:true});
    const layout=await printed.evaluate(()=>({headers:getComputedStyle(document.querySelector('thead')).display,rows:[...document.querySelectorAll('tbody tr[data-print-part]')].length,overflow:document.documentElement.scrollWidth>innerWidth}));
    assert.equal(layout.headers,'table-header-group');assert.equal(layout.rows,75);assert.equal(layout.overflow,false);
  }
  await printed.screenshot({path:`${out}/checklist-print.png`,fullPage:true});
  // Dense BOM cells carry procurement annotations; their nowrap minima must not
  // starve IDs/names into one-character columns or force a row across a sheet.
  const rich={label:'Annotated procurement list',project:'Fixture project',revision:'rich-v1',notice:'Model export pending remains a per-part warning',scope:'all',total:40,
    columns:['Part ID','Part','Supplier part number','Quantity needed','Unit price','Order cost','Alternates','Ordered','In hand'],
    columnTypes:['text','text','text','number','number','number','text','status','status'],
    rows:Array.from({length:40},(_,i)=>[`rich-${String(i+1).padStart(3,'0')}`,'Tapped linear shaft with threaded ends and full source-specific assembly description — Model export pending','6649K433 — primary supplier', '12 — buy 2 packs of 10, cut 4 per length','$9.60 — $0.096 per piece','$19.20 — used $11.52',`Sourcing record ${String(i+1).padStart(3,'0')} — `+'Source alternative retains the recorded procurement limits. '.repeat(15),'☑','☐'])};
  await printed.evaluate(async({url,data})=>{const {renderPartChecklist}=await import(url);renderPartChecklist(document,data);},{url:site.url+'/kit/assembly/part-table.js',data:rich});
  for(const format of ['A4','Letter']){
    const width=(format==='A4'?297:279.4)-24,height=(format==='A4'?210:215.9)-24;
    await printed.setViewportSize({width:Math.floor(width/25.4*96),height:900});
    const layout=await printed.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,rows:[...document.querySelectorAll('tbody tr[data-print-part]')].map(row=>({id:row.cells[1].textContent,height:row.parentElement.getBoundingClientRect().height,nameWidth:row.cells[2].getBoundingClientRect().width})),cells:[...document.querySelectorAll('td[data-print-kind=number],td[data-print-kind=status]')].map(cell=>{const range=document.createRange();range.selectNodeContents(cell);const b=cell.getBoundingClientRect();return {text:cell.textContent,within:[...range.getClientRects()].every(r=>r.left>=b.left&&r.right<=b.right)};})}));
    assert.equal(layout.overflow,false);assert.ok(layout.rows.every(row=>row.height<=height/25.4*96&&row.nameWidth>=100));assert.ok(layout.cells.every(cell=>cell.within));
    assert.deepEqual(await printed.locator('tbody tr[data-print-part]').evaluateAll(rows=>rows.map(row=>[...row.cells].slice(1).map(cell=>cell.textContent))),rich.rows.map(row=>row.map((value,index)=>index===6?'See note below':value)));
    assert.equal(await printed.locator('.cad-print-note').count(),40);
    const groups=await printed.locator('tbody').evaluateAll(bodies=>bodies.map(body=>({key:body.dataset.printKey,id:body.querySelector('[data-print-part]').cells[1].textContent,note:body.querySelector('[data-print-column=Alternates]').textContent})));
    assert.deepEqual(groups.map(group=>[group.key,group.id,group.note]),rich.rows.map(row=>[row[0],row[0],'Alternates: '+row[6]]));
    if(engine===chromium)await printed.pdf({path:`${out}/rich-${format}.pdf`,format,landscape:true,printBackground:true});
  }
  await printed.close();
  await page.getByRole('searchbox').fill('bolt');
  assert.equal((await snap('matched')).rows.length, 2);
  assert.equal((await snap('all')).rows.length, 4);
  await page.evaluate(() => window.tableAPI.setFilter(row => row.dataset.partKey !== 'b'));
  assert.deepEqual((await snap('matched')).rows.map(row=>row[0]), ['a']);
  assert.equal((await snap('all')).rows.length, 4);
  await page.evaluate(() => window.tableAPI.setFilter(() => true));
  await assert.rejects(()=>snap('visible'), /Checklist scope/);
  await page.getByRole('searchbox').fill('no matching part');
  await page.getByRole('button', {name:'Print checklist',exact:true}).click();
  assert.match(await page.locator('.cad-table-tools').textContent(), /No matching parts to print/);
  await page.getByRole('searchbox').fill('');
  await page.evaluate(() => {window.openOriginal=window.open;window.open=()=>null;});
  await page.getByRole('button', {name:'Print checklist',exact:true}).click();
  assert.match(await page.locator('.cad-table-tools').textContent(), /Allow a new tab/);
  await page.evaluate(() => {window.open=window.openOriginal;});
  await visit(page);
  await page.getByRole('button', { name: 'Cost: sort ascending', exact: true }).click(); assert.deepEqual(await ids(), ['b', 'd', 'a', 'c']);
  assert.deepEqual((await snap('all')).rows.map(row=>row[0]), ['b','d','a','c']);
  assert.deepEqual((await snap('matched')).rows.map(row=>row[0]), ['b','d','a','c']);
  assert.equal(await page.locator('th').nth(2).getAttribute('aria-sort'), 'ascending');
  await page.getByRole('checkbox', { name: 'Ordered: Bolt 2', exact: true }).check();
  await page.getByRole('button', { name: 'Cost: sort descending', exact: true }).click(); assert.deepEqual(await ids(), ['a', 'b', 'd', 'c']);
  assert.ok(await page.getByRole('checkbox', { name: 'Ordered: Bolt 2', exact: true }).isChecked());
  const search = page.getByRole('searchbox', { name: 'Search Assembly parts' }); await search.fill('bolt 2');
  assert.equal(await page.locator('tbody tr:visible').count(), 1); assert.match(await page.locator('.cad-table-count').textContent(), /1 of 4/);
  await search.fill(''); await page.getByLabel('Sort Assembly parts', { exact: true }).selectOption('1:-1'); assert.deepEqual(await ids(), ['b', 'a', 'd', 'c']);
  await page.getByLabel('Sort Assembly parts', { exact: true }).selectOption('0:1'); assert.deepEqual(await ids(), ['b', 'a', 'c', 'd']);
  await page.getByLabel('Sort Assembly parts', { exact: true }).selectOption(''); assert.deepEqual(await ids(), ['a', 'b', 'c', 'd']);
  await page.reload(); await page.waitForFunction(() => document.body.dataset.ready === 'true');
  assert.ok(await page.getByRole('checkbox', { name: 'Ordered: Bolt 2', exact: true }).isChecked());
  const second = await context.newPage(); await visit(second); await second.getByRole('checkbox', { name: 'In hand: Plate', exact: true }).check();
  await page.waitForFunction(() => document.querySelector('input[aria-label="In hand: Plate"]').checked); await second.close();
  await page.locator('input[type=file]').setInputFiles({ name: 'progress.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, project: 'fixture', parts: { d: { printed: true, inHand: true } } })) });
  await page.waitForFunction(() => document.querySelector('.cad-progress-receipt').textContent.includes('Imported'));
  assert.ok(await page.getByRole('checkbox', { name: 'In hand: Rod', exact: true }).isChecked()); assert.ok(await page.getByRole('checkbox', { name: 'Ordered: Bolt 2', exact: true }).isChecked());
  await page.locator('input[type=file]').setInputFiles({ name: 'wrong.json', mimeType: 'application/json', buffer: Buffer.from('{"version":1,"project":"other","parts":{}}') });
  await page.waitForFunction(() => document.querySelector('.cad-progress-receipt').textContent.includes('another project'));
  assert.ok(await page.getByRole('checkbox', { name: 'In hand: Rod', exact: true }).isChecked());
  const downloadEvent = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export progress', exact: true }).click();
  const download = await downloadEvent; assert.equal(download.suggestedFilename(), 'fixture-progress.json');
  const exported = JSON.parse(await readFile(await download.path(), 'utf8')); assert.equal(exported.parts.b.ordered, true); assert.equal(exported.parts.d.printed, true);
  for (const [width, height] of [[320, 568], [390, 844], [568, 320], [768, 1024]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Only the table scrolls horizontally');
    for (const selector of ['.cad-table-search input', '.cad-table-sort select', '.cad-progress-tools button']) {
      const boxes = await page.locator(selector).evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { x: r.x, right: r.right, h: r.height }; }));
      assert.ok(boxes.every(r => r.x >= 0 && r.right <= width && r.h >= 44), JSON.stringify(boxes));
    }
    await page.getByLabel('Sort Assembly parts', { exact: true }).focus(); assert.ok(await page.getByLabel('Sort Assembly parts', { exact: true }).evaluate(el => el === document.activeElement));
    await page.screenshot({ path: `${out}/${engine.name()}-${width}.png`, fullPage: true });
  }
  // File decoding can finish after a newer selection or after a portal rerender.
  // Neither stale completion may overwrite the checklist or saved state.
  await page.evaluate(() => {
    const text = File.prototype.text;
    File.prototype.text = function () { return this.name === 'held.json' ? new Promise(resolve => { window.releaseImport = resolve; }) : text.call(this); };
  });
  const progressFile = value => JSON.stringify({ version: 1, project: 'fixture', parts: { d: { inHand: value } } });
  await page.locator('input[type=file]').setInputFiles({ name: 'held.json', mimeType: 'application/json', buffer: Buffer.from(progressFile(true)) });
  await page.waitForFunction(() => !!window.releaseImport);
  await page.locator('input[type=file]').setInputFiles({ name: 'newer.json', mimeType: 'application/json', buffer: Buffer.from(progressFile(false)) });
  await page.waitForFunction(() => !window.tracker.get('d', 'inHand'));
  await page.evaluate(async text => { window.releaseImport(text); await new Promise(resolve => setTimeout(resolve, 0)); }, progressFile(true));
  assert.equal(await page.evaluate(() => window.tracker.get('d', 'inHand')), false);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem(window.tracker.key)).parts.d.inHand), false);
  await page.evaluate(() => { window.releaseImport = null; });
  await page.locator('input[type=file]').setInputFiles({ name: 'held.json', mimeType: 'application/json', buffer: Buffer.from(progressFile(true)) });
  await page.waitForFunction(() => !!window.releaseImport);
  await page.evaluate(async text => { window.progressTools.dispose(); window.releaseImport(text); await new Promise(resolve => setTimeout(resolve, 0)); }, progressFile(true));
  assert.equal(await page.evaluate(() => window.tracker.get('d', 'inHand')), false);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem(window.tracker.key)).parts.d.inHand), false);
  await context.close();
  const denied = await browser.newContext(); await denied.addInitScript(() => { Storage.prototype.setItem = function () { throw new DOMException('Denied', 'SecurityError'); }; });
  const limited = await denied.newPage(); await visit(limited); await limited.getByRole('checkbox', { name: 'Ordered: Bolt 10', exact: true }).check();
  assert.match(await limited.locator('.cad-progress-tools').textContent(), /stay in this tab/); assert.ok(await limited.getByRole('checkbox', { name: 'Ordered: Bolt 10', exact: true }).isChecked());
  await denied.close(); assert.deepEqual(errors, []);
  await writeFile(`${out}/${engine.name()}-report.json`, JSON.stringify({ checkedAt: new Date().toISOString(), engine: engine.name(), errors, checks: ['numeric/text stable sorting', 'unknown values last both directions', 'keyboard/touch controls', 'filter count', 'stable checked identities', 'revisit/cross-tab persistence', 'atomic import and native download', 'stale/disposed import isolation', 'denied storage', '4 responsive layouts'] }, null, 2));
  console.log(`PASS ${engine.name()}: sortable parts, stable local status, import/export, keyboard and 4 layouts`);
} finally { await browser.close(); await site.close(); }
