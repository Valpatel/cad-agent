"""Confidence on every tool and rule (#143): the stored fields hold, and each planted fault is found."""
from __future__ import annotations

import copy
from pathlib import Path

import pytest
import yaml

from cadagent.manufacturing import cards
from cadagent.manufacturing import process as pp
from cadagent.review import confidence as C
from cadagent.review import references as R

ROOT = Path(__file__).resolve().parents[2]
SNAP = "tests/mechanical/test_snapfit.py::"


@pytest.fixture(scope="module")
def reg():
    return R.load()


@pytest.fixture(scope="module")
def tools():
    return yaml.safe_load((ROOT / C.CATALOG).read_text(encoding="utf-8"))["tools"]


def rule(rule_id):
    return copy.deepcopy(next(i for i in C.rules() if i["id"] == rule_id))


def test_every_tool_and_rule_has_a_confidence_its_evidence_supports(tools):
    assert C.problems() == []
    assert sorted(tools) == C.commands()
    assert {i["id"] for i in C.rules()} >= {r.id for r in pp.load().rules()}


def test_the_snap_fit_calculator_and_the_hole_check_are_rated(tools):
    snap, holes = tools["snapfit"]["confidence"], tools["holes"]["confidence"]
    assert (snap["level"], snap["estimate"], snap["sources"]) == ("medium", 0.7, ["covestro-snapfit"])
    assert {SNAP + "test_example_I_tapered_rectangular_hook", SNAP + "test_example_II_ring_segment_hook",
            SNAP + "test_annular_example_lamp_cover"} <= set(snap["tests"])
    assert (holes["level"], holes["estimate"], holes["sources"]) == ("low", 0.4, []) and holes["tests"]


# --------------------------------------------------------------------- planted faults: a missing field

def test_a_rule_without_the_field_fails(reg):
    r = rule("fdm-insert-hole-cad-offset-cnckitchen")
    assert C.rule_problems(r, reg) == []
    del r["confidence"]
    assert "no confidence field" in C.rule_problems(r, reg)[0]


def test_a_tool_without_the_field_or_the_entry_fails(reg, tools):
    entry = {k: v for k, v in tools["holes"].items() if k != "confidence"}
    assert "no confidence field" in C.tool_problems("holes", entry, reg)[0]
    assert "no confidence field" in C.tool_problems("holes", None, reg)[0]


def test_a_new_command_or_a_stray_entry_is_named():
    found = C.problems(names=[c for c in C.commands() if c != "holes"] + ["brand-new"])
    assert len(found) == 2
    assert "tools.brand-new: no confidence field" in found[0] and "tools.holes: no such cad-agent command" in found[1]


@pytest.mark.parametrize("key", C.CORE)
def test_each_part_of_the_field_must_be_there(reg, tools, key):
    r, entry = rule("fdm-insert-hole-cad-offset-cnckitchen"), copy.deepcopy(tools["snapfit"])
    del r["confidence"][key], entry["confidence"][key]
    assert C.rule_problems(r, reg) == C.tool_problems("snapfit", entry, reg) == [f"confidence has no {key}"]


# --------------------------------------------------------------------- planted faults: inconsistent

@pytest.mark.parametrize("change, says", [
    ({"estimate": 0.9}, "is not 0.7, the estimate of medium"),
    ({"level": "certain"}, "is not one of"),
    ({"level": "high", "estimate": 0.9}, "is not the derived"),
    ({"level": "unknown", "estimate": None}, "is not the derived"),
    ({"tests": []}, "is not the derived"),                                    # without its test the source is only read: low
    ({"tests": ["tests/mechanical/test_mechanical_inserts.py::test_no_such"]}, "no test function"),
    ({"tests": ["tests/mechanical/test_nowhere.py::test_x"]}, "no file"),
    ({"tests": ["it was checked once"]}, "is not a tests/"),
    ({"sources": ["cnckitchen-heat-set-hole-size", "covestro-snapfit"]}, "does not list them as independent"),
    ({"note": "trust me"}, "unknown fields"),
])
def test_an_inconsistent_rule_fails(reg, change, says):
    r = rule("fdm-insert-hole-cad-offset-cnckitchen")
    r["confidence"].update(change)
    assert says in " ".join(C.rule_problems(r, reg))


@pytest.mark.parametrize("rule_id, other, says", [
    ("fdm-insert-iron-temp-cnckitchen", "ruthex", "is conflicting"),             # ruthex agrees on the blind depth only
    ("fdm-insert-contours-padt", "spirol-3dp", "no claim that names"),           # agrees on "several", not four to six
    ("fdm-insert-wall-perimeters-lulzbot", "prusa-modeling-for-3dp", "does not name them"),   # whole perimeters, no minimum
    ("im-boss-wall-protolabs", "rapiddirect-screw-boss-design-injection-molding", "does not name them"),   # 60 % only, not 40
])
def test_a_second_source_counts_only_for_the_rule_s_own_claim(reg, rule_id, other, says):
    r = rule(rule_id)
    assert C.rule_problems(r, reg) == []
    own = r["confidence"]["level"]
    r["confidence"]["sources"].append(reg.resolve(other).id)
    assert says in " ".join(C.rule_problems(r, reg))
    assert C.rule_confidence(r, reg)["level"] == own, "--write drops it and does not raise the rule"


def test_a_claim_that_turns_conflicting_stops_supporting_its_rule():
    reg, r = R.load(), rule("fdm-insert-blind-depth-cnckitchen")
    assert C.rule_confidence(r, reg)["level"] == "medium"
    reg.resolve(r["source"]).data["claims"] = copy.deepcopy(reg.resolve(r["source"]).data["claims"])
    claim = R.claims_of(reg.resolve(r["source"]), r["id"])[0]
    claim["status"] = "conflicting"
    assert C.rule_confidence(r, reg)["level"] == "low"
    assert "conflicting" in " ".join(C.rule_problems(r, reg))
    # Another claim that names the rule and is corroborated does not outweigh the conflict.
    reg.resolve(r["source"]).data["claims"].append({**claim, "status": "corroborated"})
    assert C.rule_confidence(r, reg)["level"] == "low"


@pytest.mark.parametrize("change, says", [
    ({"estimate": 0.75}, "the estimate of medium"),
    ({"level": "high", "estimate": 0.9}, "above medium"),
    ({"level": "high", "estimate": 0.9, "measured": "docs/vision.md"}, "above medium"),       # one source is not two
    ({"tests": []}, "above low"),
    ({"sources": []}, "above low"),
    ({"sources": ["no-such-source"]}, "not in the reference registry"),
    ({"tests": [SNAP + "test_gone"]}, "no test function"),
    ({"basis": ""}, "needs a basis"),
    ({"assessed": None}, "needs assessed"),
    ({"level": "unknown", "estimate": None}, "unknown means not assessed"),
])
def test_an_inconsistent_tool_fails(reg, tools, change, says):
    entry = copy.deepcopy(tools["snapfit"])
    assert C.tool_problems("snapfit", entry, reg) == []
    entry["confidence"].update(change)
    assert says in " ".join(C.tool_problems("snapfit", entry, reg))


def test_a_test_that_never_has_to_pass_is_no_evidence(tmp_path):
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests" / "test_a.py").write_text(
        "import pytest\n\n@pytest.mark.skip(reason='later')\ndef test_off(): pass\n\n@pytest.mark.xfail\ndef test_bad(): pass\n\n"
        "@pytest.mark.skipif(False, reason='x')\ndef test_on(): pass\n")
    assert C.test_problems(["tests/test_a.py::test_on"], tmp_path) == []
    for name in ("test_off", "test_bad"):
        assert "shows nothing" in C.test_problems([f"tests/test_a.py::{name}"], tmp_path)[0]


# --------------------------------------------------------------------- the ladder

def test_a_tool_needs_a_measured_result_and_two_sources_for_high(reg):
    verified = [r.id for r in (reg.resolve(k) for k in ("covestro-snapfit", "cnckitchen-heat-set-hole-size"))]
    conf = {"sources": verified, "tests": ["x"]}
    assert C.tool_ceiling(conf, reg) == "medium"
    assert C.tool_ceiling({**conf, "measured": "docs/vision.md"}, reg) == "high"
    assert C.tool_ceiling({"sources": [], "tests": ["x"]}, reg) == "low"
    assert C.tool_ceiling({"sources": [], "tests": []}, reg) == "unknown"


def test_a_rule_is_graded_on_its_own_evidence_not_its_source_s(reg):
    """CNC Kitchen's page has one claim SPIROL agrees with, so the source rates high. The CAD offset is a claim only
    CNC Kitchen makes: its rule rates medium, and the card prints the rule's level."""
    r = rule("fdm-insert-hole-cad-offset-cnckitchen")
    assert R.confidence(reg.resolve(r["source"]), reg)["level"] == "high"
    assert r["confidence"]["level"] == "medium"
    line = next(ln for ln in cards.card("insert-hole", process="fdm")["lines"] if ln["rule"] == r["id"])
    assert line["confidence"] == "medium"


# --------------------------------------------------------------------- --write

def test_write_changes_only_the_confidence_and_keeps_the_hand_kept_parts(reg):
    text = (ROOT / C.PROFILES).read_text(encoding="utf-8")
    assert C.write_rules(text, reg) == text
    stale = text.replace("level: medium, estimate: 0.7", "level: low, estimate: 0.4")
    assert stale != text and C.write_rules(stale, reg) == text
    key = "  - id: fdm-insert-hole-cad-offset-cnckitchen\n"
    head, tail = text.split(key)
    lines = tail.split("\n")
    at = next(i for i, ln in enumerate(lines) if ln.startswith("    confidence:"))
    span = 1 if lines[at].endswith("}") else 2
    bare = head + key + "\n".join(lines[:at] + lines[at + span:])
    back = {i["id"]: i for i in yaml.safe_load(C.write_rules(bare, reg))["rules"]}
    assert back["fdm-insert-hole-cad-offset-cnckitchen"]["confidence"]["level"] == "low", "its test is hand-kept: without it, low"


@pytest.mark.parametrize("mark, counts", [
    ("pytestmark = pytest.mark.skip(reason='later')", False),
    ("pytestmark = [pytest.mark.slow, pytest.mark.xfail]", False),
    ("pytestmark = pytest.mark.slow", True),
    ("pytest.importorskip('cadquery')", True),       # conditional: it runs where the dependency is installed
])
def test_a_file_that_is_always_skipped_is_no_evidence(tmp_path, mark, counts):
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests/test_x.py").write_text(f"import pytest\n{mark}\n\ndef test_a(): pass\n")
    assert (C.test_problems(["tests/test_x.py::test_a"], tmp_path) == []) is counts
