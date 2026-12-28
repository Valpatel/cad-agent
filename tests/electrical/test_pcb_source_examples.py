"""Source-review arithmetic and negative controls; never a board qualification."""
from decimal import Decimal as D
from pathlib import Path
import re

import pytest
from cadagent.review.references import load

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def observe():
    page = ROOT / "docs/pcb.md"
    blocks = re.findall(r"```python\n(.*?)\n```", page.read_text(), re.S)
    assert len(blocks) == 1
    namespace = {}
    exec(compile(blocks[0], str(page), "exec"), namespace)
    return namespace["selected_pcb_observation"]


def test_copper_side_and_exact_mil_conversion(observe):
    inner = observe("pcbway", "width-space", "normal-inner-70um-before-compensation")
    outer = observe("pcbway", "width-space", "normal-outer-70um-before-compensation")
    assert inner == (D("0.1524"), D("0.2032"))
    assert outer == (D("0.1778"), D("0.2032"))
    trace = D("6.5") * D("0.0254")
    assert trace >= inner[0] and trace < outer[0]
    assert outer[0] != D("0.1")  # planted headline replacement
    assert outer[0] != D("7") * D("0.001")  # planted mil/mm confusion


def test_service_substitution_rejects_pooled_example(observe):
    pooled = observe("eurocircuits", "width-space", "pooled")
    nonpooled = observe("eurocircuits", "width-space", "non-pooled")
    assert pooled == (D("0.100"),) * 2
    assert nonpooled == (D("0.090"),) * 2
    assert D("0.095") < pooled[0] and D("0.095") >= nonpooled[0]
    assert pooled[0] != D("100")  # micrometres are not millimetres


def test_finished_hole_pad_additions_are_diametral(observe):
    hole = D("0.600")
    outer = observe("eurocircuits", "pth-pad-diameter-addition", "outer-finished-hole")
    inner = observe("eurocircuits", "pth-pad-diameter-addition", "inner-finished-hole")
    assert (hole + outer, hole + inner) == (D("0.900"), D("0.950"))
    assert (outer / 2, inner / 2) == (D("0.150"), D("0.175"))
    assert hole + outer / 2 < hole + outer  # planted radial addition once


def test_profile_and_copper_side_are_independent(observe):
    outer = observe("eurocircuits", "copper-to-edge", "outer-routed")
    inner = observe("eurocircuits", "copper-to-edge", "inner-routed")
    assert outer == D("0.250") and inner == D("0.400")
    assert D("0.300") >= outer and D("0.300") < inner
    for side in ("inner", "outer"):
        assert observe("eurocircuits", "copper-to-edge", side + "-v-cut") == D("0.450")


def centre_only_accepts(centre_inside):
    """The faulty check: it never looks at the copper."""
    return centre_inside > 0


def copper_gap(centre_inside, width):
    """Copper edge to board edge; negative when the copper crosses the edge."""
    return centre_inside - width / 2


def edge_example():
    """The worked example's text, with line wraps removed."""
    text = " ".join((ROOT / "docs/pcb.md").read_text().split())
    found = re.findall(r"<summary>Worked example: a pad centre inside.*?</details>", text)
    assert len(found) == 1
    return found[0]


def documented(pattern):
    found = re.search(pattern, edge_example())
    assert found, pattern
    return tuple(D(value) for value in found.groups())


def test_documented_edge_example_is_computed(observe):
    mm = r"(\d+\.\d{3})"
    width, = documented(mm + " mm wide")
    centre, = documented(f"centre {mm} mm inside that edge")
    assert (centre, width) == (D("0.177"), D("0.800"))

    overhang = -copper_gap(centre, width)
    assert documented(f"{mm} - {mm} = {mm} mm") == (width / 2, centre, overhang)

    limit = observe("eurocircuits", "copper-to-edge", "outer-routed")
    assert documented(f"Half the width is {mm} mm") == (width / 2,)
    assert documented(f"Moving the pad {mm} mm inward only brings") == (overhang,)
    assert documented(f"The {mm} mm outer routed row") == (limit,)
    assert documented(f"needs a further {mm} mm") == (limit,)
    shift = limit - copper_gap(centre, width)
    assert documented(rf"{mm} \+ {mm} = {mm} mm inward") == (overhang, limit, shift)
    assert documented(f"centre is then {mm} mm") == (centre + shift,)
    assert copper_gap(centre + shift, width) == limit


def test_centre_only_check_accepts_the_bad_pad(observe):
    width, centre = D("0.800"), D("0.177")
    limit = observe("eurocircuits", "copper-to-edge", "outer-routed")
    assert centre_only_accepts(centre)  # planted faulty check passes the pad
    assert copper_gap(centre, width) == D("-0.223")  # its copper is off the board
    # Clearing the outline alone, or applying the limit to the centre, still fails.
    assert copper_gap(centre + D("0.223"), width) == 0 < limit
    assert copper_gap(limit, width) < 0


def test_edge_example_checks_copper_before_process_clearance():
    text = edge_example()
    assert text.index("Copper boundary first") < text.index("Then the process clearance")
    assert "run DRC on the real board outline" in text


@pytest.mark.parametrize("args", [
    ("pcbway", "width-space", "normal-outer-35um-before-compensation"),
    ("pcbway", "width-space", "normal-outer-70mm-before-compensation"),
    ("pcbway", "width-space", ""),
    ("eurocircuits", "pth-pad-diameter-addition", "outer-drill-tool"),
    ("eurocircuits", "copper-to-edge", "drill-centre-routed"),
    ("eurocircuits", "layer-pooling", "10"),
    ("eurocircuits", "finish-pooling", "immersion-silver"),
    ("other", "width-space", "pooled"),
])
def test_missing_scope_and_unresolved_choices_stay_unknown(observe, args):
    with pytest.raises(ValueError, match="confirm supplier"):
        observe(*args)


def test_readings_preserve_existing_identity_and_evidence_limits():
    reg = load()
    for key in ("pcbway-pcb-capabilities", "eurocircuits-standard-pool-services"):
        ref = reg.resolve(key)
        assert ref.data["evidence"]["class"] == "read"
        assert ref.data["confidence"] == {"level": "low", "estimate": 0.4, "sources": 1}
        assert "2026-11-12" in ref.data["verified"]
        assert "docs/pcb.md" in ref.data["used_for"]
        assert not ref.data.get("rules") and not ref.data.get("checks")
        assert ref.data["archive"]["redistribute"] is False
