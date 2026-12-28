/** The hole-clearance demo's 3D view on /docs/common-issues (#104): the shared viewer draws the part, the orange
 * material goes when the build order is fixed, a pass that misses material says so next to the verdict and to a screen
 * reader, the page's steps give what the page says, the arrow keys turn it, and nothing moves by itself. Without WebGL and
 * without script the page still shows the part. The explorer checks in website-browser.mjs cover the rest. */
import { navigate } from '../navigation.mjs';

const ROUTE = '/docs/common-issues', TAG = 'cad-hole-clearance';

/** Pixels of the 3D view that are the highlight's orange, from the viewer's own snapshot. */
const orange = demo => demo.evaluate(async d => {
  const img = new Image();
  img.src = d.querySelector('cad-model').snapshot(320, 300);
  await img.decode();
  const c = Object.assign(document.createElement('canvas'), { width: 320, height: 300 }), g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const p = g.getImageData(0, 0, 320, 300).data;
  let n = 0;
  for (let i = 0; i < p.length; i += 4) if (p[i + 3] > 200 && p[i] > 150 && p[i] > 1.8 * p[i + 1] && p[i] > 2 * p[i + 2]) n++;
  return n;
});

/** What the page tells a reader to try, in its order, and what the tiles then say. Each step starts where the last ended. */
const STEPS = [
  ['the starting part', [], 'FAIL | 1 of 2 openings | 11.95 mm³ | in the countersink | 2.70 mm | over its edge', ['countersink D8.4']],
  ['the rib at 6 mm', [['offset', 'ArrowRight', 12]], 'PASS | 2 openings clear | 0.00 mm³ | nothing is inside | 0.30 mm | clear of its edge', []],
  ['the screw to M5', [['M4', 'ArrowDown', 1]], 'FAIL | 1 of 2 openings | 0.42 mm³ | in the countersink | 0.70 mm | over its edge', ['countersink D10.4']],
  ['back to M4 and 3 mm', [['M5', 'ArrowUp', 1], ['offset', 'ArrowLeft', 12]], 'FAIL | 1 of 2 openings | 11.95 mm³ | in the countersink | 2.70 mm | over its edge', ['countersink D8.4']],
  ['2.5 mm of overlap', [['overlap', 'ArrowRight', 4]], 'FAIL | 2 of 2 openings | 13.72 mm³ | in the countersink and hole | 2.70 mm | over its edge', ['countersink D8.4', 'D4.5 hole']],
];
const LIMIT = 'It does not check room for the head or the tool above the plate.';

export async function holeClearanceProblems(browser, base) {
  const out = [];
  for (const width of [360, 1366]) for (const mode of ['3d', 'no WebGL', 'no script']) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, javaScriptEnabled: mode !== 'no script' });
    const page = await context.newPage(), say = s => out.push(`${width}px ${ROUTE} ${TAG}, ${mode}: ${s}`);
    try {
      page.on('pageerror', e => say(`page error: ${e.message}`));
      if (mode === 'no WebGL') await page.addInitScript(() => {
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/.test(kind) ? null : get.call(this, kind, ...rest); };
      });
      await navigate(page, base + ROUTE);
      const demo = page.locator(TAG);
      await demo.scrollIntoViewIfNeeded();
      if (mode === 'no script') {
        const box = await demo.boundingBox(), still = await demo.locator('img').boundingBox();
        if (!still || still.width < box.width - 4 || box.height > still.height + 4) say(`the still is ${still?.width}x${still?.height} in a box ${box.height} tall`);
        continue;
      }
      const view = mode === '3d' ? '3d' : 'section';
      const shown = await page.waitForFunction(([t, v]) => document.querySelector(t)?.dataset.view === v, [TAG, view], { timeout: 20000 }).then(() => true, () => false);
      if (!shown) { say(`never showed the ${view} view: ${await demo.locator('cad-model').getAttribute('data-error')}`); continue; }
      const after = page.getByRole('radio', { name: 'After: hole cut last' });
      if (mode === 'no WebGL') {
        if (!await demo.locator('.hc-section svg').isVisible() || await demo.locator('cad-model').isVisible()) say('the section does not take the 3D view\'s place');
        await after.check();
        if (await demo.locator('[data-part=inside]').getAttribute('d')) say('the section still shows material inside with the hole cut last');
        continue;
      }
      const tiles = () => demo.evaluate(d => ['verdict', 'verdict-note', 'inside', 'inside-note', 'gap', 'gap-note'].map(k => d.querySelector(`[data-out=${k}]`).textContent).join(' | '));
      const note = () => demo.locator('[data-out=note]').textContent();
      const slide = { offset: page.getByRole('slider', { name: /^Rib, from the hole/ }), overlap: page.getByRole('slider', { name: /^Rib overlap/ }) };
      // the verdict tile's colour and the note's weight in each theme: a missed or partial pass must not look like a clean one
      const look = () => demo.evaluate(d => ['light', 'dark'].map(theme => {
        d.setAttribute('theme', theme);
        const seen = { tile: getComputedStyle(d.querySelector('[data-out=verdict-tile]')).backgroundColor, weight: Number(getComputedStyle(d.querySelector('[data-out=note]')).fontWeight) };
        d.removeAttribute('theme');
        return seen;
      }));
      for (const [step, keys, want, found] of STEPS) {
        for (const [name, key, times] of keys) {
          const control = slide[name] || page.getByRole('radio', { name, exact: true });
          await control.focus();
          for (let i = 0; i < times; i++) await page.keyboard.press(key);
        }
        const got = await tiles(), row = (await demo.locator('[data-out=findings]').textContent()).split('\n').filter(Boolean);
        if (got !== want) say(`the page's steps, ${step}: the tiles read "${got}", not "${want}"`);
        if (row.length !== found.length || !found.every((f, i) => row[i].startsWith(f))) say(`the page's steps, ${step}: the row lists "${row.join('; ')}", not ${found.join(' and ') || 'nothing'}`);
        if (!(await note()).endsWith(LIMIT)) say(`the page's steps, ${step}: the note does not end with what the check leaves out: "${await note()}"`);
      }
      await demo.evaluate(d => d.setAttribute('overlap', '1.5'));
      const label = await demo.locator('cad-model canvas').getAttribute('aria-label');
      if (!label?.startsWith('Plate and rib, with any material inside the hole in orange')) say(`the 3D view is labelled "${label}"`);
      const before = await orange(demo);
      if (before < 100) say(`the material inside the hole is not highlighted (${before} orange pixels)`);
      const canvas = demo.locator('cad-model canvas'), frames = () => demo.locator('cad-model').evaluate(m => m.frames);
      const picture = () => demo.locator('cad-model').evaluate(m => m.snapshot(160, 150));
      await canvas.focus();
      const start = await picture(), rest = await frames();
      await page.waitForTimeout(600);
      if (await frames() - rest > 3) say('the view moves by itself');
      await canvas.press('ArrowRight');
      if (await picture() === start) say('an arrow key does not turn the model');
      await after.focus();                                                      // the whole switch by keyboard
      await page.getByRole('radio', { name: 'Before: rib added after the hole' }).focus();
      await page.keyboard.press('ArrowDown');
      if (!await after.isChecked()) say('the arrow keys do not switch the build order');
      const left = await orange(demo);
      if (left) say(`with the hole cut last, ${left} orange pixels are left`);
      // taken out of the page and put back, the 3D view shows the part the controls describe, not the one it started with
      const back = await demo.evaluate(async d => {
        const next = d.nextSibling, parent = d.parentNode, model = d.querySelector('cad-model');
        d.remove();
        await new Promise(done => setTimeout(done));
        parent.insertBefore(d, next);
        await model.ready;
        await new Promise(done => setTimeout(done));
        return model.dataset.state;
      });
      const returned = back === 'ready' ? await orange(demo) : NaN;
      if (returned !== 0) say(`put back in the page with the hole cut last, the 3D view is ${back} and shows ${returned} orange pixels`);
      const calm = await look();
      // reached by keyboard: a part the check passes with the rib in its countersink (M3, 1.75 mm; the slider ends on it)
      await demo.evaluate(d => { for (const [k, v] of Object.entries({ order: 'before', screw: 'M3', offset: '1', overlap: '1.5' })) d.setAttribute(k, v); });
      const slider = slide.offset;
      if (await slider.getAttribute('aria-valuetext') !== '1 millimetre') say(`1 mm is spoken as "${await slider.getAttribute('aria-valuetext')}"`);
      await slider.focus();
      for (let i = 0; i < 3; i++) await slider.press('ArrowRight');
      const missed = await tiles();
      if (missed !== 'PASS | countersink not counted | Not measured | 12.75 mm³ is inside | 2.95 mm | over its edge') say(`the missed countersink reads "${missed}"`);
      if (!/^A known miss: the rib leaves the countersink under 200° of wall/.test(await note())) say(`the missed countersink's note reads "${await note()}"`);
      const alarmed = async what => (await look()).forEach((l, i) => {
        if (l.tile === calm[i].tile || l.weight <= calm[i].weight) say(`${what} looks like a clean pass in the ${['light', 'dark'][i]} theme (tile ${l.tile}, note weight ${l.weight})`);
      });
      await alarmed('the missed countersink\'s PASS');
      if (await orange(demo) < 100) say('the missed material is not highlighted');
      const heard = await page.waitForFunction(t => /known miss.*12\.75 mm³/.test(document.querySelector(`${t} .hc-status`).textContent), TAG, { timeout: 5000 }).then(() => true, () => false);
      if (!heard) say('the status line does not say that the check missed the countersink');
      if (!/known miss.*12\.75 mm³/.test(await demo.locator('.hc-section svg').getAttribute('aria-label'))) say('the section\'s label does not say that the check missed the countersink');
      // a sliver the check lets through is not called clear
      await demo.evaluate(d => { for (const [k, v] of Object.entries({ seat: 'counterbore', screw: 'M5', offset: '6', overlap: '2.5' })) d.setAttribute(k, v); });
      const sliver = await tiles();
      if (sliver !== 'PASS | a sliver is let through | ≤ 0.05 mm³ | of 0.15 mm³ inside | 0.06 mm | over its edge') say(`the sliver reads "${sliver}"`);
      if (!/^The hole is not empty: it holds 0\.15 mm³/.test(await note())) say(`the sliver's note reads "${await note()}"`);
      await alarmed('the sliver\'s PASS');
    } finally { await context.close(); }
  }
  return out;
}
