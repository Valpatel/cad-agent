"""The insert and limiter recipes (cadagent.simulation.insert_fea) and the committed run behind the inserts page's figure.

Coarse meshes, a few seconds each. What the answers are held to does not come from the recipe: exact elasticity for a
twisted sleeve, equilibrium, the closed forms in cadagent.formulas, and the committed fine-mesh run. Each defect a
result must not hide (a load the wrong way, a load left off, a limiter that is not there) is planted here.
"""
import copy
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from cadagent import formulas as fx

ROOT = Path(__file__).resolve().parents[2]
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
    assert got["moment_nm"][2] == pytest.approx(torque, rel=0.015)             # the sleeve's facets, not the solver
    assert st.reaction(outer)["moment_nm"][2] == pytest.approx(-got["moment_nm"][2], rel=1e-6)
    assert np.allclose(got["force_n"], 0, atol=1e-2 * torque * 1000 / ro)
    assert st.result["moves"][0]["moment_nm"] == pytest.approx(got["moment_nm"])
    # the shear at a point: tau = T / (2 pi r^2 L), the same along the sleeve
    r = 4.4
    sig = st.stress_at([(r, 0.1, L / 2)])[0]
    assert abs(sig[0, 1]) == pytest.approx(torque * 1000 / (2 * math.pi * r ** 2 * L), rel=0.02)


def test_stress_at_reads_the_corners_and_nothing_outside(sleeve):
    st = sleeve[0]
    e = 17
    assert st.stress_at(st.points[st.tets[e]].mean(axis=0))[0] == pytest.approx(st.sig_corner[e].mean(axis=0))
    assert np.isnan(st.stress_at([(0, 0, 4.0), (50, 0, 0)])).all()             # in the bore, and far away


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
    h = record["cases"][f"{load}-{interface}"]["ladder"]["mesh_mm"][0]
    out = F.boss_study(INSERT, load, interface=interface, mesh_mm=h)
    assert F.problems(out) == []
    then = record["cases"][f"{load}-{interface}"]["ladder"]["values"]
    for name, value in out["values"].items():                     # the record's first mesh, solved again
        assert value == pytest.approx(then[name]["at"][0], rel=0.03), name
    # the shear model's stress is this one averaged over the knurl; one line in, on a larger cylinder, it reads lower
    mean = out["closed_form"]["shear_mean_mpa"]
    R = out["dims_mm"]["knurl"] / 2
    if interface == "uniform":
        mid = np.interp(3.5, out["profile"]["from_tip_mm"], out["profile"]["shear_mpa"])
        assert 0.85 * mean * (R / (R + F.OFFSET_MM)) ** (1 if load == "pull" else 2) < mid < mean


def test_the_boss_is_the_solid_it_says(F):
    from cadagent.mechanical import inserts as I
    s, d = F.boss_solid(I.insert(INSERT), 9.5)
    disc = lambda dia, h: math.pi * dia ** 2 / 4 * h
    f = d["fillet"]                                                # the root's fillet only, by Pappus
    root = (1 - math.pi / 4) * f ** 2 * 2 * math.pi * (d["outside"] / 2 + f * (10 - 3 * math.pi) / (12 - 3 * math.pi))
    want = (disc(d["base_outside"], d["base"]) + disc(d["outside"], d["top"] - d["base"]) + root
            - disc(d["knurl"], d["length"]) - disc(d["hole"], d["tip"] - d["pocket"]))
    assert s.val().Volume() == pytest.approx(want, rel=1e-6)


def test_a_load_applied_the_wrong_way_or_left_off_is_caught(F, monkeypatch):
    from cadagent.simulation.fea import Study
    force = Study.force
    monkeypatch.setattr(Study, "force", lambda self, sel, f, **k: force(self, sel, [-v for v in f], **k))
    wrong = F.boss_study(INSERT, "pull", interface="uniform", mesh_mm=1.2)
    assert any("wrong way" in p for p in F.problems(wrong))
    monkeypatch.setattr(Study, "force", lambda self, sel, f, **k: force(self, sel, [v / 2 for v in f], **k))
    assert any("load is missing" in p for p in F.problems(F.boss_study(INSERT, "pull", interface="uniform", mesh_mm=1.2)))
    monkeypatch.setattr(Study, "force", lambda self, sel, f, **k: force(self, sel, (f[2], 0, 0), **k))
    assert any("sideways" in p for p in F.problems(F.boss_study(INSERT, "pull", interface="uniform", mesh_mm=1.2)))


def test_the_answer_scales_with_the_load(F):
    a, b = (F.boss_study(INSERT, "pull", amount=n, mesh_mm=1.2) for n in (100.0, 300.0))
    assert b["values"]["bond_peak"] == pytest.approx(3 * a["values"]["bond_peak"])
    assert b["values"]["stiffness_kn_per_mm"] == pytest.approx(a["values"]["stiffness_kn_per_mm"])
    assert b["bond_limit"] == pytest.approx(a["bond_limit"])


def test_shear_lag_goes_even_for_a_short_insert(F):
    short, long = F.shear_lag("pull", 4.72, 9.5, 0.01, 0.35), F.shear_lag("pull", 4.72, 9.5, 20.0, 0.35)
    assert short["peak_over_mean"] == pytest.approx(1.0, abs=1e-4) and short["load_centre"] == pytest.approx(0.5, abs=1e-4)
    assert long["peak_over_mean"] > 3 and long["load_centre"] < 0.2


@pytest.mark.parametrize("bad", [dict(load="push"), dict(interface="bonded"), dict(amount=0.0), dict(amount=math.nan),
                                 dict(boss_outside_mm=4.0)])
def test_the_boss_refuses_a_bad_case(F, bad):
    with pytest.raises(ValueError):
        F.boss_study(INSERT, **{"mesh_mm": 1.2, **bad})


# ----------------------------------------------------------------------------- the clamped joint

@pytest.fixture(scope="module")
def clamps(F):
    return {name: F.clamp_study("M4", 6.0, 1600.0, mesh_mm=0.85, **kw) for name, kw in (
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
        assert then["mesh_mm"][0] == 0.85
        for k, v in out["values"].items():
            assert v == pytest.approx(then["values"][k]["at"][0], rel=0.03), (name, k)


def test_a_missing_limiter_is_caught(F, clamps):
    planted = copy.copy(clamps["none"])                              # solved without one, reported as if it were there
    planted["case"] = {**planted["case"], "limiter": LIMITER}
    assert any("takes no load" in p for p in F.problems(planted))


def test_a_barely_short_limiter_shares_by_the_gap(F, clamps):
    """Between flush and never seated, against the two springs worked by hand from the flush run's stiffnesses."""
    gap, out = 0.03, F.clamp_study("M4", 6.0, 1600.0, limiter_key=LIMITER, shortfall_mm=0.03, mesh_mm=0.85)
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
                                 dict(limiter_key=LIMITER, shortfall_mm=-0.1), dict(outside_mm=8.0)])
def test_the_clamp_refuses_a_bad_case(F, bad):
    with pytest.raises(ValueError):
        F.clamp_study("M4", 6.0, **{"preload_n": 1600.0, **bad})


# ----------------------------------------------------------------------------- convergence, and the committed run

def test_the_ladder_flags_what_does_not_settle(F):
    run = lambda h: {"values": {"good": 1 + h / 100, "bad": 1 / h}, "peak_mpa": 5.0, "mesh": {"tets": 1}}
    lad = F.ladder(run, (0.8, 0.4))
    assert lad["values"]["good"]["converged"] and not lad["values"]["bad"]["converged"] and not lad["converged"]
    assert lad["peak"]["singular"] and lad["peak"]["converged"] is False       # even when two meshes agree
    with pytest.raises(ValueError, match="finer"):
        F.ladder(run, (0.4, 0.8))


def test_the_committed_run_converged_and_adds_up(record):
    assert record["schema"] == "cadagent.insert-fea/1" and len(record["source"]["commit"]) == 40
    assert record["mesher"]["gmsh"] and any("does not prove" in s for s in record["limits"])
    for name, case in record["cases"].items():
        lad = case["ladder"]
        assert lad["converged"] and all(abs(v["at"][-1] / v["at"][-2] - 1) <= 0.05 for v in lad["values"].values()), name
        assert len(lad["mesh_mm"]) == 3 and lad["tets"] == sorted(lad["tets"])
        assert bool(case["finest"]["problems"]) == (name == "clamp-short"), name
        assert lad["peak"]["at"][-1] > lad["peak"]["at"][0]                     # the corner climbs: never a result


def test_the_committed_figure_is_the_record_s(record):
    r = subprocess.run([sys.executable, str(TOOL), "--check"], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_the_page_quotes_the_record(record):
    page = " ".join((ROOT / "docs" / "mechanical" / "inserts.md").read_text(encoding="utf-8").split())
    cases = record["cases"]

    def row(label, name, key, digits, scale=1.0):
        v = cases[name]["ladder"]["values"][key]
        cells = [f"{x * scale:.{digits}f}" for x in v["at"]]
        return f"| {label} | {' | '.join(cells)} | {v['change'] * 100:+.1f} % |"
    for line in (row("Pulled, rigid: stiffness, kN/mm", "pull-rigid", "stiffness_kn_per_mm", 1),
                 row("Pulled, rigid: bond, one line in", "pull-rigid", "bond_peak", 3),
                 row("Pulled, even: bond, one line in", "pull-uniform", "bond_peak", 3),
                 row("Turned, rigid: stiffness, N·m per degree", "torque-rigid", "stiffness_nm_per_deg", 2),
                 row("Turned, rigid: bond, one line in", "torque-rigid", "bond_peak", 3),
                 row("Turned, even: bond, one line in", "torque-uniform", "bond_peak", 3),
                 row("Clamp, no limiter: plate stiffness, kN/mm", "clamp-none", "plate_stiffness_kn_per_mm", 1),
                 row("Clamp, no limiter: mid-plate squeeze, MPa", "clamp-none", "mid_plane_mpa", 1),
                 row("Clamp, flush limiter: the plastic's share, %", "clamp-flush", "plastic_share", 1, 100)):
        assert line in page
    for label, name in (("Pulled, rigid", "pull-rigid"), ("Clamp, no limiter", "clamp-none")):
        p = cases[name]["ladder"]["peak"]
        assert f"| {label}: peak at the corner, MPa | {' | '.join(f'{x:.0f}' for x in p['at'])} | rises: not a result |" in page
