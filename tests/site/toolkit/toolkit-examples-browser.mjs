import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {bounded, navigate} from '../navigation.mjs';
const fileHash=path=>createHash('sha256').update(readFileSync(new URL('../../../'+path,import.meta.url))).digest('hex');

/** Real capability cards and their existing viewer/calculator consumers; reuse the suite's error recorder. */
/** The featured build guide (#811) on step 11: Gyropup's turret under a real source revision, every part its packed
 * model binds, the barrel drawn back along its way in, earlier parts ghosted and the step's new parts solid. */
const featuredGuideProblems=page=>page.evaluate(async()=>{
  const problems=[],g=window.__guide.guide,v=window.__viewer,state=v.getState();
  const model=await (await fetch(new URL(g.model.file,window.__guide.guideUrl))).json();
  if(!/^gyropup-turret-/.test(g.snapshot.id)||!/^[0-9a-f]{40}$/.test(g.snapshot.source_commit)||g.snapshot.source_commit==='1'.repeat(40))problems.push('the reader shows something that is not the featured Gyropup turret guide');
  if(JSON.stringify(v.parts.map(p=>p.name).sort())!==JSON.stringify(model.parts.map(p=>p.name).sort()))problems.push('the reader did not load every part the model binds');
  if(!(state.offsets_mm.barrel||[0,0,0]).some(n=>n!==0))problems.push('step 11 does not draw the barrel back along its way in');
  const step=g.steps.find(s=>s.id==='step-11'),ghost=p=>p.mesh.material.transparent&&p.mesh.material.opacity<1;
  for(const p of v.parts.filter(p=>p.mesh.visible)){
    const isNew=step.highlight.includes(p.name);
    if(isNew&&ghost(p))problems.push(`new part ${p.name} is ghosted`);
    if(!isNew&&!ghost(p)){problems.push(`earlier part ${p.name} is not ghosted`);break;}
  }
  return problems;
});

// Reference values measured with occt-import-js 0.0.23 and the checked-in original STEP.
export function manifoldGeometryMismatches({ format, triangles, bounds }) {
  const expectedBounds = [114.300, 114.197, 83.185];
  const differences = [];
  if (format !== 'STEP') differences.push({ field: 'format', expected: 'STEP', actual: format ?? null });
  if (triangles !== 9518) differences.push({ field: 'triangles', expected: 9518, actual: triangles ?? null });
  if (!Array.isArray(bounds) || bounds.length !== 3 ||
      !bounds.every((value, axis) => Number.isFinite(value) && Math.abs(value - expectedBounds[axis]) < 0.001)) {
    differences.push({ field: 'boundsMm', expected: expectedBounds, actual: bounds ?? null });
  }
  return differences;
}

// The same bytes and buffers in every recorded good open, in Chromium and WebKit (#889).
const manifoldRecord = {
  inputBytes: 504693, inputSha256: fileHash('software/vendor/agentcad/tests/fixtures/real_world/pump_manifold.step'),
  positionsSha256: '8c54cc945b0c202747d9e74a7b5769ae60fe7efb1c78d44bc6a4285f047e62c7',
  indicesSha256: '5058d621a8bc00a4e4910e1129661df462c3d2fa15390a4d4789eff48d16c023',
};
/** What the reader's own record shows to be different. The triangle count alone misses a changed index buffer. */
export function manifoldRecordMismatches(record) {
  if (!record) return [{ field: 'record', expected: 'the STEP reader\'s record', actual: null }];
  if (record.unavailable) return [];   // the geometry checks decide; the caller prints why there is no record
  const actual = { inputBytes: record.input?.bytes, inputSha256: record.input?.sha256,
    positionsSha256: record.meshes?.[0]?.positions?.sha256, indicesSha256: record.meshes?.[0]?.indices?.sha256 };
  return Object.entries(manifoldRecord).filter(([field, expected]) => actual[field] !== expected)
    .map(([field, expected]) => ({ field, expected, actual: actual[field] ?? null }));
}

export async function checkManifoldSource(page, selectedFile, model, fail) {
  let original = selectedFile;
  let sha256 = null;
  try {
    original = await page.getByRole('link', { name: 'Download original', exact: true }).getAttribute('href');
    const download = await page.request.get(new URL(original, page.url()).href);
    sha256 = createHash('sha256').update(await download.body()).digest('hex');
    if (!download.ok() || sha256 !== fileHash('software/vendor/agentcad/tests/fixtures/real_world/pump_manifold.step')) {
      fail(`original STEP bytes changed: ${JSON.stringify({ original, status: download.status(), sha256 })}`);
    }
  } catch (error) {
    fail(`original STEP download check failed for ${original}: ${error.message}`);
  }

  const differences = manifoldGeometryMismatches(model);
  if (differences.length) {
    fail(`unexpected manifold geometry: ${JSON.stringify({ original, sha256, differences })}`);
  }
}

// Observe the viewer's own fetch. The separate download assertion issues a new request.
function watchManifoldResponse(page, file) {
  const selected = new URL(file, page.url());
  let response, matchingResponses = 0;
  const onResponse = incoming => {
    if (incoming.url() !== selected.href) return;
    const request = incoming.request();
    if (request.method() !== 'GET' || request.resourceType() !== 'fetch') return;
    try {
      if (request.frame() !== page.mainFrame()) return;
    } catch { return; } // Service worker requests can have no frame.
    matchingResponses++;
    response = incoming;
  };
  page.on('response', onResponse);
  return {
    stop: () => page.off('response', onResponse),
    async evidence() {
      page.off('response', onResponse); // Freeze the observations at the time the viewer reported its error.
      const pageResponse = {};
      if (matchingResponses === 1) {
        try {
          pageResponse.status = response.status();
          const bytes = await bounded(() => response.body(), 1000, 'STEP response body');
          pageResponse.bytes = bytes.length;
          pageResponse.sha256 = createHash('sha256').update(bytes).digest('hex');
        } catch { pageResponse.unavailable = 'Response body unavailable'; }
      } else {
        pageResponse.unavailable = matchingResponses ? 'Multiple matching main-frame fetch responses' : 'No matching main-frame fetch response';
      }
      return { selected: selected.pathname, matchingResponses, pageResponse };
    },
  };
}

const closedTarget = error => /has been closed|target (?:page )?(?:closed|crashed)|page crashed|browser has disconnected/i.test(String(error?.message ?? error));

// Which of the page, its context and the browser went away, and when. A mock page may have no context.
function watchLifecycle(page) {
  const began = Date.now(), events = [], listeners = [];
  const watch = (target, name, label) => {
    if (!target?.on) return;
    const note = () => events.push({ event: label, atMs: Date.now() - began });
    target.on(name, note); listeners.push([target, name, note]);
  };
  const context = page.context?.(), browser = context?.browser();
  watch(page, 'crash', 'page crashed'); watch(page, 'close', 'page closed');
  watch(context, 'close', 'context closed'); watch(browser, 'disconnected', 'browser disconnected');
  return { events, stop: () => { for (const [target, name, note] of listeners) target.off(name, note); },
    engine: browser ? { name: browser.browserType().name(), version: browser.version() } : null };
}

// Digests of the arrays the page draws, to compare with the worker's: they crossed a transfer.
const drawnBuffers = page => page.evaluate(async () => {
  const digest = async view => view ? { bytes: view.byteLength, sha256: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', view)), n => n.toString(16).padStart(2, '0')).join('') } : null;
  const meshes = [];
  for (const mesh of window.__fileViewer?.info?.meshes ?? []) meshes.push({ triangles: mesh.triangles, positions: await digest(mesh.positions), indices: await digest(mesh.indices) });
  return meshes;
});

function saveManifoldRecord(where, record) {
  try {
    const folder = mkdtempSync(path.join(tmpdir(), 'cad-agent-step-evidence-'));   // CI uploads /tmp/cad-agent-*
    const file = path.join(folder, 'step-evidence.json');
    writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
    const { reader } = record, mesh = reader?.meshes?.[0];
    console.log('STEP reader record (#889): ' + JSON.stringify({ where, engine: record.engine, closed: record.closed, unavailable: reader?.unavailable,
      input: reader?.input, importer: reader?.importer, failure: reader?.failure?.message, memory: reader?.memory && { ...reader.memory, growth: undefined },
      triangles: mesh?.triangles, positions: mesh?.positions?.sha256, indices: mesh?.indices?.sha256, faces: mesh?.faceRanges.length, file }));
    return file;
  } catch (error) { console.log(`STEP reader record (#889) not saved: ${error.message}`); return null; }
}

const differs = 'the STEP reader consumed or produced something else: ';

/** Open the Toolkit's original STEP under the same headers as a Pages deployment. Any failure saves one record of
 * what the reader consumed and produced; a closed page, context or browser is a finding. Nothing is retried.
 * `plant` breaks something on purpose before the viewer opens, and `planted` says what. Returns the saved record, or null after a pass. */
export async function hostedStepCheck(open, report, { where = 'Original STEP under the published site policy', plant, planted = null } = {}) {
  const record = { schema: 'cad-agent.step-check/1', where, planted, step: 'opening the Toolkit page', closed: null, failures: [] };
  const fail = (at, message) => { record.failures.push(message); report(at, message); };
  let page, done, observed, life;
  try {
    ({ page, done } = await open('/toolkit', { width: 1366, color: 'light' }));
    life = watchLifecycle(page);
    record.engine = life.engine;
    await plant?.(page);
    const card = page.locator('#files');
    const file = await card.getByRole('link', { name: 'Download STEP', exact: true }).getAttribute('href');
    const viewer = new URL(await card.locator('[data-toolkit-launch]').getAttribute('href'), page.url());
    viewer.searchParams.set('file', file);
    viewer.searchParams.set('evidence', '1');   // the reader's record comes with the model, and is not shown
    observed = watchManifoldResponse(page, file);
    record.step = 'opening the file viewer';
    const response = await navigate(page, viewer.href, undefined, { where });
    const policy = await response.headerValue('content-security-policy') || '';
    if (!policy.includes("'wasm-unsafe-eval'") || policy.includes("'unsafe-eval'")) fail(where, 'unexpected script policy');

    record.step = 'reading the STEP file';
    await page.waitForFunction(() => ['ready', 'error'].includes(window.__fileViewer?.root.dataset.state));
    const { evidence, ...model } = await page.evaluate(() => {
      const viewer = window.__fileViewer;
      return { state: viewer.root.dataset.state, message: viewer.root.querySelector('.file-status')?.innerText,
        format: viewer.info?.format, bounds: viewer.info?.boundsMm, triangles: viewer.info?.triangles, evidence: viewer.evidence };
    });
    Object.assign(record, { model, reader: evidence ?? null });
    if (model.state !== 'ready') {
      record.response = await observed.evidence();
      fail(where, `${model.message || 'STEP parser failed'}\nOriginal STEP evidence: ${JSON.stringify(record.response)}`);
      return record;
    }
    record.step = 'checking the geometry';
    await checkManifoldSource(page, file, model, message => fail(where, message));
    if (evidence?.unavailable) console.log(`${where}: no STEP reader record, so its bytes and buffers were not compared: ${evidence.unavailable}`);
    const differences = manifoldRecordMismatches(evidence);
    if (differences.length) fail(where, differs + JSON.stringify(differences));
    record.step = 'drawing the model';
    const picture = await page.evaluate(async () => {
      const { model, stage } = window.__fileViewer;
      const painted = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      await painted();
      const shown = stage.renderer.info.render.triangles, wasVisible = model.visible;
      let hidden;
      try {
        model.visible = false;
        await painted();
        hidden = stage.renderer.info.render.triangles;
      } finally {
        model.visible = wasVisible;
        await painted();
      }
      return { shown, hidden, restored: stage.renderer.info.render.triangles };
    });
    record.picture = picture;
    if (picture.shown - picture.hidden !== model.triangles || picture.restored !== picture.shown) {
      fail(where, `expected the manifold's ${model.triangles} triangles to disappear and return: ${JSON.stringify(picture)}`);
    }
    return record.failures.length ? record : null;
  } catch (error) {
    await new Promise(resolve => setTimeout(resolve, 100));   // the close events can follow the rejected call
    // A close during a navigation rejects with another message, so the events count too.
    if (closedTarget(error) || life?.events.length) {
      record.closed = { while: record.step, events: life?.events.slice() ?? [] };
      fail(where, `the page, context or browser closed while ${record.step}: ${JSON.stringify(record.closed.events)}: ${String(error.message).split('\n')[0]}`);
      return record;
    }
    record.failures.push(`uncaught: ${String(error?.message ?? error)}`);
    throw error;
  } finally {
    if (record.failures.length) {
      if (observed && !record.response) record.response = await observed.evidence();
      if (record.model?.state === 'ready' && !record.closed) {
        try { record.drawn = await bounded(() => drawnBuffers(page), 2000, 'drawn buffer digests'); }
        catch (error) { record.drawn = { unavailable: error.message }; }
      }
      record.lifecycle = life?.events.slice() ?? [];
      record.file = saveManifoldRecord(where, record);
    }
    observed?.stop(); life?.stop();
    try { await done?.(); } catch (error) { if (!record.closed || !closedTarget(error)) throw error; }
  }
}

/** What is wrong with a control's outcome, or null. The check must report the planted fault once and nothing else: a
 * failed import, or any other finding, was not planted and is reported as real. */
export function plantedProblem({ saved, found, explains }) {
  const reader = saved?.reader, importer = reader?.importer;
  const details = JSON.stringify({ importer: importer ?? null, failure: reader?.failure?.message ?? null, found, file: saved?.file ?? null });
  if (!saved) return `left no record: ${details}`;
  if (reader?.failure || (importer && importer.success !== true)) return `the STEP reader itself failed, which this control does not plant (#889): ${details}`;
  const others = found.filter(message => !explains(message));
  if (others.length || found.length > 1) return `reported something this control does not plant, so treat it as real: ${details}`;
  return found.length ? null : `was not reported: ${details}`;
}

// The reference index buffer after the plant below swaps its first two indices.
const swappedIndices = '08069d90a4b9ece922dcca805ad65b9106e107b4a86746878a50cdf4f04b39a9';
/** Each planted fault must fail the check above, alone, and leave a record that names it. An import inside a control
 * runs the published reader and settings. The two that import run in Chromium only: WebKit's importer fails now and then
 * (#889), so there they would only make this required job fail more often. The original is checked in both. */
export async function hostedStepControls(open, fail, { imports = true } = {}) {
  const control = async (name, planted, plant, explains) => {
    const found = [], where = `Planted ${name}`;
    const record = await hostedStepCheck(open, (_where, message) => found.push(message), { where, planted, plant });
    const saved = record?.file ? { ...JSON.parse(readFileSync(record.file, 'utf8')), file: record.file } : null;
    const problem = plantedProblem({ saved, found, explains });
    if (problem) fail(where, problem);
  };
  // The findings are exact: the same check with only these fields changed.
  const expected = change => differs + JSON.stringify(Object.entries(change).map(([field, actual]) => ({ field, expected: manifoldRecord[field], actual })));
  await control('closed page', 'the page closes when the viewer asks for the file',
    page => page.on('request', request => { if (/\/pump-manifold\.step/.test(new URL(request.url()).pathname)) page.close().catch(() => {}); }),
    message => message.startsWith('the page, context or browser closed while ') && message.includes('"event":"page closed"'));
  if (!imports) return console.log('STEP controls: the two that import the manifold run in Chromium only (#889)');
  // The page and the worker get changed bytes, while the separate download still returns the original. The change is one
  // space, so the mesh stays the same.
  const wrong = Buffer.from(readFileSync(new URL('../../../software/vendor/agentcad/tests/fixtures/real_world/pump_manifold.step', import.meta.url), 'latin1')
    .replace('ISO-10303-21;', 'ISO-10303-21; '), 'latin1');
  const wrongBytes = expected({ inputBytes: wrong.length, inputSha256: createHash('sha256').update(wrong).digest('hex') });
  await control('wrong STEP bytes', 'one space added to the file the viewer reads',
    page => page.route('**/pump-manifold.step*', route => route.fulfill({ body: wrong })), message => message === wrongBytes);
  // Changed after the published import has returned, so the importer runs as it does for a reader of the site.
  const wrongMesh = expected({ indicesSha256: swappedIndices }), returned = "importer.state='returned';";
  await control('wrong STEP geometry', 'the first two indices swapped after the import returned',
    page => page.route('**/file-step-worker.js*', async route => {
      const response = await route.fetch(), body = await response.text();
      await route.fulfill({ response, body: body.replace(returned, `${returned}{const a=result.meshes[0].index.array;[a[0],a[1]]=[a[1],a[0]];}`) });
    }), message => message === wrongMesh);
}

export async function toolkitExampleChecks({open,fail,engine}) {
  await hostedStepCheck(open, fail);
  await hostedStepControls(open, fail, { imports: engine !== 'webkit' });
  const ids=['scada-elements','scada-simulations','models','robot-replay','files','assembly','mechanisms','calculators'];
  for(const width of [320,1366,1920,3440]) for(const color of ['light','dark']) for(const js of [true,false]) {
    const {page,done}=await open('/toolkit',{width,color,js,motion:'reduce'});
    const where=`Toolkit examples @${width} ${color}${js?'':' no-JS'}`;
    try {
      const cards=page.locator('[data-toolkit-capability]');
      const actual=await cards.evaluateAll(nodes=>nodes.map(node=>node.dataset.toolkitCapability));
      if(JSON.stringify(actual)!==JSON.stringify(ids))fail(where,`capability inventory: ${JSON.stringify(actual)}`);
      for(const id of ids) {
        const card=page.locator(`[data-toolkit-capability="${id}"]`),image=card.locator('img'),launch=card.locator('[data-toolkit-launch]');
        await image.scrollIntoViewIfNeeded();
        const handle=await image.elementHandle();
        try {await page.waitForFunction(img=>img.complete&&img.naturalWidth>0,handle);}
        finally {await handle.dispose();}
        const values=await card.evaluate(card=>{
          const image=card.querySelector('img'),launch=card.querySelector('[data-toolkit-launch]'),cover=card.querySelector('.toolkit-image-link');
          const rect=card.getBoundingClientRect(),button=launch.getBoundingClientRect();
          return {src:image.getAttribute('src'),alt:image.alt,href:launch.getAttribute('href'),cover:cover.getAttribute('href'),
            title:card.querySelector('h2')?.textContent,buttonText:launch.textContent,width:rect.width,left:rect.left,right:rect.right,
            buttonHeight:button.height,contentOverflow:card.scrollWidth>card.clientWidth+1};
        });
        if(!values.alt.trim()||!values.title?.trim()||!values.buttonText.trim())fail(where,`${id}: missing descriptive image or launch text`);
        if(!/^\/(?!\/)/.test(values.src)||!/^\/(?!\/)/.test(values.href)||values.cover!==values.href)fail(where,`${id}: non-local or divergent native image/launch link`);
        if(values.left<0||values.right>width+1||values.contentOverflow||values.buttonHeight<44)fail(where,`${id}: clipped card or undersized launch ${JSON.stringify(values)}`);
        if(!await launch.isVisible()||await launch.getAttribute('aria-disabled')==='true')fail(where,`${id}: native launch is not available`);
      }
      if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1))fail(where,'horizontal page overflow');
      if(width>=1920) {
        const row=await page.locator('.toolkit-capabilities').evaluate(grid=>{
          const cards=[...grid.querySelectorAll('[data-toolkit-capability]')].map(card=>card.getBoundingClientRect());
          const first=cards.filter(card=>Math.abs(card.top-cards[0].top)<=1),bounds=grid.getBoundingClientRect();
          return {count:first.length,usage:(Math.max(...first.map(card=>card.right))-Math.min(...first.map(card=>card.left)))/bounds.width};
        });
        if(row.count<3||row.count>5||row.usage<.9)fail(where,`wide overview has tiny cards or unused tracks: ${JSON.stringify(row)}`);
      }
      const roadmap=await page.locator('.toolkit-roadmap').filter({hasText:'Growing the workbench'}).textContent();
      if(!/PCB.*electrical.*harness.*planned/i.test(roadmap))fail(where,'future viewers are not clearly distinguished from working examples');
    } finally {await done();}
  }

  // Follow the actual card links, including catalogue-projected demo URLs: no test-only route substitutes.
  for(const width of [320,1366]) for(const color of ['light','dark']) for(const id of ['models','robot-replay','files','assembly','mechanisms','calculators']) {
    const {page,done}=await open('/toolkit',{width,color,motion:'reduce'});
    const where=`Toolkit launch ${id} @${width} ${color}`;
    try {
      const launch=page.locator(`[data-toolkit-capability="${id}"] [data-toolkit-launch]`),href=await launch.getAttribute('href');
      const destination=new URL(href,page.url());
      if(id==='files') {
        const source=page.locator('#files').getByRole('link',{name:'Download STEP',exact:true});
        const download=await source.getAttribute('href');
        const response=await page.request.get(new URL(download,page.url()).href);
        if(!response.ok()||createHash('sha256').update(await response.body()).digest('hex')!==fileHash('software/vendor/agentcad/tests/fixtures/real_world/pump_manifold.step'))
          fail(where,'STEP download differs from the original pump manifold');
      }
      await launch.scrollIntoViewIfNeeded();await launch.focus();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      if(!await launch.evaluate(link=>link===document.activeElement))fail(where,'native launch could not receive keyboard focus');
      // Pages redirects an HTML file to its extensionless public route while preserving its bound input query.
      await Promise.all([page.waitForURL(url=>url.origin===destination.origin&&[destination.pathname,destination.pathname.replace(/\.html$/,'')].includes(url.pathname)&&url.search===destination.search&&url.hash===destination.hash,{waitUntil:'domcontentloaded'}),launch.press('Enter')]);
      if(id==='models') {
        const model=page.locator('cad-model');await model.scrollIntoViewIfNeeded();
        await page.waitForFunction(()=>document.querySelector('cad-model')?.dataset.state==='ready'&&document.querySelector('cad-model').frames>0);
        const before=await model.evaluate(model=>({image:model.snapshot(240,160),parts:model.stats.parts,triangles:model.stats.triangles}));
        if(before.parts<1||before.triangles<1)fail(where,'ready model has no rendered mesh geometry');
        const explode=model.getByRole('button',{name:'Explode',exact:true});await explode.click();
        if(await explode.getAttribute('aria-pressed')!=='true')fail(where,'Explode did not activate');
        const after=await model.evaluate(model=>model.snapshot(240,160));
        if(before.image===after)fail(where,'Explode changed the button but not the rendered geometry');
        await explode.click();
        if(await explode.getAttribute('aria-pressed')!=='false')fail(where,'Explode could not return to the assembly');
      } else if(id==='robot-replay') {
        await page.waitForFunction(()=>document.body.dataset.ready==='1'&&window.__replay?.stage.renderer.info.render.triangles>0);
        // The featured example is Gyropup's recorded snapshot (#798); the reduced-motion page waits for Play.
        const identity=await page.evaluate(async()=>{
          const base=new URL('./',location.href),index=await (await fetch(new URL('index.json',base))).json();
          const receipt=await (await fetch(new URL('receipt.json',base))).json(),active=index.scenarios.find(s=>s.id===window.__replay.scenario);
          const bytes=await (await fetch(new URL(active.file,base))).arrayBuffer(),recording=JSON.parse(new TextDecoder().decode(bytes));
          const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
          return {schema:recording.schema,scenario:active.id,scenarios:index.scenarios.length,bodyIds:recording.bodies.map(body=>body.id),
            loadedIds:window.__replay.scene.groups.map(group=>group.name),playing:window.__replay.playback.state().playing,
            verified:hash===active.sha256&&hash===receipt.artifacts[active.file],project:receipt.project,revision:receipt.revision,
            summary:document.querySelector('.replay-summary')?.textContent,status:document.querySelector('#receipt-status').textContent};
        });
        if(identity.schema!=='cad-agent.pose-recording/1'||identity.scenario!=='kerb_drop'||identity.scenarios<3||identity.bodyIds.length!==13
          ||JSON.stringify(identity.loadedIds)!==JSON.stringify(identity.bodyIds)||identity.playing)fail(where,`wrong default recording or rendered body identity: ${JSON.stringify(identity)}`);
        if(identity.project!=='Valpatel/gyropup'||!/^[0-9a-f]{40}$/.test(identity.revision||'')||!identity.verified||!/verified by SHA-256/.test(identity.status)
          ||!/snapshot's own summary/.test(identity.summary||'')||!/peak-torque limit/.test(identity.summary||''))fail(where,'recording is not bound to its Gyropup source receipt and summary');
        await page.getByRole('button',{name:'Play recording',exact:true}).click();
        await page.waitForFunction(()=>window.__replay.playback.state().time>.1);
        await page.getByRole('button',{name:'Pause recording',exact:true}).click();
        await page.waitForFunction(()=>!window.__replay.playback.state().playing);
        const paused=await page.evaluate(()=>({time:window.__replay.playback.state().time,frame:window.__replay.stage.frames}));
        await page.waitForFunction(frame=>window.__replay.stage.frames>frame+1,paused.frame);
        if(await page.evaluate(()=>window.__replay.playback.state().time)!==paused.time)fail(where,'paused recording advanced while the stage rendered');
        await page.getByRole('combobox',{name:'Playback speed',exact:true}).selectOption('2');
        if(await page.evaluate(()=>window.__replay.playback.state().speed)!==2)fail(where,'speed control did not update the playback clock');
        const slider=page.getByRole('slider',{name:'Recording time',exact:true});
        await slider.scrollIntoViewIfNeeded();await slider.focus();
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        if(!await slider.evaluate(input=>input===document.activeElement))fail(where,'recording time could not receive keyboard focus');
        await slider.press('Home');await page.waitForFunction(()=>window.__replay.playback.state().time===0);
        const before=await page.evaluate(()=>({matrix:window.__replay.scene.groups.find(group=>group.name==='base').matrixWorld.toArray(),frame:window.__replay.stage.frames}));
        await page.waitForFunction(frame=>window.__replay.stage.frames>frame+1,before.frame);
        const canvas=page.locator('#replay canvas'),image=await canvas.screenshot();
        await slider.scrollIntoViewIfNeeded();await slider.focus();await slider.press('End');
        await page.waitForFunction(()=>window.__replay.playback.state().time===window.__replay.playback.state().duration);
        const after=await page.evaluate(()=>({matrix:window.__replay.scene.groups.find(group=>group.name==='base').matrixWorld.toArray(),frame:window.__replay.stage.frames}));
        await page.waitForFunction(frame=>window.__replay.stage.frames>frame+1,after.frame);
        if(JSON.stringify(after.matrix)===JSON.stringify(before.matrix)||image.equals(await canvas.screenshot()))fail(where,'scrubbing changed time without changing the actual rendered robot');
        // Fonts can reflow the phone controls after mount; Fit is defined for the current viewport.
        await page.evaluate(()=>document.fonts.ready);
        await page.getByRole('button',{name:'Zoom to fit',exact:true}).click();
        const fitted=await page.evaluate(()=>window.__replay.getViewState().camera),viewport=page.locator('.cad-viewer-viewport');
        await viewport.focus();await viewport.press('ArrowRight');
        await page.waitForFunction(before=>JSON.stringify(window.__replay.getViewState().camera)!==JSON.stringify(before),fitted);
        await page.getByRole('button',{name:'Zoom to fit',exact:true}).click();
        await page.waitForFunction(before=>{const camera=window.__replay.getViewState().camera;return ['position','target'].every(key=>camera[key].every((value,i)=>Math.abs(value-before[key][i])<1e-8));},fitted);
      } else if(id==='files') {
        await page.waitForFunction(()=>window.__fileViewer?.root.dataset.state==='ready'&&window.__fileViewer.stage.renderer.info.render.triangles>0);
        const before=await page.evaluate(()=>({camera:window.__fileViewer.stage.camera.position.toArray(),source:window.__fileViewer.info.sourceName}));
        if(before.source!=='pump-manifold.stl')fail(where,`wrong source loaded: ${before.source}`);
        await page.getByRole('button',{name:'Front',exact:true}).click();
        await page.waitForFunction(before=>JSON.stringify(window.__fileViewer.stage.camera.position.toArray())!==JSON.stringify(before),before.camera);
        await page.getByRole('button',{name:'Fit',exact:true}).click();
        const target=await page.getByRole('link',{name:'Download original',exact:true}).getAttribute('href');
        if(new URL(target,page.url()).pathname!=='/web/toolkit/pump-manifold.stl')fail(where,'download is not the loaded original');
        if(!await page.getByRole('combobox',{name:'STL units',exact:true}).isVisible())fail(where,'STL units control is missing');
        const digest=await page.evaluate(async url=>{
          const bytes=await (await fetch(url)).arrayBuffer();
          return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
        },target);
        if(digest!==fileHash('tools/site/assets/toolkit/pump-manifold.stl'))fail(where,'viewer download differs from the displayed manifold STL');
      } else if(id==='assembly') {
        await page.waitForFunction(()=>document.body.dataset.ready==='1'&&window.__viewer?.stage.renderer.info.render.triangles>0);
        await page.getByRole('combobox',{name:'Instruction step',exact:true}).selectOption('step-11');
        await page.waitForFunction(()=>window.__guide.controller.current==='step-11');
        for(const problem of await featuredGuideProblems(page))fail(where,problem);
        // Planted controls, once: a wrong guide identity and a scene without ghosting must each be reported.
        if(width===1366&&color==='light') {
          const planted=async(label,plant,undo,pattern)=>{await page.evaluate(plant);const found=await featuredGuideProblems(page);await page.evaluate(undo);
            if(!found.some(p=>pattern.test(p)))fail(where,`planted ${label} was not caught (${found.join('; ')||'no problems'})`);};
          await planted('wrong guide id',()=>{window.__planted=window.__guide.guide.snapshot.id;window.__guide.guide.snapshot.id='serial-bench';},
            ()=>{window.__guide.guide.snapshot.id=window.__planted;},/not the featured Gyropup turret guide/);
          await planted('missing ghosting',()=>window.__viewer.applyState({...window.__viewer.getState(),mode:'solid'}),
            ()=>window.__viewer.applyState({...window.__viewer.getState(),mode:'ghost'}),/not ghosted/);
          if((await featuredGuideProblems(page)).length)fail(where,'the planted faults were not undone');
        }
        await page.getByRole('button',{name:'Assembled',exact:true}).click();
        if(await page.evaluate(()=>window.__guide.controller.current!==null||Object.values(window.__viewer.getState().offsets_mm).some(v=>v.some(n=>n!==0))))fail(where,'Assembled did not reset the authored motion');
      } else if(id==='mechanisms') {
        const demo=page.locator('cad-fourbar');await demo.scrollIntoViewIfNeeded();
        await page.waitForFunction(()=>document.querySelector('cad-fourbar')?.built&&document.querySelector('cad-fourbar [data-part=crank]'));
        const before=await demo.locator('[data-part=crank]').getAttribute('points');
        const slider=demo.getByRole('slider',{name:/^Crank a/});await slider.scrollIntoViewIfNeeded();await slider.focus();await slider.press('End');
        await page.waitForFunction(()=>document.querySelector('cad-fourbar').state.crank===150);
        if(await demo.locator('[data-out=class]').textContent()!=='Triple rocker'||await demo.locator('[data-part=crank]').getAttribute('points')===before)fail(where,'crank input did not reach the kinematic result and rendered linkage');
        const play=demo.getByRole('button',{name:/^Play/});await play.click();
        const first=await demo.locator('[data-part=crank]').getAttribute('points');
        await page.waitForFunction(first=>document.querySelector('cad-fourbar [data-part=crank]').getAttribute('points')!==first,first);
        await demo.getByRole('button',{name:/^Pause/}).click();
        if(await demo.locator('.fb-play').textContent()!=='Play')fail(where,'linkage cannot be paused');
      } else {
        const demo=page.locator('cad-cantilever');await demo.scrollIntoViewIfNeeded();
        await page.waitForFunction(()=>document.querySelector('cad-cantilever')?.built&&document.querySelector('cad-cantilever [data-part=beam]'));
        const before={beam:await demo.locator('[data-part=beam]').getAttribute('points'),force:await demo.locator('b[data-out=force]').textContent()};
        const slider=demo.getByRole('slider',{name:/^Root thickness/});await slider.scrollIntoViewIfNeeded();await slider.focus();await slider.press('End');
        await page.waitForFunction(()=>document.querySelector('cad-cantilever').state.thickness===4);
        if(await demo.locator('[data-part=beam]').getAttribute('points')===before.beam||await demo.locator('b[data-out=force]').textContent()===before.force)fail(where,'thickness input did not update both geometry and equation result');
        if(!/not proof of strength/i.test(await demo.locator('.cc-note').textContent()))fail(where,'calculator assumptions are missing');
      }
    } finally {await done();}
  }
  // The synthetic rail bench stays published, unlinked (#811): its existing demo URL keeps working, checked as before.
  for(const width of [320,1366]) for(const color of ['light','dark']) {
    const {page,done}=await open('/kit/model/viewer.html?guide=/web/toolkit/assembly/guide.json&nav=1',{width,color,motion:'reduce'});
    const where=`Rail bench demo URL @${width} ${color}`;
    try {
        await page.waitForFunction(()=>document.body.dataset.ready==='1'&&window.__viewer?.stage.renderer.info.render.triangles>0);
        const before=await page.evaluate(()=>({parts:window.__viewer.parts.map(p=>p.name).sort(),plate:window.__viewer.parts.find(p=>p.name==='plate').mesh.position.toArray(),revision:window.__guide.guide.snapshot.source_commit}));
        if(JSON.stringify(before.parts)!==JSON.stringify(['base','fastener','lid','plate','rail'])||before.revision!=='1'.repeat(40))fail(where,'synthetic fixture identity or mesh closure changed');
        await page.getByRole('combobox',{name:'Instruction step',exact:true}).selectOption('lid');
        await page.waitForFunction(()=>window.__guide.controller.current==='lid');
        const after=await page.evaluate(()=>window.__viewer.parts.find(p=>p.name==='plate').mesh.position.toArray());
        if(JSON.stringify(after)===JSON.stringify(before.plate))fail(where,'instruction changed without moving the source-bound plate');
        await page.getByRole('button',{name:'Assembled',exact:true}).click();
        if(await page.evaluate(()=>window.__guide.controller.current!==null||Object.values(window.__viewer.getState().offsets_mm).some(v=>v.some(n=>n!==0))))fail(where,'Assembled did not reset the authored motion');
    } finally {await done();}
  }
}
