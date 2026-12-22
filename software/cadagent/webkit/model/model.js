/** <cad-model>: a CAD assembly in 3D on any page, from a model packed by `cadagent.publish.view.pack_view` (a `cad-agent view`
 * export, welded, quantised and gzip-compressed: a 58-part robot is about 300 KB).
 *
 *   <link rel="stylesheet" href="/kit/model/model.css">
 *   <script type="module" src="/kit/model/model.js"></script>
 *   <cad-model src="/models/robot.json" label="Robot">
 *     <img class="cad-model-poster" src="/models/robot.webp" width="1200" height="1000" alt="The robot, assembled">
 *   </cad-model>
 *
 * The poster shows first and keeps the box's size (give the element an aspect-ratio, or let the poster set it), so
 * nothing moves when the 3D view arrives. three.js and the model load only after the page has loaded, when the
 * element is near the screen and the browser is idle; with Save-Data on, a button loads them instead. The model
 * turns slowly (not with reduced motion; a button pauses it), turns under a drag (on touch screens one finger turns it
 * and two zoom the page; a viewer more than half as tall as the space that scrolls past it leaves vertical swipes to
 * that space), names the part under the pointer or a tap, and comes apart with "Explode". No wheel zoom, so the page scrolls normally. Rendering stops
 * while the element is off screen or the tab is hidden. Without WebGL or DecompressionStream the poster stays
 * (data-state="error").
 *
 * Attributes: src (required), label, azimuth and elevation (the opening view in degrees; default the model's own
 * `view`, else 35 and 18; azimuth 0 looks from the CAD -y side, 90 from +x), turn
 * (degrees per second, default 10; 0 for none), loading="eager" (start without waiting for the page to load),
 * loading="scroll" (as the default, but also wait until the reader scrolls the page, or focuses or presses inside the
 * element: a viewer that sits just below the first screen then costs nothing to a reader who does not scroll; a page
 * opened already scrolled counts as scrolled; the element is focusable, so the keyboard can start it too).
 * Properties: ready (a promise), frames (how many the loop has drawn), snapshot(width, height, type, quality) (a data: URL of one frame at that size;
 * tools/site-model-poster.mjs makes the poster with it), setExplode(0..1), view(azimuth, elevation).
 *
 * A page that computes its shape gives the element a model instead of a `src`: set the `model` property to
 * { title, view, explode, parts: [{ name, color, opacity, bounds_mm }], meshes: [{ positions, index }] } (one mesh per
 * part, in mm, z up, triangles anticlockwise from outside) before the element is connected. `explode: false` leaves out
 * the Explode button. `setMeshes(meshes)` then replaces the shapes and keeps the reader's view; a mesh without
 * positions hides its part. The `keyboard` attribute lets the arrow keys turn the model once it has the focus.
 * three.js is imported from ./vendor/three/ next to this file, without an import map, so pages with a strict
 * Content-Security-Policy (no inline script) can use it.
 */

import { normalizePlan, planState, createPlanPoseAdapter } from '../assembly/playback.js';
import { assetURL, readAsset, parseJSON, sha256 } from '../assembly/guide.js';

const KIT = new URL('.', import.meta.url);
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const NAMES = { l: 'left', r: 'right' };
/** "hip_motor_plate_l" → "hip motor plate (left)". */
export const partLabel = name => String(name).replace(/_(l|r)$/, (m, s) => ` (${NAMES[s]})`).replace(/_/g, ' ');

/** The inflated binary: gzip (checked by its magic number, so a server that already decoded it is fine) or raw. */
export async function inflate(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Browser fetch may decode Content-Encoding while Content-Length describes wire bytes.
 * Only identity transfers have a comparable total; otherwise progress stays indeterminate. */
export function transferTotal(response) {
  const encoding = response.headers.get('content-encoding');
  const raw = response.headers.get('content-length');
  const n = raw && /^\d+$/.test(raw) ? Number(raw) : 0;
  return (!encoding || encoding.toLowerCase() === 'identity') && Number.isSafeInteger(n) && n > 0 ? n : null;
}
export async function modelBytes(response, progress = () => {}) {
  if (!response.ok) throw new Error(`Model data: HTTP ${response.status}`);
  let total = transferTotal(response), loaded = 0;
  if (!response.body?.getReader) { const b = new Uint8Array(await response.arrayBuffer()); progress(b.length, null); return b; }
  const reader = response.body.getReader(), chunks = [];
  try { for (;;) { const {value, done} = await reader.read(); if (done) break; chunks.push(value); loaded += value.byteLength;
    if (total && loaded > total) total = null;
    progress(loaded, total);
  } } finally { reader.releaseLock(); }
  if (total !== loaded) total = null;
  progress(loaded, total);
  const result = new Uint8Array(loaded); let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}

/** [{ positions: Float32Array (mm, x y z per vertex), index: Uint16Array | Uint32Array }] per part, the inverse of
 * pack_view (cadagent/view.py documents the layout; unpack_model there is the reference the tests compare with). */
export function decodeModel(model, raw) {
  const [x0, y0, z0, x1, y1, z1] = model.box_mm, lo = [x0, y0, z0];
  const step = [x1 - x0, y1 - y0, z1 - z0].map(s => (s > 0 ? s : 1) / model.quant);
  return model.parts.map(part => {
    const n = part.vertices, m = 3 * part.triangles, width = part.index_bits / 8;
    let at = part.offset;
    if (at + 6 * n + width * m > raw.length) throw new Error(`${part.name}: the binary is shorter than the model says`);
    const positions = new Float32Array(3 * n);
    for (let axis = 0; axis < 3; axis++) {
      const low = at + 2 * n * axis, high = low + n;
      let q = 0;
      for (let i = 0; i < n; i++) {
        q = (q + (raw[low + i] | (raw[high + i] << 8))) & 0xffff;
        positions[3 * i + axis] = lo[axis] + q * step[axis];
      }
    }
    at += 6 * n;
    const index = width === 2 ? new Uint16Array(m) : new Uint32Array(m);
    let fresh = 0;
    for (let i = 0; i < m; i++) {
      let code = 0;
      for (let b = 0; b < width; b++) code += raw[at + b * m + i] * 2 ** (8 * b);
      const v = fresh - code;
      if (v < 0) throw new Error(`${part.name}: corner ${i} names a vertex that does not exist yet`);
      index[i] = v;
      if (v === fresh) fresh++;
    }
    if (fresh > n) throw new Error(`${part.name}: more vertices used than stored`);
    return { positions, index };
  });
}

/** Validate the original partition list before any map can discard duplicate source identities. */
export function planMeshHashes(parts) {
  if (!Array.isArray(parts) || parts.length < 1 || parts.length > 2000
      || parts.some(p => !p || typeof p !== 'object' || Array.isArray(p)
        || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 200))
    throw new Error('Assembly plan requires 1..2000 named source instances');
  const names = parts.map(p => p.name);
  if (new Set(names).size !== names.length) throw new Error('Assembly plan requires unique source instance names');
  return Object.fromEntries(parts.map(p => [p.name, p.source_mesh_sha256]));
}

/** Flat-and-smooth shading for CAD: each corner's normal averages the faces around its vertex that meet its own face
 * at less than `crease` radians (area-weighted), so cylinders read round and box edges stay sharp. Returns
 * non-indexed { positions, normals }. */
export function creasedNormals(positions, index, crease = 0.6) {
  const faces = index.length / 3, nVert = positions.length / 3, cos = Math.cos(crease);
  const fn = new Float32Array(3 * faces), unit = new Float32Array(3 * faces);
  for (let f = 0; f < faces; f++) {
    const a = 3 * index[3 * f], b = 3 * index[3 * f + 1], c = 3 * index[3 * f + 2];
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz) || 1;
    fn[3 * f] = nx; fn[3 * f + 1] = ny; fn[3 * f + 2] = nz;             // length = twice the area: the weight
    unit[3 * f] = nx / len; unit[3 * f + 1] = ny / len; unit[3 * f + 2] = nz / len;
  }
  const start = new Uint32Array(nVert + 1);                              // faces around each vertex (CSR)
  for (let i = 0; i < index.length; i++) start[index[i] + 1]++;
  for (let v = 0; v < nVert; v++) start[v + 1] += start[v];
  const fill = start.slice(0, nVert), around = new Uint32Array(index.length);
  for (let i = 0; i < index.length; i++) around[fill[index[i]]++] = (i / 3) | 0;
  const outP = new Float32Array(3 * index.length), outN = new Float32Array(3 * index.length);
  for (let i = 0; i < index.length; i++) {
    const v = index[i], f = (i / 3) | 0;
    outP[3 * i] = positions[3 * v]; outP[3 * i + 1] = positions[3 * v + 1]; outP[3 * i + 2] = positions[3 * v + 2];
    let x = 0, y = 0, z = 0;
    for (let k = start[v]; k < start[v + 1]; k++) {
      const g = around[k];
      if (unit[3 * f] * unit[3 * g] + unit[3 * f + 1] * unit[3 * g + 1] + unit[3 * f + 2] * unit[3 * g + 2] < cos) continue;
      x += fn[3 * g]; y += fn[3 * g + 1]; z += fn[3 * g + 2];
    }
    const len = Math.hypot(x, y, z);
    if (len > 0) { outN[3 * i] = x / len; outN[3 * i + 1] = y / len; outN[3 * i + 2] = z / len; }
    else { outN[3 * i] = unit[3 * f]; outN[3 * i + 1] = unit[3 * f + 1]; outN[3 * i + 2] = unit[3 * f + 2]; }
  }
  return { positions: outP, normals: outN };
}

const BUTTON = (label, pressed) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'cad-model-btn';
  b.textContent = label;
  if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
  return b;
};

// Node (the decoder's tests) has no HTMLElement: the element is only defined in a browser.
class CadModel extends (typeof HTMLElement === 'undefined' ? class {} : HTMLElement) {
  #started = false;
  #addedTabStop = false;
  #resolve;
  #status;
  #meter;
  #message;
  #connection = null;
  #cancelActivation = null;
  #cleanup = null;
  #arbitrate = null;                   // re-decides touch arbitration (#769) once the 3D view is built
  ready = new Promise(r => { this.#resolve = r; });

  connectedCallback() {
    if (!this.isConnected) return;
    if (this.#connection) { this.#arbitrate?.(); return; }
    this.#connection = new AbortController();
    const { signal } = this.#connection;
    this.dataset.state ||= 'poster';
    const go = () => { if (!signal.aborted) this.#start(); };
    if (this.getAttribute('loading') === 'eager') return go();
    if (navigator.connection?.saveData) {
      const b = BUTTON('Load the 3D model');
      b.classList.add('cad-model-load');
      this.#cancelActivation = () => b.remove();
      b.addEventListener('click', go, { once: true, signal });
      this.append(b);
      return;
    }
    const whenLoaded = document.readyState === 'complete' ? Promise.resolve() : new Promise(r => addEventListener('load', r, { once: true, signal }));
    // loading="scroll": nothing starts until the reader scrolls the page or reaches the element (focus, pointer). The
    // element joins the tab order, so a keyboard reader can start a viewer that is already on screen without scrolling.
    if (this.getAttribute('loading') === 'scroll') {
      if (!this.hasAttribute('tabindex')) {
        this.tabIndex = 0;
        this.#addedTabStop = true;
      }
      if (!this.hasAttribute('role')) this.setAttribute('role', 'group');
      if (!this.hasAttribute('aria-label')) this.setAttribute('aria-label', `${this.getAttribute('label') || 'Model'}, 3D view`);
    }
    const whenReader = this.getAttribute('loading') !== 'scroll' || scrollY > 0 ? Promise.resolve() : new Promise(r => {
      const done = () => {
        removeEventListener('scroll', done); this.removeEventListener('focusin', done); this.removeEventListener('pointerdown', done);
        r();
      };
      addEventListener('scroll', done, { passive: true, signal }); this.addEventListener('focusin', done, { signal }); this.addEventListener('pointerdown', done, { signal });
    });
    Promise.all([whenLoaded, whenReader]).then(() => {
      if (signal.aborted) return;
      const io = new IntersectionObserver(entries => {
        if (signal.aborted || !entries.some(e => e.isIntersecting)) return;
        io.disconnect();
        if (window.requestIdleCallback) {
          const id = requestIdleCallback(go, { timeout: 1500 });
          this.#cancelActivation = () => cancelIdleCallback(id);
        } else {
          const id = setTimeout(go, 1);
          this.#cancelActivation = () => clearTimeout(id);
        }
      }, { rootMargin: '300px' });
      this.#cancelActivation = () => io.disconnect();
      io.observe(this);
    });
  }

  disconnectedCallback() {
    // Moving directly between connected parents can deliver both reactions after the move.
    // Keep its view for that case; connectedCallback updates the touch rule for its new parent.
    if (this.isConnected || !this.#connection) return;
    this.#connection.abort();
    this.#connection = null;
    this.#cancelActivation?.();
    this.#cancelActivation = null;
    this.#cleanup?.();
    this.#cleanup = null;
    this.#status?.remove();
    this.#status = this.#meter = this.#message = null;
    if (this.#addedTabStop && this.getAttribute('tabindex') === '0') this.removeAttribute('tabindex');
    this.#addedTabStop = false;
    // A pending ready promise can still be awaited across removal and reattachment.
    if (['ready', 'error'].includes(this.dataset.state)) this.ready = new Promise(resolve => { this.#resolve = resolve; });
    this.#started = false;
    this.dataset.state = 'poster';
    delete this.dataset.error;
    this.removeAttribute('aria-busy');
  }

  #report(message, bytes = null, total = null) {
    if (!this.#status) {
      this.#status = document.createElement('div'); this.#status.className = 'cad-model-status';
      this.#status.setAttribute('role', 'status');
      this.#message = document.createElement('span'); this.#meter = document.createElement('progress');
      this.#meter.setAttribute('aria-label', 'Model data loading');
      this.#status.append(this.#message, this.#meter); this.append(this.#status);
    }
    this.#message.textContent = message + (bytes === null ? '' : ` · ${(bytes / 1024).toFixed(0)} KiB received`);
    this.#meter.hidden = this.dataset.state !== 'loading';
    if (total) { this.#meter.max = total; this.#meter.value = bytes; }
    else this.#meter.removeAttribute('value');
  }

  async #start() {
    if (this.#started) return;
    const { signal } = this.#connection;
    this.#cancelActivation?.();
    this.#cancelActivation = null;
    this.#started = true; this.dataset.state = 'loading'; this.setAttribute('aria-busy', 'true');
    const report = (...args) => {
      signal.throwIfAborted();
      this.#report(...args);
    };
    report('Preparing 3D viewer');
    try {
      const three = import(new URL('../vendor/three/three.module.min.js', KIT).href);
      if (this.model) {
        const THREE = await three;
        signal.throwIfAborted();
        this.#build(THREE, this.model, this.model.meshes);
        this.dataset.state = 'ready'; this.setAttribute('aria-busy', 'false');
        this.#report('3D view ready · drag to turn'); this.#resolve(this);
        return;
      }
      const src = new URL(this.getAttribute('src'), location.href);
      const [THREE, metadata] = await Promise.all([three,
        fetch(src, { signal }).then(r => modelBytes(r, (n, total) => report('Loading model structure', n, total)))]);
      const model = JSON.parse(new TextDecoder().decode(metadata));
      if (model.schema !== 'cad-agent-model/1') throw new Error(`unknown model schema ${model.schema}`);
      const meshHashes = model.assembly_plan !== undefined ? planMeshHashes(model.parts) : null;
      report('Loading mesh data');
      const bin = await modelBytes(await fetch(new URL(model.bin, src), { signal }), (n, total) => report('Loading mesh data', n, total));
      let plan;
      if (model.assembly_plan !== undefined) {
        const binding = model.assembly_plan;
        if (!binding || Object.keys(binding).sort().join(',') !== 'file,sha256' || !/^[0-9a-f]{64}$/.test(binding.sha256)) throw new Error('Invalid assembly plan binding');
        plan = normalizePlan(parseJSON(await readAsset(assetURL(binding.file, src), { signal, expectedHash: binding.sha256, maxBytes: 2 * 1024 * 1024 })),
          { meshHashes });
        if (model.units !== 'mm' || model.up !== 'z' || await sha256(bin) !== model.sha256) throw new Error('Stale plan-enabled packed geometry');
      }
      report(`Decoding ${model.parts.length} CAD parts`);
      const parts = decodeModel(model, await inflate(bin));
      report(`Preparing ${parts.length} parts for display`);
      this.#build(THREE, model, parts, plan);
      signal.throwIfAborted();
      this.dataset.state = 'ready'; this.setAttribute('aria-busy', 'false');
      this.#report(`${parts.length} parts ready · drag to turn`); this.#resolve(this);
    } catch (err) { if (!signal.aborted) this.#fail(err); }
  }

  #fail(err) {
    if (this.dataset.state === 'error') return;
    const cleanup = this.#cleanup; this.#cleanup = null;
    cleanup?.();
    this.classList.remove('cad-model-live');
    this.dataset.state = 'error'; this.setAttribute('aria-busy', 'false');
    this.dataset.error = String(err?.message ?? err).slice(0, 300);
    this.#report('3D view unavailable. The source poster remains available.');
    const retry = BUTTON('Retry 3D view'); retry.className = 'cad-model-retry';
    retry.addEventListener('click', () => {
      retry.remove(); this.ready = new Promise(resolve => { this.#resolve = resolve; });
      delete this.dataset.error; this.#started = false; this.#start();
    }, {once:true, signal:this.#connection.signal});
    this.#status.append(retry); this.#resolve(this);
  }

  #build(THREE, model, decoded, plan) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power', preserveDrawingBuffer: false });
    // Register resources as soon as allocated: a late first-draw failure must roll back the entire attempt.
    const disposers = []; let disposed = false;
    const listen = (target, event, handler) => {
      target.addEventListener(event, handler);
      disposers.push(() => target.removeEventListener(event, handler));
    };
    this.#cleanup = () => {
      if (disposed) return; disposed = true;
      for (const dispose of disposers.reverse()) { try { dispose(); } catch { /* Preserve the original rendering failure. */ } }
      for (const name of ['snapshot','view','setExplode','stats','captureAssemblyLandmarks','setMeshes']) delete this[name];
      this.#arbitrate = null;
      this.classList.remove('cad-model-live');
    };
    disposers.push(() => renderer.forceContextLoss?.(), () => renderer.dispose());
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;           // honours shadow.radius (PCFSoft does not)
    const canvas = renderer.domElement;
    disposers.push(() => canvas.remove());
    canvas.className = 'cad-model-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `${this.getAttribute('label') || model.title}: a 3D model you can turn by dragging`);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c8c0, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.castShadow = true;
    disposers.push(() => key.shadow.map?.dispose());
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 3;
    const fill = new THREE.DirectionalLight(0xdbe9ff, 0.8), rim = new THREE.DirectionalLight(0xffe2c4, 0.9);
    scene.add(key, key.target, fill, rim);

    const zUp = new THREE.Group();                      // CAD is z-up; three.js is y-up
    zUp.rotation.x = -Math.PI / 2;
    const meshes = [];
    const shapeOf = data => {
      const { positions, normals } = creasedNormals(data.positions, data.index);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      geo.computeBoundingSphere();
      return geo;
    };
    model.parts.forEach((part, i) => {
      const clear = part.opacity < 1;
      const mat = new THREE.MeshStandardMaterial({ color: part.color, roughness: 0.62, metalness: 0.05,
        ...(clear && { transparent: true, opacity: part.opacity, depthWrite: false }) });
      disposers.push(() => mat.dispose());
      const mesh = new THREE.Mesh(shapeOf(decoded[i]), mat);
      disposers.push(() => mesh.geometry.dispose());
      mesh.castShadow = mesh.receiveShadow = !clear;
      mesh.visible = part.visible !== false && decoded[i].positions.length > 0;
      mesh.userData.part = part;
      zUp.add(mesh);
      meshes.push(mesh);
    });
    const holder = new THREE.Group();
    holder.add(zUp);
    scene.add(holder);
    zUp.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(zUp), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    zUp.position.set(-mid.x, -box.min.y, -mid.z);        // stand it on the floor, centred
    const radius = size.length() / 2, centre = new THREE.Vector3(0, size.y / 2, 0);

    // Exploded view: each part slides away from the assembly's centre (or along its own explode direction).
    const middle = new THREE.Vector3();
    const centres = model.parts.map(p => { const b = p.bounds_mm || [0, 0, 0, 0, 0, 0]; return new THREE.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2); });
    centres.forEach(c => middle.add(c));
    middle.divideScalar(Math.max(1, centres.length));
    const dirs = model.parts.map((p, i) => {
      const d = p.explode ? new THREE.Vector3(...p.explode) : centres[i].clone().sub(middle);
      return d.lengthSq() > 1e-9 ? d.normalize() : new THREE.Vector3(0, 0, 1);
    });
    const reach = Math.max(size.x, size.y, size.z) * 0.2;
    const applyPlanPoses = plan ? createPlanPoseAdapter(THREE, zUp, model.parts.map((p, i) => ({ name: p.name, mesh: meshes[i] }))) : null;
    const planReach = plan ? Math.max(...plan.operations.flatMap(op => op.path_mm.map(v => Math.hypot(...v)))) : 0;
    let explode = 0;
    const setExplode = f => {
      if (!Number.isFinite(f) || f < 0 || f > 1) throw new Error('Invalid explode factor');
      explode = f;
      if (plan) applyPlanPoses(planState(plan, plan.operations.length * (1 - f)));
      else meshes.forEach((m, i) => m.position.copy(dirs[i]).multiplyScalar(f * reach));
      fit(); place();
    };

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(radius * 12, radius * 12), new THREE.ShadowMaterial({ opacity: 0.16 }));
    disposers.push(() => floor.geometry.dispose(), () => floor.material.dispose());
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);
    key.position.set(radius * 1.6, radius * 3.2, radius * 1.4);
    Object.assign(key.shadow.camera, { left: -radius * 1.6, right: radius * 1.6, top: radius * 1.6, bottom: -radius * 1.6, near: radius * 0.5, far: radius * 8 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = radius * 0.004;
    fill.position.set(-radius * 2.5, radius * 1.2, radius * 1.5);
    rim.position.set(-radius * 1.5, radius * 2, -radius * 2.5);

    const camera = new THREE.PerspectiveCamera(28, 1, radius * 0.05, radius * 20);
    const deg = Math.PI / 180;
    const num = (name, fallback) => {             // the attribute, else the model's own opening view, else the default
      const v = parseFloat(this.getAttribute(name)), own = Number(model.view?.[name]);
      return Number.isFinite(v) ? v : Number.isFinite(own) ? own : fallback;
    };
    const view = { az: num('azimuth', 35) * deg, el: num('elevation', 18) * deg };
    let distance = radius * 3;
    // The bounding sphere (grown by the explode) fits both ways; 0.94 of it, since a sphere is looser than the parts.
    const fit = () => {
      const vfov = camera.fov * deg / 2, hfov = Math.atan(Math.tan(vfov) * camera.aspect);
      distance = (radius + (plan ? planReach : explode * reach)) * 0.94 / Math.sin(Math.min(vfov, hfov));
    };
    const place = () => {
      camera.position.set(Math.sin(view.az) * Math.cos(view.el), Math.sin(view.el), Math.cos(view.az) * Math.cos(view.el))
        .multiplyScalar(distance).add(centre);
      camera.lookAt(centre);
    };

    // Controls: drag turns (inertia after release), slow turntable when idle, hover or tap names the part.
    const speed = num('turn', 10) * deg;
    let turning = !reduced() && speed !== 0;
    let paused = false, drag = null, spin = 0, lastInput = -1e9, hovered = null, anim = null, frame = 0, visible = true;
    disposers.push(() => { visible = false; if (frame) cancelAnimationFrame(frame); frame = 0; });
    const ui = document.createElement('div');
    ui.className = 'cad-model-ui';
    disposers.push(() => ui.remove());
    const label = document.createElement('p');
    label.className = 'cad-model-label';
    label.textContent = 'Drag to turn';
    const pause = BUTTON('Pause turning', false), apart = BUTTON('Explode', false);
    if (!turning) pause.hidden = true;
    apart.hidden = model.explode === false;
    ui.append(label, apart, pause);
    const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
    const pick = (x, y) => {
      const r = canvas.getBoundingClientRect();
      pointer.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(pointer, camera);
      return ray.intersectObjects(meshes, false)[0]?.object ?? null;
    };
    const highlight = mesh => {
      if (hovered === mesh) return;
      if (hovered) hovered.material.emissive.setHex(0x000000);
      hovered = mesh;
      if (mesh) mesh.material.emissive.setHex(0x3a2008);
      label.textContent = mesh ? partLabel(mesh.userData.part.name) : 'Drag to turn';
      label.toggleAttribute('data-part', Boolean(mesh));
      request();
    };
    // Touch (#650, #769): one finger turns the model both ways without scrolling the page; two fingers still zoom the page.
    // Taking vertical drags could trap scrolling, so the viewer takes them only while it is at most half as tall as the
    // space that scrolls past it: the visible viewport, or the shortest ancestor box that can scroll vertically (a
    // scrolling overflow-y and content taller than the box) when that is shorter. Height alone decides, since what lies
    // beside a viewer may be another viewer rather than page: a row of viewers then leaves at least half of that space's
    // height free for vertical swipes wherever it sits. A taller viewer leaves vertical swipes to the page (or the box)
    // and still turns under sideways drags. It is decided again, never per frame, when the viewer, the viewport or one of
    // those boxes changes size and when the viewer is connected again; not when an ancestor's overflow changes or its
    // content starts to overflow without a resize.
    let ports = [];                      // the ancestors that can scroll vertically, watched for size changes
    const scrollers = () => {
      const found = [];
      for (let el = this.assignedSlot ?? this.parentElement ?? this.getRootNode().host; el && el !== document.body && el !== document.documentElement;
        el = el.assignedSlot ?? el.parentElement ?? el.getRootNode().host)
        if (/^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) found.push(el);
      return found;
    };
    const portObserver = new ResizeObserver(() => arbitrate());
    disposers.push(() => portObserver.disconnect());
    const arbitrate = () => {
      if (disposed) return;
      const found = scrollers();
      if (found.length !== ports.length || found.some((el, i) => el !== ports[i])) {
        portObserver.disconnect();
        for (const el of found) portObserver.observe(el);
        ports = found;
      }
      const vv = window.visualViewport, h = Math.min(vv?.height ?? innerHeight, ...ports.map(el => el.clientHeight));
      canvas.style.touchAction = this.clientHeight <= h / 2 ? 'pinch-zoom' : 'pan-y pinch-zoom';
    };
    this.#arbitrate = arbitrate;
    for (const target of [window, window.visualViewport].filter(Boolean)) {
      listen(target, 'resize', arbitrate);
    }
    // Pointers down on the canvas. A second one is a pinch, which belongs to the page: it ends the turn without inertia
    // and is itself ignored, so the view stays as it is until every finger lifts.
    const down = new Set();
    listen(canvas, 'pointerdown', e => {
      if (e.isPrimary) down.clear();   // a new gesture: no pointer is down any more, even if a lift went unseen
      down.add(e.pointerId);
      if (down.size > 1) { if (drag) { drag = null; spin = 0; lastInput = performance.now(); } return; }
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, t: performance.now() };
      spin = 0; lastInput = performance.now();
      try { canvas.setPointerCapture?.(e.pointerId); } catch { /* a pointer the browser no longer tracks */ }
    });
    listen(canvas, 'pointermove', e => {
      if (drag && e.pointerId === drag.id) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y, dt = Math.max(1, performance.now() - drag.t);
        drag.moved += Math.abs(dx) + Math.abs(dy);
        view.az -= dx * 0.0085;
        view.el = Math.min(70 * deg, Math.max(-4 * deg, view.el + dy * 0.006));
        spin = -dx * 0.0085 / dt * 1000;
        Object.assign(drag, { x: e.clientX, y: e.clientY, t: performance.now() });
        lastInput = performance.now();
        request();
      } else if (e.pointerType === 'mouse') highlight(pick(e.clientX, e.clientY));
    });
    const release = e => {
      down.delete(e.pointerId);
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.moved < 6) highlight(pick(e.clientX, e.clientY));   // a tap or click names the part
      if (performance.now() - drag.t > 80) spin = 0;
      drag = null;
      lastInput = performance.now();
      request();
    };
    listen(canvas, 'pointerup', release);
    listen(canvas, 'pointercancel', e => { down.delete(e.pointerId); if (drag && e.pointerId === drag.id) { drag = null; spin = 0; } });
    listen(canvas, 'pointerleave', e => { if (e.pointerType === 'mouse' && !drag) highlight(null); });
    if (this.hasAttribute('keyboard')) {
      canvas.tabIndex = 0;
      canvas.setAttribute('role', 'application');                // so a screen reader passes the arrow keys on
      canvas.setAttribute('aria-label', `${this.getAttribute('label') || model.title}: a 3D model, turned by dragging or with the arrow keys`);
      listen(canvas, 'keydown', e => {
        const [az, el] = { ArrowLeft: [8, 0], ArrowRight: [-8, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] }[e.key] ?? [];
        if (az === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        view.az += az * deg;
        view.el = Math.min(70 * deg, Math.max(-4 * deg, view.el + el * deg));
        spin = 0; lastInput = performance.now();
        request();
      });
    }
    listen(pause, 'click', () => {
      paused = !paused;
      pause.textContent = paused ? 'Resume turning' : 'Pause turning';
      pause.setAttribute('aria-pressed', String(paused));
      lastInput = -1e9;
      request();
    });
    listen(apart, 'click', () => {
      const to = (anim?.to ?? (explode > 0.5 ? 1 : 0)) === 1 ? 0 : 1;
      apart.setAttribute('aria-pressed', String(to === 1));
      if (reduced()) { anim = null; setExplode(to); request(); return; }
      anim = { from: explode, to, t0: performance.now() };
      request();
    });

    const resize = () => {
      if (disposed) return;
      const w = this.clientWidth || 1, h = this.clientHeight || 1;
      renderer.setSize(w, h, false);
      arbitrate();
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      fit();
      place();
      request();
    };
    let last = performance.now();
    this.frames = 0;                      // frames drawn by the loop (the browser suite checks it stops off screen)
    const tick = now => {
      if (disposed) return;
      frame = 0;
      this.frames++;
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      let more = false;
      if (anim) {
        // Clamp both ends: the first frame's timestamp can precede the event's performance.now() by a fraction of a ms (#680).
        const k = Math.max(0, Math.min(1, (now - anim.t0) / 900)), ease = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
        setExplode(anim.from + (anim.to - anim.from) * ease);
        if (k >= 1) anim = null; else more = true;
      }
      if (!drag && Math.abs(spin) > 0.01) { view.az += spin * dt; spin *= Math.exp(-dt * 4); more = true; }
      if (turning && !paused && !drag && now - lastInput > 4000) { view.az += speed * dt; more = true; }
      place();
      try { renderer.render(scene, camera); } catch (error) { this.#fail(error); return; }
      if (more && visible) frame = requestAnimationFrame(tick);
    };
    function request() { if (!disposed && !frame && visible) { last = performance.now(); frame = requestAnimationFrame(tick); } }
    const sizeObserver = new ResizeObserver(resize); sizeObserver.observe(this);
    disposers.push(() => sizeObserver.disconnect());
    // Frames only while the element is on screen and the tab is showing: either one changing re-decides.
    let onScreen = true;
    const show = () => {
      if (disposed) return;
      visible = onScreen && document.visibilityState === 'visible';
      if (visible) request(); else if (frame) { cancelAnimationFrame(frame); frame = 0; }
    };
    const viewObserver = new IntersectionObserver(es => { onScreen = es.at(-1).isIntersecting; show(); }); viewObserver.observe(this);
    disposers.push(() => viewObserver.disconnect());
    listen(document, 'visibilitychange', show);
    const motionMedia = matchMedia('(prefers-reduced-motion: reduce)');
    const motionChange = () => { turning = !reduced() && speed !== 0; pause.hidden = !turning; request(); };
    if (motionMedia.addEventListener) listen(motionMedia, 'change', motionChange);

    this.append(canvas, ui);
    resize();
    renderer.render(scene, camera);
    const fadeFrame = requestAnimationFrame(() => { if (this.dataset.state === 'ready') this.classList.add('cad-model-live'); });
    disposers.push(() => cancelAnimationFrame(fadeFrame));   // the canvas fades in over the poster

    this.setExplode = f => { anim = null; setExplode(Math.max(0, Math.min(1, f))); apart.setAttribute('aria-pressed', String(f > 0.5)); request(); };
    this.view = (azimuth, elevation) => { view.az = azimuth * deg; view.el = elevation * deg; lastInput = performance.now(); request(); };
    this.setMeshes = next => {
      if (next.length !== meshes.length) throw new Error(`${next.length} meshes for ${meshes.length} parts`);
      highlight(null);
      next.forEach((data, i) => {
        meshes[i].geometry.dispose();
        meshes[i].geometry = shapeOf(data);
        meshes[i].visible = data.positions.length > 0;
      });
      request();
    };
    this.snapshot = (width, height, type = 'image/png', quality = 0.9) => {
      const old = [renderer.getPixelRatio(), this.clientWidth, this.clientHeight];
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      fit();
      place();
      renderer.render(scene, camera);
      const url = canvas.toDataURL(type, quality);
      renderer.setPixelRatio(old[0]);
      resize();
      return url;
    };
    this.captureAssemblyLandmarks = indicesByName => {
      zUp.updateWorldMatrix(true, true);
      return { cadToWorld: zUp.matrixWorld.toArray(), components: Object.fromEntries(model.parts.map((p, i) => {
        const indices = indicesByName[p.name];
        if (!Array.isArray(indices) || indices.length < 4) throw new Error('Need four mesh landmarks per instance');
        const attr = meshes[i].geometry.attributes.position;
        return [p.name, indices.map(index => {
          if (!Number.isInteger(index) || index < 0 || index >= attr.count) throw new Error('Invalid mesh landmark');
          return new THREE.Vector3().fromBufferAttribute(attr, index).applyMatrix4(meshes[i].matrixWorld).toArray();
        })];
      })) };
    };
    this.stats = { parts: meshes.length, triangles: model.triangles, bytes: model.bytes };
    if (this.#addedTabStop && this.getAttribute('tabindex') === '0') {
      if (this.getRootNode().activeElement === this) apart.focus({ preventScroll: true });
      this.removeAttribute('tabindex');
    }
    this.#addedTabStop = false;
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('cad-model')) customElements.define('cad-model', CadModel);
