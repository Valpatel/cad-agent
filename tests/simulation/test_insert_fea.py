"""The insert and limiter recipes (cadagent.simulation.insert_fea) and the committed run behind the inserts page's figure.

Coarse meshes, a few seconds each. What the answers are held to does not come from the recipe: exact elasticity for a
twisted sleeve, equilibrium, the closed forms in cadagent.formulas, and the committed fine-mesh run. Each defect a
result must not hide (a load the wrong way, a load left off, a limiter that is not there) is planted here.
"""
import copy
import dataclasses
import html
import json
import math
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from cadagent import formulas as fx
from cadagent.mechanical import inserts as I

ROOT = Path(__file__).resolve().parents[2]
QUICK = dict(mesh_mm=1.2, corner_mm=0.4)                          # balances and scales; its numbers are not settled
RECORD = ROOT / "docs" / "img" / "inserts" / "insert-fea.json"
TOOL = ROOT / "tools" / "figures" / "insert_fea_figure.py"
INSERT, LIMITER = "mcmaster-94459A140", "spirol-cl6000-m4"


@pytest.fixture(scope="module")
def record():
    return json.loads(RECORD.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def F():
    for name in ("cadquery", "gmsh", "skfem"):
        pytest.importorskip(name)
    from cadagent.simulation import insert_fea
    return insert_fea


@pytest.fixture(scope="module")
def sleeve(F):
    """A plastic sleeve held on its outside and turned by its bore, solved once."""
    import cadquery as cq
    from cadagent.simulation.fea import MATERIALS, Study, in_box
    ri, ro, L = 3.0, 6.0, 8.0
    bore = in_box((-ri - .01, -ri - .01, -.01), (ri + .01, ri + .01, L + .01))
    outer = lambda f: f.kind == "Cylinder" and not bore(f)
    st = Study(cq.Workplane("XY").circle(ro).circle(ri).extrude(L), MATERIALS["pla"], mesh_mm=0.8)
    st.fix(outer).move(bore, turn_rad=1e-3)
    st.solve()
    return st, bore, outer, ri, ro, L


# ----------------------------------------------------------------------------- Study.move, reaction and stress_at

def test_a_turned_sleeve_matches_exact_elasticity(sleeve):
    st, bore, outer, ri, ro, L = sleeve
    G = st.material.E_mpa / (2 * (1 + st.material.nu))
    torque = 4 * math.pi * G * L * 1e-3 * ri ** 2 * ro ** 2 / (ro ** 2 - ri ** 2) / 1000       # N m
    got = st.reaction(bore)
    assert got["moment_nm"][2] == pytest.approx(torque, rel=0.01)              # the sleeve's facets, not the solver
    assert st.reaction(outer)["moment_nm"][2] == pytest.approx(-got["moment_nm"][2], rel=1e-6)
    assert np.allclose(got["force_n"], 0, atol=1e-2 * torque * 1000 / ro)
    assert st.result["moves"][0]["moment_nm"] == pytest.approx(got["moment_nm"])
    # the shear at a point: tau = T / (2 pi r^2 L), the same along the sleeve
    r = 4.4
    sig = st.stress_at([(r, 0.1, L / 2)])[0]
    assert abs(sig[0, 1]) == pytest.approx(torque * 1000 / (2 * math.pi * r ** 2 * L), rel=0.02)


def test_a_reaction_s_moment_is_about_the_point_asked(F):
    """A cube held at its foot and pulled sideways at its top: the moment that holds it, worked by hand about points off it."""
    import cadquery as cq
    from cadagent.simulation.fea import MATERIALS, Study, plane_at
    st = Study(cq.Workplane("XY").box(6, 6, 6), MATERIALS["pla"], mesh_mm=4.0)
    st.fix(plane_at(2, -3.0)).force(plane_at(2, 3.0), (30.0, 0.0, 0.0)).solve()
    foot = lambda p: st.reaction(plane_at(2, -3.0), about=p)["moment_nm"]
    # the 30 N act at (0, 0, 3), so about p the support gives minus (r x F): 0.03 kN mm for each mm of arm
    assert foot((0, 0, 0)) == pytest.approx([0, -0.09, 0], abs=1e-5)
    assert foot((0, 0, -3.0)) == pytest.approx([0, -0.18, 0], abs=1e-5)
    assert foot((7.0, 5.0, 3.0)) == pytest.approx([0, 0, -0.15], abs=1e-5)


def test_face_forces_add_up_to_the_reaction_and_the_work(sleeve):
    import cadquery as cq
    from cadagent.simulation.fea import MATERIALS, Study, plane_at
    st, bore, _, ri, _, _ = sleeve
    x, moved, push = st.face_forces(bore)
    assert np.hypot(x[:, 0], x[:, 1]) == pytest.approx(ri, abs=0.05)              # the bore's nodes, turned by 0.001
    assert moved == pytest.approx(1e-3 * np.c_[-x[:, 1], x[:, 0], 0 * x[:, 2]], abs=1e-9)
    got = st.reaction(bore)
    assert push.sum(axis=0) == pytest.approx(got["force_n"], abs=1e-9)
    assert np.cross(x, push).sum(axis=0) / 1000 == pytest.approx(got["moment_nm"])
    # a block pulled by its top, F = 30 N: the loaded face carries it, and the work is F times the mean travel, near F L / (E A)
    st = Study(cq.Workplane("XY").box(6, 6, 30), MATERIALS["pla"], mesh_mm=3.0)
    with pytest.raises(RuntimeError, match="solve"):
        st.face_forces(plane_at(2, 15.0))
    st.fix(plane_at(2, -15.0)).force(plane_at(2, 15.0), (0, 0, 30.0)).solve()
    x, moved, push = st.face_forces(plane_at(2, 15.0))
    assert x[:, 2] == pytest.approx(15.0) and push.sum(axis=0) == pytest.approx([0, 0, 30.0], abs=1e-6)
    assert np.sum(push * moved) / 30.0 == pytest.approx(30.0 * 30.0 / (st.material.E_mpa * 36.0), rel=0.03)


def test_stress_at_reads_the_corners_and_nothing_outside(sleeve):
    st = sleeve[0]
    e = 17
    assert st.stress_at(st.points[st.tets[e]].mean(axis=0))[0] == pytest.approx(st.sig_corner[e].mean(axis=0))
    assert np.isnan(st.stress_at([(0, 0, 4.0), (50, 0, 0)])).all()             # in the bore, and far away


def test_a_turn_is_about_its_point(F):
    """Turned about p by t: every point also moves by -t a x p against a turn about the origin."""
    import cadquery as cq
    from cadagent.simulation.fea import MATERIALS, Study, plane_at
    p, axis, turn, got = np.array([5.0, -2.0, 1.0]), np.array([0.0, 0.0, 1.0]), 1e-3, []
    for kw in (dict(point=p), dict(by_mm=-turn * np.cross(axis, p)), {}):
        st = Study(cq.Workplane("XY").box(6, 6, 6), MATERIALS["pla"], mesh_mm=4.0)
        st.fix(plane_at(2, -3.0)).move(plane_at(2, 3.0), turn_rad=turn, axis=axis, **kw).solve()
        got.append(st.reaction(plane_at(2, 3.0))["force_n"])
    assert np.linalg.norm(got[0]) > 10 and np.linalg.norm(got[2]) < 1           # about its own middle it only twists
    assert got[0] == pytest.approx(got[1], rel=1e-6, abs=1e-3)


def test_move_refuses_a_part_torn_at_a_shared_edge(F):
    import cadquery as cq
    from cadagent.simulation.fea import MATERIALS, Study, plane_at
    st = Study(cq.Workplane("XY").box(6, 6, 6), MATERIALS["pla"], mesh_mm=4.0)
    st.fix(plane_at(2, -3.0)).move(plane_at(0, 3.0), by_mm=(1e-3, 0, 0))
    with pytest.raises(ValueError, match="shares an edge"):
        st.solve()
    with pytest.raises(ValueError, match="finite"):
        st.move(plane_at(0, 3.0), by_mm=(math.nan, 0, 0))


def test_converge_carries_a_move_over(sleeve):
    import warnings
    st = sleeve[0]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        st.converge(0.9)
    assert st.finer.result["moves"][0]["moment_nm"][2] == pytest.approx(st.result["moves"][0]["moment_nm"][2], rel=0.02)


# ----------------------------------------------------------------------------- the boss

@pytest.mark.parametrize("load, interface", [("pull", "rigid"), ("pull", "uniform"), ("torque", "rigid"),
                                              ("torque", "uniform")])
def test_the_boss_balances_and_the_committed_run_agrees(F, record, load, interface):
    lad = record["cases"][f"{load}-{interface}"]["ladder"]
    out = F.boss_study(INSERT, load, interface=interface, mesh_mm=lad["mesh_mm"][0], corner_mm=lad["sizes_mm"][0])
    assert F.problems(out) == []
    for name, value in out["values"].items():                     # the record's first mesh, solved again
        assert value == pytest.approx(lad["values"][name]["at"][0], rel=0.03), name
    # the shear model's stress is this one averaged over the knurl; one line in, on a larger cylinder, it reads lower
    mean = out["closed_form"]["shear_mean_mpa"]
    R = out["dims_mm"]["loaded"] / 2
    if interface == "uniform":
        mid = np.interp(3.5, out["profile"]["from_tip_mm"], out["profile"]["shear_mpa"])
        assert 0.85 * mean * (R / (R + F.OFFSET_MM)) ** (1 if load == "pull" else 2) < mid < mean


def test_the_boss_is_the_solid_it_says(F):
    s, d = F.boss_solid(I.insert(INSERT), 9.5)
    disc = lambda dia, h: math.pi * dia ** 2 / 4 * h
    f = d["fillet"]                                                # the root's fillet only, by Pappus
    root = (1 - math.pi / 4) * f ** 2 * 2 * math.pi * (d["outside"] / 2 + f * (10 - 3 * math.pi) / (12 - 3 * math.pi))
    want = (disc(d["base_outside"], d["base"]) + disc(d["outside"], d["top"] - d["base"]) + root
            - disc(d["loaded"], d["length"]) - disc(d["hole"], d["tip"] - d["pocket"]))
    assert s.val().Volume() == pytest.approx(want, rel=1e-6)


@pytest.mark.parametrize("key", sorted(I.INSERTS))
def test_every_catalogue_insert_solves_in_its_own_boss(F, key):
    ins = I.insert(key)
    L, hole, boss = ins.length_mm, I.hole_design(ins)["diameter_mm"], I.boss_design(ins)["outside_mm"]
    for load in F.LOADS:
        out = F.boss_study(key, load, boss_outside_mm=boss, mesh_mm=L / 4, corner_mm=L / 12)
        assert F.problems(out) == [] and out["values"]["stiffness_kn_per_mm" if load == "pull" else "stiffness_nm_per_deg"] > 0
        assert 0.2 < out["values"]["load_centre"] < 0.4                         # the tip end carries more than its share
    case, st = out["case"], out["study"]
    read = bool(ins.outer_mm)
    assert case["loaded_mm"] == (ins.outer_mm if read else hole)
    assert case["loaded_face"].startswith("the knurl's crests" if read else "the printed hole's wall") and (
        read or "was not read" in case["loaded_face"])
    moved = [f for f in st.faces if f.tag in st.moves[0].faces]                 # that cylinder, over the length, no more
    assert sum(f.area for f in moved) == pytest.approx(math.pi * case["loaded_mm"] * L, rel=1e-6)


def test_a_knurl_inside_the_printed_hole_loads_the_wall(F):
    at, why = F.loaded_face(dataclasses.replace(I.insert(INSERT), outer_mm=4.1))
    assert at == 4.2 and "4.1 mm) are inside it" in why


def test_loading_the_hole_s_wall_can_read_low_and_the_result_says_so(F, monkeypatch):
    """The M3's crests are read, 4.72 mm. Take that away and the wall is loaded, 4.2 mm: in a thin boss, evenly turned, the
    bond then reads low and its limit high, and a rigid pull the other way."""
    real, thin = I.insert(INSERT), dict(boss_outside_mm=6.42, mesh_mm=1.2, corner_mm=0.3)
    cases = (("torque", "uniform"), ("pull", "rigid"))
    crests = [F.boss_study(INSERT, a, interface=b, amount=1.0, **thin) for a, b in cases]
    monkeypatch.setattr(I, "insert", lambda key: dataclasses.replace(real, outer_mm=None))
    wall = [F.boss_study(INSERT, a, interface=b, amount=1.0, **thin) for a, b in cases]
    even, rigid = (w["values"]["bond_peak"] / c["values"]["bond_peak"] for w, c in zip(wall, crests))
    assert 0.75 < even < 0.92 and 1.1 < rigid < 1.3
    assert 1.05 < wall[0]["bond_limit"] / crests[0]["bond_limit"] < 4 / 3
    for (_, how), w, c in zip(cases, wall, crests):                 # and inside the bounds the text quotes, both ways
        for q, k in (("bond", "bond_peak"), ("shear", "shear_peak_mpa")):
            low, high = F.WALL_SHIFT[how][q]
            assert low < w["values"][k] / c["values"][k] < high, (how, q)
    for out in wall:
        said = out["case"]["loaded_face"]
        assert "0.7 to 1.3 times the crests' value with the load spread evenly, so bond_limit can be 43 % too high" in said
        assert "0.95 to 1.4 times the crests' value with a rigid insert, so bond_limit can be 6 % too high" in said
        assert "crests 0.4 to 0.8 mm wider than the hole and a boss of at least 6.68 mm" in said in said
        assert "This boss, 6.42 mm, is thinner than that: those bounds do not hold" in said
    wide = F.loaded_face(dataclasses.replace(real, outer_mm=None), 6.68)[1]
    assert "This boss" not in wide and "In a thinner boss or with other crests they do not hold" in wide
    assert crests[0]["case"]["loaded_face"] == "the knurl's crests"


@pytest.mark.parametrize("load, interface", [("pull", "rigid"), ("torque", "uniform")])
def test_the_bond_s_peak_is_where_it_says(F, load, interface):
    """The bond worked again from the raw stress at that height above the insert's tip, by hand: the base is 3 mm, the floor
    1.5 and the pocket 6.7, so the top is at 11.2 mm and the 5.7 mm insert's tip at 5.5. PLA's allowable is 25 MPa."""
    out = F.boss_study(INSERT, load, interface=interface, **QUICK)
    a, at = np.arange(720) * math.pi / 360, out["bond_peak_at_mm"]
    r = 4.72 / 2 + 0.42
    sig = out["study"].stress_at(np.c_[r * np.cos(a), r * np.sin(a), np.full(720, 5.5 + at)])
    if interface == "rigid":                                      # solved for 0.01 mm of travel, not for the load
        sig = sig * out["case"]["amount"] / out["study"].result["moves"][0]["force_n"][2]
    bond = np.sqrt(np.maximum(sig[:, 2, 2], 0) ** 2 + 3 * (sig[:, 0, 2] ** 2 + sig[:, 1, 2] ** 2)) / 25.0
    assert np.nanmean(bond) == pytest.approx(out["values"]["bond_peak"], rel=0.02)
    assert -1.0 < at < 1.0                                        # beside the tip, where a pulled insert loads the most


def test_a_corner_left_to_the_default_is_a_tenth_of_the_mesh(F):
    boss, clamp = F.boss_study(INSERT, mesh_mm=1.2), F.clamp_study("M4", 6.0, mesh_mm=1.2)
    for out, r, z in ((boss, 4.72 / 2, 5.5), (clamp, 8.64 / 2, 6.0)):
        assert out["case"]["corner_mm"] == pytest.approx(0.12)
        x = out["study"].points
        ring = x[(np.abs(np.hypot(x[:, 0], x[:, 1]) - r) < 1e-3) & (np.abs(x[:, 2] - z) < 1e-6)]
        assert 2 * math.pi * r / len(ring) == pytest.approx(0.12, rel=0.25)    # and the mesh has it there


def test_a_section_that_does_not_carry_the_load_is_caught(F):
    out = F.boss_study(INSERT, "pull", 100.0, **QUICK)
    assert F.problems(out) == [] and out["equilibrium"]["section_carries"] == pytest.approx(100.0, rel=0.02)
    for carried, seen in ((94.0, True), (106.0, True), (0.0, True), (96.0, False)):
        said = F.problems({**out, "equilibrium": {**out["equilibrium"], "section_carries": carried}})
        assert bool(said) == seen and all("boss's floor carries" in s for s in said)


@pytest.mark.parametrize("bad, why", [
    (dict(outside_mm=20.0, base_outside_mm=20.0), "wider than the boss"), (dict(outside_mm=6.0), "two printed lines"),
    (dict(outside_mm=9.5, floor_mm=1.0), "above the root fillet"), (dict(outside_mm=math.inf), "finite"),
    (dict(outside_mm=9.5, fillet_mm=0.0), "above 0")])
def test_a_boss_that_cannot_be_built_is_refused_with_the_reason(F, bad, why):
    with pytest.raises(ValueError, match=why):
        F.boss_solid(I.insert(INSERT), **bad)


def test_the_plastic_solved_is_the_filament_s(F):
    pla, petg = (F.boss_study(INSERT, "pull", 100.0, filament=f, **QUICK) for f in ("pla-bambu-basic", "petg-bambu-basic"))
    assert (pla["case"]["material"], petg["case"]["material"]) == ("PLA", "PETG")
    # the same load and shape: the stiffness goes with the sheets' moduli, but for a little of Poisson's ratio
    assert petg["values"]["stiffness_kn_per_mm"] / pla["values"]["stiffness_kn_per_mm"] == pytest.approx(1120 / 2060, rel=0.05)
    for run in (lambda f: F.boss_study(INSERT, filament=f), lambda f: F.clamp_study("M4", 6.0, filament=f)):
        with pytest.raises(ValueError, match="no solver material was read"):
            run("asa-bambu")
        with pytest.raises(ValueError, match="material must be one of"):
            run("pla")


def test_a_load_applied_the_wrong_way_or_left_off_is_caught(F, monkeypatch):
    from cadagent.simulation.fea import Study
    force = Study.force
    monkeypatch.setattr(Study, "force", lambda self, sel, f, **k: force(self, sel, [-v for v in f], **k))
    wrong = F.boss_study(INSERT, "pull", interface="uniform", **QUICK)
    assert any("wrong way" in p for p in F.problems(wrong))
    monkeypatch.setattr(Study, "force", lambda self, sel, f, **k: force(self, sel, [v / 2 for v in f], **k))
    assert any("load is missing" in p for p in F.problems(F.boss_study(INSERT, "pull", interface="uniform", **QUICK)))
    monkeypatch.setattr(Study, "force", lambda self, sel, f, **k: force(self, sel, (f[2], 0, 0), **k))
    assert any("sideways" in p for p in F.problems(F.boss_study(INSERT, "pull", interface="uniform", **QUICK)))


def test_the_answer_scales_with_the_load(F):
    a, b = (F.boss_study(INSERT, "pull", amount=n, **QUICK) for n in (100.0, 300.0))
    assert b["values"]["bond_peak"] == pytest.approx(3 * a["values"]["bond_peak"])
    assert b["values"]["stiffness_kn_per_mm"] == pytest.approx(a["values"]["stiffness_kn_per_mm"])
    # at its own limit the bond one line in is just at its allowable
    assert a["bond_limit"] == pytest.approx(b["bond_limit"]) == pytest.approx(100.0 / a["values"]["bond_peak"])


def test_shear_lag_goes_even_for_a_short_insert(F):
    short, long = F.shear_lag("pull", 4.72, 9.5, 0.01, 0.35), F.shear_lag("pull", 4.72, 9.5, 20.0, 0.35)
    assert short["peak_over_mean"] == pytest.approx(1.0, abs=1e-4) and short["load_centre"] == pytest.approx(0.5, abs=1e-4)
    assert long["peak_over_mean"] > 3 and long["load_centre"] < 0.2


@pytest.mark.parametrize("load", ["pull", "torque"])
def test_shear_lag_against_the_bar_and_the_bed_worked_from_scratch(F, load):
    """The bed is rings in series out to the radius that halves the wall's area; the bar on it is solved as a chain of
    springs, not with the closed form's hyperbolic functions."""
    R, ro, L, nu, n = 2.36, 4.75, 5.7, 0.35, 4000
    G, wall = 1 / (2 * (1 + nu)), math.pi * (ro ** 2 - R ** 2)
    rm = math.sqrt(R ** 2 + wall / 2 / math.pi)
    r = np.linspace(R, rm, 20001)
    ring = 1 / (2 * math.pi * G * r) if load == "pull" else 1 / (2 * math.pi * G * r ** 3)   # give per mm, unit load
    k = 1 / np.sum((ring[1:] + ring[:-1]) / 2 * np.diff(r))
    S = wall if load == "pull" else G * math.pi / 2 * (ro ** 4 - R ** 4)
    from scipy.linalg import solveh_banded
    dz = L / n                                                    # the wall in n pieces, held at the tip's end
    diag = np.full(n, 2 * S / dz + k * dz)
    diag[0], diag[-1] = 3 * S / dz + k * dz, S / dz + k * dz
    u = solveh_banded(np.vstack([np.r_[0, np.full(n - 1, -S / dz)], diag]), np.full(n, k * dz))
    q, z = 1 - u, (np.arange(n) + 0.5) * dz                       # the rigid insert moves 1: what the bed passes on
    got = F.shear_lag(load, 2 * R, 2 * ro, L, nu)
    assert got["load_centre"] == pytest.approx(np.sum(q * z) / np.sum(q) / L, rel=1e-3)
    assert got["peak_over_mean"] == pytest.approx(1 / np.mean(q), rel=1e-3)


@pytest.mark.parametrize("bad", [dict(load="push"), dict(interface="bonded"), dict(amount=0.0), dict(amount=math.nan),
                                 dict(boss_outside_mm=4.0), dict(corner_mm=2.0), dict(corner_mm=0.0)])
def test_the_boss_refuses_a_bad_case(F, bad):
    with pytest.raises(ValueError):
        F.boss_study(INSERT, **{"mesh_mm": 1.2, **bad})


# ----------------------------------------------------------------------------- the clamped joint

@pytest.fixture(scope="module")
def clamps(F):
    return {name: F.clamp_study("M4", 6.0, 1600.0, mesh_mm=0.9, corner_mm=0.2, **kw) for name, kw in (
        ("none", {}), ("flush", dict(limiter_key=LIMITER)), ("short", dict(limiter_key=LIMITER, shortfall_mm=0.15)))}


def test_the_limiter_takes_the_clamp_only_when_the_head_reaches_it(F, clamps, record):
    none, flush, short = (clamps[n] for n in ("none", "flush", "short"))
    assert F.problems(none) == F.problems(flush) == []
    assert none["plastic_load_n"] == 1600.0 and none["limiter_load_n"] == 0
    assert flush["values"]["plastic_share"] < 0.12 and flush["limiter_load_n"] > 1400
    assert short["values"]["plastic_share"] == 1.0 and short["seated"] is False
    assert any("takes no load" in p for p in F.problems(short))
    for name, out in clamps.items():
        then = record["cases"][f"clamp-{name}"]["ladder"]
        assert (then["mesh_mm"][0], then["sizes_mm"][0]) == (0.9, 0.2)
        for k, v in out["values"].items():
            assert v == pytest.approx(then["values"][k]["at"][0], rel=0.03), (name, k)


def test_the_washer_presses_with_the_plastic_s_share_only(clamps):
    for name, out in clamps.items():
        ring = math.pi / 4 * (out["case"]["face_mm"] ** 2 - out["case"]["hole_mm"] ** 2)
        assert out["bearing_mpa"] == pytest.approx(1600.0 * out["values"]["plastic_share"] / ring), name
    assert clamps["flush"]["bearing_mpa"] < clamps["none"]["bearing_mpa"] / 2


def test_the_mid_plate_squeeze_is_the_mean_over_the_washer_s_area(F, clamps):
    out = clamps["none"]
    e = np.linspace(out["case"]["hole_mm"] / 2, out["case"]["face_mm"] / 2, 41)
    r = (e[1:] + e[:-1]) / 2
    zz = np.nanmean(F.ring_stress(out["study"], r, out["case"]["thickness_mm"] / 2), axis=1)[:, 2, 2]
    per_n = out["case"]["preload_n"] / -out["study"].result["moves"][0]["force_n"][2]
    assert out["values"]["mid_plane_mpa"] == pytest.approx(-per_n * np.sum(zz * r) / np.sum(r), rel=0.005)


def test_the_closed_forms_and_pressures_beside_the_clamp_by_hand(clamps):
    """From the parts' own sizes, typed here: the washer's face is 8.64 mm across, on a 4.5 mm hole, or 7.38 + 0.3 mm round
    the limiter; its tube is 5.15 by 6.95 mm of aluminium (69 GPa). PLA: 2060 MPa, and 78.06 MPa crushes it (2 is the margin)."""
    ring = lambda do, di: math.pi / 4 * (do ** 2 - di ** 2)
    none, flush, short = (clamps[n] for n in ("none", "flush", "short"))
    assert none["closed_form"]["plate_column_kn_per_mm"] == pytest.approx(2.060 * ring(8.64, 4.5) / 6, rel=1e-6)
    for out in (flush, short):
        assert out["closed_form"]["plate_column_kn_per_mm"] == pytest.approx(2.060 * ring(8.64, 7.68) / 6, rel=1e-6)
    tube = ring(6.95, 5.15)
    assert flush["closed_form"]["limiter_kn_per_mm"] == pytest.approx(69 * tube / 6, rel=1e-6)
    assert short["closed_form"]["limiter_kn_per_mm"] == pytest.approx(69 * tube / 5.85, rel=1e-6)
    col = 2.060 * ring(8.64, 7.68)
    assert flush["closed_form"]["plastic_share"]["column"] == pytest.approx(col / (col + 69 * tube), rel=1e-6)
    # the limiter's wall carries what the plastic does not
    assert flush["limiter_wall_mpa"] == pytest.approx(1600 * (1 - flush["values"]["plastic_share"]) / tube, rel=1e-6)
    assert short["limiter_wall_mpa"] == 0 and none["limiter_wall_mpa"] is None
    assert all(out["bearing_limit_mpa"] == pytest.approx(39.03) for out in clamps.values())


def test_the_short_limiter_is_solved_at_its_own_length(clamps):
    for name, long in (("flush", 6.0), ("short", 5.85)):
        z = clamps[name]["limiter_study"].points[:, 2]
        assert (z.min(), z.max()) == pytest.approx((0, long), abs=1e-6)
        z = clamps[name]["study"].points[:, 2]
        assert (z.min(), z.max()) == pytest.approx((0, 6.0), abs=1e-6)
    k = [clamps[n]["values"]["limiter_stiffness_kn_per_mm"] for n in ("flush", "short")]
    assert k[1] / k[0] == pytest.approx(6.0 / 5.85, rel=0.005)


def test_a_plate_whose_middle_does_not_carry_the_clamp_is_caught(F, clamps):
    out = clamps["none"]
    for carried, seen in ((1500.0, True), (1700.0, True), (1540.0, False)):
        said = F.problems({**out, "equilibrium": {**out["equilibrium"], "section_carries_n": carried}})
        assert bool(said) == seen and all("plate's middle carries" in s for s in said)


def test_a_missing_limiter_is_caught(F, clamps):
    planted = copy.copy(clamps["none"])                              # solved without one, reported as if it were there
    planted["case"] = {**planted["case"], "limiter": LIMITER}
    assert any("takes no load" in p for p in F.problems(planted))


def test_a_barely_short_limiter_shares_by_the_gap(F, clamps):
    """Between flush and never seated, against the two springs worked by hand from the flush run's stiffnesses."""
    gap, out = 0.03, F.clamp_study("M4", 6.0, 1600.0, limiter_key=LIMITER, shortfall_mm=0.03, mesh_mm=0.9, corner_mm=0.2)
    kp, kl = (clamps["flush"]["values"][f"{w}_stiffness_kn_per_mm"] * 1000 for w in ("plate", "limiter"))
    first = fx.limiter_plastic_load(gap * 1e-3, kp * 1e3, 1600.0)
    assert out["seated"] and F.problems(out) == []
    assert out["plastic_load_n"] == pytest.approx(first + (1600.0 - first) * kp / (kp + kl), rel=0.01)


def test_stiffness_against_the_closed_forms(clamps):
    for name in ("none", "flush"):
        v, c = clamps[name]["values"], clamps[name]["closed_form"]
        # the plate spreads the load sideways: stiffer than the column under the washer, and near Shigley's cone
        assert c["plate_column_kn_per_mm"] < v["plate_stiffness_kn_per_mm"]
        assert v["plate_stiffness_kn_per_mm"] == pytest.approx(c["plate_cone_kn_per_mm"], rel=0.35)
    v, c = clamps["flush"]["values"], clamps["flush"]["closed_form"]
    # a tube between faces that do not slip cannot swell at its ends: a little stiffer than E A / L
    assert 1.0 < v["limiter_stiffness_kn_per_mm"] / c["limiter_kn_per_mm"] < 1.08


@pytest.mark.parametrize("bad", [dict(shortfall_mm=0.1), dict(limiter_key="spirol-cl6000-m5"), dict(preload_n=0.0),
                                 dict(limiter_key=LIMITER, shortfall_mm=-0.1), dict(outside_mm=8.0),
                                 dict(limiter_key=LIMITER, shortfall_mm=6.0)])
def test_the_clamp_refuses_a_bad_case(F, bad):
    with pytest.raises(ValueError):
        F.clamp_study("M4", 6.0, **{"preload_n": 1600.0, **bad})


# ----------------------------------------------------------------------------- convergence, and the committed run

def _ladder(F, values, sizes=(0.4, 0.2, 0.1)):
    at = dict(zip(sizes, values))
    return F.ladder(lambda h: {"values": {"v": at[h]}, "peak_mpa": 5.0, "mesh": {"tets": 1}}, sizes)


def test_the_ladder_flags_what_does_not_settle(F):
    creeps = _ladder(F, (21.626, 21.461, 21.305))["values"]["v"]                # near-equal steps
    assert creeps["error"] > 0.05 and not creeps["converged"]
    same = _ladder(F, (1.00, 1.02, 1.04))                                       # 2 % a step, for ever
    assert same["values"]["v"]["error"] is None and not same["values"]["v"]["converged"] and not same["converged"]
    assert same["values"]["v"]["change"] < F.TOLERANCE                          # the last step alone would have passed it
    assert _ladder(F, (1.0, 1.0, 1.0))["values"]["v"]["error"] == 0.0
    stuck = _ladder(F, (1.0, 1.1, 1.1))["values"]["v"]                           # moved, then not at all: a coincidence
    assert stuck["error"] is None and not stuck["converged"]
    assert _ladder(F, (1.0, 1.001, 1.001))["values"]["v"]["error"] == pytest.approx(4 * 0.001 / 1.001)      # scatter still
    noise = _ladder(F, (1.0, 1.001, 0.999))["values"]["v"]                      # the mesh's scatter
    assert noise["converged"] and noise["error"] > 0.002
    lad = _ladder(F, (1.0, 1.0, 1.0))
    assert lad["peak"]["singular"] and lad["peak"]["converged"] is False        # even when the meshes agree
    for sizes in ((0.1, 0.2, 0.4), (0.4, 0.2)):
        with pytest.raises(ValueError, match="finer"):
            _ladder(F, (1.0, 1.0, 1.0), sizes)


def test_a_lucky_small_step_does_not_shrink_the_error(F):
    """Steps of 0.1 then 0.001 look as if nothing were left. A corner whose error falls as the size to the 0.4 would still
    take steps of 2^-0.4 of the last one each, for ever: summed here one by one."""
    left, step = 0.0, 0.001
    for _ in range(200):
        step *= 2 ** -0.4
        left += step
    got = _ladder(F, (1.0, 1.1, 1.101))["values"]["v"]
    assert got["error"] == pytest.approx(left / 1.101, rel=1e-6) and got["error"] > 3 * 0.001 / 1.101


@pytest.mark.parametrize("power", [0.45, 0.6, 1.0, 2.0])
def test_the_ladder_s_error_covers_what_is_left(F, power):
    """Values that fall to 1 as the size to a power, a singular corner's 0.45 to a smooth solution's 2."""
    left = 0.1 * 0.1 ** power
    got = _ladder(F, [1 + 0.1 * h ** power for h in (0.4, 0.2, 0.1)])["values"]["v"]["error"]
    assert got >= 0.999 * left / (1 + left)
    if power < 1:                                                               # and it does not cry wolf
        assert got < 2 * left


def test_the_committed_run_adds_up_and_says_what_is_left(record):
    assert record["schema"] == "cadagent.insert-fea/2" and len(record["source"]["commit"]) == 40
    assert record["mesher"]["gmsh"] and any("does not prove" in s for s in record["limits"])
    for name, case in record["cases"].items():
        lad = case["ladder"]
        # the one number the ladder cannot vouch for: the peak of the shear beside a rigid insert (the page says so)
        unsure = {k for k, v in lad["values"].items() if not v["converged"]}
        assert unsure == ({"shear_peak_mpa"} if name.endswith("rigid") else set()), name
        assert all(v["error"] <= 0.03 for k, v in lad["values"].items() if k != "shear_peak_mpa"), name
        assert len(lad["sizes_mm"]) == len(lad["mesh_mm"]) == 3 and lad["tets"] == sorted(lad["tets"])
        assert bool(case["finest"]["problems"]) == (name == "clamp-short"), name
        assert lad["peak"]["at"] == sorted(lad["peak"]["at"]) and lad["peak"]["at"][-1] > 1.5 * lad["peak"]["at"][0]
        eq, c = case["finest"]["equilibrium"], case["finest"]["case"]
        if "load" in c:
            back = eq["reaction_force_n" if c["load"] == "pull" else "reaction_moment_nm"][2]
            assert abs(back + c["amount"]) < 1e-4 * c["amount"] and abs(eq["section_carries"] / c["amount"] - 1) < 0.01
        else:
            assert abs(eq["section_carries_n"] / case["finest"]["plastic_load_n"] - 1) < 0.01


def test_the_committed_figure_is_the_record_s(record):
    r = subprocess.run([sys.executable, str(TOOL), "--check"], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_the_page_describes_the_figure_in_the_record_s_words(record):
    """The alt text is the drawing's own title, and its numbers are worked out here from the record again."""
    title = html.unescape(re.search(r"<title>(.*?)</title>", RECORD.with_suffix(".svg").read_text(encoding="utf-8")).group(1))
    alt = re.search(r'<img src="../img/inserts/insert-fea\.svg" alt="([^"]*)"', page_text()).group(1)
    assert html.unescape(alt) == title
    c = {n: case["finest"] for n, case in record["cases"].items()}
    share = lambda n: 100 * c[n]["values"]["plastic_share"]
    assert share("clamp-none") == share("clamp-short") == 100
    for said in (f"insert pulled ({c['pull-rigid']['case']['amount']:.0f} N)",
                 f"turned ({c['torque-rigid']['case']['amount']:.2f} N·m)",
                 f"clamp of {c['clamp-none']['case']['thickness_mm']:g} mm PLA",
                 f"all {c['clamp-none']['case']['preload_n']:.0f} N with no limiter, {share('clamp-flush'):.1f} % beside a flush one",
                 f"all of it again beside one {c['clamp-short']['case']['shortfall_mm']:g} mm short"):
        assert said in alt


# the page's table: label, case, number, decimals, scale. The second solver's column is test_insert_fea_axisymmetric.py's
ROWS = (
    ("Pulled, rigid: stiffness, kN/mm", "pull-rigid", "stiffness_kn_per_mm", 2, 1),
    ("Pulled, rigid: load centre, share of length", "pull-rigid", "load_centre", 3, 1),
    ("Pulled, rigid: bond, one line in", "pull-rigid", "bond_peak", 3, 1),
    ("Pulled, rigid: shear peak, one line in, MPa", "pull-rigid", "shear_peak_mpa", 2, 1),
    ("Pulled, even: stiffness, kN/mm", "pull-uniform", "stiffness_kn_per_mm", 2, 1),
    ("Pulled, even: bond, one line in", "pull-uniform", "bond_peak", 3, 1),
    ("Turned, rigid: stiffness, N·m per degree", "torque-rigid", "stiffness_nm_per_deg", 3, 1),
    ("Turned, rigid: load centre, share of length", "torque-rigid", "load_centre", 3, 1),
    ("Turned, rigid: bond, one line in", "torque-rigid", "bond_peak", 3, 1),
    ("Turned, even: stiffness, N·m per degree", "torque-uniform", "stiffness_nm_per_deg", 3, 1),
    ("Turned, even: bond, one line in", "torque-uniform", "bond_peak", 3, 1),
    ("Clamp, no limiter: plate stiffness, kN/mm", "clamp-none", "plate_stiffness_kn_per_mm", 2, 1),
    ("Clamp, no limiter: mid-plate squeeze, MPa", "clamp-none", "mid_plane_mpa", 2, 1),
    ("Clamp, limiter: plate stiffness, kN/mm", "clamp-flush", "plate_stiffness_kn_per_mm", 2, 1),
    ("Clamp, limiter: its own stiffness, kN/mm", "clamp-flush", "limiter_stiffness_kn_per_mm", 1, 1),
    ("Clamp, flush limiter: the plastic's share, %", "clamp-flush", "plastic_share", 2, 100),
)


def page_text():
    return " ".join((ROOT / "docs" / "mechanical" / "inserts.md").read_text(encoding="utf-8").split())


def table_row(record, label, name, key, digits, scale):
    """A row of the page's table up to its last cell, the second solver's value."""
    v = record["cases"][name]["ladder"]["values"][key]
    left = "steps do not shrink" if v["error"] is None else (
        "under 0.1 %" if v["error"] < 0.0005 else f"{v['error'] * 100:.1f} %")
    return f"| {label} | {' | '.join(f'{x * scale:.{digits}f}' for x in v['at'])} | {left} |"


def test_the_page_s_table_is_the_record(record):
    page = page_text()
    for row in ROWS:
        assert table_row(record, *row) in page
    for label, name in (("Pulled, rigid", "pull-rigid"), ("Turned, rigid", "torque-rigid"), ("Clamp, no limiter", "clamp-none")):
        at = record["cases"][name]["ladder"]["peak"]["at"]
        assert f"| {label}: at the corner itself, MPa | {' | '.join(f'{x:.0f}' for x in at)} | climbs: not a result | none |" in page
    lads = [record["cases"][n]["ladder"] for n in ("pull-rigid", "clamp-none")]
    for lad in lads:
        assert "{}, {} and {} mm".format(*(f"{x:g}" for x in lad["sizes_mm"])) in page
    assert [x["mesh_mm"] for x in lads] == [[0.9, 0.75, 0.6]] * 2 and "0.9, 0.75 and 0.6 mm" in page


def test_the_page_s_wall_table_is_the_module_s(F):
    page = page_text()
    near, far = F.UNREAD_CRESTS_MM
    assert f"with crests {near:g} to {far:g} mm wider than the hole" in page
    for how, label in (("uniform", "spread evenly"), ("rigid", "by a rigid insert")):
        cells = ["{:g} to {:g}".format(*F.WALL_SHIFT[how][q]) for q in ("bond", "shear", "stiffness")]
        over = math.ceil(100 / F.WALL_SHIFT[how]["bond"][0] - 100)
        assert f"| {label} | {' | '.join(cells)} | up to {over} % too high |" in page


def test_the_page_s_sentences_are_the_record(record):
    """Every number the page writes about the run outside its table, worked out again from the record."""
    page, c = page_text(), {n: case["finest"] for n, case in record["cases"].items()}
    pull, even, turn, turn_even = (c[n] for n in ("pull-rigid", "pull-uniform", "torque-rigid", "torque-uniform"))
    none, flush, short = (c[f"clamp-{n}"] for n in ("none", "flush", "short"))
    v = lambda r, k: r["values"][k]
    gap, F = short["case"]["shortfall_mm"], short["case"]["preload_n"]
    plate = v(flush, "plate_stiffness_kn_per_mm")
    seat, cone, column = (1000 * gap * k for k in (plate, flush["closed_form"]["plate_cone_kn_per_mm"],
                                                   flush["closed_form"]["plate_column_kn_per_mm"]))
    mean, out = pull["closed_form"]["shear_mean_mpa"], pull["case"]["loaded_mm"]
    L = pull["dims_mm"]["length"]
    mid = np.interp(L / 2, even["profile"]["from_tip_mm"], even["profile"]["shear_mpa"])
    lo_hi = lambda a, b, d: "{} to {}".format(*(f"{x:.{d}f}" for x in sorted((a["bond_limit"], b["bond_limit"]))))
    cap = lambda r, d: f"{r['capacity']['low']:.{d}f} to {r['capacity']['high']:.{d}f}"
    assert v(short, "plastic_share") == 1.0 and "takes none of it" in page
    for said in (
            f"A flush limiter takes {100 * (1 - v(flush, 'plastic_share')):.1f} % of the clamp",
            f"about {v(pull, 'load_centre') * 100:.0f} % of the way up from the tip",
            f"about {seat / 100:.0f}00 N to reach it, and at {F:.0f} N the plastic already bears {short['bearing_mpa']:.0f} MPa",
            f"at {pull['closed_form']['load_centre']:.2f} of the insert's length from its tip "
            f"({turn['closed_form']['load_centre']:.2f} in torque). The run puts it at {v(pull, 'load_centre'):.2f} "
            f"({v(turn, 'load_centre'):.2f})",
            f"F / (π D L) is {mean:.1f} MPa at the knurl. One line further out, on a larger cylinder, that is "
            f"{mean * out / (out + 2 * pull['case']['offset_mm']):.1f} MPa, and the evenly loaded run reads {mid:.1f} MPa at mid-length",
            f"Shigley's cone gives {none['closed_form']['plate_cone_kn_per_mm']:.1f} kN/mm with no limiter, and the column "
            f"under the washer {none['closed_form']['plate_column_kn_per_mm']:.1f}. The run gives "
            f"{v(none, 'plate_stiffness_kn_per_mm'):.1f}",
            f"wider hole they are {flush['closed_form']['plate_cone_kn_per_mm']:.1f}, "
            f"{flush['closed_form']['plate_column_kn_per_mm']:.1f} and {plate:.1f}",
            f"The column says {column:.0f} N, the cone {cone:.0f} N and the run {seat:.0f} N",
            f"that is {100 * (1 - cone / seat):.0f} % under the run",
            f"is {v(flush, 'limiter_stiffness_kn_per_mm'):.0f} kN/mm against E A / L = {flush['closed_form']['limiter_kn_per_mm']:.0f}",
            f"reaches its allowable at {lo_hi(pull, even, 0)} N, and the calibration's range is {cap(pull, 0)} N",
            f"In torque it is {lo_hi(turn, turn_even, 1)} N·m against {cap(turn, 1)}"):
        assert said in page
