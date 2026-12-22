/** The hole-clearance demo's 3D view on /docs/common-issues (#104): the shared viewer draws the part, the orange
 * material goes when the build order is fixed, a pass that misses material says so next to the verdict and to a screen
 * reader, the arrow keys turn it, and nothing moves by itself. Without WebGL and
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
      // reached by keyboard: a part the check passes with the rib in its countersink (M3, 1.75 mm; the slider ends on it)
      await demo.evaluate(d => { for (const [k, v] of Object.entries({ order: 'before', screw: 'M3', offset: '1', overlap: '1.5' })) d.setAttribute(k, v); });
      const slider = page.getByRole('slider', { name: /^Rib, from the hole/ });
      if (await slider.getAttribute('aria-valuetext') !== '1 millimetre') say(`1 mm is spoken as "${await slider.getAttribute('aria-valuetext')}"`);
      await slider.focus();
      for (let i = 0; i < 3; i++) await slider.press('ArrowRight');
      const tiles = await demo.evaluate(d => ['verdict', 'verdict-note', 'inside', 'inside-note'].map(k => d.querySelector(`[data-out=${k}]`).textContent).join(' | '));
      if (tiles !== 'PASS | countersink not counted | Not measured | 12.75 mm³ is inside') say(`the missed countersink reads "${tiles}"`);
      if (await orange(demo) < 100) say('the missed material is not highlighted');
      const heard = await page.waitForFunction(t => /known miss.*12\.75 mm³/.test(document.querySelector(`${t} .hc-status`).textContent), TAG, { timeout: 5000 }).then(() => true, () => false);
      if (!heard) say('the status line does not say that the check missed the countersink');
      if (!/known miss.*12\.75 mm³/.test(await demo.locator('.hc-section svg').getAttribute('aria-label'))) say('the section\'s label does not say that the check missed the countersink');
    } finally { await context.close(); }
  }
  return out;
}
