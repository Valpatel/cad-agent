"""The pitfall catalogue (#97): what it names exists, its page is current,
and it never counts a check that did not run."""
from __future__ import annotations

import copy
import json
import re

import pytest
import yaml

from cadagent.cli import main
from cadagent.review import pitfalls as pf
from cadagent.review.gates.run import GATES

RAW = yaml.safe_load(pf.DATA.read_text(encoding="utf-8"))
PAGE = (pf.ROOT / pf.PAGE).read_text(encoding="utf-8")

# The page's row anchors before the tables were generated. People and the site's search link to them.
ANCHORS = (
    "issue-a-feature-added-after-the-holes-refills-them",
    "issue-a-rib-or-boss-ends-on-air-it-was-placed-over-a-vent-slot-or-an-opening-cut-later",
    "issue-coplanar-or-flush-unions",
    "issue-parts-collide-or-a-clearance-was-checked-against-a-bounding-box",
    "issue-walls-or-ribs-too-thin-to-print-or-carry-load",
    "issue-overhangs-and-unsupported-bridges-in-the-print-orientation",
    "issue-engraved-or-embossed-text-not-fused-before-cutting",
    "issue-slender-columns-or-insert-bosses-not-tied-into-a-wall",
    "issue-one-weak-feature-fixed-its-siblings-left-as-they-were",
    "issue-the-wrong-bought-part",
    "issue-a-photo-read-in-the-wrong-orientation-or-a-flow-direction-assumed",
    "issue-connector-windows-sized-from-a-bounding-box-or-the-board-connector-not-the-mating-plug",
    "issue-a-vendor-model-used-as-if-it-were-measured-data",
    "issue-vendor-files-committed-or-redistributed",
    "issue-screw-length-from-the-wrong-datum-or-too-little-thread-engagement",
    "issue-no-tool-access-at-the-step-where-a-fastener-goes-in",
    "issue-inserts-countersinks-or-d-holes-sized-without-a-test-print",
    "issue-cable-routes-at-an-impossible-bend-radius",
    "issue-tie-anchors-in-a-cables-path",
    "issue-a-pin-bears-on-a-bare-printed-eye-too-near-its-end-or-with-the-eye-printed-on-its-side",
    "issue-a-boss-or-rib-built-upright-and-loaded-from-the-side",
    "issue-a-screw-in-a-vibrating-printed-joint-held-by-friction-a-spring-washer-or-threadlocker",
    "issue-pin-bushing-bearing-and-insert-holes-drawn-at-nominal-size",
    "issue-stale-evidence-reports-renders-or-results-from-before-the-last-change",
    "issue-exports-that-change-bytes-on-every-rebuild",
    "issue-a-simulation-trusted-before-it-converged-balanced-and-was-calibrated",
    "issue-material-savings-judged-on-cad-volume",
    "issue-a-render-or-report-published-without-being-looked-at",
    "issue-claims-stronger-than-the-evidence",
)


def planted(kind, ident, **change):
    """The catalogue with one entry changed; a None value removes the field."""
    raw = copy.deepcopy(RAW)
    entry = next(e for e in raw[kind] if e["id"] == ident)
    for key, value in change.items():
        entry.pop(key, None) if value is None else entry.update({key: value})
    return raw


def page_anchors(page):
    """The ids the site gives the page's rows: the slug of the first cell's bold text, else of the whole cell."""
    cells = [row.split(" | ")[0].strip("| ") for row in page.splitlines()
             if row.startswith("| ") and not row.startswith("| Issue |")]
    return [pf.anchor(bold.group(1) if (bold := re.match(r"\*\*(.+?)\*\*", c)) else c) for c in cells]


# --------------------------------------------------------------------------------------------- what it names exists

def test_every_named_check_command_test_and_lesson_exists():
    assert pf.missing(pf.load()) == []


@pytest.mark.parametrize("raw, says", [
    (planted("checks", "holes", tests=["tests/mechanical/test_holes.py::test_no_such_test"]),
     "no test test_no_such_test"),
    (planted("checks", "holes", tests=["tests/mechanical/test_nowhere.py::test_x"]),
     "no file tests/mechanical/test_nowhere"),
    (planted("checks", "cfd-settled", tests=["tests/review/test_review.py::test_missing_check_cannot_show_pass"]),
     "never mentions cadagent.simulation.cfd"),
    (planted("checks", "wall", tests=["tests/review/test_gate_bench.py::test_seeded_defect_is_caught_by_its_gate"
                                      "[bracket_floats]"]),
     "[bracket_floats] is not a gate bench seed for the wall gate"),
    (planted("checks", "holes", api="cadagent.mechanical.holes.no_such_function"), "no function"),
    (planted("checks", "holes", api="cadagent.mechanical.no_such_module.check", tests=[]), "does not import"),
    (planted("checks", "holes", command="hole-finder"), "no command cad-agent hole-finder"),
    (planted("pitfalls", "thin-walls", lessons=[{"title": "gone", "file": "docs/lessons/gone.md"}]),
     "pitfall thin-walls: no lesson file docs/lessons/gone.md"),
    (planted("pitfalls", "thin-walls", check="review", caught=None), "check wall: no pitfall names it"),
])
def test_a_planted_reference_to_nothing_is_reported(raw, says):
    found = pf.missing(pf.parse(raw))
    assert len(found) == 1 and says in found[0]


@pytest.mark.parametrize("raw, says", [
    (planted("pitfalls", "thin-walls", check=["walls"]), "check 'walls' is not one of"),
    (planted("pitfalls", "thin-walls", caught=None), "caught"),
    (planted("pitfalls", "slender-columns", review=None), "review needs review:"),
    (planted("pitfalls", "slender-columns", caught="a check"), "no caught:"),
    (planted("pitfalls", "thin-walls", severity="huge"), "severity 'huge'"),
    (planted("pitfalls", "thin-walls", category="other"), "category 'other'"),
    (planted("pitfalls", "thin-walls", id="part-floats"), "used twice"),
    (planted("pitfalls", "thin-walls", note="x"), "unknown field note"),
    (planted("pitfalls", "thin-walls", symptom=None), "missing field symptom"),
    (planted("pitfalls", "thin-walls", symptom="a | b"), "no '|'"),
    (planted("checks", "wall", gate=None), "runs: gates and gate: go together"),
    (planted("checks", "holes", tests=["test_holes.py"]), "tests are"),
])
def test_a_malformed_entry_is_refused(raw, says):
    with pytest.raises(pf.PitfallError, match=re.escape(says)):
        pf.parse(raw)


def test_every_integrity_gate_is_in_the_catalogue():
    assert {c.gate for c in pf.load().checks.values() if c.gate} == set(GATES)


# --------------------------------------------------------------------------------------------- the page

def test_the_page_is_generated_from_the_catalogue():
    cat = pf.load()
    assert pf.render(cat, PAGE) == PAGE
    changed = pf.parse(planted("pitfalls", "thin-walls", symptom="Something else"))
    assert pf.render(changed, PAGE) != PAGE
    with pytest.raises(pf.PitfallError, match="has the tables"):
        pf.render(cat, PAGE.replace("<!-- pitfalls:sources ", "<!-- "))
    with pytest.raises(pf.PitfallError, match="the sources table needs one"):
        pf.render(cat, PAGE.replace("<!-- /pitfalls:sources -->", ""))


def test_check_mode_fails_on_a_stale_page_and_writes_nothing(tmp_path, monkeypatch, capsys):
    page = tmp_path / "page.md"
    page.write_text(PAGE.replace("Weak parts; gaps", "Edited by hand; gaps"), encoding="utf-8")
    monkeypatch.setattr(pf, "PAGE", str(page))
    monkeypatch.setattr(pf, "missing", lambda cat: [])
    stale = page.read_text(encoding="utf-8")
    assert stale != PAGE and pf.main(["--check"]) == 1 and page.read_text(encoding="utf-8") == stale
    assert "out of date" in capsys.readouterr().out


def test_every_original_row_keeps_its_anchor():
    now = page_anchors(PAGE)
    assert len(now) == len(set(now)) == len(pf.load().pitfalls)
    assert set(ANCHORS) <= set(now)
    renamed = pf.render(pf.parse(planted("pitfalls", "thin-walls", title="Thin walls")), PAGE)
    assert set(ANCHORS) - set(page_anchors(renamed)) == {"issue-walls-or-ribs-too-thin-to-print-or-carry-load"}


# --------------------------------------------------------------------------------------------- coverage

def test_coverage_counts_and_an_untested_check():
    cat = pf.load()
    n = cat.counts()
    assert n["pitfalls"] == n["check"] + n["part"] + n["review"] == len(RAW["pitfalls"])
    assert cat.untested() == []
    gap = pf.parse(planted("checks", "wall", tests=[]))
    assert [c.id for c in gap.untested()] == ["wall"]
    assert pf.report(gap)["untested_checks"] == ["wall"]
    assert "Checks with no seeded-defect test: wall\n" in pf.text(gap)


def test_the_command_prints_the_coverage(tmp_path, monkeypatch, capsys):
    monkeypatch.chdir(tmp_path)                       # needs no project
    assert main(["pitfalls"]) == 0
    out = capsys.readouterr().out
    assert "Review only: nothing automatic catches these" in out and "wrong-bought-part (high)" in out
    assert "Checks with no seeded-defect test: none" in out and "not what ran on a project" in out
    assert main(["pitfalls", "--json"]) == 0
    data = json.loads(capsys.readouterr().out)
    assert [p["id"] for p in data["pitfalls"]] == [p["id"] for p in RAW["pitfalls"]]
    assert next(p for p in data["pitfalls"] if p["id"] == "thin-walls")["coverage"] == "part"
    monkeypatch.setattr(pf, "DATA", tmp_path / "gone.yaml")
    monkeypatch.setattr("cadagent.project.installed_data_file", lambda name: None)
    assert main(["pitfalls"]) == 2
    assert "no pitfall catalogue" in capsys.readouterr().err


def row(status="pass", stale=None, checks=("wall:arm",)):
    return {"status": status, "stale": stale, "section_checks": [{"id": c, "status": status} for c in checks]}


@pytest.mark.parametrize("gates, why", [
    ({}, "no wall verdict"),
    ({"wall": row(stale="the geometry changed")}, "the wall verdict is stale"),
    ({"wall": row(checks=())}, "the wall verdict checks no part of this section"),
    ({"wall": row("warn", checks=("wall:not-drawn",))}, "the wall verdict checks no part of this section"),
])
def test_a_gate_that_did_not_look_is_not_measured(gates, why):
    got = pf.packet_coverage(pf.load(), gates)
    entry = next(e for e in got["not_measured"] if e["id"] == "thin-walls")
    assert entry["why"] == why and "gates" not in entry and got["measured"] == []


def test_a_measured_pitfall_keeps_its_status_and_what_is_left():
    cat = pf.load()
    got = pf.packet_coverage(cat, {"wall": row("fail"), "motion": row()})
    measured = {e["id"]: e for e in got["measured"]}
    assert measured["thin-walls"]["gates"] == {"wall": "fail"} and "FEA" in measured["thin-walls"]["review"]
    assert "clearance is not in a packet" in measured["moving-part-collides"]["why"]
    rest = {e["id"]: e for e in got["not_measured"]}
    assert rest["wrong-bought-part"]["why"] == "review only: no automatic check"
    assert "cad-agent holes" in rest["feature-refills-holes"]["why"]
    assert set(measured) | set(rest) == set(cat.pitfalls) and not set(measured) & set(rest)
