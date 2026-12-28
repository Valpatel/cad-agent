// <cad-hole-clearance> (software/cadagent/webkit/calculators/hole-clearance*.js) without a browser: its port of the hole
// check gives the rows the real check gave the same parts, its meshes are closed and hold the real solids' volumes
// (tests/fixtures/hole-clearance.json, from tools/figures/hole_clearance.py), and its still is current.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkHoles, meshes, wallSpan } from '../../software/cadagent/webkit/calculators/hole-clearance-model.js';
import { readState, summary, words, finding, gapWords, drawSection, drawStill, DEFAULTS, CONTROLS, PALETTES } from '../../software/cadagent/webkit/calculators/hole-clearance.js';
import { SCREWS, CHECK, RIB } from '../../software/cadagent/webkit/calculators/hole-clearance-data.js';

const root = path.resolve(import.meta.dirname, '../..');
const { cases } = JSON.parse(readFileSync(path.join(root, 'tests/fixtures/hole-clearance.json'), 'utf8'));
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, not ${b}`);

/** A text and the numbers in it apart: the port's third decimal may differ by one from the solid's. */
const apart = text => [text.replace(/-?\d+\.\d+/g, '#'), (text.match(/-?\d+\.\d+/g) || []).map(Number)];

test('the details under the row are the report\'s own, hint and decimals included', () => {
  for (const { state, details } of cases) {
    const at = JSON.stringify(state), [words, numbers] = apart(checkHoles(state).findings.map(finding).join('\n')), [want, sizes] = apart(details);
    assert.equal(words, want, at);
    numbers.forEach((n, i) => near(n, sizes[i], 0.0015, `${at}: number ${i} of the details`));
    assert.doesNotMatch(details, /-0\.0\b/);
  }
  const hinted = cases.filter(c => c.details.includes(CHECK.gapHint));
  assert.ok(hinted.length > 3 && hinted.some(c => c.findings.length === 2) && hinted.length < cases.filter(c => !c.pass).length);
  // Python prints a whole number with its ".0"
  assert.match(finding({ ...checkHoles(DEFAULTS).findings[0], intrusion_mm3: 12 }), /: 12\.0 mm3 of/);
});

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
    // what the demo says is in each opening, against the real solid's own material there
    got.openings.forEach((o, i) => near(o.volume, want.inside_mm3[i], 0.0015, `${at}: all the material in the ${o.name}`));
  }
  // the known miss is sampled: the real check counts no countersink there, whatever is in it
  const lost = cases.filter(c => c.state.order === 'before' && c.state.seat === 'countersink' && c.cones === 0);
  assert.ok(lost.some(c => c.pass) && lost.some(c => !c.pass), 'no part whose countersink the real check does not count');
  for (const { state, inside_mm3 } of lost) {
    assert.ok(inside_mm3[1] > 12);
    assert.deepEqual(checkHoles(state).openings.map(o => o.counted), [true, false], JSON.stringify(state));
  }
});

/** Signed volume of a mesh. */
function signed({ positions: p, index }) {
  let six = 0;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [3 * index[t], 3 * index[t + 1], 3 * index[t + 2]];
    six += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return six / 6;
}
/** Signed volume of a closed mesh; every directed edge must be met once by its opposite. */
function volume({ positions, index }, what) {
  const p = positions, edges = new Map(), key = i => [0, 1, 2].map(k => p[3 * i + k].toFixed(4)).join();
  for (let t = 0; t < index.length; t += 3) {
    const v = [0, 1, 2].map(k => key(index[t + k]));
    for (let k = 0; k < 3; k++) if (v[k] !== v[(k + 1) % 3]) {
      const e = `${v[k]}|${v[(k + 1) % 3]}`, back = `${v[(k + 1) % 3]}|${v[k]}`;
      if (edges.get(back)) edges.set(back, edges.get(back) - 1); else edges.set(e, (edges.get(e) || 0) + 1);
    }
  }
  assert.equal([...edges.values()].filter(Boolean).length, 0, `${what}: the mesh is open`);
  return signed({ positions, index });
}

test('the meshes are closed and together hold the real solid\'s volume', () => {
  for (const { state, volume_mm3, inside_mm3 } of cases) {
    const parts = meshes(state), at = JSON.stringify(state);
    const inside = volume(parts.inside, `${at} inside`);
    near(volume(parts.plate, `${at} plate`) + volume(parts.rib, `${at} rib`) + inside, volume_mm3, 0.4, `${at}: volume`);
    // the highlight is the real solid's material inside the hole, whatever the check makes of it
    const real = inside_mm3[0] + inside_mm3[1];
    near(inside, real, 0.03 + real * 0.005, `${at}: highlighted`);
    assert.equal(inside > 0, real > 0, `${at}: highlighted without material, or material without a highlight`);
  }
});

test('the wall left round a hole is measured as the check measures it', () => {
  assert.equal(wallSpan(5, 8, 4, false), 360);
  assert.equal(wallSpan(5, 8, 4, true), 0);
  assert.equal(Math.round(wallSpan(0, 9, 4, false)), 180);                     // half the hole covered from one side
  near(wallSpan(-2, 2, 4, false), 300, 1e-9, 'a rib across the middle leaves two arcs of 120');
});

const page = readFileSync(path.join(root, 'docs/practice/common-issues.md'), 'utf8').replace(/\s+/g, ' ');

test('what the page says to try holds, step by step in the order it is written', () => {
  let state = { ...DEFAULTS }, from = page.indexOf('### Try it: a rib beside a screw hole');
  assert.match(page, /<cad-hole-clearance order="before" seat="countersink" screw="M4" offset="3" overlap="1.5">/);
  assert.deepEqual(state, { order: 'before', seat: 'countersink', screw: 'M4', offset: 3, overlap: 1.5 });
  // each step changes the state the last one left
  for (const [text, change, labels] of [
    ['From the starting part,', {}, ['countersink D8.4 (90.0°)']],
    ['move the rib to 6 mm: it clears the countersink by 0.30 mm, so the wrong order passes too.', { offset: 6 }, []],
    ['Change to M5, and it fails.', { screw: 'M5' }, ['countersink D10.4 (90.0°)']],
    ['Go back to M4 and 3 mm,', { screw: 'M4', offset: 3 }, ['countersink D8.4 (90.0°)']],
    ['then set 2.5 mm of overlap: the row lists both openings.', { overlap: 2.5 }, ['countersink D8.4 (90.0°)', 'D4.5 hole']],
  ]) {
    const at = page.indexOf(text, from);
    assert.ok(at >= from && from > 0, `the page does not say, in this order: ${text}`);
    from = at + text.length;
    state = { ...state, ...change };
    assert.deepEqual(checkHoles(state).findings.map(x => x.label), labels, text);
    if (change.offset === 6) assert.deepEqual(gapWords(state), { gap: '0.30 mm', note: 'clear of its edge' });
  }
});

test('what the page and the alt text say about the starting part and the blind spot holds', () => {
  const at = s => checkHoles({ ...DEFAULTS, ...s });
  assert.equal(at({}).inside, 11.946);
  for (const s of everyState()) if (s.order === 'after') assert.ok(checkHoles(s).pass, JSON.stringify(s));
  assert.match(summary(DEFAULTS, at({})), /an M4 hole with a countersink in a plate, and a 3 mm rib centred 3 mm from its axis, overlapping the plate by 1\.5 mm\. Rib added after the hole\. Holes clear: fail, 1 of 2 openings .* have material inside, 11\.95 mm³ found\. The hole holds 13\.\d\d mm³/);
  // the blind spot the page describes: the check passes a part with a rib in its countersink, and the demo says so
  assert.ok(page.includes(`an M3 countersink with the rib at 1.75 mm and 1.5 mm of overlap. The rib leaves the countersink under ${CHECK.minArc}° of wall`));
  assert.ok(page.includes(`The check measures from ${CHECK.tolerance} mm inside the hole's wall`));
  const lost = at({ screw: 'M3', offset: 1.75, overlap: 1.5 });
  assert.ok(lost.pass && lost.cones === 0);
  assert.equal(words(lost).kind, 'missed');
  assert.ok(page.includes(`passes the part with ${lost.openings[1].volume.toFixed(2)} mm³ of rib in it`));
  assert.ok(page.includes(`the real check's rows for ${cases.length} parts built in CadQuery`));
});

/** Every position of the controls. */
function* everyState() {
  const steps = c => Array.from({ length: Math.round((c.max - c.min) / c.step) + 1 }, (_, i) => c.min + i * c.step);
  for (const order of ['before', 'after']) for (const seat of ['countersink', 'counterbore']) for (const screw of Object.keys(SCREWS))
    for (const offset of steps(CONTROLS.offset)) for (const overlap of steps(CONTROLS.overlap)) yield { order, seat, screw, offset, overlap };
}

test('at every position of the controls, what the demo says is true of the shape it draws', () => {
  const kinds = { missed: 0, fail: 0, sliver: 0, clear: 0 }, volumes = t => [...t.matchAll(/([\d.]+) mm³/g)].map(m => Number(m[1]));
  for (const s of everyState()) {
    const r = checkHoles(s), w = words(r), at = `${JSON.stringify(s)}: ${JSON.stringify(w)}`, said = summary(s, r), still = drawStill(s);
    const real = signed(meshes(s).inside);                                      // the orange material, not the port's integral
    kinds[w.kind]++;
    // the demo's own sentences; the check's message is quoted as it is, so it is taken out of the summary
    const own = [w.verdict, w.inside, w.where, w.fact, w.limit, w.still, said.replace(r.message, '')].join(' | ');
    assert.ok(said.includes(r.message) && said.includes(w.fact), at);
    assert.ok(still.includes(w.still) || s.order === 'after', at);
    assert.equal(/data-part="inside" d="M/.test(drawSection(s)), real > 0, `${at}: the section's highlight`);
    // the rib's near side as drawn before the hole is cut, against the edge of the head's space
    const edge = Math.min(...meshes({ ...s, order: 'before' }).rib.positions.filter((_, i) => i % 3 === 0)) - SCREWS[s.screw][s.seat].diameter / 2;
    assert.deepEqual(gapWords(s), { gap: `${Math.abs(edge).toFixed(2)} mm`, note: edge > -1e-6 ? 'clear of its edge' : s.order === 'after' ? 'over its edge, cut away' : 'over its edge' }, at);
    // the numbers and the order in the summary are the state's
    assert.ok(said.includes(`an ${s.screw} hole with a ${s.seat} in a plate, and a ${RIB.width} mm rib centred ${s.offset} mm from its axis, overlapping the plate by ${s.overlap} mm. ` +
      `${s.order === 'before' ? 'Rib added after the hole' : 'Hole cut last'}. Holes clear: ${r.findings.length ? 'fail' : 'pass'}, `), at);
    // how many openings failed, of how many, and which: from the check's findings. The clearance hole starts at z = 0
    const names = r.findings.map(x => (x.from_mm[2] === 0 ? 'clearance hole' : s.seat)), counted = `${r.holes + r.cones} openings`;
    if (w.kind === 'fail') {
      assert.equal(w.verdict, `${names.length} of ${counted}`, at);
      assert.equal(w.where, names.length === 1 ? `in the ${names[0]}` : `in the ${s.seat} and hole`, at);
      assert.equal(new Set(names).size, names.length, at);
    }
    // the limit stands wherever there is no known miss or sliver to report, and says what is not checked
    const limit = 'It does not check room for the head or the tool above the plate.';
    assert.equal(w.limit, { fail: limit, clear: `The check measures material inside the hole's own wall. ${limit}`, missed: '', sliver: '' }[w.kind], at);
    if (w.kind === 'clear') assert.equal(w.verdict, `${counted} clear`, at);
    if (w.kind === 'sliver') assert.equal(w.verdict, 'a sliver is let through', at);
    if (['fail', 'sliver'].includes(w.kind)) assert.ok(w.fact.includes(`measures from ${CHECK.tolerance} mm inside its wall`), at);
    assert.doesNotMatch(own, /\b1 openings|\b(0|[2-9]) opening\b|undefined|NaN/, at);
    assert.equal(w.kind === 'clear', real === 0, `${at}: ${real} mm³ inside`);
    if (w.kind === 'clear') { assert.ok(r.pass && volumes(own).every(v => v === 0), at); continue; }
    // something is inside: no sentence calls the hole empty or clear, or puts a zero to it, and one gives the real volume
    assert.doesNotMatch(own.replaceAll('Holes clear:', '').replaceAll('is not empty', ''), /nothing|empty|clear(?!ance)|\b0\.00/i, at);
    const close = v => Math.abs(v - real) <= 0.03 + real * 0.005, found = r.findings.reduce((sum, f) => sum + f.intrusion_mm3, 0);
    assert.ok(found < real, `${at}: the check finds ${found} of ${real}`);
    if (w.kind === 'missed') {
      assert.ok([w.verdict, w.still].every(t => t.includes('countersink not counted')) && /known miss/.test(w.fact) && r.cones === 0, at);
      assert.ok(close(volumes(w.where)[0]), at);
      // the angle it gives is the check's own limit, and the wall left (at its widest, top or bottom) is under it
      assert.deepEqual([...w.fact.matchAll(/([\d.]+)°/g)].map(m => Number(m[1])), [CHECK.minArc], at);
      const lo = s.offset - RIB.width / 2, d = SCREWS[s.screw];
      assert.ok(Math.max(...[d.hole, d.countersink.diameter].map(x => wallSpan(lo, lo + RIB.width, x / 2, false))) < CHECK.minArc, at);
      near(volumes(w.fact)[0], r.openings[1].volume, 0.005, at);
    } else assert.ok(close(volumes(w.fact)[0]) && r.openings.every(o => o.counted), at);
    // a figure the check gives is marked as the check's, and only a sliver is "0.05 or less"
    assert.equal(w.inside, r.pass ? (w.kind === 'missed' ? 'Not measured' : `≤ ${CHECK.minVolume} mm³`) : `${found.toFixed(2)} mm³`, at);
    if (w.kind === 'sliver') assert.ok(r.pass && close(volumes(w.where)[0]), at);
  }
  for (const [kind, n] of Object.entries(kinds)) assert.ok(n > 0, `no ${kind} state among the controls`);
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
