"""The whole-assembly motion screen: it finds a hit at the one pose that has it, never passes a part hidden inside
another, and its gap is a lower bound."""
from __future__ import annotations

import json
import math

import numpy as np
import pytest

pytest.importorskip("fcl")

from cadagent.mechanical.pose_screen import about, screen  # noqa: E402


def box(x0, x1, y0, y1, z0, z1):
    v = np.array([(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)], float)
    f = [(0, 1, 3), (0, 3, 2), (4, 6, 7), (4, 7, 5), (0, 4, 5), (0, 5, 1), (2, 3, 7), (2, 7, 6), (0, 2, 6), (0, 6, 4),
         (1, 5, 7), (1, 7, 3)]
    return v, np.array(f)


ARM = box(0, 100, -5, 5, 0, 10)
POST = box(-5, 5, 80, 90, 0, 10)                    # met only when the arm points along +y
TURN = {f"a{a}": {"arm": about((0, 0, 0), (0, 0, 1), a)} for a in range(0, 360, 30)}


def test_finds_the_one_pose_that_hits():
    r = screen({"arm": ARM, "post": POST}, {"arm": ["arm"]}, TURN)
    assert not r["pass"]
    (f,) = r["failures"]
    assert (f["a"], f["b"], f["pose"], f["failing_poses"], f["gap_mm"]) == ("arm", "post", "a90", 1, 0.0)
    clear = {k: v for k, v in TURN.items() if k != "a90"}
    assert screen({"arm": ARM, "post": POST}, {"arm": ["arm"]}, clear)["pass"]


def test_the_gap_is_a_lower_bound_and_the_limit_uses_it():
    parts = {"arm": ARM, "wall": box(103, 110, -50, 50, 0, 10)}
    home = {"home": {}}
    r = screen(parts, {"arm": ["arm"]}, home, deflection_mm=0.2, min_gap_mm=2.6)
    (row,) = r["closest"]
    assert r["pass"] and row["mesh_gap_mm"] == 3.0 and row["gap_mm"] == pytest.approx(2.6)
    assert not screen(parts, {"arm": ["arm"]}, home, deflection_mm=0.2, min_gap_mm=2.7)["pass"]


def test_a_part_inside_another_is_a_hit():
    parts = {"case": box(-50, 50, -50, 50, -50, 50), "pea": box(-1, 1, -1, 1, -1, 1)}
    r = screen(parts, {"pea": ["pea"]}, {"home": {}}, near_mm=100)
    assert not r["pass"] and r["failures"][0]["state"] == "one part is inside the other"


def test_skip_group_mates_and_empty_runs():
    parts = {"arm": ARM, "post": POST, "tip": box(95, 105, -5, 5, 0, 10)}
    r = screen(parts, {"arm": ["arm", "tip"]}, TURN, skip={("post", "arm")})
    assert r["pass"]                                 # the arm and its own tip overlap: one rigid group
    assert not screen(parts, {"arm": ["arm", "tip"]}, {})["pass"]                # nothing was checked
    assert not screen({"arm": ARM}, {"arm": ["arm"]}, TURN)["pass"]


@pytest.mark.parametrize("groups, poses, match", [
    ({"arm": ["nope"]}, TURN, "not a part"),
    ({"arm": ["arm"], "b": ["arm"]}, TURN, "in groups"),
    ({"arm": ["arm"]}, {"p": {"leg": np.eye(4)}}, "not a group"),
    ({"arm": ["arm"]}, {"p": {"arm": np.diag([2.0, 1, 1, 1])}}, "rigid"),
])
def test_bad_input_is_refused(groups, poses, match):
    with pytest.raises(ValueError, match=match):
        screen({"arm": ARM, "post": POST}, groups, poses)


def test_about_and_the_written_report(tmp_path):
    p = about((1, 0, 0), (0, 0, 2), 90) @ np.array([2, 0, 5, 1])
    assert np.allclose(p[:3], (1, 1, 5))
    out = tmp_path / "deep" / "screen.json"
    r = screen({"arm": ARM, "post": POST}, {"arm": ["arm"]}, TURN, out_path=out)
    assert json.loads(out.read_text()) == r and r["physical_fit_verified"] is False


def test_agrees_with_exact_solids():
    cq = pytest.importorskip("cadquery")
    from cadagent.mechanical.clearance import collisions
    arm = cq.Workplane("XY").box(100, 10, 10).translate((50, 0, 5)).val()
    pin = cq.Workplane("XY").circle(6).extrude(10).translate((60, 60, 0)).val()
    for a in range(0, 91, 5):
        exact = collisions({"arm": arm.rotate((0, 0, 0), (0, 0, 1), a), "pin": pin})
        r = screen({"arm": arm, "pin": pin}, {"arm": ["arm"]}, {"p": {"arm": about((0, 0, 0), (0, 0, 1), a)}},
                   deflection_mm=0.05)
        assert not (exact and r["pass"]), a          # never clear where the solids overlap
        true_gap = max(0.0, abs(math.hypot(60, 60) * math.sin(math.radians(45 - a))) - 5 - 6)
        if r["closest"]:
            assert r["closest"][0]["gap_mm"] <= true_gap + 1e-6
