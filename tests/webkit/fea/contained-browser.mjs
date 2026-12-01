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
const site = await serveWebkit(new Map([
  ['/panels', sendHtml(panels.replace('<style>', '<link rel="stylesheet" href="/kit/host/viewer-host.css"><link rel="stylesheet" href="/kit/fea/contained.css"><style>'))],
  ['/original-layout', sendHtml(panels.replace('<style>', '<link rel="stylesheet" href="/kit/ui/hud.css"><style>'))],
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

try {
  await mkdir(output, {recursive:true});
  receipt.fullPageControl = await originalLayout();
  assert.deepEqual(errors, []);
  await writeFile(output + '/' + engine.name() + '-contained-fea.json', JSON.stringify(receipt, null, 2) + '\n');
} finally {
  try { await browser.close(); } finally { await site.close(); }
}
