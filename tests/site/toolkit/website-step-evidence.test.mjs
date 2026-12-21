/** What the STEP worker reports about one import (#889). Runs the shipped worker and reader in Node. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Worker } from 'node:worker_threads';

const manifold = await readFile(new URL('../../../software/vendor/agentcad/tests/fixtures/real_world/pump_manifold.step', import.meta.url));
const block = await readFile(new URL('../../fixtures/file-viewer/block.step', import.meta.url));
const sha = data => createHash('sha256').update(Buffer.from(data.buffer, data.byteOffset, data.byteLength)).digest('hex');
// The digests ten hosted-build opens gave in Chromium and WebKit (issue #889).
const POSITIONS = '8c54cc945b0c202747d9e74a7b5769ae60fe7efb1c78d44bc6a4285f047e62c7';
const INDICES = '5058d621a8bc00a4e4910e1129661df462c3d2fa15390a4d4789eff48d16c023';

async function open(bytes, { evidence, refuseGrowth } = {}) {
  const worker = new Worker(new URL('../../webkit/files/worker-node.mjs', import.meta.url), { workerData: { format: 'step', refuseGrowth } });
  try {
    const buffer = Uint8Array.from(bytes).buffer;
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the STEP worker did not answer in 60 s')), 60000);
      worker.on('message', m => { if (m.error || m.model) { clearTimeout(timer); resolve(m); } });
      worker.once('error', reject);
      worker.postMessage({ format: 'step', buffer, name: 'test.step', unit: 'millimeter', evidence }, [buffer]);
    });
  } finally { await worker.terminate(); }
}

test('an ordinary open carries no record', async () => {
  const answer = await open(block);
  assert.equal(answer.model.triangles, 12);
  assert.equal(answer.evidence, undefined);
});

test('a requested record describes the bytes, buffers, ordered faces and memory of the manifold import', async () => {
  const { model, evidence } = await open(manifold, { evidence: true });
  assert.equal(evidence.schema, 'cad-agent.step-evidence/1');
  assert.deepEqual(evidence.input, { bytes: 504693, sha256: sha(manifold) });
  assert.deepEqual(evidence.importer, { state: 'returned', success: true });
  assert.equal(evidence.failure, null);
  const [mesh] = evidence.meshes;
  assert.equal(evidence.meshes.length, 1);
  assert.deepEqual([mesh.vertices, mesh.triangles], [8579, 9518]);
  assert.equal(mesh.positions.sha256, POSITIONS);
  assert.equal(mesh.indices.sha256, INDICES);
  // The transferred arrays are the ones that were hashed.
  assert.equal(sha(model.meshes[0].positions), POSITIONS);
  assert.equal(sha(model.meshes[0].indices), INDICES);
  // 118 faces, in order, covering every triangle once.
  assert.equal(mesh.faceRanges.length, 118);
  let next = 0;
  for (const [first, last] of mesh.faceRanges) { assert.equal(first, next); next = last + 1; }
  assert.equal(next, 9518);
  const { memory } = evidence;
  assert.ok(memory.startBytes > 0 && memory.endBytes >= memory.startBytes);
  assert.equal(memory.growthRefused, 0);
  assert.equal(memory.growth.length, memory.growthAttempts);
});

test('planted wrong bytes change the recorded input and geometry', async () => {
  // Move one vertex coordinate; the file keeps its length and still opens.
  const text = block.toString('latin1'), point = text.match(/CARTESIAN_POINT\('[^']*',\(10\.?0*,/);
  assert.ok(point, 'the block has a vertex at x = 10');
  const wrong = Buffer.from(text.replaceAll(point[0], point[0].replace('(10', '(11')), 'latin1');
  assert.equal(wrong.length, block.length);
  const good = (await open(block, { evidence: true })).evidence, bad = (await open(wrong, { evidence: true })).evidence;
  assert.equal(bad.input.sha256, sha(wrong));
  assert.notEqual(bad.input.sha256, good.input.sha256);
  assert.equal(bad.input.bytes, good.input.bytes);
  assert.notEqual(bad.meshes[0].positions.sha256, good.meshes[0].positions.sha256);
});

test('a file the reader rejects is recorded without asking', async () => {
  const wrong = Buffer.from('this is not STEP geometry');
  const { error, evidence } = await open(wrong);
  assert.match(error, /could not find displayable surfaces/);
  assert.deepEqual(evidence.input, { bytes: wrong.length, sha256: sha(wrong) });
  assert.deepEqual(evidence.importer, { state: 'returned', success: false });
  assert.equal(evidence.failure.message, error);
});

test('refused memory growth can trap the reader, and the record says so', async () => {
  const { error, evidence } = await open(manifold, { refuseGrowth: Infinity });
  assert.match(error, /memory access out of bounds/i);
  assert.deepEqual(evidence.importer, { state: 'threw', success: null });
  assert.equal(evidence.input.sha256, sha(manifold));
  assert.ok(evidence.memory.growthRefused > 0);
  assert.equal(evidence.memory.growthRefused, evidence.memory.growthAttempts);
  assert.ok(evidence.memory.growth.length <= 32);
  assert.equal(evidence.memory.endBytes, evidence.memory.startBytes);
  assert.match(evidence.failure.stack, /wasm/);
});

test('refused memory growth can also give different geometry as a success', async () => {
  const { model, evidence } = await open(manifold, { evidence: true, refuseGrowth: 12 });
  assert.equal(model.triangles, 9518, 'the triangle count alone does not show it');
  assert.equal(evidence.importer.success, true);
  assert.equal(evidence.memory.growthRefused, 12);
  assert.notEqual(evidence.meshes[0].indices.sha256, INDICES);
});
