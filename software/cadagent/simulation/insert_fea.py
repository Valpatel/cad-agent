"""Finite-element recipes for a heat-set insert in a printed boss, and for a clamped joint with and without a limiter.

    from cadagent.simulation import insert_fea as F
    F.boss_study("mcmaster-94459A140", "pull", mesh_mm=0.8)            # the insert pulled towards the head
    F.boss_study("mcmaster-94459A140", "torque", interface="uniform")  # and turned, the knurl's share spread evenly
    F.clamp_study("M4", 6.0, preload_n=1600)                           # the plastic alone under the washer
    F.clamp_study("M4", 6.0, preload_n=1600, limiter_key="spirol-cl6000-m4", shortfall_mm=0.15)
    F.ladder(lambda c: F.boss_study("mcmaster-94459A140", "pull", corner_mm=c), (0.125, 0.05, 0.02))

They build on :class:`cadagent.simulation.fea.Study`, its ``layer_check`` and :mod:`cadagent.mechanical.inserts`, and
hold each result against the closed forms in :mod:`cadagent.formulas`. Lengths in mm, forces in N, torques in N m,
stresses in MPa.

**What is modelled.** The boss is solid plastic on a round base held flat. The knurl is an interface, not teeth: the
cylinder at its crests, over the insert's length, carries the whole load. Where the crests were not read, or are inside
the printed hole, it is the printed hole's wall over that length (``case["loaded_face"]`` says which, and which way that
shifts the numbers: the bond can read low, see ``WALL_SHIFT``). Two interfaces bracket the insert's stiffness:
``rigid`` (the wall moves as one body, as if bonded to an insert that does not stretch) and ``uniform`` (the load spread evenly over the wall, as the shear model assumes). Brass sits between them, much
nearer to rigid. In the clamped joint the head and the part below are rigid flat faces that do not slip; the plastic
and the limiter are solved one at a time and share the preload as two springs under one head, the limiter only once the
head reaches it.

The plastic is the filament's own row in ``fea.MATERIALS`` (the same data sheet the capacity comes from); a filament
without one is refused.

**What is not.** The knurl's teeth, the melt's bond, creep and relaxation, heat, yielding, contact that opens or
slides, the screw, the print's walls, seams and infill, and the stiffness's direction (one modulus). A stress at the
interface's ends or at the head's edge is singular: ``peak_mpa`` is reported so that ``ladder`` can show it does not
settle, never as a result. The mesh is graded into the corner the load enters at (``corner_mm``), because a corner left
coarse makes every other number wrong too: the part reads too stiff and too little load goes in at the tip. What is
left of that error is ``ladder``'s ``error``. The stress reported is read one line width into the plastic
(``OFFSET_MM``) and averaged round the axis. Simulation does not prove that a joint holds: print the coupons
(``inserts.coupon_plan``) and test them.
"""
from __future__ import annotations

import math
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

import numpy as np

from cadagent import formulas as fx
from cadagent._deps import require
from cadagent.manufacturing.process import FDM_MATERIALS
from cadagent.mechanical import inserts as I
from cadagent.simulation.fea import MATERIALS, Material, Study, cylinder_at, in_box, layer_utilisation, plane_at

MM = 1e-3
LOADS = ("pull", "torque")
INTERFACES = ("rigid", "uniform")
OFFSET_MM = I.NOZZLE_LINE_MM         # how far into the plastic the stress is read: one printed line
TOLERANCE = 0.05                     # a value with more than this share of it still to settle has not converged
NOISE = 0.005                        # a ladder that moves less than this in all is the mesh's noise, not a trend
SLOWEST = 0.4                        # the least power of the corner's element size an error is taken to fall with: a pulled
                                     # insert's stiffness showed about 0.6 in a half section and 0.4 in the solid mesh
CORNER = 0.1                         # the element at the corner the load enters at, as a share of mesh_mm
# What loading the printed hole's wall does where the knurl's crests were not read: each number over the one the crests
# give, least and most, for crests this much wider than the hole. The one place these are written; the results' text and
# the inserts page are made from it or held to it. From a settled half section
# (tests/simulation/test_insert_fea_axisymmetric.py) of the M3, M4, M5 and M8 inserts, pulled and turned, in PLA and PETG,
# in bosses from two printed lines outside the crests to as wide as makes a difference; rounded outward to 0.05. The low
# bond and shear come from the thinnest wall (the bond turned, the shear pulled), the high bond and the low stiffness from
# a wide boss.
UNREAD_CRESTS_MM = (0.4, 0.8)
WALL_SHIFT = {
    "uniform": {"bond": (0.70, 1.30), "shear": (0.55, 1.80), "stiffness": (0.65, 1.30)},
    "rigid": {"bond": (0.95, 1.40), "shear": (1.05, 1.60), "stiffness": (0.65, 1.00)},
}
_TRAVEL_MM, _TURN_RAD = 0.01, 0.001  # the rigid interface's unit move; the answer is linear and scaled to the load
_ANGLES, _MAP_ANGLES = 96, 24         # samples round the axis: enough to average the elements' scatter, fewer for the map
LIMITS = (
    "the knurl is an interface (the cylinder at its crests), not modelled teeth: the melt's bond and the interlock are "
    "not in it, so it gives no pull-out strength",
    "creep and relaxation are not modelled: every number is the first moment after loading, at room temperature",
    "linear elastic, small deflection, solid isotropic plastic with one modulus; walls, seams and infill left out",
    "the stress at the ends of the interface and at the head's edge is singular and is not a result",
    "simulation does not prove strength: print the coupons and test them",
)


# ----------------------------------------------------------------------------- reading a solved study round its axis

def ring_stress(st: Study, r_mm: Sequence[float], z_mm: Sequence[float], angles: int = _ANGLES) -> np.ndarray:
    """(n, angles, 3, 3): the stress at each (r, z) round the z axis, in cylindrical axes (r, theta, z), MPa."""
    r, z = np.broadcast_arrays(np.asarray(r_mm, float), np.asarray(z_mm, float))
    a = (np.arange(angles) + 0.5) * 2 * math.pi / angles
    c, s, o = np.cos(a), np.sin(a), np.zeros(angles)
    at = np.stack([r[:, None] * c, r[:, None] * s, np.repeat(z[:, None], angles, axis=1)], axis=-1)
    sig = st.stress_at(at.reshape(-1, 3)).reshape(len(r), angles, 3, 3)
    Q = np.stack([np.stack([c, s, o]), np.stack([-s, c, o]), np.stack([o, o, o + 1])]).transpose(2, 0, 1)
    return np.einsum("aij,najk,alk->nail", Q, sig, Q)


def _bond(sig: np.ndarray, mat: Material) -> np.ndarray:
    """The layer check's bond utilisation for layers normal to z, averaged round the axis."""
    return np.nanmean(layer_utilisation(sig, (0, 0, 1), *mat.layer_strengths_mpa)[0], axis=1)


def _section(st: Study, r0: float, r1: float, z: float, rings: int = 24) -> Dict[str, float]:
    """The axial force (N) and the torque (N mm) the stress carries across the ring r0..r1 at height z."""
    edges = np.linspace(r0, r1, rings + 1)
    r = np.sqrt((edges[1:] ** 2 + edges[:-1] ** 2) / 2)
    r[-1] = min(r[-1], r1 - 0.02 * (r1 - r0))              # stay inside the mesh's chords
    sig, dA = np.nanmean(ring_stress(st, r, z), axis=1), math.pi * (edges[1:] ** 2 - edges[:-1] ** 2)
    return {"force_n": float(np.sum(sig[:, 2, 2] * dA)), "torque_nmm": float(np.sum(sig[:, 1, 2] * r * dA))}


def _plastic(filament: str) -> Material:
    """The solver's row for a datasheet filament: the one read from the same sheet as the capacity and the allowables."""
    I.family(filament)                                       # refuses a name that is not a datasheet filament
    own = {FDM_MATERIALS[f][1]: f for f in FDM_MATERIALS}
    rows = {own[m.source]: m for m in MATERIALS.values() if m.source in own}
    if filament not in rows:
        raise ValueError(f"no solver material was read from {filament}'s data sheet, so the stress would be one plastic's "
                         f"and the capacity another's: use one of {sorted(rows)}")
    return rows[filament]


def _edge(r_mm: float, z_mm: float, size_mm: float) -> List[tuple]:
    """``refine`` zones that put elements of about ``size_mm`` along the circle r, z: a string of small balls, from
    which the mesh coarsens by half a millimetre per millimetre."""
    n = math.ceil(2 * math.pi * r_mm / (5 * size_mm))
    return [((r_mm * math.cos(2 * math.pi * i / n), r_mm * math.sin(2 * math.pi * i / n), z_mm), 1.2 * size_mm, size_mm)
            for i in range(n)]


def _corner(corner_mm: Optional[float], mesh_mm: float) -> float:
    c = CORNER * mesh_mm if corner_mm is None else corner_mm
    if not (math.isfinite(mesh_mm) and 0 < c < mesh_mm):
        raise ValueError(f"corner_mm must be above 0 and under mesh_mm ({mesh_mm!r}), not {corner_mm!r}")
    return float(c)


# ----------------------------------------------------------------------------- the boss

def loaded_face(ins: I.Insert, outside_mm: Optional[float] = None) -> Tuple[float, str]:
    """The diameter (mm) of the cylinder the insert loads the plastic on, and which face that is. The knurl's crests,
    where they were read. Without them, the wall of the printed hole: the solid has no plastic further in, and the crests
    bite some unread distance past it.

    That stand-in is not on the safe side for every number: ``WALL_SHIFT`` says how far each one moves, and the text
    returned quotes it, for the boss ``outside_mm`` across when that is given. (``inserts.capacity`` shears the plastic on
    the maker's hole instead, a little under the printed one, because its calibration did. ``closed_form`` stands beside the
    run, so it stays on the face the run loads.)"""
    hole = I.hole_design(ins)["diameter_mm"]
    if ins.outer_mm and ins.outer_mm > hole:
        return ins.outer_mm, "the knurl's crests"
    if ins.outer_mm:
        why = f"the knurl's crests ({ins.outer_mm:g} mm) are inside it"
    else:
        near, far = UNREAD_CRESTS_MM
        least = hole + far + 4 * OFFSET_MM                  # two printed lines outside the widest of those crests
        thin = outside_mm is not None and outside_mm < least - 1e-9
        said = ["{:g} to {:g} times the crests' value {}, so bond_limit can be {:.0f} % too high".format(
            *WALL_SHIFT[i]["bond"], how, math.ceil(100 / WALL_SHIFT[i]["bond"][0] - 100))
            for i, how in (("uniform", "with the load spread evenly"), ("rigid", "with a rigid insert"))]
        why = ("the knurl's diameter was not read, and there is no plastic further in. The real crests sit further out, "
               f"so the numbers are shifted, not always to the safe side. With crests {near:g} to {far:g} mm wider than the hole "
               f"and a boss of at least {least:g} mm, the bond reads {'; and '.join(said)}. "
               "insert_fea.WALL_SHIFT has the shear and the stiffness too. " +
               (f"This boss, {outside_mm:g} mm, is thinner than that: those bounds do not hold, and the bond can read "
                "lower still"
                if thin else "In a thinner boss or with other crests they do not hold"))
    return hole, f"the printed hole's wall, over the insert's length: {why}"


def boss_solid(ins: I.Insert, outside_mm: float, floor_mm: float = 1.5, base_mm: float = 3.0,
               base_outside_mm: Optional[float] = None, fillet_mm: float = 1.0):
    """A printed boss on a round base (``base_outside_mm``: twice the boss, at least 20 mm), its underside at z = 0: the
    pocket at the printed hole's diameter and depth (``inserts.hole_design``), opened to the loaded face
    (:func:`loaded_face`) over the insert's length, as the melted-in insert leaves it. Returns (solid, dimensions in mm).
    What it cannot build it refuses, and says why."""
    cq = require("cadquery", "the insert's boss")
    hole, loaded = I.hole_design(ins), loaded_face(ins)[0]
    if base_outside_mm is None:
        base_outside_mm = max(20.0, 2 * outside_mm)
    for nm, v in (("outside_mm", outside_mm), ("floor_mm", floor_mm), ("base_mm", base_mm),
                  ("base_outside_mm", base_outside_mm), ("fillet_mm", fillet_mm)):
        if not (math.isfinite(v) and v > 0):
            raise ValueError(f"{nm} must be a finite number above 0, not {v!r}")
    least = loaded + 4 * OFFSET_MM
    if outside_mm < least - 1e-9:
        raise ValueError(f"outside_mm must be at least {least:g} mm, not {outside_mm:g}: the insert loads the plastic at "
                         f"{loaded:g} mm, and a wall under two printed lines ({2 * OFFSET_MM:g} mm) has no place to read "
                         "the stress one line in")
    if base_outside_mm <= outside_mm + 2 * fillet_mm:
        raise ValueError(f"the base ({base_outside_mm:g} mm) must be wider than the boss and its root fillet "
                         f"({outside_mm:g} + 2 x {fillet_mm:g} mm)")
    if floor_mm <= fillet_mm:
        raise ValueError(f"floor_mm ({floor_mm:g}) must be above the root fillet ({fillet_mm:g} mm): the load is checked "
                         "across the boss between the two")
    top = base_mm + floor_mm + hole["depth_mm"]
    dims = {"outside": outside_mm, "loaded": loaded, "hole": hole["diameter_mm"], "top": top,
            "tip": top - ins.length_mm, "pocket": top - hole["depth_mm"], "base": base_mm,
            "base_outside": base_outside_mm, "length": ins.length_mm, "fillet": fillet_mm}
    s = cq.Workplane("XY").circle(base_outside_mm / 2).extrude(base_mm)
    s = s.union(cq.Workplane("XY").circle(outside_mm / 2).extrude(top))
    root = outside_mm / 2 + 0.01                            # by its bounding box: the base's rim has the same centre
    s = s.edges(cq.selectors.BoxSelector((-root, -root, base_mm - 0.01), (root, root, base_mm + 0.01),
                                         boundingbox=True)).fillet(fillet_mm)
    bore = lambda z0, z1, dia: cq.Workplane("XY").workplane(offset=z0).circle(dia / 2).extrude(z1 - z0)
    s = s.cut(bore(dims["pocket"], dims["tip"], dims["hole"]))
    # not cleaned: where the hole's wall is loaded, the part beside the insert stays a face of its own
    return s.cut(bore(dims["tip"], top, loaded), clean=False), dims


def shear_lag(load: str, loaded_mm: float, outside_mm: float, length_mm: float, nu: float) -> Dict[str, float]:
    """How unevenly a rigid insert loads its interface, by the bar on a shear bed (Volkersen's shear lag), with
    x = L sqrt(k / S): ``peak_over_mean`` = x coth x at the tip, and ``load_centre`` = tanh(x / 2) / x, how far from the
    tip the load's centre sits, as a share of the insert's length (0.5 when it is even). The boss's wall is the bar
    (S = E A, or G J in torsion), and the plastic from the interface to the wall's mid-area radius the bed
    (k = 2 pi G / ln(rm / R), or 4 pi G R^2 rm^2 / (rm^2 - R^2)). An estimate for a wall much thinner than the insert is
    long, held at the tip's end and free at the top."""
    R, ro = loaded_mm / 2, outside_mm / 2
    rm, G = math.sqrt((R * R + ro * ro) / 2), 1 / (2 * (1 + nu))                      # per unit E
    if load == "pull":
        k, S = 2 * math.pi * G / math.log(rm / R), math.pi * (ro * ro - R * R)
    else:
        k, S = 4 * math.pi * G * R * R * rm * rm / (rm * rm - R * R), G * math.pi / 2 * (ro ** 4 - R ** 4)
    x = length_mm * math.sqrt(k / S)
    return {"peak_over_mean": x / math.tanh(x), "load_centre": math.tanh(x / 2) / x}


def _boss_map(dims: Dict[str, float], step: float):
    """Cell centres (r, z) of the boss's half section, inside the plastic."""
    ro, rb = dims["outside"] / 2, dims["base_outside"] / 2
    r, z = np.meshgrid(np.arange(step / 2, rb, step), np.arange(step / 2, dims["top"], step))
    hole = ((r < dims["loaded"] / 2) & (z > dims["tip"])) | ((r < dims["hole"] / 2) & (z > dims["pocket"]))
    f, zb = dims["fillet"], dims["base"]
    root = (r < ro + f) & (z < zb + f) & (np.hypot(r - ro - f, z - zb - f) > f)
    return r, z, ~hole & ((z < zb) | (r < ro) | root)


def boss_study(insert_key: str = "mcmaster-94459A140", load: str = "pull", amount: Optional[float] = None,
               interface: str = "rigid", boss_outside_mm: float = 9.5, filament: str = "pla-bambu-basic",
               mesh_mm: float = 0.8, corner_mm: Optional[float] = None, map_mm: Optional[float] = None
               ) -> Dict[str, Any]:
    """An insert pulled out of its printed boss (``pull``: ``amount`` in N, along +z, towards the head) or turned in
    it (``torque``: N m, about +z). ``amount`` defaults to the calibrated capacity's low end in ``filament`` over
    ``inserts.MARGIN``, the most the joint check passes. Layers lie flat (normal z: an upright boss). ``interface`` is
    ``rigid`` or ``uniform`` (the module's notes). An insert whose knurl was not read is loaded on the printed hole's wall,
    where the bond can read low and ``bond_limit`` high: read ``case["loaded_face"]`` and ``WALL_SHIFT``.
    ``mesh_mm`` is the element round the insert and ``corner_mm`` the one at its tip (default a tenth of ``mesh_mm``).

    Returns the converging numbers (``values``), the singular ``peak_mpa``, the closed forms beside them
    (``closed_form``), the ``equilibrium`` of the reactions and of the stress across a section, the shear along the
    insert (``profile``), with ``map_mm`` a half-section map of the bond utilisation, and the solved ``study``."""
    if load not in LOADS:
        raise ValueError(f"load must be one of {LOADS}, not {load!r}")
    if interface not in INTERFACES:
        raise ValueError(f"interface must be one of {INTERFACES}, not {interface!r}")
    mat, corner = _plastic(filament), _corner(corner_mm, mesh_mm)
    ins = I.insert(insert_key)
    cap = I.capacity(ins, filament)["pull_out" if load == "pull" else "torque_out"]
    F = float(cap["low"] / I.MARGIN if amount is None else amount)
    if not (math.isfinite(F) and F > 0):
        raise ValueError(f"amount must be above 0, not {amount!r}")
    solid, d = boss_solid(ins, boss_outside_mm)
    R, L = d["loaded"] / 2, d["length"]
    wall = in_box((-R - 1e-3, -R - 1e-3, d["tip"] - 1e-3), (R + 1e-3, R + 1e-3, d["top"] + 1e-3))
    knurl = lambda f: f.kind == "Cylinder" and wall(f)
    # mesh_mm round the insert, twice that in the base, which only has to carry the load away, and corner_mm where the
    # insert's tip ends on the plastic, the singular corner that the other numbers' error comes from
    ball = ((0.0, 0.0, (d["tip"] + d["top"]) / 2), math.hypot(L / 2, R) + 1.0, mesh_mm)
    st = Study(solid, mat, mesh_mm=2 * mesh_mm, name=f"{ins.thread} insert, {load}",
               refine=[ball, *_edge(R, d["tip"], corner)])
    st.fix(plane_at(2, 0.0))
    if interface == "rigid":
        st.move(knurl, by_mm=(0, 0, _TRAVEL_MM)) if load == "pull" else st.move(knurl, turn_rad=_TURN_RAD)
    elif load == "pull":
        st.force(knurl, (0, 0, F))
    else:
        st.torque(knurl, (0, 0, 0), (0, 0, 1), F)
    res = st.solve()

    # scale the solved field to the load: 1 where the load itself was applied
    x, moved, push = st.face_forces(knurl)
    if interface == "rigid":
        m = res["moves"][0]
        got = m["force_n"][2] if load == "pull" else m["moment_nm"][2]
        k = F / got
        travel = k * (_TRAVEL_MM if load == "pull" else _TURN_RAD)
    else:
        # the wall's mean travel over its area, from the work the load does: a mean over nodes would lean to the fine corner
        k, travel = 1.0, float(np.sum(push * moved)) / (F if load == "pull" else 1000 * F)
    base = st.reaction(plane_at(2, 0.0))
    net_f, net_m = (np.asarray(base[q]) * k for q in ("force_n", "moment_nm"))

    # where along the insert the load enters: its first moment, which quadratic elements carry exactly
    if interface == "rigid":
        part, h = push[:, 2] if load == "pull" else x[:, 0] * push[:, 1] - x[:, 1] * push[:, 0], x[:, 2]
        centre = float(np.sum(part * (h - d["tip"])) / np.sum(part) / L)
    else:
        centre = 0.5

    # the shear one line width into the plastic, along the insert, from just below its tip to the joint face
    n, below = 48, 1.0
    z = d["tip"] - below + (np.arange(n) + 0.5) * (L + below) / n
    sig = ring_stress(st, np.full(n, R + OFFSET_MM), z) * k
    comp = 2 if load == "pull" else 1
    tau = np.nanmean(sig[:, :, 0, comp], axis=1)
    bond = _bond(sig, mat)
    # pulled up (or turned with +z), the insert drags the plastic outside it along: tau on the outward face is negative
    shear = -tau
    mean = (fx.insert_shear_force(1.0, 1.0, 1.0, 1.0) if load == "pull" else fx.insert_shear_torque(1.0, 1.0, 1.0, 1.0))
    tau_mean = F / (mean * d["loaded"] * L) if load == "pull" else F * 1000 / (mean * d["loaded"] ** 2 * L)
    zc = (d["base"] + d["fillet"] + d["pocket"]) / 2
    cut = _section(st, 0.0, boss_outside_mm / 2, zc)
    carried = k * (cut["force_n"] if load == "pull" else cut["torque_nmm"] / 1000.0)

    at = int(np.nanargmax(bond))
    stiff = F / travel
    values = {"stiffness_kn_per_mm" if load == "pull" else "stiffness_nm_per_deg":
              stiff / 1000 if load == "pull" else stiff * math.pi / 180,
              "shear_peak_mpa": float(np.nanmax(shear)), "bond_peak": float(bond[at]), "load_centre": centre}
    lag = (shear_lag(load, d["loaded"], boss_outside_mm, L, mat.nu) if interface == "rigid" else
           {"peak_over_mean": 1.0, "load_centre": 0.5})
    out = {
        "case": {"insert": insert_key, "load": load, "amount": F, "unit": "N" if load == "pull" else "N m",
                 "interface": interface, "boss_outside_mm": boss_outside_mm, "loaded_mm": d["loaded"],
                 "loaded_face": loaded_face(ins, boss_outside_mm)[1], "material": mat.name, "filament": filament,
                 "mesh_mm": mesh_mm, "corner_mm": corner, "offset_mm": OFFSET_MM},
        "values": values, "peak_mpa": res["max_von_mises_mpa"] * k,
        "bond_peak_at_mm": float(z[at] - d["tip"]),
        "closed_form": {"shear_mean_mpa": tau_mean, "shear_peak_mpa": tau_mean * lag["peak_over_mean"], **lag},
        # the load at which the bond one line in reaches the material's allowable, beside the calibrated capacity
        "bond_limit": F / float(bond[at]), "capacity": dict(cap),
        "equilibrium": {"reaction_force_n": net_f.tolist(), "reaction_moment_nm": net_m.tolist(),
                        "section_carries": carried, "section_z_mm": zc},
        "profile": {"from_tip_mm": (z - d["tip"]).tolist(), "shear_mpa": shear.tolist(), "bond": bond.tolist()},
        "dims_mm": d, "mesh": {"tets": res["mesh"]["tets"], "mesher": res["mesh"]["mesher"]},
        "material_data": res["material_data"], "limits": LIMITS, "study": st}
    if map_mm:
        r, zz, inside = _boss_map(d, map_mm)
        u = np.full(r.shape, np.nan)
        u[inside] = _bond(ring_stress(st, r[inside], zz[inside], _MAP_ANGLES) * k, mat)
        out["map"] = {"step_mm": map_mm, "bond": u}
    return out


# ----------------------------------------------------------------------------- the clamped joint

def _pressed(solid, mat: Material, length: float, face_mm: float, mesh_mm: float, corner_mm: Optional[float], name: str):
    """A part between a flat rigid support (z = 0) and a rigid face ``face_mm`` across pressed onto its top, neither
    slipping. Returns (study, stiffness in N/mm, the scale from the solved field to 1 N, its equilibrium per N)."""
    # mesh_mm under the face, twice that outside it, and corner_mm at the face's edge
    ball = ((0.0, 0.0, length / 2), math.hypot(length, face_mm) / 2 + 0.5, mesh_mm)
    r = face_mm / 2 + 1e-3
    head = in_box((-r, -r, length - 1e-3), (r, r, length + 1e-3))
    st = Study(solid, mat, mesh_mm=2 * mesh_mm, name=name,
               refine=[ball, *(_edge(face_mm / 2, length, corner_mm) if corner_mm else ())])
    st.fix(plane_at(2, 0.0)).move(head, by_mm=(0, 0, -_TRAVEL_MM))
    push = -st.solve()["moves"][0]["force_n"][2]
    base = np.asarray(st.reaction(plane_at(2, 0.0))["force_n"]) / push
    return st, push / _TRAVEL_MM, 1.0 / push, base.tolist()


def clamp_study(thread: str = "M4", thickness_mm: float = 6.0, preload_n: float = 1600.0,
                limiter_key: Optional[str] = None, shortfall_mm: float = 0.0, head_washer: str = "iso7089",
                outside_mm: float = 20.0, filament: str = "pla-bambu-basic", mesh_mm: float = 0.8,
                corner_mm: Optional[float] = None, map_mm: Optional[float] = None) -> Dict[str, Any]:
    """A printed plate clamped to a flat metal face by a screw through a washer, with no limiter or with a catalogue
    one (its body as a plain tube, a slip fit in the hole) that is ``shortfall_mm`` shorter than the plate. The head
    first squeezes the plate by the shortfall, then both share the rest by stiffness. ``mesh_mm`` is the element under the
    washer and ``corner_mm`` the one at its edge (default a tenth of it).

    The plastic stays linear: past its compressive strength (``bearing_mpa`` against twice ``bearing_limit_mpa``) it
    crushes, and the numbers only say that it does. Returns the share of the preload the plastic carries and its
    stresses (``values``), the singular ``peak_mpa``, the closed forms beside them, the ``equilibrium`` and the solved
    studies (``study``, ``limiter_study``)."""
    mat, corner = _plastic(filament), _corner(corner_mm, mesh_mm)
    cq = require("cadquery", "the clamped plate")
    for nm, v, least in (("thickness_mm", thickness_mm, True), ("preload_n", preload_n, True),
                         ("shortfall_mm", shortfall_mm, False)):
        if not (isinstance(v, (int, float)) and math.isfinite(v) and (v > 0 if least else v >= 0)):
            raise ValueError(f"{nm} must be a finite number {'above' if least else 'of at least'} 0, not {v!r}")
    lim = I.limiter(limiter_key) if limiter_key else None
    if lim is None and shortfall_mm:
        raise ValueError("shortfall_mm is a limiter's: give limiter_key")
    if shortfall_mm >= thickness_mm:
        raise ValueError(f"shortfall_mm ({shortfall_mm:g}) must be under thickness_mm ({thickness_mm:g}): no limiter is left")
    if lim is not None and lim.thread != thread.upper():
        raise ValueError(f"limiter {lim.key} is for {lim.thread}, the screw is {thread}")
    face = I.washer(head_washer, thread)["d2_min_mm"]
    hole = I.CLEARANCE_MM[thread.upper()] if lim is None else lim.knurl_mm + I.CAD_ALLOWANCE_MM[1]
    if not hole < face < outside_mm:
        raise ValueError(f"the washer ({face:g} mm) must reach past the hole ({hole:g} mm) and stay on the plate "
                         f"({outside_mm:g} mm)")
    t, F = float(thickness_mm), float(preload_n)
    ring = lambda do, di, h: cq.Workplane("XY").circle(do / 2).circle(di / 2).extrude(h)
    plate = ring(outside_mm, face, t).val().fuse(ring(face, hole, t).val())   # not cleaned: the washer's face stays
    st, kp, per_n, base = _pressed(plate, mat, t, face, mesh_mm, corner, "clamped plate")
    kl, lst, lim_mat = 0.0, None, None
    if lim is not None:
        lim_mat = Material(f"limiter ({lim.material})", lim.modulus_pa / 1e6, I.POISSON_METAL[lim.material], 1.0, 1.0,
                           lim.source)
        lst, kl, _, lbase = _pressed(ring(lim.body_mm, lim.bore_mm, t - shortfall_mm), lim_mat, t - shortfall_mm,
                                     lim.body_mm, 2 / 3 * mesh_mm, None, "limiter")
    seated = lim is not None and kp * shortfall_mm < F
    travel = (F + kl * shortfall_mm) / (kp + kl) if seated else F / kp
    Fp = kp * travel if seated else F
    Fl = F - Fp
    k = Fp * per_n

    A = math.pi / 4 * (face ** 2 - hole ** 2)
    n = 12
    e = np.linspace(hole / 2, face / 2, n + 1)
    rm = np.sqrt((e[1:] ** 2 + e[:-1] ** 2) / 2)
    mid = -np.nanmean(ring_stress(st, rm, t / 2), axis=1)[:, 2, 2] * k
    E = mat.E_mpa
    # the same relations inserts.check_clamp uses, on the same faces
    k_col = E * A / t
    k_cone = fx.frustum_stiffness(E * 1e6, t * MM, face * MM, hole * MM) / 1e3     # N/m to N/mm
    k_lim = lim_mat.E_mpa * math.pi / 4 * (lim.body_mm ** 2 - lim.bore_mm ** 2) / (t - shortfall_mm) if lim else 0.0

    def share(kq: float) -> float:
        if not lim:
            return 1.0
        first = fx.limiter_plastic_load(shortfall_mm * MM, kq * 1e3, F)
        return (first + (F - first) * kq / (kq + k_lim)) / F

    values = {"plate_stiffness_kn_per_mm": kp / 1000, "plastic_share": Fp / F, "travel_um": travel * 1000,
              "mid_plane_mpa": float(np.average(mid, weights=np.diff(e ** 2)))}     # over the area under the washer
    if lim:
        values["limiter_stiffness_kn_per_mm"] = kl / 1000
    out = {
        "case": {"thread": thread.upper(), "thickness_mm": t, "preload_n": F, "limiter": limiter_key,
                 "shortfall_mm": shortfall_mm, "washer": head_washer, "face_mm": face, "hole_mm": hole,
                 "outside_mm": outside_mm, "material": mat.name, "filament": filament, "mesh_mm": mesh_mm,
                 "corner_mm": corner},
        "values": values, "peak_mpa": st.result["max_von_mises_mpa"] * k, "seated": seated if lim else None,
        "plastic_load_n": Fp, "limiter_load_n": Fl,
        "bearing_mpa": fx.annulus_stress(Fp, face * MM, hole * MM) / 1e6,
        "bearing_limit_mpa": I.bearing_strength(filament) / I.MARGIN / 1e6,
        "limiter_wall_mpa": fx.annulus_stress(Fl, lim.body_mm * MM, lim.bore_mm * MM) / 1e6 if lim else None,
        "closed_form": {"plate_column_kn_per_mm": k_col / 1000, "plate_cone_kn_per_mm": k_cone / 1000,
                        "limiter_kn_per_mm": k_lim / 1000 if lim else None,
                        "plastic_share": {"column": share(k_col), "cone": share(k_cone)}},
        "equilibrium": {"plate_base_per_n": base, "limiter_base_per_n": lbase if lim else None,
                        "section_carries_n": -k * _section(st, hole / 2, outside_mm / 2, t / 2, rings=48)["force_n"],
                        "loads_sum_n": Fp + Fl},
        "mesh": {"tets": st.result["mesh"]["tets"], "mesher": st.result["mesh"]["mesher"]},
        "material_data": st.result["material_data"], "limits": LIMITS, "study": st, "limiter_study": lst}
    if map_mm:
        r, z = np.meshgrid(np.arange(map_mm / 2, outside_mm / 2, map_mm), np.arange(map_mm / 2, t, map_mm))
        inside, v = r > hole / 2, np.full(r.shape, np.nan)
        v[inside] = -np.nanmean(ring_stress(st, r[inside], z[inside], _MAP_ANGLES), axis=1)[:, 2, 2] * k
        out["map"] = {"step_mm": map_mm, "squeeze_mpa": v}
    return out


# ----------------------------------------------------------------------------- does the answer add up

def problems(result: Dict[str, Any], tolerance: float = TOLERANCE) -> List[str]:
    """What does not add up in a boss_study or clamp_study result, one sentence each (none: an empty list). The support
    has to push back with the load, the same size and the other way, with nothing sideways; the stress across a section
    has to carry it; the load has to go the way it was asked to; and a limiter has to take some of the clamp."""
    eq, case, out = result["equilibrium"], result["case"], []
    if "load" in case:
        F, pull = case["amount"], case["load"] == "pull"
        back = eq["reaction_force_n" if pull else "reaction_moment_nm"]
        if abs(back[2] + F) > 1e-3 * F:
            out.append(f"the support pushes back with {back[2]:.4g} {case['unit']} along the axis, not {-F:.4g}: the "
                       "load is missing, or points the wrong way")
        if max(abs(back[0]), abs(back[1])) > 0.01 * F:
            out.append("the support also pushes sideways: the load is not along the axis")
        if abs(eq["section_carries"] - F) > tolerance * F:
            out.append(f"the stress across the boss's floor carries {eq['section_carries']:.4g} {case['unit']}, not "
                       f"{F:.4g}: mesh finer, or check the load")
        return out
    F, Fp = case["preload_n"], result["plastic_load_n"]
    for who in ("plate", "limiter"):
        base = eq[f"{who}_base_per_n"]
        if base and (abs(base[2] - 1) > 1e-3 or max(abs(base[0]), abs(base[1])) > 0.01):
            out.append(f"the {who}'s two ends do not push equally")
    if abs(eq["section_carries_n"] - Fp) > tolerance * Fp:
        out.append(f"the stress across the plate's middle carries {eq['section_carries_n']:.4g} N, not {Fp:.4g}")
    if abs(eq["loads_sum_n"] - F) > 1e-6 * F:
        out.append("the plastic's and the limiter's loads do not add up to the preload")
    if case["limiter"] and not result["limiter_load_n"] > 0:
        out.append(f"the limiter takes no load: the plastic, squeezed {result['values']['travel_um']:.0f} um by the whole "
                   f"preload, never lets the head reach it ({case['shortfall_mm']:g} mm short)")
    return out


# ----------------------------------------------------------------------------- convergence

def _left(v: Sequence[float], sizes: Sequence[float]) -> Optional[float]:
    """How much of the last value is still to settle, as a share of it, from the last three; None when they do not say.

    A singular corner of element size s leaves an error that falls as s to some power, so each step is q times the one
    before and what is left is the last step times q / (1 - q). q is read off the last two steps, but never taken below
    what size^SLOWEST gives, since one small step can be luck. Steps that do not shrink have no limit to point at, and a
    step of exactly nothing after one that moved is a coincidence or a mesh that did not change: None, unless the whole
    ladder moved less than NOISE, where the steps are the mesh's scatter: four times the larger one (q = 0.8)."""
    d1, d2 = abs(v[-2] - v[-3]), abs(v[-1] - v[-2])
    if d1 == d2 == 0:                                         # the mesh does not touch it
        return 0.0
    size = abs(v[-1])
    if not size:
        return None
    if 0 < d2 < d1:
        q = max(d2 / d1, (sizes[-1] / sizes[-2]) ** SLOWEST)
    elif max(v) - min(v) <= NOISE * size:
        q, d2 = 0.8, max(d1, d2)
    else:
        return None
    return q / (1 - q) * d2 / size


def ladder(run: Callable[[float], Dict[str, Any]], sizes_mm: Sequence[float], tolerance: float = TOLERANCE
           ) -> Dict[str, Any]:
    """Run a study on three or more meshes, each finer than the last. ``run`` takes one size (``corner_mm``, say) and the
    sizes should fall by the same factor each time. ``values`` has each of its numbers per mesh, the ``change`` on the last
    step and the ``error``: the share of the finest value estimated still to settle, or None when the steps do not shrink,
    which tells nothing. A value has ``converged`` when that estimate exists and is within ``tolerance``. It is an
    estimate from three numbers, not a bound, and it sees only what the ladder refines.

    ``peak`` is the singular corner's stress the same way, never a result: its ``converged`` is always false, since
    meshes can agree at a singular corner by chance. ``converged`` is true when every value (not the peak) settled;
    ``finest`` is the last run."""
    h = [float(x) for x in sizes_mm]
    if len(h) < 3 or any(b >= a for a, b in zip(h, h[1:])):
        raise ValueError(f"sizes_mm must be at least three sizes, each finer than the last, not {sizes_mm!r}: two cannot "
                         "show whether the steps shrink")
    runs = []
    for x in h:
        if runs:                                        # one solved study at a time: the fine ones fill the memory
            for k in ("study", "limiter_study", "map"):
                runs[-1].pop(k, None)
        runs.append(run(x))

    def row(v):
        left = _left(v, h)
        return {"at": v, "change": (v[-1] - v[-2]) / v[-2] if v[-2] else 0.0, "error": left,
                "converged": left is not None and left <= tolerance}
    values = {k: row([r["values"][k] for r in runs]) for k in runs[0]["values"]}
    return {"sizes_mm": h, "tets": [r["mesh"]["tets"] for r in runs], "values": values,
            "peak": {**row([r["peak_mpa"] for r in runs]), "error": None, "converged": False, "singular": True},
            "tolerance": tolerance, "converged": all(v["converged"] for v in values.values()), "finest": runs[-1]}
