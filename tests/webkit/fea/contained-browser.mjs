/** A standalone geometry control and real, independently interactive FEA panels. */
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium, webkit, expect} from '../../site/npm-context.mjs';
import {serveWebkit} from '../webkit-server.mjs';
import {fixture} from './fixture.mjs';

const engine = process.env.PLAYWRIGHT_BROWSER === 'webkit' ? webkit : chromium;
const output = process.env.TEST_OUTPUT || '/tmp/cad-agent-fea';
const panels = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Independent FEA panels</title>
<style>body{margin:0}main{display:flex;gap:24px;margin:64px 32px;align-items:start}
.slot{width:480px;height:300px;flex:none}#neighbor{margin:60px 0}
@media(max-width:800px){main{flex-wrap:wrap}.slot{width:min(480px,100%)}}</style>
<script type="importmap">{"imports":{"three":"/kit/vendor/three/three.module.min.js","three/addons/":"/kit/vendor/three/addons/"}}</script>
<main><section class="slot" id="left"></section><button id="neighbor">Sibling action</button><section class="slot" id="right"></section></main>
<script type="module">
import * as fea from '/kit/fea/fea-viewer.js';
window.hosts = {};
window.mount = (name, url='/case.json') =>
  hosts[name] = fea.createFeaHost(document.getElementById(name), {caseUrl:url, title:name + ' analysis'});
window.mountFullPage = () => fea.mountFeaViewer(document.getElementById('left'), '/case.json', {panel:false})
  .then(view => {window.fullPageView = view;});
</script>`;
const sendHtml = body => (_, res) => res.writeHead(200, {'Content-Type':'text/html'}).end(body);
const held = new Map();
function holdCase(req, res) {
  const json = JSON.stringify(fixture);
  const state = {closed:false, finish:() => res.end(json.slice(1))};
  held.set(req.url, state);
  res.on('close', () => {state.closed=true;});
  res.writeHead(200, {'Content-Type':'application/json'}); res.write(json[0]);
}
let retryRequests = 0;
const site = await serveWebkit(new Map([
  ['/panels', sendHtml(panels.replace('<style>', '<link rel="stylesheet" href="/kit/host/viewer-host.css"><link rel="stylesheet" href="/kit/fea/contained.css"><style>'))],
  ['/original-layout', sendHtml(panels.replace('<style>', '<link rel="stylesheet" href="/kit/ui/hud.css"><style>'))],
  ['/pending-replace', holdCase], ['/pending-detach', holdCase],
  ['/retry', (_,res) => {
    if (retryRequests++ === 0) res.writeHead(404).end();
    else res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(fixture));
  }],
  ['/case.json', (_, res) => res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(fixture))],
]));
const browser = await engine.launch(engine === chromium ? {
  headless:true, channel:process.env.PLAYWRIGHT_CHANNEL === 'chromium' ? 'chromium' : 'chrome',
  executablePath:process.env.CHROMIUM_EXECUTABLE,
} : {headless:true});
const page = await browser.newPage({viewport:{width:1200,height:800}, deviceScaleFactor:1});
page.setDefaultTimeout(15_000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const receipt = {engine:engine.name(), browserVersion:browser.version()};

async function open(layout) {
  await page.goto(site.url + layout);
  await page.waitForFunction(() => window.mount);
}

async function mount(name) {
  assert.equal(await page.evaluate(name => window.mount(name).ready, name), true);
  await page.waitForFunction(name => hosts[name].viewer.stage.draws > 0, name);
}

async function geometry(name) {
  const slot = page.locator('#' + name);
  const bounds = async selector => {
    const {x,y,width,height} = await (selector ? slot.locator(selector) : slot).boundingBox();
    return [x,y,width,height];
  };
  return {slot:await bounds(), canvas:await bounds('canvas'), hud:await bounds('#hud'), labels:await bounds('.fea-labels')};
}

async function neighborHit() {
  return page.locator('#neighbor').evaluate(button => {
    const r = button.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width/2, r.y + r.height/2)?.id === button.id;
  });
}

async function resizePanel() {
  await page.locator('#left').evaluate(node => Object.assign(node.style, {width:'320px',height:'240px'}));
}

async function originalLayout() {
  await open('/original-layout');
  await page.evaluate(() => window.mountFullPage());
  await page.waitForFunction(() => fullPageView.stage.draws > 0);
  const measurements = [];
  for (const size of [[480,300], [320,240]]) {
    if (size[0] === 320) await resizePanel();
    const measured = await geometry('left');
    assert.deepEqual(measured.slot, [32,64,...size]);
    for (const layer of ['canvas','hud','labels']) assert.deepEqual(measured[layer], [0,0,1200,800]);
    assert.equal(await neighborHit(), false);
    measurements.push(measured);
  }
  await page.evaluate(() => fullPageView.dispose());
  assert.ok(await neighborHit());
  return measurements;
}

function inside(rect, outer) {
  return rect.x >= outer.x-1 && rect.y >= outer.y-1
    && rect.x+rect.width <= outer.x+outer.width+1 && rect.y+rect.height <= outer.y+outer.height+1;
}

async function containedGeometry(slot) {
  const viewport = await slot.locator('.cad-viewer-viewport').boundingBox();
  assert.ok(viewport.width > 0 && viewport.height > 0);
  for (const selector of ['canvas','.fea-contained','.fea-labels']) {
    const rect = await slot.locator(selector).boundingBox();
    for (const key of ['x','y','width','height']) {
      assert.ok(Math.abs(rect[key] - viewport[key]) <= 1, selector + ' ' + JSON.stringify({rect, viewport}));
    }
  }
  for (const selector of ['.fea-status','.fea-legend','.fea-label']) {
    const item = slot.locator(selector).first();
    await expect(item).toBeVisible();
    assert.ok(inside(await item.boundingBox(), viewport), selector + ' should fit its own viewport');
  }
  const host = await slot.boundingBox();
  for (const button of await slot.locator('.cad-viewer-toolbar button').all()) {
    assert.ok(inside(await button.boundingBox(), host));
  }
  return viewport;
}

async function publicExample() {
  await page.goto(site.url + '/kit/fea/example.html');
  const analysis = page.locator('#analysis'), original = page.locator('#original');
  for (const slot of [analysis, original]) await expect(slot.locator('.cad-viewer-host')).toHaveAttribute('data-state','ready');
  const measurements = [];
  for (const size of [{width:1200,height:800},{width:390,height:844},{width:844,height:390}]) {
    await page.setViewportSize(size);
    await analysis.scrollIntoViewIfNeeded();
    await expect(async () => { await containedGeometry(analysis); }).toPass({timeout:5000});
    const view = await containedGeometry(analysis);
    for (const slot of [analysis, original]) {
      const inspector = slot.getByRole('button', {name:'Inspector',exact:true});
      await inspector.click();
      await expect(inspector).toHaveAttribute('aria-expanded','true');
      await expect(inspector).toBeFocused();
      await inspector.press('Enter');
      await expect(inspector).toHaveAttribute('aria-expanded','false');
      const viewport = slot.locator('.cad-viewer-viewport');
      await viewport.focus();
      await expect(viewport).toBeFocused();
      await viewport.press('ArrowRight');
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    measurements.push({size, viewport:view});
  }
  // The example owns final page-exit cleanup, including the neighboring file viewer.
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false})));
  await expect(page.locator('.cad-viewer-host')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => resources.activeContexts())).toBe(0);
  return measurements;
}

async function camera(name) {
  return page.evaluate(name => {
    const {camera, controls} = hosts[name].viewer.stage;
    return {position:camera.position.toArray(),target:controls.target.toArray()};
  }, name);
}

async function sample(name) {
  return page.evaluate(async name => {
    const {Vector3} = await import('three');
    const viewer = hosts[name].viewer, {stage} = viewer;
    stage.root.updateMatrixWorld(true); stage.camera.updateMatrixWorld(true);
    let mesh;
    stage.root.traverse(node => { if (node.isMesh && node.material.vertexColors) mesh = node; });
    const positions = mesh.geometry.getAttribute('position');
    const canvas = stage.renderer.domElement, box = canvas.getBoundingClientRect();
    const project = vector => {
      const point = mesh.localToWorld(vector).project(stage.camera);
      return {x:box.left+(point.x+1)*box.width/2, y:box.top+(1-point.y)*box.height/2};
    };
    const vertex = index => new Vector3().fromBufferAttribute(positions,index);
    const center = project(vertex(0).add(vertex(1)).add(vertex(2)).divideScalar(3));
    const spot = project(new Vector3(...viewer.data.hot_spots[0].position));
    const marker = hosts[name].root.querySelector('.fea-label').getBoundingClientRect();
    return {z:positions.getZ(1),vertex:project(vertex(1)),center,spot,
      marker:{x:marker.x+marker.width/2,y:marker.y+marker.height/2},
      canvasHit:document.elementFromPoint(center.x,center.y) === canvas};
  }, name);
}

async function twoAnalyses() {
  await page.setViewportSize({width:1200,height:800});
  await open('/panels');
  await mount('left'); await mount('right');
  const left = page.locator('#left'), right = page.locator('#right');
  await expect(async () => { await containedGeometry(left); await containedGeometry(right); }).toPass({timeout:5000});
  assert.ok(await neighborHit());
  await page.locator('#neighbor').click(); await expect(page.locator('#neighbor')).toBeFocused();
  const leftViewport = left.locator('.cad-viewer-viewport');
  const initialLeft = await camera('left'), initialRight = await camera('right');
  await leftViewport.focus(); await leftViewport.press('ArrowRight');
  await expect.poll(() => camera('left')).not.toEqual(initialLeft);
  assert.deepEqual(await camera('right'), initialRight);
  const chosenCamera = await camera('left');
  await resizePanel();
  await expect.poll(async () => (await left.locator('canvas').boundingBox()).width).toBeLessThan(320);
  await expect(async () => { await containedGeometry(left); }).toPass({timeout:5000});
  assert.deepEqual(await camera('left'), chosenCamera);
  assert.deepEqual(await camera('right'), initialRight);
  assert.ok(await neighborHit());

  // Give the native controls room, and use the public field buttons for independent state.
  await left.evaluate(node => Object.assign(node.style,{width:'480px',height:'440px'}));
  await right.evaluate(node => {node.style.height='440px';});
  await page.evaluate(() => {hosts.left.fit(); hosts.right.fit();});
  const initialLegend = await right.locator('.fea-legend .name').textContent();
  const inspector = left.getByRole('button',{name:'Inspector',exact:true});
  await inspector.click(); await left.locator('button[data-f="disp"]').click(); await inspector.click();
  await expect(left.locator('.fea-legend .name')).toContainText('mm');
  assert.equal(await right.locator('.fea-legend .name').textContent(),initialLegend);

  // The original vertex is at z=0 mm. The stored displacement is -0.1 mm at design load.
  const setLoad = factor => page.evaluate(factor => {
    hosts.left.viewer.setExaggeration(1); hosts.left.viewer.setLoad(factor);
  }, factor);
  await setLoad(0);
  await expect.poll(async () => (await sample('left')).z).toBe(0);
  const before = await sample('left');
  const screenshot = state => left.screenshot({path:output+'/'+engine.name()+'-contained-'+state+'.png'});
  const undeformed = await screenshot('undeformed');
  await setLoad(1);
  await expect.poll(async () => (await sample('left')).z).toBeCloseTo(-0.1, 5);
  await page.evaluate(() => hosts.left.viewer.setExaggeration(200));
  await expect.poll(async () => (await sample('left')).z).toBeCloseTo(-20, 5);
  const after = await sample('left');
  const movement = Math.hypot(after.vertex.x-before.vertex.x,after.vertex.y-before.vertex.y);
  assert.ok(movement > 5, 'displayed displacement should move this vertex more than five pixels');
  assert.ok(!undeformed.equals(await screenshot('deformed')));
  await setLoad(0); await expect.poll(async () => (await sample('left')).z).toBe(0);

  for (const [name, other] of [['left','right'],['right','left']]) {
    const slot = page.locator('#'+name);
    await slot.scrollIntoViewIfNeeded();
    const pick = await sample(name);
    assert.ok(pick.canvasHit, name + ' should receive the pointer on the triangle: ' + JSON.stringify(pick));
    assert.ok(Math.hypot(pick.marker.x-pick.spot.x,pick.marker.y-pick.spot.y) < 2, name+' marker belongs to its projected hot spot');
    await page.mouse.move(pick.center.x,pick.center.y,{steps:4});
    const tip = slot.locator('.fea-tip');
    await expect(tip).toBeVisible(); await expect(tip).toContainText('MPa');
    assert.ok(inside(await tip.boundingBox(),await slot.locator('.cad-viewer-viewport').boundingBox()));
    await expect(page.locator('#'+other+' .fea-tip')).toBeHidden();
  }

  const retained = await camera('right');
  const detachedKeys = await left.locator('.cad-viewer-viewport').elementHandle();
  await page.evaluate(() => {window.removed = hosts.left.viewer; hosts.left.dispose(); hosts.left.dispose();});
  await expect(left.locator('canvas')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => removed.stage.renderer.getContext().isContextLost())).toBe(true);
  const stoppedDraws = await page.evaluate(() => removed.stage.draws);
  const detachedPose = await page.evaluate(() => removed.stage.camera.position.toArray());
  await detachedKeys.dispatchEvent('keydown', {key:'ArrowRight'});
  assert.deepEqual(await page.evaluate(() => removed.stage.camera.position.toArray()),detachedPose);
  await detachedKeys.dispose();
  assert.deepEqual(await camera('right'), retained);
  await right.locator('.cad-viewer-viewport').press('ArrowLeft');
  await expect.poll(() => camera('right')).not.toEqual(retained);
  assert.equal(await page.evaluate(() => removed.stage.draws), stoppedDraws);
  await page.evaluate(() => document.getElementById('right').remove());
  await expect.poll(() => page.evaluate(() => resources.activeContexts())).toBe(0);
  return {undeformed:before.vertex,deformed:after.vertex,movement};
}

function trackResources() {
  const gl = new Set(), observers = new Set(), workers = new Set();
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(...args) {
    const ctx = getContext.apply(this, args);
    if (ctx && typeof ctx.getParameter === 'function') gl.add(ctx);
    return ctx;
  };
  for (const name of ['ResizeObserver','IntersectionObserver','MutationObserver']) {
    const Observer = window[name];
    window[name] = class extends Observer {
      targets = new Set();
      observe(node, ...args) { super.observe(node, ...args); this.targets.add(node); observers.add(this); }
      unobserve(node) { super.unobserve(node); this.targets.delete(node); if (!this.targets.size) observers.delete(this); }
      disconnect() { super.disconnect(); this.targets.clear(); observers.delete(this); }
    };
  }
  const NativeWorker = Worker;
  window.Worker = class extends NativeWorker {
    constructor(...args) { super(...args); workers.add(this); }
    terminate() { super.terminate(); workers.delete(this); }
  };
  window.resources = {
    activeContexts:() => [...gl].filter(ctx => !ctx.isContextLost()).length,
    get observers() { return observers.size; },
    get workers() { return workers.size; },
  };
}

async function projectFormAndSavedView() {
  await open('/panels');
  await page.evaluate(() => {
    const form = document.createElement('form'), layout = document.querySelector('main');
    const submit = document.createElement('button');
    submit.type = 'submit'; submit.textContent = 'Save project';
    layout.before(form); form.append(layout, submit);
    window.submitters = [];
    form.addEventListener('submit', event => {
      event.preventDefault(); submitters.push(event.submitter.textContent);
    });
  });
  await mount('left');
  const left = page.locator('#left');
  await left.getByRole('button', {name:'Inspector'}).click();
  await left.getByRole('button', {name:'Displacement',exact:true}).click();
  await expect(left.locator('.fea-legend .name')).toContainText('mm');
  await page.evaluate(() => hosts.left.viewer.setLoad(0));
  await expect(left.locator('.fea-status')).toContainText('×0.00');
  await left.getByRole('button', {name:'Design',exact:true}).press('Enter');
  await expect(left.locator('.fea-status')).toContainText('×1.00');
  await page.getByRole('button', {name:'Save project'}).click();
  const submitters = await page.evaluate(() => window.submitters);
  await left.getByRole('button', {name:'Inspector'}).click();

  const flight = await page.evaluate(async () => {
    const host = hosts.left, {stage} = host.viewer;
    const saved = host.getViewState();
    function drift() {
      const {position,target,zoom} = host.getViewState().camera;
      return Math.max(Math.abs(zoom-saved.camera.zoom),
        ...position.map((v,i) => Math.abs(v-saved.camera.position[i])),
        ...target.map((v,i) => Math.abs(v-saved.camera.target[i])));
    }
    host.viewer.flyTo(0);
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const start = performance.now();
    while (drift() < 1e-6) {
      if (performance.now()-start > 5000) throw new Error('Native hot-spot flight never moved the camera');
      await nextFrame();
    }
    const moved = drift();
    host.restoreViewState(saved);
    const immediate = drift(), firstDraw = stage.draws;
    let maxDrift = immediate;
    while (stage.draws-firstDraw < 6) {
      if (performance.now()-start > 10000) throw new Error('Restored camera did not render six frames');
      await nextFrame(); maxDrift = Math.max(maxDrift, drift());
    }
    return {moved, immediate, maxDrift, rendered:stage.draws-firstDraw};
  });
  assert.deepEqual(submitters, ['Save project'], 'only the actual project submit button should submit');
  assert.ok(flight.immediate < 1e-9 && flight.maxDrift < 1e-9, 'saved camera moved after restoration: '+JSON.stringify(flight));
  return {submitters,flight};
}

async function lifecycle() {
  await open('/panels');
  const active = () => page.evaluate(() => ({
    contexts:resources.activeContexts(), observers:resources.observers, workers:resources.workers,
  }));
  // Initialize Playwright's document observer before taking the empty page measurement.
  await expect(page.locator('#left')).toBeVisible();
  const empty = await active();
  await mount('right');
  const sibling = await active();
  assert.equal(sibling.contexts,1);
  const left = page.locator('#left');
  for (const action of ['replace','detach']) {
    const url = '/pending-' + action;
    const started = page.waitForResponse(response => response.url() === site.url + url);
    await page.evaluate(url => {
      window.pending = window.mount('left',url);
      window.pendingReady = pending.ready;
    }, url);
    await started;
    if (action === 'replace') {
      await mount('left');
    } else {
      await left.evaluate(node => node.remove());
    }
    await expect.poll(() => held.get(url)?.closed).toBe(true);
    assert.equal(await page.evaluate(() => pendingReady),false);
    assert.equal(await page.evaluate(() => pending.root.isConnected),false);
    held.get(url).finish();
    if (action === 'replace') {
      await expect(left.locator('canvas')).toHaveCount(1);
      await page.evaluate(() => hosts.left.dispose());
    }
    await expect.poll(active).toEqual(sibling);
  }
  await page.evaluate(() => {
    const slot = document.createElement('section'); slot.id='left'; slot.className='slot';
    document.querySelector('main').prepend(slot); window.mount('left','/retry');
  });
  await expect(left.locator('.cad-viewer-host')).toHaveAttribute('data-state','error');
  const retry = left.getByRole('button',{name:'Retry viewer'});
  await expect(retry).toBeVisible();
  assert.equal(await left.locator('canvas').count(),0);
  assert.equal(await page.evaluate(() => resources.activeContexts()),sibling.contexts);
  await retry.click();
  await expect(left.locator('.cad-viewer-host')).toHaveAttribute('data-state','ready');
  await expect(left.locator('canvas')).toHaveCount(1);
  assert.equal(await page.evaluate(() => hosts.left.viewer.data.name),fixture.name);
  // Removing the other pane leaves the retried viewer alive.
  await page.evaluate(() => {hosts.right.dispose();hosts.right.dispose();});
  await expect.poll(() => page.evaluate(() => resources.activeContexts())).toBe(1);
  const previous = await camera('left');
  await left.locator('.cad-viewer-viewport').press('ArrowRight');
  await expect.poll(() => camera('left')).not.toEqual(previous);
  await left.evaluate(node => node.remove());
  await expect.poll(active).toEqual(empty);
  return {emptyPage:empty, afterRemoval:await active()};
}

try {
  await page.addInitScript(trackResources);
  await mkdir(output, {recursive:true});
  receipt.fullPageControl = await originalLayout();
  receipt.publicExample = await publicExample();
  receipt.twoAnalyses = await twoAnalyses();
  receipt.project = await projectFormAndSavedView();
  receipt.afterRemoval = await lifecycle();
  assert.deepEqual(errors, []);
  await writeFile(output + '/' + engine.name() + '-contained-fea.json', JSON.stringify(receipt, null, 2) + '\n');
} finally {
  try { await browser.close(); } finally { await site.close(); }
}
