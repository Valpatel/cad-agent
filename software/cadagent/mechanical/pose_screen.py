"""A fast screen of a whole assembly over its range of motion: which rigid groups come near each other, and where.

``cadagent.mechanical.clearance.sweep`` and the motion gate decide each pair with exact solids. That is the right
evidence and it is slow: a turret's aim alone can take an hour, so the assembly *around* it tends not to be swept at
all. This module meshes every part once, moves the meshes rigidly and measures mesh distances (FCL), so hundreds of
poses of hundreds of parts take seconds. Run it on the whole product, then confirm what it reports with exact solids::

    from cadagent.mechanical.pose_screen import screen, about

    report = screen(parts, groups={"pan": [...], "tilt": [...]},          # every other part is fixed
                    poses={f"pan{p}_tilt{t}": {"pan": about((0, 0, 0), (0, 0, 1), p),
                                               "tilt": about((0, 0, 0), (0, 0, 1), p)
                                                       @ about((0, 0, 140), (0, 1, 0), -t)}
                           for p in range(0, 360, 5) for t in (-25, 0, 12)},
                    min_gap_mm=5.0, skip={("rotor", "stator")})

A mesh stands up to its deflection off the true surface, so the gap reported (``gap_mm``) is the measured one less
both parts' deflections: a lower bound at that pose. A pair passes only when that bound reaches ``min_gap_mm``.
A part wholly inside another has surfaces that are apart, so that case is tested on its own and is a hit.

Limits, stated in the report: poses are samples; parts of one group are not checked against each other; only the
parts passed in are seen; a pass is a screen of CAD meshes, not an exact-solid check and not physical fit.

Needs ``python-fcl`` (the ``motion`` extra).
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple, Union

import numpy as np

from cadagent._deps import require

LIMITS = ("A mesh screen at sampled poses: parts can pass through each other between two poses unseen, parts of one "
          "group are not checked against each other, and only the parts passed in are checked. gap_mm is the mesh gap "
          "less both meshes' deflection. Confirm a hit, or a gap near the limit, with exact solids "
          "(cadagent.mechanical.clearance). CAD clearance does not prove physical fit.")
FIXED = "fixed"
Skip = Union[None, Callable[[str, str], bool], Iterable[Sequence[str]]]


def about(point: Sequence[float], axis: Sequence[float], deg: float) -> np.ndarray:
    """The 4 x 4 rotation by ``deg`` about ``axis`` through ``point`` (right-handed)."""
    k = np.asarray(axis, float)
    n = float(np.linalg.norm(k))
    if not math.isfinite(n) or n == 0.0:
        raise ValueError(f"axis {axis!r} has no direction")
    k, a = k / n, math.radians(deg)
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    R = np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K
    T, p = np.eye(4), np.asarray(point, float)
    T[:3, :3], T[:3, 3] = R, p - R @ p
    return T


def _mesh(name: str, part: Any, deflection: float) -> Tuple[np.ndarray, np.ndarray]:
    if isinstance(part, tuple) and len(part) == 2:
        v, f = np.asarray(part[0], float), np.asarray(part[1], np.int64)
    else:
        shape = part.val() if hasattr(part, "val") else part
        points, tris = shape.tessellate(deflection, 0.3)
        v, f = np.array([p.toTuple() for p in points], float), np.array(tris, np.int64)
    if v.ndim != 2 or v.shape[1:] != (3,) or f.ndim != 2 or f.shape[1:] != (3,) or not len(f) or not np.isfinite(v).all():
        raise ValueError(f"part {name!r} has no usable mesh")
    return v, f


def _inside(point: np.ndarray, v: np.ndarray, f: np.ndarray) -> bool:
    """Whether a point is inside a closed mesh: crossings along a direction no face or edge is likely to share."""
    d = np.array([0.5377, 0.2718, 0.7980])
    a = v[f[:, 0]]
    e1, e2 = v[f[:, 1]] - a, v[f[:, 2]] - a
    h = np.cross(d, e2)
    det = np.einsum("ij,ij->i", e1, h)
    ok = np.abs(det) > 1e-12
    inv = np.where(ok, 1.0 / np.where(ok, det, 1.0), 0.0)
    s = point - a
    u = inv * np.einsum("ij,ij->i", s, h)
    q = np.cross(s, e1)
    w = inv * (q @ d)
    t = inv * np.einsum("ij,ij->i", e2, q)
    return bool(np.count_nonzero(ok & (u >= 0) & (w >= 0) & (u + w <= 1) & (t > 0)) % 2)


class _Part:
    def __init__(self, fcl: Any, name: str, part: Any, deflection: float):
        self.name = name
        self.v, self.f = _mesh(name, part, deflection)
        self.lo, self.hi = self.v.min(0), self.v.max(0)
        self.bvh = fcl.BVHModel()
        self.bvh.beginModel(len(self.v), len(self.f))
        self.bvh.addSubModel(self.v, self.f)
        self.bvh.endModel()

    def box(self, T: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        """A box that holds the part once moved (the moved corners of its own box)."""
        c, h = (self.lo + self.hi) / 2, (self.hi - self.lo) / 2
        c2, h2 = T[:3, :3] @ c + T[:3, 3], np.abs(T[:3, :3]) @ h
        return c2 - h2, c2 + h2


def _skipper(skip: Skip) -> Callable[[str, str], bool]:
    if skip is None:
        return lambda a, b: False
    if callable(skip):
        return lambda a, b: bool(skip(a, b) or skip(b, a))
    pairs = {frozenset(p) for p in skip}
    return lambda a, b: frozenset((a, b)) in pairs


def _rigid(T: Any, pose: str, group: str) -> np.ndarray:
    M = np.asarray(T, float)
    if M.shape != (4, 4) or not np.isfinite(M).all() or not np.allclose(M[3], (0, 0, 0, 1)) \
            or not np.allclose(M[:3, :3] @ M[:3, :3].T, np.eye(3), atol=1e-6) or np.linalg.det(M[:3, :3]) < 0:
        raise ValueError(f"pose {pose!r}, group {group!r}: not a 4 x 4 rigid transform")
    return M


def screen(parts: Mapping[str, Any], groups: Mapping[str, Sequence[str]], poses: Mapping[str, Mapping[str, Any]], *,
           min_gap_mm: float = 0.0, near_mm: float = 10.0, deflection_mm: float = 0.2, skip: Skip = None,
           out_path: Union[None, str, Path] = None) -> Dict[str, Any]:
    """Measure every pair of parts in different groups at every pose.

    ``parts`` maps a name to a cadquery shape or to ``(vertices, triangles)``, all placed at home. ``groups`` maps a
    moving group to its part names; the rest are fixed. ``poses`` maps a pose's name to ``{group: 4 x 4 matrix}`` from
    home (a group left out stays home). ``deflection_mm`` is the tessellation's, and what a given mesh is taken to be
    off its surface by. Gaps over ``near_mm`` are not measured, so ``min_gap_mm`` may not exceed it.

    Returns the report (also written to ``out_path``): ``pass``, ``failures`` (each pair's worst pose and how many
    poses fail), ``closest`` (the nearest pairs that pass) and the counts. No poses, or no pair to compare, fails."""
    if not 0 <= min_gap_mm <= near_mm:
        raise ValueError(f"min_gap_mm {min_gap_mm} must be between 0 and near_mm {near_mm}")
    if not deflection_mm > 0:
        raise ValueError("deflection_mm must be positive")
    fcl = require("fcl", "the motion screen (python-fcl; pip install -e '.[motion]')")
    group_of: Dict[str, str] = {}
    for g, names in groups.items():
        if g == FIXED:
            raise ValueError(f"{FIXED!r} is the name of the parts in no group")
        for n in names:
            if n not in parts:
                raise ValueError(f"group {g!r} names {n!r}, which is not a part")
            if n in group_of:
                raise ValueError(f"part {n!r} is in groups {group_of[n]!r} and {g!r}")
            group_of[n] = g
    for pose, places in poses.items():
        for g in places:
            if g not in groups:
                raise ValueError(f"pose {pose!r} places {g!r}, which is not a group")

    solid = {n: _Part(fcl, n, p, deflection_mm) for n, p in parts.items()}
    skipped = _skipper(skip)
    names = list(solid)
    pairs = [(a, b) for i, a in enumerate(names) for b in names[i + 1:]
             if group_of.get(a, FIXED) != group_of.get(b, FIXED) and not skipped(a, b)]
    slack, reach = 2 * deflection_mm, near_mm + 2 * deflection_mm
    worst: Dict[Tuple[str, str], Dict[str, Any]] = {}
    measured = 0
    for pose, places in poses.items():
        T = {g: _rigid(places.get(g, np.eye(4)), pose, g) for g in groups}
        T[FIXED] = np.eye(4)
        tf = {g: fcl.Transform(M[:3, :3], M[:3, 3]) for g, M in T.items()}
        box = {n: solid[n].box(T[group_of.get(n, FIXED)]) for n in names}
        for a, b in pairs:
            (la, ha), (lb, hb) = box[a], box[b]
            if float(np.linalg.norm(np.maximum(np.maximum(la - hb, lb - ha), 0.0))) > reach:
                continue
            measured += 1
            ga, gb = group_of.get(a, FIXED), group_of.get(b, FIXED)
            oa, ob = fcl.CollisionObject(solid[a].bvh, tf[ga]), fcl.CollisionObject(solid[b].bvh, tf[gb])
            res = fcl.DistanceResult()
            if fcl.collide(oa, ob, fcl.CollisionRequest(), fcl.CollisionResult()):
                gap, why, at = 0.0, "meshes cross", None
            else:
                gap = float(fcl.distance(oa, ob, fcl.DistanceRequest(enable_nearest_points=True), res))
                why, at = "apart", [[round(float(c), 3) for c in p] for p in res.nearest_points]
                pa = T[ga][:3, :3] @ solid[a].v[0] + T[ga][:3, 3]
                pb = T[gb][:3, :3] @ solid[b].v[0] + T[gb][:3, 3]
                back = lambda p, g: T[g][:3, :3].T @ (p - T[g][:3, 3])
                if _inside(back(pa, gb), solid[b].v, solid[b].f) or _inside(back(pb, ga), solid[a].v, solid[a].f):
                    gap, why = 0.0, "one part is inside the other"
            if gap > reach:
                continue
            bound = max(0.0, gap - slack)
            bad = why != "apart" or bound < min_gap_mm or bound <= 0.0
            row = worst.setdefault((a, b), {"a": a, "b": b, "gap_mm": math.inf, "failing_poses": 0})
            row["failing_poses"] += bad
            if bound < row["gap_mm"] or (why != "apart" and row.get("state") == "apart"):
                row.update(gap_mm=bound, mesh_gap_mm=round(gap, 3), state=why, pose=pose)
                row.pop("nearest_points", None)
                if at:
                    row["nearest_points"] = at
    rows: List[Dict[str, Any]] = sorted(worst.values(), key=lambda r: (r["gap_mm"], r["a"], r["b"]))
    for r in rows:
        r["gap_mm"] = round(r["gap_mm"], 3)
    failures = [r for r in rows if r["failing_poses"]]
    report = {"schema": "cad-agent.pose-screen/1", "pass": bool(poses) and bool(pairs) and not failures,
              "poses": len(poses), "parts": len(parts), "pairs": len(pairs), "measured": measured,
              "min_gap_mm": min_gap_mm, "near_mm": near_mm, "deflection_mm": deflection_mm, "failures": failures,
              "closest": [r for r in rows if not r["failing_poses"]][:20], "limits": LIMITS,
              "physical_fit_verified": False}
    if out_path is not None:
        out = Path(out_path)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(report, indent=2) + "\n")
    return report


__all__ = ["FIXED", "LIMITS", "about", "screen"]
