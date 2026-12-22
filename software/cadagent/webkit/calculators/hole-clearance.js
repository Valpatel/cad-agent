/** <cad-hole-clearance>: a rib beside a screw hole, before and after the build order is fixed. In 3D (kit/model/model.js)
 * and in section, with the material that refills the hole highlighted and the row `cad-agent holes` gives the part.
 *
 *   <link rel="stylesheet" href="/kit/calculators/hole-clearance.css">        (in <head>: it keeps the space before the script runs)
 *   <script type="module" src="/kit/calculators/hole-clearance.js"></script>
 *   <cad-hole-clearance order="before" seat="countersink" screw="M4" offset="3" overlap="1.5">
 *     <img src="still.svg" alt="…" width="640" height="300"></cad-hole-clearance>
 *
 * Attributes (all optional): `order` (`before`: the rib is added after the hole is cut; `after`: the hole is cut last),
 * `seat` (`countersink` or `counterbore`), `screw` (M3, M4 or M5), `offset` (from the hole's axis to the rib's middle,
 * mm), `overlap` (how far the rib starts below the plate's top face, mm), `theme` (`light` or `dark`; by default the
 * page's color-scheme, else the reader's preference). Out-of-range values are clamped. The element's children are the
 * still shown before the script loads; the live figure replaces them at the same size. Without WebGL the section stays.
 *
 * hole-clearance-model.js computes the shape and the row, and is tested against the real check. `drawStill()` is pure,
 * so tools/site/figures/hole-clearance-still.mjs draws the still from the same code. Nothing moves on its own. Each
 * change fires `cad-hole-clearance-change` with `{ state, result }`.
 */
import '../model/model.js';
import { PLATE, RIB, SCREWS, CHECK } from './hole-clearance-data.js';
import { SEATS, ORDERS, geometry, checkHoles, meshes, point, decimal } from './hole-clearance-model.js';

export const CONTROLS = Object.freeze({
  offset: { label: 'Rib, from the hole\'s axis', min: 0, max: 8, step: 0.25 },
  overlap: { label: 'Rib overlap into the plate', min: 0.5, max: 2.5, step: 0.25 },
});
const CHOICES = { order: ORDERS, seat: SEATS, screw: SCREWS };
export const DEFAULTS = Object.freeze({ order: 'before', seat: 'countersink', screw: 'M4', offset: 3, overlap: 1.5 });
export const PALETTES = Object.freeze({
  light: Object.freeze({ ink: '#173d3c', muted: '#526863', sage: '#6f8a80', mist: '#dfe7da', back: '#fffdf5', rib: '#c9d8ca', rust: '#bd3a12' }),
  dark: Object.freeze({ ink: '#e6efe9', muted: '#a8bcb5', sage: '#86a499', mist: '#21393a', back: '#11201f', rib: '#355450', rust: '#ff9466' }),
});
const f = n => Number(n.toFixed(2));
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The state from attribute values (`get(name)` returns a string or null): unknown values fall back, numbers clamp. */
export function readState(get) {
  const s = { ...DEFAULTS };
  for (const [k, options] of Object.entries(CHOICES)) if (Object.hasOwn(options, get(k) ?? '')) s[k] = get(k);
  for (const [k, c] of Object.entries(CONTROLS)) {
    const v = parseFloat(get(k));
    if (Number.isFinite(v)) s[k] = Math.min(c.max, Math.max(c.min, Math.round(v / c.step) * c.step));
  }
  return s;
}

/** What the check finds inside, in all. Its probe is smaller than the hole, so this is less than what is there. */
export const inside = r => `${r.inside.toFixed(2)} mm³`;
/** A finding as the report's details print it. */
export const finding = x => `${x.label} from ${point(x.from_mm)} to ${point(x.to_mm)}: ${decimal(x.intrusion_mm3)} mm3 of material inside, centred at ${point(x.intrusion_centre_mm)}${x.hint ? ` (${x.hint})` : ''}`;
const mm3 = v => (v < 0.005 ? 'under 0.01 mm³' : `${v.toFixed(2)} mm³`);
const LIMIT = 'It does not check room for the head or the tool above the plate.';
/** Everything the demo says about a result in its own words, next to the check's row. The verdict and the row are the
 * check's; these say what it did not count or let through, so that neither reads as an empty hole. `kind` is `missed`
 * (an opening the check does not count holds material), `fail`, `sliver` (material, too little to fail) or `clear`. Only a miss
 * leaves one opening counted, and its words give no count, so "openings" is always right. */
export function words(r) {
  const counted = `${r.holes + r.cones} openings`, all = r.openings.reduce((sum, o) => sum + o.volume, 0);
  const lost = r.openings.find(o => !o.counted), found = r.openings.filter(o => o.found);
  if (lost) return { kind: 'missed', verdict: `${lost.name} not counted`,
    inside: r.pass ? 'Not measured' : inside(r), where: r.pass ? `${mm3(lost.volume)} is inside` : `of ${mm3(all)} inside`,
    fact: `A known miss: the rib leaves the ${lost.name} under ${CHECK.minArc}° of wall, so the check does not count it as a hole and does not measure the ${mm3(lost.volume)} of the rib in it.`,
    limit: '', still: `${r.pass ? 'PASS' : 'FAIL'}: ${lost.name} not counted` };
  if (!r.pass) return { kind: 'fail', verdict: `${found.length} of ${counted}`, inside: inside(r), where: found.length > 1 ? `in the ${found[1].name} and hole` : `in the ${found[0].name}`,
    fact: `The hole holds ${mm3(all)} of the rib. The check measures from ${CHECK.tolerance} mm inside its wall, so it finds less.`, limit: LIMIT, still: `FAIL: ${inside(r)} found` };
  if (all > 0) return { kind: 'sliver', verdict: 'a sliver is let through', inside: `≤ ${CHECK.minVolume} mm³`, where: `of ${mm3(all)} inside`,
    fact: `The hole is not empty: it holds ${mm3(all)} of the rib. The check measures from ${CHECK.tolerance} mm inside its wall, finds ${CHECK.minVolume} mm³ or less there and passes it.`,
    limit: '', still: 'PASS: only a sliver inside' };
  return { kind: 'clear', verdict: `${counted} clear`, inside: inside(r), where: 'nothing is inside', fact: 'Nothing is inside the hole.',
    limit: `The check measures material inside the hole's own wall. ${LIMIT}`, still: 'PASS: hole clear' };
}
/** The third tile: how far the rib's near side is from the edge of the head's space, along the plate's face. */
export function gapWords(s) {
  const g = geometry(s), gap = g.lo - g.R;
  return { gap: `${Math.abs(gap).toFixed(2)} mm`, note: gap >= 0 ? 'clear of its edge' : s.order === 'after' ? 'over its edge, cut away' : 'over its edge' };
}
const outcome = (s, r) => `${ORDERS[s.order]}. Holes clear: ${r.pass ? 'pass' : 'fail'}, ${r.message}${r.pass ? '' : `, ${inside(r)} found`}. ${words(r).fact}`;
export const summary = (s, r) => `Rib beside a screw hole: an ${s.screw} hole with a ${s.seat} in a plate, and a ${RIB.width} mm rib centred ${s.offset} mm from its axis, overlapping the plate by ${s.overlap} mm. ${outcome(s, r)}`;

// ----------------------------------------------------------------------------- the section
export const VIEW = Object.freeze({ width: 320, height: 300 });
/** The part cut through the hole's axis, across the rib, in a 320 x 300 box: SVG markup without the <svg>. */
export function drawSection(s, P = PALETTES.light, { size = 13, id = 'hc' } = {}) {
  const g = geometry(s), T = PLATE.thickness, W = PLATE.size / 2, H = RIB.height, before = s.order === 'before';
  const k = 296 / PLATE.size, X = x => f(160 + x * k), Z = z => f(236 - z * k);
  const path = pts => `M${pts.map(([x, z]) => `${X(x)} ${Z(z)}`).join('L')}Z`;
  const [low, seat] = g.openings;
  const side = sign => path([[sign * W, 0], [sign * W, T], [sign * seat.r1, T], [sign * seat.r0, seat.z0], [sign * low.r1, low.z1], [sign * low.r0, 0]]);
  const box = (a, b, z0, z1) => (b > a ? path([[a, z0], [b, z0], [b, z1], [a, z1]]) : '');
  // in the section, a rib cut last is gone out to the cutter's radius; what is left behind the section shows pale
  const cut = before ? box(g.lo, g.hi, T, T + H) : box(Math.max(g.lo, g.R), g.hi, T, T + H);
  let refill = '';
  if (before) {
    const zs = [g.base, ...g.openings.flatMap(o => [o.z0, o.z1]).filter(z => z > g.base)], rows = [];
    for (const o of g.openings) for (let i = 0; i <= 40; i++) {
      const z = o.z0 + (o.z1 - o.z0) * i / 40, r = o.r0 + (o.r1 - o.r0) * i / 40;
      if (z >= Math.min(...zs) - 1e-9) rows.push([Math.max(g.lo, -r), Math.min(g.hi, r), z]);
    }
    const wide = rows.filter(([a, b]) => b > a);
    if (wide.length > 1) refill = path([...wide.map(([a, , z]) => [a, z]), ...wide.reverse().map(([, b, z]) => [b, z])]);
  }
  const h = g.head, screw = Number(s.screw.slice(1)) / 2, sunk = T - (g.R - h.head / 2), under = sunk - (h.head / 2 - screw);
  const ghost = s.seat === 'countersink'
    ? [[-h.head / 2, sunk], [h.head / 2, sunk], [screw, under], [screw, -1.4], [-screw, -1.4], [-screw, under]]
    : [[-h.head / 2, T - 0.3], [h.head / 2, T - 0.3], [h.head / 2, g.floor], [screw, g.floor], [screw, -1.4], [-screw, -1.4], [-screw, g.floor], [-h.head / 2, g.floor]];
  const dim = 236 + 1.4 * k + 8, right = s.offset * k < 60, text = `font-size="${size}" fill="${P.muted}"`;
  return `<defs><pattern id="${id}-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="${P.mist}"/>` +
    `<path d="M0 0V7" stroke="${P.sage}" stroke-width="1.2"/></pattern></defs>` +
    (before ? '' : `<path d="${box(g.lo, Math.min(g.hi, g.R), T, T + H)}" fill="${P.rib}" opacity=".45"/>`) +
    `<path data-part="plate" d="${side(-1)}${side(1)}" fill="url(#${id}-hatch)" stroke="${P.ink}" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path data-part="rib" d="${cut}" fill="url(#${id}-hatch)" stroke="${P.ink}" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path data-part="inside" d="${refill}" fill="${P.rust}" stroke="${P.rust}" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path data-part="head" d="${path(ghost)}" fill="none" stroke="${P.ink}" stroke-width="1.4" stroke-dasharray="5 3"/>` +
    `<path d="M160 ${Z(T + H) - 6}V${f(dim + 6)}" stroke="${P.ink}" stroke-dasharray="10 3 2 3"/>` +
    `<path data-part="offset" d="M160 ${f(dim)}H${X(s.offset)}M${X(s.offset)} ${f(dim - 6)}v12" stroke="${P.sage}" stroke-width="1.6"/>` +
    `<text data-part="label-offset" x="${right ? X(s.offset) + 8 : 152}" y="${f(dim + size * 0.35)}" text-anchor="${right ? 'start' : 'end'}" ${text}>rib: ${s.offset} mm</text>`;
}

/** The still: the state before and after, side by side, each with the check's result, as a standalone SVG. */
export function drawStill(s, P = PALETTES.light) {
  const states = ['before', 'after'].map(order => ({ ...s, order })), rows = states.map(checkHoles);
  const label = `${summary(states[0], rows[0])} ${outcome(states[1], rows[1])}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 300" width="640" height="300" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title>` +
    `<rect width="640" height="300" fill="${P.back}"/><g font-family="Inter,system-ui,-apple-system,Segoe UI,sans-serif">` +
    states.map((state, i) => `<g transform="translate(${320 * i} 0)">${drawSection(state, P, { size: 17, id: `hc-still-${state.order}` })}` +
      `<text x="12" y="24" font-size="18" font-weight="700" fill="${P.ink}">${esc(ORDERS[state.order])}</text>` +
      `<text x="12" y="48" font-size="17" font-weight="700" fill="${rows[i].pass ? P.ink : P.rust}">${esc(words(rows[i]).still)}</text></g>`).join('') +
    `<path d="M320 12V288" stroke="${P.sage}"/></g></svg>`;
}

// ----------------------------------------------------------------------------- the element (browsers only)
const Base = globalThis.HTMLElement ?? class {};
let instances = 0;
const W = PLATE.size / 2, TOP = PLATE.thickness + RIB.height;
const PARTS = [{ name: 'plate', color: '#5f8278' }, { name: 'rib', color: '#c9b98a', opacity: 0.3 }, { name: 'material inside the hole', color: '#d82c00' }]
  .map(p => ({ ...p, bounds_mm: [-W, -W, 0, W, W, TOP] }));

export class CadHoleClearance extends Base {
  static get observedAttributes() { return [...Object.keys(CHOICES), ...Object.keys(CONTROLS), 'theme']; }

  connectedCallback() {
    this.dark ??= matchMedia('(prefers-color-scheme: dark)');
    if (!this.built) {
      this.built = true;
      this.uid = `hc${++instances}`;
      this.state = readState(n => this.getAttribute(n));
      this.build();
      this.update();
    } else this.showWhenReady();
    this.onScheme ??= () => this.applyTheme();
    this.dark.addEventListener?.('change', this.onScheme);
  }

  disconnectedCallback() {
    this.dark?.removeEventListener?.('change', this.onScheme);
    clearTimeout(this.announce);
  }

  attributeChangedCallback(name) {
    if (!this.built) return;
    if (name === 'theme') { this.applyTheme(); return; }
    this.state = readState(n => this.getAttribute(n));
    this.syncControls();
    this.update();
  }

  /** light or dark: the theme attribute, else the page's color-scheme, else the reader's preference. */
  theme() {
    const asked = this.getAttribute('theme');
    if (asked === 'light' || asked === 'dark') return asked;
    const scheme = getComputedStyle(this).colorScheme || '';
    if (/\blight\b/.test(scheme) !== /\bdark\b/.test(scheme)) return /\bdark\b/.test(scheme) ? 'dark' : 'light';
    return this.dark.matches ? 'dark' : 'light';
  }

  applyTheme() {
    const theme = this.theme();
    if (theme === this.dataset.theme) return;
    this.dataset.theme = theme;
    if (this.section) this.paint();
  }

  build() {
    const id = n => `${this.uid}-${n}`;
    const slider = (k, c) => `<div class="hc-field"><label for="${id(k)}">${esc(c.label)} <span class="hc-value" data-out="${k}" aria-hidden="true"></span></label>` +
      `<input id="${id(k)}" type="range" name="${k}" min="${c.min}" max="${c.max}" step="${c.step}"></div>`;
    const radios = (name, legend, options) => `<fieldset class="hc-${name}"><legend>${legend}</legend>${options.map(([v, t]) =>
      `<label><input type="radio" name="${id(name)}" value="${v}" data-name="${name}"> ${esc(t)}</label>`).join('')}</fieldset>`;
    this.innerHTML = `<div class="hc-figure"><div class="hc-section"></div></div><div class="hc-panel">
${radios('order', 'Build order', [['before', `Before: ${ORDERS.before.toLowerCase()}`], ['after', `After: ${ORDERS.after.toLowerCase()}`]])}
<div class="hc-readout">
<p class="hc-tile" data-out="verdict-tile"><span class="hc-k">Holes clear</span><b data-out="verdict"></b><span data-out="verdict-note"></span></p>
<p class="hc-tile"><span class="hc-k">Check finds</span><b data-out="inside"></b><span data-out="inside-note"></span></p>
<p class="hc-tile"><span class="hc-k">Rib to head space</span><b data-out="gap"></b><span data-out="gap-note"></span></p></div>
<p class="hc-note" data-out="note"></p>
<div class="hc-controls">${slider('offset', CONTROLS.offset)}${slider('overlap', CONTROLS.overlap)}
${radios('seat', 'Head', Object.entries(SEATS))}${radios('screw', 'Screw', Object.keys(SCREWS).map(k => [k, k]))}</div>
<div class="hc-row"><p data-out="message"></p><p data-out="findings"></p></div>
<p class="hc-status" role="status" aria-live="polite"></p></div>`;
    this.section = this.querySelector('.hc-section');
    this.out = Object.fromEntries([...this.querySelectorAll('[data-out]')].map(n => [n.dataset.out, n]));
    this.status = this.querySelector('.hc-status');
    this.addEventListener('input', e => this.onInput(e));
    this.dataset.theme = this.theme();
    this.syncControls();
    // The shared 3D viewer lies over the section until its first frame; where it cannot run, the section stays.
    this.viewer = Object.assign(document.createElement('cad-model'), { model: { title: 'Plate with a rib beside a screw hole', view: { azimuth: 28, elevation: 36 },
      explode: false, parts: PARTS, meshes: Object.values(meshes(this.state)) } });
    this.viewer.setAttribute('turn', '0');
    this.viewer.setAttribute('keyboard', '');
    this.viewer.setAttribute('label', 'Plate and rib, with any material inside the hole in orange');
    this.section.after(this.viewer);
    this.showWhenReady();
  }

  /** The viewer starts from the meshes it was built with, also when the page puts the element back: give it today's. */
  showWhenReady() {
    this.viewer.ready.then(() => {
      const live = this.viewer.dataset.state === 'ready';
      this.dataset.view = live ? '3d' : 'section';
      if (live) this.viewer.setMeshes(Object.values(meshes(this.state)));
    });
  }

  syncControls() {
    for (const k of Object.keys(CONTROLS)) this.querySelector(`input[name="${k}"]`).value = this.state[k];
    for (const r of this.querySelectorAll('input[type="radio"]')) r.checked = this.state[r.dataset.name] === r.value;
  }

  onInput({ target: t }) {
    if (t.name in CONTROLS) this.state[t.name] = Number(t.value);
    else if (t.dataset.name in CHOICES && t.checked) this.state[t.dataset.name] = t.value;
    else return;
    this.update({ announce: true });
  }

  paint() {
    this.section.innerHTML = `<svg viewBox="0 0 ${VIEW.width} ${VIEW.height}" role="img" aria-label="${esc(this.said)}">` +
      `${drawSection(this.state, PALETTES[this.dataset.theme], { id: this.uid })}</svg>`;
  }

  // Only what the user does is announced, once the slider stops moving; the section's label carries the same summary.
  update({ announce = false } = {}) {
    const s = this.state, r = this.result = checkHoles(s), edge = gapWords(s), say = words(r), set = (k, text) => { this.out[k].textContent = text; };
    for (const k of Object.keys(CONTROLS)) {
      set(k, `${s[k]} mm`);
      this.querySelector(`input[name="${k}"]`).setAttribute('aria-valuetext', `${s[k]} ${s[k] === 1 ? 'millimetre' : 'millimetres'}`);
    }
    set('verdict', r.pass ? 'PASS' : 'FAIL');
    set('verdict-note', say.verdict);
    this.out['verdict-tile'].dataset.verdict = r.pass ? 'pass' : 'fail';
    this.dataset.result = say.kind;
    set('inside', say.inside);
    set('inside-note', say.where);
    set('gap', edge.gap);
    set('gap-note', edge.note);
    set('message', `Holes clear: ${r.message}`);
    set('findings', r.findings.map(finding).join('\n'));
    set('note', `${say.fact} ${say.limit}`.trim());
    this.said = summary(s, r);
    this.paint();
    this.viewer?.setMeshes?.(Object.values(meshes(s)));
    if (announce) {
      clearTimeout(this.announce);
      this.announce = setTimeout(() => { this.status.textContent = this.said; }, 700);
    }
    this.dispatchEvent(new CustomEvent('cad-hole-clearance-change', { bubbles: true, detail: { state: { ...s }, result: structuredClone(r) } }));
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('cad-hole-clearance')) customElements.define('cad-hole-clearance', CadHoleClearance);
