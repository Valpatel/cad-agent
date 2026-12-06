import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const assets = new URL('../../../software/cadagent/webkit/fea/', import.meta.url);
const [json, stl] = await Promise.all(['example.json', 'example.stl'].map(
  name => readFile(new URL(name, assets), 'utf8'),
));
const sample = JSON.parse(json);

function unpack(field, dtype) {
  assert.equal(field.dtype, dtype);
  const bytes = Buffer.from(field.b64, 'base64');
  assert.equal(bytes.length % 4, 0);
  return Array.from({ length: bytes.length / 4 }, (_, i) =>
    dtype === 'uint32' ? bytes.readUInt32LE(i * 4) : bytes.readFloatLE(i * 4));
}

function triples(values) {
  assert.equal(values.length % 3, 0);
  return Array.from({ length: values.length / 3 }, (_, i) => values.slice(3 * i, 3 * i + 3));
}

const points = triples(unpack(sample.surface.positions, 'float32'));

test('the original STL and the FEA case show the same tensile coupon in millimetres', () => {
  const original = [...stl.matchAll(/^\s*vertex\s+([^\n]+)/gm)].map(match =>
    match[1].trim().split(/\s+/).map(Number));
  const indices = unpack(sample.surface.index, 'uint32');
  const result = indices.map(i => points[i]);
  // Compare the actual triangles, independently of the order used to serialize vertices or facets.
  const facets = vertices => triples(vertices).map(triangle =>
    triangle.map(vertex => vertex.join(',')).sort().join('|')).sort();
  assert.deepEqual(facets(result), facets(original));
  assert.equal(points.length, sample.surface.vertices);
  assert.equal(indices.length, 3 * sample.surface.triangles);
  const span = axis => {
    const values = points.map(p => p[axis]);
    return Math.max(...values) - Math.min(...values);
  };
  assert.deepEqual([span(0), span(1), span(2)], [18, 72, 3]);
});

test('the 240 N pull produces the documented gauge stress and grip extension', () => {
  const stress = unpack(sample.surface.von_mises, 'float32');
  const motion = triples(unpack(sample.surface.displacement, 'float32'));
  assert.equal(stress.length, points.length);
  assert.equal(motion.length, points.length);
  const force = sample.loads[0];
  assert.equal(force.n, 240);
  assert.deepEqual(force.dir, [0, 1, 0]);

  const stations = [...new Set(points.map(p => p[1]))].sort((a, b) => a - b);
  let extension = 0;
  let priorStress;
  for (const [i, y] of stations.entries()) {
    const section = points.filter(point => point[1] === y);
    const xs = section.map(p => p[0]);
    const width = Math.max(...xs) - Math.min(...xs);
    if (i === 0 || i === stations.length - 1) assert.equal(width, 18, 'full-width specimen grip');
    const stressMPa = force.n / (3 * width);
    if (i) extension += (y - stations[i - 1]) * (priorStress + stressMPa) / (2 * sample.material.E_mpa);
    priorStress = stressMPa;
    for (const point of section) {
      const index = points.indexOf(point);
      assert.ok(Math.abs(stress[index] - stressMPa) < 1e-5, `sampled axial stress at y=${y} mm`);
      const [dx, dy, dz] = motion[index];
      assert.equal(dx, 0);
      assert.equal(dz, 0);
      assert.ok(Math.abs(dy - extension) < 1e-6, `sampled axial displacement at y=${y} mm`);
    }
  }
  assert.equal(Math.max(...stress), 10);
  assert.ok(Math.abs(extension - 0.32) < 1e-6);
});
