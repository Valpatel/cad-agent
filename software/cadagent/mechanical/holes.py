"""Hole-clearance check: every hole in a part is empty of material.

A rib, boss or skirt added to a part *after* its fastener holes were cut refills part of the hole: the part is still a
valid watertight solid, every fit and strength check passes, and the screw head will not seat. This check finds that
from the B-rep alone, with no declaration from the project.

Method:

* A **bore** is a set of concave cylindrical faces (the part's material outside the cylinder, the face normal pointing
  at the axis) on one axis line with one radius. Faces a feature split apart (a rib across a counterbore leaves the
  bore's wall in pieces) group back together.
* A **countersink** (or any other concave cone: a chamfered hole mouth, a drill-point tip) is a set of concave
  conical faces on one axis line with one apex and one half-angle, grouped the same way. A rib or boss added after
  the countersink was cut fills part of the cone, and a flat-head screw will not seat even though the hole below it
  is clear.
* Each bore is probed with a cylinder ``tol_mm`` smaller in radius, spanning the bore's full axial extent (from the
  lowest to the highest point of any of its faces, less ``tol_mm`` at each end). The volume the probe shares with the
  part is material inside the hole. A countersink is probed with a truncated cone ``tol_mm`` inside its surface.
* A bore with more than ``min_volume_mm3`` inside fails; the finding gives its axis, diameter, axial range, the
  intrusion volume and the intrusion's centre, so it can be found in a viewer.

What counts as a hole: wall faces that reach at least ``min_arc_deg`` (200 degrees) around the circle (360 less the
largest gap between them, so a rib right across a hole, which splits its wall into two opposite arcs, still leaves a
hole), with a diameter up to ``max_diameter_mm`` (30 mm: fastener holes, counterbores, insert bores, pins, small bearing
seats). A wider seat adjoining a counted cylindrical bore on its axis can have less wall left.
A concave fillet (90 degrees) or a rounded slot end (180 degrees) is not a hole, and nor is a boss (convex
cylinder). Faces on one axis line are one bore where their axial ranges overlap or are less than the larger of 5 mm and
the diameter apart, so a rib across a counterbore is inside the bore, while coaxial holes in opposite walls of a box
stay separate. Two same-size bores with a smaller hole through the solid between them are a stepped bore: a **ledge**,
reported for a person to confirm (``ledges`` in the result), not failed.

Limits, stated in every result (``LIMITS``):

* cylindrical and conical (countersink) holes only (not polygonal or helical-thread geometry);
* material inside the hole's own wall is measured, not tool or screw-head clearance beyond it;
* a hole capped at one end by a later feature reads as a blind hole, and a rib that blocks a counterbore completely
  while a smaller hole is cut through it reads as a ledge: geometry alone cannot tell them from designed ones, so
  review the ``ledges`` list and the blind holes in a section view;
* on a standalone opening, a block from one side that covers half the hole or more over its full depth leaves 180 degrees of wall or less, so
  the rest reads as a slot end, not a hole;
* concentric openings under ``max_diameter_mm`` that are not holes (a small fan guard's rings, a recess around a post)
  fail: list them in ``exceptions`` with the reason or lower ``max_diameter_mm`` for the part's project.
"""

from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from cadagent._deps import require

VERSION = 4
TOL_MM = 0.05
MIN_VOLUME_MM3 = 0.05
HINT_GAP = ("the wall has a gap along the hole's full depth: a D-flat, double flat or key cut on purpose? If so, list it in "
            "cad.holes.exceptions with the reason")
MIN_ARC_DEG = 200.0
MAX_DIAMETER_MM = 30.0
LIMITS = ("cylindrical and conical (countersink) holes only (not polygonal or helical-thread geometry)",
          "material inside each hole's own wall is measured, not tool or screw-head clearance beyond it",
          "a hole capped at one end reads as blind, and a counterbore blocked right across with a smaller hole cut "
          "through reads as a ledge: check the ledges and blind holes by eye",
          "on a standalone opening, a block from one side that covers half the hole or more over its full depth leaves too little wall to "
          "count as a hole (it reads as a slot end): check blocked holes in a section view",
          "concentric openings up to max_diameter_mm that are not holes (small fan-guard rings) need an exception",
          "the model, not the print: no shrink, elephant foot or support material")


@dataclass
class Bore:
    """One hole: an axis line, a radius and the concave cylindrical faces that make its wall."""
    origin: Tuple[float, float, float]      # a point on the axis (the foot of the perpendicular from the world origin)
    axis: Tuple[float, float, float]        # unit vector, sign fixed (first non-zero component positive)
    radius: float
    t0: float = math.inf                    # axial extent along ``axis`` from ``origin``
    t1: float = -math.inf
    faces: int = 0
    arc_deg: float = 0.0                    # angular coverage of the wall faces, joined (360 for a full hole)
    span_deg: float = 0.0                   # how far round the circle the wall reaches: 360 less the largest gap
    pieces: List[Tuple[float, float, float, float]] = field(default_factory=list, repr=False)  # (t0, t1, a0, a1) per face
    # conical bores (countersinks, chamfered mouths, drill tips): the apex's position along the axis and the half-angle.
    # ``radius`` is then the largest radius reached over [t0, t1]. ``half_angle`` 0 means a cylinder.
    apex_t: float = 0.0
    half_angle: float = 0.0

    @property
    def conical(self) -> bool:
        return self.half_angle > 0.0

    def radius_at(self, t: float) -> float:
        return abs(t - self.apex_t) * math.tan(self.half_angle) if self.conical else self.radius

    def to_dict(self) -> Dict[str, Any]:
        lo = [o + self.t0 * a for o, a in zip(self.origin, self.axis)]
        hi = [o + self.t1 * a for o, a in zip(self.origin, self.axis)]
        d = {"diameter_mm": round(2 * self.radius, 3), "axis": [round(a, 6) for a in self.axis],
             "from_mm": [round(v, 3) for v in lo], "to_mm": [round(v, 3) for v in hi],
             "depth_mm": round(self.t1 - self.t0, 3), "faces": self.faces, "arc_deg": round(self.arc_deg, 1),
             "span_deg": round(self.span_deg, 1)}
        if self.conical:
            d.update(kind=self.kind, included_angle_deg=round(2 * math.degrees(self.half_angle), 2),
                     diameters_mm=[round(2 * self.radius_at(self.t0), 3), round(2 * self.radius_at(self.t1), 3)])
        d["label"] = self.label
        return d

    @property
    def kind(self) -> str:
        """'hole' for a cylinder; for a cone: 'drill point' when it closes to its apex, 'countersink' for a truncated
        cone of 55-130 degrees included angle (countersinks are 60/82/90/100/120), 'tapered hole' otherwise (draft)."""
        if not self.conical:
            return "hole"
        if min(self.radius_at(self.t0), self.radius_at(self.t1)) < 0.05:
            return "drill point"
        return "countersink" if 55.0 <= 2 * math.degrees(self.half_angle) <= 130.0 else "tapered hole"

    @property
    def label(self) -> str:
        if not self.conical:
            return f"D{round(2 * self.radius, 3)} hole"
        return f"{self.kind} D{round(2 * self.radius, 3)} ({round(2 * math.degrees(self.half_angle), 1)}°)"


def _canonical(axis) -> Tuple[float, float, float]:
    v = [axis.X(), axis.Y(), axis.Z()]
    n = math.sqrt(sum(c * c for c in v))
    v = [c / n for c in v]
    for c in v:
        if abs(c) > 1e-9:
            if c < 0:
                v = [-x for x in v]
            break
    return tuple(v)


def _foot(point, axis) -> Tuple[float, float, float]:
    """The point on the line through ``point`` along ``axis`` nearest the world origin."""
    p = (point.X(), point.Y(), point.Z())
    t = sum(pc * ac for pc, ac in zip(p, axis))
    return tuple(pc - t * ac for pc, ac in zip(p, axis))


def find_bores(shape: Any, line_tol: float = 1e-3, ledges: Optional[List[Dict[str, Any]]] = None) -> List[Bore]:
    """Every concave cylindrical or conical bore in ``shape`` (a CadQuery shape or TopoDS_Shape). Stepped bores split
    at a ledge append the ledge to ``ledges`` when given."""
    require("OCP", "the hole-clearance check")
    from OCP.BRep import BRep_Tool
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    from OCP.BRepTools import BRepTools
    from OCP.GeomAbs import GeomAbs_Cone, GeomAbs_Cylinder
    from OCP.gp import gp_Pnt, gp_Vec
    from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopoDS import TopoDS

    wrapped = getattr(shape, "wrapped", shape)
    bores: Dict[Tuple, Bore] = {}
    exp = TopExp_Explorer(wrapped, TopAbs_FACE)
    while exp.More():
        face = TopoDS.Face_s(exp.Current())
        exp.Next()
        surf = BRepAdaptor_Surface(face)
        kind = surf.GetType()
        if kind not in (GeomAbs_Cylinder, GeomAbs_Cone):
            continue
        cone = kind == GeomAbs_Cone
        geom = surf.Cone() if cone else surf.Cylinder()
        pos = geom.Position()
        r = 0.0 if cone else geom.Radius()
        umin, umax, vmin, vmax = BRepTools.UVBounds_s(face)
        um, vm = (umin + umax) / 2, (vmin + vmax) / 2
        p, d1u, d1v = gp_Pnt(), gp_Vec(), gp_Vec()
        surf.D1(um, vm, p, d1u, d1v)
        n = d1u.Crossed(d1v)
        if n.Magnitude() < 1e-12:
            continue
        if face.Orientation() == TopAbs_REVERSED:
            n.Reverse()
        loc = pos.Location()
        ax = pos.Direction()
        # radial vector from the surface point to the axis
        w = gp_Vec(p, loc)
        along = w.Dot(gp_Vec(ax))
        to_axis = w.Subtracted(gp_Vec(ax).Multiplied(along))
        if n.Dot(to_axis) <= 0:      # outward normal points away from the axis: a boss, not a hole
            continue
        axis = _canonical(ax)
        origin = _foot(loc, axis)
        if cone:
            half = abs(geom.SemiAngle())
            if half < 1e-6 or half > math.radians(80):     # not a countersink-like cone
                continue
            apex = geom.Apex()
            apex_t = sum((pc - oc) * a for pc, oc, a in zip((apex.X(), apex.Y(), apex.Z()), origin, axis))
            ends = []
            for v in (vmin, vmax):
                q = surf.Value(um, v)
                ends.append(sum((qc - oc) * a for qc, oc, a in zip((q.X(), q.Y(), q.Z()), origin, axis)))
            ta, tb = ends
            r = max(abs(ta - apex_t), abs(tb - apex_t)) * math.tan(half)
            # which nappe: the two chamfers of a through hole can share one apex (T = D + 2c at 45 degrees) and must
            # stay two cones, one on each side of it
            side = 1 if (ta + tb) / 2 > apex_t else -1
            key = ("cone", side, round(apex_t / line_tol), round(half / 1e-6), tuple(round(c / 1e-6) for c in axis),
                   tuple(round(c / line_tol) for c in origin))
        else:
            # axial extent of this face in the bore's frame: the cylinder's V is along its own direction from its
            # location
            sign = 1.0 if sum(a * c for a, c in zip(axis, (ax.X(), ax.Y(), ax.Z()))) > 0 else -1.0
            base = sum((lc - oc) * a for lc, oc, a in zip((loc.X(), loc.Y(), loc.Z()), origin, axis))
            ta, tb = base + sign * vmin, base + sign * vmax
            key = (round(r / line_tol), tuple(round(c / 1e-6) for c in axis), tuple(round(c / line_tol) for c in origin))
        b = bores.get(key)
        if b is None:
            b = bores[key] = Bore(origin=origin, axis=axis, radius=r)
            if cone:
                b.apex_t, b.half_angle = apex_t, half
        elif cone:
            b.radius = max(b.radius, r)
        # angular range of the face in a frame fixed by the bore's axis, so faces of one hole line up
        e1 = _perpendicular(axis)
        e2 = _cross(axis, e1)
        xd, yd = pos.XDirection(), pos.YDirection()
        X, Y = (xd.X(), xd.Y(), xd.Z()), (yd.X(), yd.Y(), yd.Z())
        p0 = [math.cos(umin) * xc + math.sin(umin) * yc for xc, yc in zip(X, Y)]
        a0 = math.atan2(_dot(p0, e2), _dot(p0, e1))
        span = umax - umin
        if _dot(_cross(X, Y), axis) < 0:
            a0 -= span
        b.pieces.append((min(ta, tb), max(ta, tb), a0, a0 + span))
    lines: Dict[Tuple, List[Bore]] = {}
    for key, b in bores.items():
        if not b.conical:
            lines.setdefault(key[1:], []).append(b)
    out: List[Bore] = []
    for key, b in bores.items():
        if b.conical:     # a cone has no stepped-bore ledges: split on gaps only
            out.extend(_split(b, (), None))
        else:
            out.extend(_split(b, [o for o in lines[key[1:]] if o.radius < b.radius], ledges))
    return out


def _dot(a, b) -> float:
    return sum(x * y for x, y in zip(a, b))


def _cross(a, b) -> Tuple[float, float, float]:
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _perpendicular(axis) -> Tuple[float, float, float]:
    world = min(((1, 0, 0), (0, 1, 0), (0, 0, 1)), key=lambda w: abs(_dot(w, axis)))
    v = _cross(axis, world)
    n = math.sqrt(_dot(v, v))
    return tuple(c / n for c in v)


def _coverage(arcs: Sequence[Tuple[float, float]]) -> float:
    """Degrees of the circle covered by the union of angular intervals (radians, any start)."""
    return _arc_stats(arcs)[0]


def _arc_stats(arcs: Sequence[Tuple[float, float]]) -> Tuple[float, float]:
    """(covered degrees, span degrees) of a set of angular intervals: the span is 360 less the largest uncovered gap."""
    two = 2 * math.pi
    spans = []
    for a0, a1 in arcs:
        if a1 - a0 >= two - 1e-9:
            return 360.0, 360.0
        s = a0 % two
        e = s + (a1 - a0)
        spans += [(s, min(e, two))] + ([(0.0, e - two)] if e > two else [])
    spans.sort()
    merged: List[List[float]] = []
    for s, e in spans:
        if merged and s <= merged[-1][1] + 1e-9:
            merged[-1][1] = max(merged[-1][1], e)
        else:
            merged.append([s, e])
    if not merged:
        return 0.0, 0.0
    total = sum(e - s for s, e in merged)
    gaps = [merged[k + 1][0] - merged[k][1] for k in range(len(merged) - 1)]
    gaps.append(merged[0][0] + two - merged[-1][1])               # around through 0
    return math.degrees(total), math.degrees(two - max(gaps))


def _split(b: Bore, smaller: Sequence[Bore] = (), ledges: Optional[List[Dict[str, Any]]] = None) -> List[Bore]:
    """Faces on one axis line, cut into separate bores where their axial ranges are apart.

    Ranges that overlap are one bore. Across a short gap (up to the larger of 5 mm and the diameter) they are one bore
    with something blocking it, unless a smaller coaxial hole runs through the gap: that is a stepped bore (a ledge
    or shoulder with the screw's clearance hole through it), and the two sides are separate holes."""
    gap = max(5.0, 2 * b.radius)
    eps = 1e-3

    def stepped(t0: float, t1: float) -> bool:
        return any(q[0] <= t0 + eps and q[1] >= t1 - eps for o in smaller for q in o.pieces)

    pieces = sorted(b.pieces)
    groups: List[List[Tuple[float, float, float, float]]] = []
    for pc in pieces:
        end = max(q[1] for q in groups[-1]) if groups else None
        if groups and (pc[0] <= end + eps or (pc[0] <= end + gap and not stepped(end, pc[0]))):
            groups[-1].append(pc)
        else:
            if groups and pc[0] <= end + gap and ledges is not None:
                at = [o + (end + pc[0]) / 2 * a for o, a in zip(b.origin, b.axis)]
                ledges.append({"diameter_mm": round(2 * b.radius, 3), "at_mm": [round(v, 3) for v in at],
                               "axis": [round(a, 6) for a in b.axis], "thickness_mm": round(pc[0] - end, 3)})
            groups.append([pc])
    out = []
    for g in groups:
        cov, span = _arc_stats([(q[2], q[3]) for q in g])
        t0, t1 = min(q[0] for q in g), max(q[1] for q in g)
        radius = max(b.radius_at(t0), b.radius_at(t1)) if b.conical else b.radius
        nb = replace(b, radius=radius, t0=t0, t1=t1, faces=len(g), arc_deg=cov, span_deg=span, pieces=g)
        if nb.t1 > nb.t0:
            out.append(nb)
    return out


def probe(shape: Any, bore: Bore, tol_mm: float = TOL_MM) -> Tuple[float, Optional[List[float]]]:
    """Volume of ``shape`` inside ``bore`` (shrunk by ``tol_mm``) and the centre of that material."""
    cq = require("cadquery", "the hole-clearance check")
    h = bore.t1 - bore.t0 - 2 * tol_mm
    start = [o + (bore.t0 + tol_mm) * a for o, a in zip(bore.origin, bore.axis)]
    if bore.conical:
        # a truncated cone tol_mm inside the surface (normal offset: radius less tol / cos(half-angle))
        inset = tol_mm / math.cos(bore.half_angle)
        a, b = bore.t0 + tol_mm, bore.t1 - tol_mm
        # the inward offset cone's own apex sits tol / sin(half-angle) from the real apex: never start nearer
        reach = tol_mm / math.sin(bore.half_angle)
        if bore.apex_t <= a:
            a = max(a, bore.apex_t + reach)
        elif bore.apex_t >= b:
            b = min(b, bore.apex_t - reach)
        h = b - a
        start = [o + a * ax for o, ax in zip(bore.origin, bore.axis)]
        r0, r1 = (r if r > 1e-6 else 0.0 for r in (bore.radius_at(a) - inset, bore.radius_at(b) - inset))
        if h <= 0 or max(r0, r1) <= 0:
            return 0.0, None
        if abs(r0 - r1) < 1e-9:      # cannot happen for one nappe; probe as a cylinder rather than skip (fail closed)
            probe_ = cq.Solid.makeCylinder(r0, h, cq.Vector(*start), cq.Vector(*bore.axis))
        else:
            probe_ = cq.Solid.makeCone(r0, r1, h, cq.Vector(*start), cq.Vector(*bore.axis))
    else:
        r = bore.radius - tol_mm
        if r <= 0 or h <= 0:
            return 0.0, None
        probe_ = cq.Solid.makeCylinder(r, h, cq.Vector(*start), cq.Vector(*bore.axis))
    solid = shape if hasattr(shape, "intersect") else cq.Shape.cast(shape)
    common = solid.intersect(probe_)
    vol = common.Volume()
    if vol <= 0:
        return 0.0, None
    c = common.Center()
    return vol, [round(v, 3) + 0.0 for v in (c.x, c.y, c.z)]     # + 0.0: a centre on the axis is 0.0, never -0.0


def _excepted(bore: Bore, exceptions: Sequence[Dict[str, Any]]) -> Optional[str]:
    for ex in exceptions:
        at, dia = ex.get("at"), ex.get("diameter_mm")
        if dia is not None and abs(float(dia) - 2 * bore.radius) > 0.01:
            continue
        if at is not None:
            # distance from the point to the bore's axis line
            v = [float(p) - o for p, o in zip(at, bore.origin)]
            t = sum(vc * a for vc, a in zip(v, bore.axis))
            dist = math.sqrt(max(0.0, sum(vc * vc for vc in v) - t * t))
            if dist > float(ex.get("radius_mm", 0.5)):
                continue
        return str(ex.get("reason") or "listed as an exception")
    return None


def _adjoins_bore(seat: Bore, bore: Bore) -> bool:
    """A seat can lose most of its wall to a rib. Require a shared axis and a shoulder at the bore end."""
    if seat.radius <= bore.radius or math.dist(seat.axis, bore.axis) > 1e-6:
        return False
    if math.dist(seat.origin, bore.origin) > 1e-3:
        return False
    for end, shoulder in ((seat.t0, bore.t1), (seat.t1, bore.t0)):
        if abs(end - shoulder) <= 1e-3 and seat.radius_at(end) >= bore.radius - 1e-3:
            return True
    return False


def holes(shape: Any, min_arc_deg: float = MIN_ARC_DEG, max_diameter_mm: float = MAX_DIAMETER_MM,
          ledges: Optional[List[Dict[str, Any]]] = None) -> List[Bore]:
    """The bores of ``shape`` that count as holes (see the module notes)."""
    found: List[Dict[str, Any]] = []
    candidates = [b for b in find_bores(shape, ledges=found) if 2 * b.radius <= max_diameter_mm]
    # Only independently recognised cylinders can identify a seat. Do not chain partial walls.
    anchors = [b for b in candidates if not b.conical and b.span_deg >= min_arc_deg]
    out = [b for b in candidates if b.span_deg >= min_arc_deg or any(_adjoins_bore(b, a) for a in anchors)]
    if ledges is not None:
        ledges.extend(l for l in found if l["diameter_mm"] <= max_diameter_mm)
    return out


def describe_count(row: Dict[str, Any]) -> str:
    """'3 hole(s)' or '5 openings (3 holes, 2 cones: countersinks, chamfers, drill points)' for a check_shape result."""
    cones = row.get("cones", 0)
    if not cones:
        return f"{row['holes']} hole(s)"
    n = row["holes"]
    return (f"{n + cones} openings ({n} hole{'' if n == 1 else 's'}, {cones} cone{'' if cones == 1 else 's'}: "
            "countersinks, chamfers, drill points)")


def check_shape(shape: Any, tol_mm: float = TOL_MM, min_volume_mm3: float = MIN_VOLUME_MM3,
                exceptions: Sequence[Dict[str, Any]] = (), min_arc_deg: float = MIN_ARC_DEG,
                max_diameter_mm: float = MAX_DIAMETER_MM) -> Dict[str, Any]:
    """Check every hole of one shape. Returns ``{pass, holes, findings, excepted, ...}``."""
    ledges: List[Dict[str, Any]] = []
    bores = holes(shape, min_arc_deg, max_diameter_mm, ledges)
    findings, excepted = [], []
    for b in bores:
        vol, centre = probe(shape, b, tol_mm)
        if vol <= min_volume_mm3:
            continue
        item = dict(b.to_dict(), intrusion_mm3=round(vol, 3), intrusion_centre_mm=centre)
        if b.arc_deg < 359.0:
            item["hint"] = HINT_GAP
        reason = _excepted(b, exceptions)
        if reason:
            excepted.append(dict(item, reason=reason))
        else:
            findings.append(item)
    findings.sort(key=lambda f: -f["intrusion_mm3"])
    cones = sum(1 for b in bores if b.conical)
    return {"pass": not findings, "holes": len(bores) - cones, "cones": cones, "findings": findings,
            "excepted": excepted, "ledges": ledges, "tol_mm": tol_mm, "min_volume_mm3": min_volume_mm3, "min_arc_deg": min_arc_deg,
            "max_diameter_mm": max_diameter_mm}


def load_step(path: Path) -> Any:
    cq = require("cadquery", "the hole-clearance check")
    roots = cq.importers.importStep(str(path)).vals()
    return roots[0] if len(roots) == 1 else cq.Compound.makeCompound(roots)


def _sha(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


EXCEPTION_KEYS = {"at", "diameter_mm", "radius_mm", "reason"}


def config(project, known_parts: Optional[Sequence[str]] = None) -> Dict[str, Any]:
    """``cad: holes:`` with defaults, validated. Raises ``CadConfigError`` on a bad value. With ``known_parts``, part
    names in ``exceptions`` and ``skip`` must be among them (a misspelt name would silently except nothing)."""
    from cadagent.project import CadConfigError

    cfg = dict(getattr(project, "holes", None) or {})
    unknown = set(cfg) - {"tol_mm", "min_volume_mm3", "min_arc_deg", "max_diameter_mm", "exceptions", "skip"}
    if unknown:
        raise CadConfigError(f"cad.holes: unknown keys {sorted(unknown)}")
    out: Dict[str, Any] = {}
    for key, default, lo, hi in (("tol_mm", TOL_MM, 1e-4, 1.0), ("min_volume_mm3", MIN_VOLUME_MM3, 0.0, 1e6),
                                 ("min_arc_deg", MIN_ARC_DEG, 90.0, 360.0), ("max_diameter_mm", MAX_DIAMETER_MM, 0.1, 1e4)):
        try:
            out[key] = float(cfg.get(key, default))
        except (TypeError, ValueError):
            raise CadConfigError(f"cad.holes.{key} must be a number") from None
        if not lo <= out[key] <= hi:
            raise CadConfigError(f"cad.holes.{key} must be between {lo:g} and {hi:g}")
    exc = cfg.get("exceptions") or {}
    if not isinstance(exc, dict):
        raise CadConfigError("cad.holes.exceptions must map part -> [{at: [x, y, z], diameter_mm, radius_mm, reason}]")
    for part, items in exc.items():
        if not isinstance(items, list):
            raise CadConfigError(f"cad.holes.exceptions.{part} must be a list")
        for it in items:
            if not isinstance(it, dict) or not str(it.get("reason") or "").strip():
                raise CadConfigError(f"cad.holes.exceptions.{part}: every exception needs a reason")
            if set(it) - EXCEPTION_KEYS:
                raise CadConfigError(f"cad.holes.exceptions.{part}: unknown keys {sorted(set(it) - EXCEPTION_KEYS)}")
            if it.get("at") is None and it.get("diameter_mm") is None:
                raise CadConfigError(f"cad.holes.exceptions.{part}: give at: [x, y, z] and/or diameter_mm")
            at = it.get("at")
            if at is not None and (not isinstance(at, list) or len(at) != 3
                                   or not all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in at)):
                raise CadConfigError(f"cad.holes.exceptions.{part}: at must be [x, y, z] numbers (mm, part coordinates)")
            for k in ("diameter_mm", "radius_mm"):
                v = it.get(k)
                if v is not None and (isinstance(v, bool) or not isinstance(v, (int, float)) or v <= 0):
                    raise CadConfigError(f"cad.holes.exceptions.{part}: {k} must be a positive number")
    skip = cfg.get("skip") or {}
    if not isinstance(skip, dict) or not all(str(v or "").strip() for v in skip.values()):
        raise CadConfigError("cad.holes.skip must map part -> reason")
    if known_parts is not None:
        stray = sorted((set(exc) | set(skip)) - set(known_parts))
        if stray:
            raise CadConfigError(f"cad.holes: no such part(s) {stray} (parts: {sorted(known_parts)})")
    out["exceptions"], out["skip"] = exc, {k: str(v) for k, v in skip.items()}
    return out


def config_key(cfg: Dict[str, Any]) -> str:
    """Binds a result to the check's version and settings: a change to either makes old results stale."""
    return hashlib.sha256(json.dumps({"version": VERSION, "config": cfg}, sort_keys=True).encode()).hexdigest()


def check_project(project, parts: Optional[Sequence[str]] = None, out: Optional[Path] = None) -> Dict[str, Any]:
    """Check every part's ``exports/<part>.step`` (or only ``parts``, kept with the other rows of a current result) and
    write ``exports/hole-checks.json`` (or ``out``)."""
    from cadagent.project import CadConfigError
    from cadagent.publish.report import load_parts

    known, error = load_parts(project)
    if error:
        raise ValueError(error)
    cfg = config(project, list(known))
    key = config_key(cfg)
    tol, vmin, exc, skip = cfg["tol_mm"], cfg["min_volume_mm3"], cfg["exceptions"], cfg["skip"]
    stray = sorted(set(parts or ()) - set(known))
    if stray:
        raise CadConfigError(f"no such part(s) {stray}")
    path = Path(out) if out else project.exports_dir / "hole-checks.json"
    if not path.parent.is_dir():
        raise CadConfigError(f"{path.parent} does not exist")
    rows: Dict[str, Any] = {}
    if parts and path.is_file():                 # a partial run keeps the other parts' rows from a result made the same way
        try:
            old = json.loads(path.read_text())
            if old.get("version") == VERSION and old.get("config_key") == key:
                rows = {k: v for k, v in (old.get("parts") or {}).items() if k in known}
        except (OSError, json.JSONDecodeError):
            rows = {}
    for name in list(parts or known):
        step = project.exports_dir / f"{name}.step"
        if name in skip:
            rows[name] = {"pass": True, "skipped": skip[name]}
            continue
        if not step.is_file():
            rows[name] = {"pass": False, "error": f"{step.name} not found: export each part's STEP, or list the part "
                                                  "in cad.holes.skip with the reason"}
            continue
        try:
            r = check_shape(load_step(step), tol, vmin, exc.get(name) or (), cfg["min_arc_deg"], cfg["max_diameter_mm"])
        except Exception as e:     # a kernel failure must fail the row, never pass it
            r = {"pass": False, "error": f"{type(e).__name__}: {e}"}
        r["step"] = step.name
        r["sha256"] = _sha(step)
        rows[name] = r
    report = {"version": VERSION, "check": "holes clear", "config_key": key, "limits": list(LIMITS), "parts": rows,
              "pass": all(r.get("pass") for r in rows.values())}
    path.write_text(json.dumps(report, indent=2) + "\n")
    return report


def current(project, part: str) -> Tuple[Optional[Dict[str, Any]], str]:
    """The recorded result for ``part`` if it was made from the STEP on disk now with the current settings, else
    ``(None, why)``. A skipped part or a missing STEP is returned as recorded (the row says which)."""
    from cadagent.project import CadConfigError
    from cadagent.publish.report import load_parts

    path = project.exports_dir / "hole-checks.json"
    if not path.is_file():
        return None, "not run (cad-agent holes)"
    try:
        data = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError) as e:
        return None, f"unreadable {path.name}: {e}"
    try:
        known, _ = load_parts(project)
        key = config_key(config(project, list(known) or None))
    except CadConfigError as e:
        return None, f"config error: {e}"
    if data.get("version") != VERSION or data.get("config_key") != key:
        return None, "stale: the check or cad.holes changed since it ran"
    row = (data.get("parts") or {}).get(part)
    if row is None:
        return None, "part not checked"
    if row.get("skipped"):
        return row, ""
    step = project.exports_dir / f"{part}.step"
    if not step.is_file():
        return (row, "") if row.get("error") else (None, f"{step.name} not found")
    if _sha(step) != row.get("sha256"):
        return None, "stale: the STEP changed since the check ran"
    return row, ""
