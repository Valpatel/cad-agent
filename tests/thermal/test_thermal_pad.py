"""Public thermal pad recipe, with an independent four-corner compression oracle."""
from dataclasses import replace
from decimal import Decimal
from fractions import Fraction
from itertools import product
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

import pytest

from cadagent.project import load_project
from cadagent.publish.report import checks_feature

EXAMPLE = Path(__file__).resolve().parents[2] / "docs/examples/thermal-pad"
recipe = runpy.run_path(str(EXAMPLE / "screen.py"))
screen = recipe["screen"]


@pytest.fixture
def case():
    return recipe["read_case"](EXAMPLE / "we-tgf-40101010.json")


@pytest.mark.parametrize("gap,failed", [
    ([".780", ".800"], []),
    ([".770", ".810"], []),
    ([".795", ".805"], []),
    ([".770", ".811"], ["minimum-compression"]),
    ([".769", ".810"], ["maximum-compression"]),
    ([".760", ".840"], ["minimum-compression", "maximum-compression"]),
    ([".560", "1.040"], ["minimum-compression", "maximum-compression"]),
    ([".770", ".810000000000000000000000000000001"], ["minimum-compression"]),
    ([".769999999999999999999999999999999", ".810"], ["maximum-compression"]),
])
def test_reference_windows(case, gap, failed):
    case["face_gap_mm"] = list(map(Decimal, gap))
    answer = screen(**case)
    assert answer["faces"] == case["faces"]
    assert answer["pass"] is (not failed)
    assert answer["outcome"] == ("outside_recommendation" if failed else "within_recommendation")
    assert [c["id"] for c in answer["findings"]] == failed
    geometry = answer["geometry"]
    corners = [100 * (t - g) / t for g, t in product(map(Fraction, gap), map(Fraction, case["free_thickness_mm"]))]
    assert geometry["minimum"]["compression_pct"] == pytest.approx(float(min(corners)))
    assert geometry["maximum"]["compression_pct"] == pytest.approx(float(max(corners)))
    assert answer["pass"] is all(10 <= c <= 30 for c in corners)
    assert Decimal(geometry["minimum"]["gap_mm"]) == Decimal(gap[1])
    assert Decimal(geometry["minimum"]["free_thickness_mm"]) == Decimal(".9")
    assert Decimal(geometry["maximum"]["gap_mm"]) == Decimal(gap[0])
    assert Decimal(geometry["maximum"]["free_thickness_mm"]) == Decimal("1.1")
    assert geometry["maximum_air_gap_mm"] == pytest.approx(float(max(0, Fraction(gap[1]) - Fraction(".9"))))


@pytest.mark.parametrize("change", [
    None, {"min": None}, {"max": None}, {"source": " "}, {"applies": ""},
    {"applies": "another pad"}, {"verified": False}, {"quantity": ""}, {"units": ""},
])
def test_missing_material_preserves_geometry(case, change):
    case["recommendation"] = None if change is None else replace(case["recommendation"], **change)
    answer = screen(**case)
    assert answer["outcome"] == "insufficient_evidence"
    assert answer["geometry"]["minimum"]["compression_pct"] == pytest.approx(100 / 9)
    assert not answer["pass"]
    assert not answer["evidence_complete"]
    assert answer["findings"][0]["id"] == "material-evidence"


@pytest.mark.parametrize("flag", [None, False])
def test_geometry_applicability(case, flag):
    answer = screen(**{**case, "rigid_parallel_fixed_stops": flag})
    assert answer["outcome"] == "insufficient_evidence"
    assert answer["geometry"] is None
    assert not answer["pass"]
    assert "loaded face separation" in answer["findings"][0]["message"]


@pytest.mark.parametrize("field,value", [
    ("face_gap_mm", [-1, 1]), ("face_gap_mm", [1, 0]), ("face_gap_mm", [0]),
    ("face_gap_mm", [0, float("inf")]), ("free_thickness_mm", [0, 1]),
    ("free_thickness_mm", [True, 1]), ("free_thickness_mm", [1, float("nan")]),
    ("free_thickness_mm", ["0.9", 1]), ("faces", ["a", " a "]), ("faces", ["a", " "]),
    ("pad_part", ""), ("rigid_parallel_fixed_stops", 1),
])
def test_invalid_dimensions_and_identity(case, field, value):
    with pytest.raises(ValueError):
        screen(**{**case, field: value})


@pytest.mark.parametrize("change", [
    {"min": -1}, {"max": 100}, {"min": 31}, {"min": True}, {"max": float("nan")},
    {"units": "mm"}, {"quantity": "pressure"}, {"verified": "yes"},
])
def test_invalid_recommendation(case, change):
    with pytest.raises(ValueError):
        screen(**{**case, "recommendation": replace(case["recommendation"], **change)})


def test_another_pad_and_singleton_range(case):
    case.update(pad_part="other pad", face_gap_mm=[0, 0], free_thickness_mm=[2, 2])
    case["recommendation"] = replace(case["recommendation"], applies="other pad", min=0, max=0)
    assert screen(**case)["outcome"] == "outside_recommendation"
    case["face_gap_mm"] = [2, 2]
    assert screen(**case)["outcome"] == "within_recommendation"


def test_project_report_distinguishes_missing_evidence_from_violation(case, tmp_path):
    (tmp_path / "cad-agent.yaml").write_text(
        "cad:\n  name: pad\n  checks:\n    - id: pad\n      file: pad.json\n"
        "      pass_key: [evidence_complete, pass]\n")
    project = load_project(tmp_path)

    def report_row():
        (tmp_path / "pad.json").write_text(json.dumps(screen(**case), allow_nan=False))
        return checks_feature(project, tmp_path)["checks"][0]

    assert report_row()["status"] == "pass"
    case["face_gap_mm"] = [Decimal(".760"), Decimal(".840")]
    outside = report_row()
    assert outside["status"] == "fail"
    assert outside["error"] == "pass is false"
    del case["recommendation"]
    missing = report_row()
    assert missing["status"] == "fail"
    assert "evidence_complete is false" in missing["error"]


def test_documented_limiter_stack_composition(case):
    from cadagent.formulas import limiter_stack

    stack = limiter_stack(0.005, 0.0042, 0.000020, 0.000020)["standout"]
    case["face_gap_mm"] = [Decimal(f"{1000 * stack[end]:.3f}") for end in ("low", "high")]
    assert case["face_gap_mm"] == [Decimal(".760"), Decimal(".840")]
    assert screen(**case)["outcome"] == "outside_recommendation"


def test_json_producer_file_and_pipe():
    command = [sys.executable, str(EXAMPLE / "screen.py")]
    env = {**os.environ, "PYTHONPATH": str(EXAMPLE.parents[2] / "software")}
    path = EXAMPLE / "we-tgf-40101010.json"
    direct = subprocess.run([*command, str(path)], env=env, capture_output=True, check=True)

    def pipe(payload):
        return subprocess.run([*command, "-"], env=env, input=payload, capture_output=True)

    streamed = pipe(path.read_bytes())
    assert streamed.returncode == 0 and streamed.stdout == direct.stdout and not streamed.stderr
    case = json.loads(path.read_text())
    for override, expected in [({"face_gap_mm": [0.76, 0.84]}, "outside_recommendation"),
                               ({"recommendation": {}}, "insufficient_evidence")]:
        result = pipe(json.dumps({**case, **override}).encode())
        assert result.returncode == 0 and not result.stderr
        assert json.loads(result.stdout)["outcome"] == expected
    invalid = pipe(b"[]")
    assert invalid.returncode == 2 and not invalid.stdout and b"JSON object" in invalid.stderr


@pytest.mark.parametrize("attributes,expected", [
    ({}, "within_recommendation"),
    ({"variant": "25 °C only"}, "insufficient_evidence"),
    ({"env": (("temperature_C", 25),)}, "insufficient_evidence"),
])
def test_evaluated_limits_keep_their_conditions(case, tmp_path, attributes, expected):
    limit = replace(case["recommendation"], **attributes)
    direct = screen(**{**case, "recommendation": limit})
    assert direct["outcome"] == expected
    data = json.loads((EXAMPLE / "we-tgf-40101010.json").read_text())
    data["recommendation"] = limit.as_dict()
    # Display text from another consumer can be localized or rounded.
    data["recommendation"]["text"] = "Display only"
    path = tmp_path / "case.json"
    path.write_text(json.dumps(data))
    restored = screen(**recipe["read_case"](path))
    assert restored["outcome"] == expected
    assert restored["limits"] == direct["limits"]
    assert restored["evidence_complete"] == (expected == "within_recommendation")
    if "env" in attributes:
        assert restored["limits"]["env"] == {"temperature_C": "25"}
    if "variant" in attributes:
        assert restored["limits"]["variant"] == attributes["variant"]
