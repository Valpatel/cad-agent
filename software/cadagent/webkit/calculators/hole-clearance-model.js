/** The part <cad-hole-clearance> shows, without a browser: a plate with one screw hole and a rib beside it, as meshes for
 * the 3D viewer and as the row `cad-agent holes` gives it.
 *
 * `checkHoles()` is a port of cadagent.mechanical.holes for this one family of parts, not of the whole check: the real
 * check reads any part's faces, this one knows where the hole and the rib are. It follows the same steps: each opening
 * needs 200 degrees of wall to count, is probed 0.05 mm inside its surface, and fails with more than 0.05 mm3 inside.
 * Where the rib leaves a gap in the wall from end to end, the finding carries the check's hint.
 * tests/fixtures/hole-clearance.json holds the real check's rows and the real solids' volumes for sampled parts
 * (tools/figures/hole_clearance.py), and tests/webkit/webkit-hole-clearance.test.mjs holds this file to them.
 *
 * Lengths in mm. The hole's axis is x = y = 0 and the plate's faces are z = 0 and z = PLATE.thickness; the rib runs
 * along y, from one edge of the plate to the other.
 */
import { PLATE, RIB, SCREWS, CHECK } from './hole-clearance-data.js';

const TOP = PLATE.thickness, HALF = PLATE.size / 2;
export const SEATS = Object.freeze({ countersink: 'Countersink', counterbore: 'Counterbore' });
export const ORDERS = Object.freeze({ before: 'Rib added after the hole', after: 'Hole cut last' });

/** The state's dimensions: the rib's sides `lo` and `hi`, its underside, and the two openings with their radii at each end. */
export function geometry({ screw, seat, offset, overlap }) {
  const s = SCREWS[screw], head = s[seat], floor = TOP - head.depth, r = s.hole / 2, R = head.diameter / 2;
  return { lo: offset - RIB.width / 2, hi: offset + RIB.width / 2, base: TOP - overlap, floor, r, R, head,
    openings: [{ z0: 0, z1: floor, r0: r, r1: r }, { z0: floor, z1: TOP, r0: seat === 'countersink' ? r : R, r1: R }] };
}

// ----------------------------------------------------------------------------- the check
const clampAcos = c => Math.acos(Math.min(1, Math.max(-1, c)));
/** How far round a circle of radius R the wall reaches (360 less its largest gap), in degrees, where the wall is the
 * part of the circle inside the strip lo < x < hi (`inside`), or the rest of it. */
export function wallSpan(lo, hi, R, inside) {
  if (lo >= R) return inside ? 0 : 360;
  const near = clampAcos(hi / R), far = clampAcos(lo / R);                     // the strip crosses the circle at +-near..far
  const gap = inside ? Math.max(2 * near, 2 * Math.PI - 2 * far) : near > 0 ? far - near : 2 * far;
  return 360 - gap * 180 / Math.PI;
}
/** Area of the strip a < x < b inside a circle of radius r, and its first moment about the axis. */
function chord(lo, hi, r) {
  const a = Math.max(lo, -r), b = Math.min(hi, r);
  if (!(b > a)) return [0, 0];
  const F = x => x * Math.sqrt(Math.max(0, r * r - x * x)) + r * r * Math.asin(Math.min(1, Math.max(-1, x / r)));
  const M = x => -2 / 3 * Math.max(0, r * r - x * x) ** 1.5;
  return [F(b) - F(a), M(b) - M(a)];
}
/** The rib's volume inside an opening shrunk by `tol` (as the check shrinks its probe; 0: all of it), and its centre. */
function probe(g, o, tol) {
  const slope = (o.r1 - o.r0) / (o.z1 - o.z0), inset = tol * Math.hypot(1, slope);
  const from = Math.max(o.z0 + tol, g.base), to = o.z1 - tol;
  if (!(to > from)) return { volume: 0, centre: null };
  const radius = z => o.r0 + slope * (z - o.z0) - inset;
  // Simpson's rule between the heights where the rib's sides meet the wall: the area is smooth in between
  const kinks = slope ? [g.lo, g.hi].map(x => o.z0 + (Math.abs(x) + inset - o.r0) / slope).filter(z => z > from && z < to) : [];
  const cuts = [from, ...kinks.sort((p, q) => p - q), to];
  let volume = 0, mx = 0, mz = 0;
  for (let i = 1; i < cuts.length; i++) {
    const n = 200, h = (cuts[i] - cuts[i - 1]) / n;
    for (let k = 0; k <= n; k++) {
      const z = cuts[i - 1] + k * h, w = (k === 0 || k === n ? 1 : k % 2 ? 4 : 2) * h / 3, [area, moment] = chord(g.lo, g.hi, radius(z));
      volume += w * area; mx += w * moment; mz += w * area * z;
    }
  }
  return volume > 0 ? { volume, centre: [mx / volume, 0, mz / volume] } : { volume: 0, centre: null };
}

const round = (x, n = 3) => Number(x.toFixed(n)) + 0;                         // + 0: never "-0"
export const decimal = x => (Number.isInteger(x) ? x.toFixed(1) : String(x));         // as Python prints a float
export const point = p => `[${p.map(decimal).join(', ')}]`;
const some = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The row `cad-agent holes` gives the state's part: pass, the report's message, the openings counted, the findings.
 *
 * `openings` is the demo's own account of the clearance hole and the head space, which the check does not give:
 * `volume` is all the material inside (the check's probe is smaller, so it finds less), `counted` is false where the
 * check does not take the opening for a hole and so never measures it, `found` is what the check reports there. */
export function checkHoles(state) {
  const g = geometry(state), findings = [], openings = [];
  const cone = state.seat === 'countersink', before = state.order === 'before';
  let holes = 0, cones = 0;
  for (const [i, o] of g.openings.entries()) {
    const conical = cone && i === 1, opening = { name: i ? state.seat : 'clearance hole', counted: true, found: 0, volume: before ? probe(g, o, 0).volume : 0 };
    openings.push(opening);
    // Under the rib the wall is whole. A rib that reaches the opening's floor leaves only what lies beside it, which
    // reaches furthest round at one of the two ends.
    const arc = before && g.base <= o.z0 ? Math.max(...[o.r0, o.r1].map(r => wallSpan(g.lo, g.hi, r, false))) : 360;
    if (arc < CHECK.minArc) { opening.counted = false; continue; }
    if (conical) cones++; else holes++;
    if (!before) continue;                                                      // cut last: nothing is left inside
    const { volume, centre } = probe(g, o, CHECK.tolerance);
    if (volume <= CHECK.minVolume) continue;
    opening.found = round(volume);
    const size = decimal(round(2 * o.r1));
    findings.push({ label: conical ? `countersink D${size} (90.0°)` : `D${size} hole`, from_mm: [0, 0, round(o.z0)], to_mm: [0, 0, round(o.z1)],
      intrusion_mm3: opening.found, intrusion_centre_mm: centre.map(v => round(v)), hint: arc < 359 ? CHECK.gapHint : '' });
  }
  // cut last, the cutter leaves its own wall in the rib: above a counterbore that is the same bore going up, above a
  // countersink a new one, counted when the rib wraps far enough round it
  if (!before && cone && wallSpan(g.lo, g.hi, g.R, true) >= CHECK.minArc) holes++;
  findings.sort((a, b) => b.intrusion_mm3 - a.intrusion_mm3);
  const count = cones ? `${some(holes + cones, 'opening', 'openings')} (${some(holes, 'hole', 'holes')}, ${some(cones, 'cone', 'cones')}: countersinks, chamfers, drill points)`
    : `${holes} hole(s)`;
  return { pass: !findings.length, holes, cones, findings, openings, inside: findings.reduce((sum, f) => sum + f.intrusion_mm3, 0),
    message: findings.length ? `${findings.length} of ${count} have material inside` : `${count} clear` };
}

// ----------------------------------------------------------------------------- the solids
const STEPS = 48;
/** x positions across [a, b], closer together at the ends, where a circle's edge is steep. */
const across = (a, b) => Array.from({ length: STEPS + 1 }, (_, i) => a + (b - a) * (1 - Math.cos(Math.PI * i / STEPS)) / 2);
const half = (x, r) => Math.sqrt(Math.max(0, r * r - x * x));

/** Close the shape that runs through `sections`, each { z, x: [], y0: [], y1: [] } with the same number of columns. */
function loft(sections, out) {
  const n = sections[0].x.length, first = out.positions.length / 3, ring = 2 * n;
  for (const s of sections) {
    for (let i = 0; i < n; i++) out.positions.push(s.x[i], s.y0[i], s.z);
    for (let i = n - 1; i >= 0; i--) out.positions.push(s.x[i], s.y1[i], s.z);
  }
  const quad = (a, b, c, d) => out.index.push(first + a, first + b, first + c, first + a, first + c, first + d);
  for (let k = 0; k + 1 < sections.length; k++) for (let i = 0; i < ring; i++) {
    const j = (i + 1) % ring;
    quad(k * ring + i, k * ring + j, (k + 1) * ring + j, (k + 1) * ring + i);
  }
  const end = (sections.length - 1) * ring;
  for (let i = 0; i + 1 < n; i++) {
    quad(i, ring - 1 - i, ring - 2 - i, i + 1);                                 // the bottom, facing down
    quad(end + i, end + i + 1, end + ring - 2 - i, end + ring - 1 - i);         // the top, facing up
  }
}
/** The two sides (y > 0 and y < 0) of a slab with a round hole: `cut` gives the hole's radius at each height. */
function slab(cut, lo, hi, out) {
  const sections = side => cut.map(({ z, r }) => {
    const a = Math.min(Math.max(lo, -r), hi), b = Math.max(Math.min(hi, r), lo), x = [lo, ...across(a, Math.max(a, b)), hi];
    const edge = x.map(v => half(v, r)), far = x.map(() => HALF);
    return side > 0 ? { z, x, y0: edge, y1: far } : { z, x, y0: far.map(v => -v), y1: edge.map(v => -v) };
  });
  loft(sections(1), out);
  loft(sections(-1), out);
}
const mesh = build => { const out = { positions: [], index: [] }; build(out); return { positions: new Float32Array(out.positions), index: new Uint32Array(out.index) }; };

/** The part as three meshes that together are its solid: the plate with its hole, the rib above the plate, and (when
 * the rib came last) the rib's material inside the hole. An empty mesh has no positions. */
export function meshes(state) {
  const g = geometry(state), before = state.order === 'before';
  return {
    plate: mesh(out => slab(g.openings.flatMap(o => [{ z: o.z0, r: o.r0 }, { z: o.z1, r: o.r1 }]), -HALF, HALF, out)),
    rib: mesh(out => slab([TOP, TOP + RIB.height].map(z => ({ z, r: before ? 0 : g.R })), g.lo, g.hi, out)),
    inside: mesh(out => {
      if (!before) return;
      for (const o of g.openings) {
        const slope = (o.r1 - o.r0) / (o.z1 - o.z0), clear = Math.max(g.lo, 0);    // nothing where the hole is narrower than this
        const from = Math.max(o.z0, g.base, slope ? o.z0 + (clear - o.r0) / slope : o.r0 > clear ? 0 : Infinity);
        if (!(o.z1 - from > 1e-9)) continue;
        const count = slope ? 24 : 1;
        loft(Array.from({ length: count + 1 }, (_, k) => {
          const z = from + (o.z1 - from) * k / count, r = o.r0 + slope * (z - o.z0), x = across(Math.max(g.lo, -r), Math.max(g.lo, Math.min(g.hi, r)));
          return { z, x, y0: x.map(v => -half(v, r)), y1: x.map(v => half(v, r)) };
        }), out);
      }
    }),
  };
}
