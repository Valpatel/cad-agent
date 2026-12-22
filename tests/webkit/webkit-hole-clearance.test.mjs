// <cad-hole-clearance> (software/cadagent/webkit/calculators/hole-clearance*.js) without a browser: its port of the hole
// check gives the rows the real check gave the same parts, its meshes are closed and hold the real solids' volumes
// (tests/fixtures/hole-clearance.json, from tools/figures/hole_clearance.py), and its still is current.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkHoles, meshes, wallSpan } from '../../software/cadagent/webkit/calculators/hole-clearance-model.js';
import { readState, summary, drawSection, DEFAULTS, CONTROLS, PALETTES } from '../../software/cadagent/webkit/calculators/hole-clearance.js';
import { SCREWS } from '../../software/cadagent/webkit/calculators/hole-clearance-data.js';

const root = path.resolve(import.meta.dirname, '../..');
const { cases } = JSON.parse(readFileSync(path.join(root, 'tests/fixtures/hole-clearance.json'), 'utf8'));
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, not ${b}`);

test('the port gives the real check\'s row for every sampled part', () => {
  assert.ok(cases.length >= 100 && cases.some(c => c.pass) && cases.some(c => c.findings.length === 2));
  for (const want of cases) {
    const got = checkHoles(want.state), at = JSON.stringify(want.state);
    for (const k of ['pass', 'message', 'holes', 'cones']) assert.equal(got[k], want[k], `${at}: ${k}`);
    assert.deepEqual(got.findings.map(f => [f.label, f.from_mm, f.to_mm]), want.findings.map(f => [f.label, f.from_mm, f.to_mm]), at);
    got.findings.forEach((f, i) => {
      near(f.intrusion_mm3, want.findings[i].intrusion_mm3, 0.0015, `${at}: intrusion`);
      f.intrusion_centre_mm.forEach((v, k) => near(v, want.findings[i].intrusion_centre_mm[k], 0.0015, `${at}: centre`));
    });
  }
});

/** Signed volume of a closed mesh; every directed edge must be met once by its opposite. */
function volume({ positions: p, index }, what) {
  const edges = new Map(), key = i => [0, 1, 2].map(k => p[3 * i + k].toFixed(4)).join();
  let six = 0;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]].map(i => [...p.slice(3 * i, 3 * i + 3)]);
    six += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    const v = [0, 1, 2].map(k => key(index[t + k]));
    for (let k = 0; k < 3; k++) if (v[k] !== v[(k + 1) % 3]) {
      const e = `${v[k]}|${v[(k + 1) % 3]}`, back = `${v[(k + 1) % 3]}|${v[k]}`;
      if (edges.get(back)) edges.set(back, edges.get(back) - 1); else edges.set(e, (edges.get(e) || 0) + 1);
    }
  }
  assert.equal([...edges.values()].filter(Boolean).length, 0, `${what}: the mesh is open`);
  return six / 6;
}

test('the meshes are closed and together hold the real solid\'s volume', () => {
  for (const { state, volume_mm3, pass, findings } of cases) {
    const parts = meshes(state), at = JSON.stringify(state);
    const inside = volume(parts.inside, `${at} inside`);
    near(volume(parts.plate, `${at} plate`) + volume(parts.rib, `${at} rib`) + inside, volume_mm3, 0.4, `${at}: volume`);
    // the check probes 0.05 mm inside the wall, so a little less than the highlighted volume; a sliver passes
    const probed = findings.reduce((sum, f) => sum + f.intrusion_mm3, 0);
    assert.ok(pass ? inside < 0.5 : inside > probed && inside < probed * 1.3 + 1, `${at}: ${inside} highlighted, ${probed} in the row`);
    assert.equal(inside > 0, !pass || checkHoles(state).nicked, `${at}: nothing is highlighted without a word about it`);
  }
});

test('the wall left round a hole is measured as the check measures it', () => {
  assert.equal(wallSpan(5, 8, 4, false), 360);
  assert.equal(wallSpan(5, 8, 4, true), 0);
  assert.equal(Math.round(wallSpan(0, 9, 4, false)), 180);                     // half the hole covered from one side
  near(wallSpan(-2, 2, 4, false), 300, 1e-9, 'a rib across the middle leaves two arcs of 120');
});

test('what the page says to try holds', () => {
  const at = s => checkHoles({ ...DEFAULTS, ...s });
  assert.equal(at({}).inside, 11.946);
  for (let offset = CONTROLS.offset.min; offset <= CONTROLS.offset.max; offset += CONTROLS.offset.step) assert.ok(at({ order: 'after', offset }).pass);
  assert.ok(at({ offset: 6 }).pass && !at({ offset: 6, screw: 'M5' }).pass);
  assert.deepEqual(at({ overlap: 2.5 }).findings.map(x => x.label), ['countersink D8.4 (90.0°)', 'D4.5 hole']);
  assert.match(summary(DEFAULTS, at({})), /Rib added after the hole\. Holes clear: fail, 1 of 2 openings .* have material inside, 11\.95 mm³ in all\.$/);
  // a rib that leaves the countersink too little wall: the check does not count it, and the demo says so
  const lost = at({ screw: 'M3', offset: 2.5, overlap: 1.75 });
  assert.equal(lost.missed, lost.cones === 0);
});

test('attributes are read safely, and every corner of the controls draws', () => {
  const read = attrs => readState(n => attrs[n] ?? null);
  assert.deepEqual(read({}), { ...DEFAULTS });
  assert.deepEqual(read({ order: 'toString', seat: 'x', screw: 'M99', offset: '99', overlap: '-1' }), { ...DEFAULTS, offset: 8, overlap: 0.5 });
  assert.equal(read({ offset: '2.3' }).offset, 2.25);
  for (const order of ['before', 'after']) for (const seat of ['countersink', 'counterbore']) for (const screw of Object.keys(SCREWS))
    for (const offset of [0, 3, 8]) for (const overlap of [0.5, 2.5]) for (const P of Object.values(PALETTES)) {
      const state = { order, seat, screw, offset, overlap }, svg = drawSection(state, P);
      assert.doesNotMatch(svg, /NaN|Infinity|undefined/, JSON.stringify(state));
      assert.equal(/data-part="inside" d="M/.test(svg), !checkHoles(state).pass, `${JSON.stringify(state)}: highlighted in the section`);
    }
});

test('the still on docs/practice/common-issues is what the component draws for the page\'s attributes', () => {
  assert.match(execFileSync(process.execPath, ['tools/site/figures/hole-clearance-still.mjs', '--check'], { cwd: root }).toString(), /current/);
});
