"""``cad-agent gates`` (plan T14): configuration, the plan of which gates apply, the worker processes, the verdict
files, staleness, ``check``/``report`` rows, ``all`` and the site stat.

The first part needs no CAD kernel: the project is the dossier lint's fixture (a geometry record as JSON) and the
gate workers are replaced by a small script that writes verdicts the way ``run_one`` does. The end-to-end part at
the bottom runs the real gates on the gate-bench project (``tests/fixtures/gate_bench/project``) and skips without
CadQuery.
"""

from __future__ import annotations

import copy
import json
import shutil
import subprocess
import sys
import textwrap
import time
import types
from pathlib import Path
from typing import Iterable, Optional

import pytest

from cadagent import cli
from cadagent.cli import main
from cadagent.review.gates import run as gr
from cadagent.project import load_project

from .dossier import test_dossier_registry as reg_fixture
from .dossier.test_dossier_lint import base_geometry, make_project


def bind_verdicts(root: Path, gates: Optional[Iterable[str]] = None, failing: Iterable[str] = ()) -> None:
    """Write a verdict for every gate the plan runs (or ``gates``), bound to the current inputs, as
    ``cad-agent gates`` would: one passing check, or one failing check naming ``lid`` for gates in ``failing``."""
    project = load_project(root)
    cfg = gr.gates_config(project)
    record, extra, dossier = gr.load_record(cfg), gr.load_extra(cfg), gr.load_dossier(project)
    names = list(gates) if gates is not None else [p.gate for p in gr.plan(project, cfg, record, dossier, extra)
                                                   if p.state == "run" and p.gate != gr.LINT]
    for g in names:
        bad = g in set(failing)
        data = gr.verdict(g, [gr.Check(f"{g}:x", "fail" if bad else "pass", "bad" if bad else "ok",
                                       parts=["lid"] if bad else ())], assumptions=["a test verdict"])
        gr.bind_inputs(data, record, record_file=cfg.rel(cfg.geometry), **gr.expected_inputs(g, cfg, dossier, extra))
        gr.write_outputs(project.exports_dir / "gates", data)


FAKE_WORKER = textwrap.dedent('''
    """A stand-in for `python -m cadagent.review.gates.run <root> <gate>`: writes the verdict run_one would, no
    kernel."""
    import os, sys, time
    from pathlib import Path
    from cadagent.review.gates import run as gr
    from cadagent.project import load_project
    root, gate = sys.argv[1], sys.argv[2]
    mode = os.environ.get("FAKE_GATE_MODE", "pass")
    target = os.environ.get("FAKE_GATE_TARGET", "")
    Path(root, "exports", f"started-{gate}").write_text(str(time.time()))
    if os.environ.get("FAKE_GATE_SLEEP"):
        time.sleep(float(os.environ["FAKE_GATE_SLEEP"]))
    if target in ("", gate) and mode == "crash":
        print("boom: the kernel fell over"); sys.exit(3)
    project = load_project(root)
    cfg = gr.gates_config(project)
    record, extra, dossier = gr.load_record(cfg), gr.load_extra(cfg), gr.load_dossier(project)
    bad = target in ("", gate) and mode == "fail"
    data = gr.verdict(gate, [gr.Check(f"{gate}:x", "fail" if bad else "pass", "bad" if bad else "ok",
                                      parts=["lid"] if bad else ())], assumptions=["a fake gate"])
    gr.bind_inputs(data, record, record_file=cfg.rel(cfg.geometry), **gr.expected_inputs(gate, cfg, dossier, extra))
    gr.write_outputs(Path(project.exports_dir) / "gates", data)
    Path(root, "exports", f"ended-{gate}").write_text(str(time.time()))
    sys.exit(0 if data["pass"] else 1)
''')


@pytest.fixture
def project(tmp_path, monkeypatch):
    """The lint fixture project with no verdicts, and gate workers replaced by FAKE_WORKER."""
    root = make_project(tmp_path / "p", gates=())
    script = tmp_path / "fake_worker.py"
    script.write_text(FAKE_WORKER)
    monkeypatch.setattr(gr, "worker_command", lambda r, g, no_cache=False: [sys.executable, str(script), str(r), g])
    return root


def _config(root: Path, text: str) -> None:
    path = root / "cad-agent.yaml"
    path.write_text(path.read_text() + textwrap.indent(textwrap.dedent(text), "  "))


def _results(root: Path, capsys):
    capsys.readouterr()
    main(["check", "--project", str(root), "--json"])
    out = json.loads(capsys.readouterr().out)
    return {c["name"]: c for f in out["features"] if f["feature_id"] == "cad-gates" for c in f["checks"]}


# ----------------------------------------------------------------------------------------------- configuration

def test_config_defaults_and_paths(tmp_path):
    root = make_project(tmp_path)
    cfg = gr.gates_config(load_project(root))
    assert cfg.geometry == (root / "exports" / "dossier-geometry.json").resolve()
    assert (cfg.jobs, cfg.timeout_s, cfg.build, cfg.declarations) == (1, 3600, None, None)
    assert cfg.cache == (root / ".cadagent-cache" / "gates").resolve()


@pytest.mark.parametrize("text, error", [
    ("gates: {jbos: 2}\n", "unknown key"),
    ("gates: {jobs: 0}\n", "positive integer"),
    ("gates: {skip: {motion: ''}}\n", "needs a reason"),
    ("gates: {skip: {flux: why}}\n", "not a gate"),
    ("gates: {assembly: {max_step: 2}}\n", "unknown option"),
    ("gates: {assembly: {max_step_mm: 0}}\n", "max_step_mm must be positive"),
    ("gates: {motion: {tol: {touch_mm: -1}}}\n", "non-negative"),
    ("gates: {fasteners: {lines: 2}}\n", "at least 3"),
])
def test_bad_config_is_unusable(tmp_path, capsys, text, error):
    root = make_project(tmp_path)
    _config(root, text)
    assert main(["gates", "--project", str(root)]) == 2
    assert error in capsys.readouterr().err


def test_assembly_options_reach_the_gate_as_access_options():
    """#54: a project tunes the assembly gate's sweep (a long slide is slow at the default step)."""
    kw = gr.gate_kwargs("assembly", {"max_step_mm": 2.5, "margin_mm": 0.5, "refine_steps": 6, "max_samples": 900,
                                     "tool_access": False, "missing_direction": "fail", "service": ["board"],
                                     "tol": {"touch_mm": 0.02}})
    assert (kw["options"].max_step_mm, kw["options"].margin_mm, kw["options"].refine_steps) == (2.5, 0.5, 6)
    assert (kw["options"].max_samples, kw["options"].tool_access, kw["options"].missing_direction) == (900, False,
                                                                                                         "fail")
    assert kw["service"] == ["board"] and kw["tol"].touch_mm == 0.02
    kw = gr.gate_kwargs("fasteners", {"tip_clearance_mm": 0.3, "stock_lengths_mm": [6, 8]})
    assert kw["options"].tip_clearance_mm == 0.3 and kw["options"].stock_lengths_mm == (6.0, 8.0)
    assert set(gr.options_allowed("assembly")) >= {"max_step_mm", "margin_mm", "refine_steps", "max_samples",
                                                   "tool_access", "missing_direction", "service"}


def test_without_dossier_or_gates_key_nothing_changes(tmp_path, capsys):
    (tmp_path / "cad-agent.yaml").write_text("cad:\n  name: plain\n")
    assert main(["gates", "--project", str(tmp_path)]) == 2
    assert "no dossier: or gates: key" in capsys.readouterr().err
    from cadagent.publish.report import collect
    features = [f["feature_id"] for f in collect(load_project(tmp_path))["features"]]
    assert "cad-gates" not in features and "cad-dossier" not in features


def test_no_geometry_record_and_no_build_is_unusable(tmp_path, capsys):
    root = make_project(tmp_path, geometry=False)
    assert main(["gates", "--project", str(root)]) == 2
    assert "no geometry record at exports/dossier-geometry.json" in capsys.readouterr().err
    assert main(["gates", "--project", str(root), "--build"]) == 2
    assert "needs cad.gates.build" in capsys.readouterr().err


# ----------------------------------------------------------------------------------------------- the plan

def test_dry_run_lists_what_applies_and_why(project, capsys):
    assert main(["gates", "--project", str(project), "--dry-run"]) == 0
    out = capsys.readouterr().out
    for gate in ("connectivity", "containment", "fasteners", "assembly", "wall", "dossier-lint"):
        assert f"RUN  {gate}" in out, out
    assert "N/A  motion" in out and "no joint that moves" in out
    assert not list((project / "exports" / "gates").glob("*.json"))


def test_plan_reads_walls_contains_and_steps_from_every_source(tmp_path):
    root = make_project(tmp_path)
    (root / "decl.yaml").write_text("wall_mm: {lid: 2.0}\ncontains: []\n")
    _config(root, "gates:\n  declarations: decl.yaml\n  wall: {parts: {base: 3.0}}\n")
    project = load_project(root)
    cfg = gr.gates_config(project)
    record, extra, dossier = gr.load_record(cfg), gr.load_extra(cfg), gr.load_dossier(project)
    assert gr.walls(record, dossier, extra, cfg.options["wall"]) == {"base": 3.0, "hopper": 2.4, "lid": 2.0}
    record["joints"] = {"J1": {"kind": "fixed"}}
    assert gr.applies("motion", record, dossier, extra, cfg)[0] is False
    record["joints"]["J2"] = {"kind": "revolute"}
    assert gr.applies("motion", record, dossier, extra, cfg)[0] is True
    (root / "decl.yaml").write_text("walls: {}\n")
    with pytest.raises(gr.GatesConfigError, match="unknown key"):
        gr.load_extra(cfg)


# ----------------------------------------------------------------------------------------------- running

def test_gates_run_every_applicable_gate_and_the_lint(project, capsys):
    assert main(["gates", "--project", str(project)]) == 0
    out = capsys.readouterr().out
    gates = project / "exports" / "gates"
    for g in ("connectivity", "containment", "fasteners", "assembly", "wall"):
        data = json.loads((gates / f"{g}.json").read_text())
        assert data["pass"] is True and data["inputs"]["geometry"]["file"] == "exports/dossier-geometry.json"
        assert (gates / f"{g}.md").read_text().startswith(f"# Gate: {g}")
        assert f"PASS {g}" in out
    assert not (gates / "motion.json").exists()
    assert (gates / "dossier-lint.json").is_file() and (project / "exports" / "dossier-status.json").is_file()
    assert "gates: 6 pass, 0 fail, 1 not applicable" in out
    assert (project / ".cadagent-cache" / ".gitignore").read_text().strip().endswith("*")


def test_a_failing_gate_fails_the_command_and_check(project, capsys, monkeypatch):
    monkeypatch.setenv("FAKE_GATE_MODE", "fail")
    monkeypatch.setenv("FAKE_GATE_TARGET", "containment")
    assert main(["gates", "--project", str(project)]) == 1
    out = capsys.readouterr().out
    assert "FAIL containment" in out and "containment:x" in out
    md = (project / "exports" / "gates" / "containment.md").read_text()
    assert "| `containment:x` | fail | lid | bad |" in md
    rows = _results(project, capsys)
    assert rows["gate containment"]["status"] == "fail" and rows["gate connectivity"]["status"] == "pass"
    assert main(["check", "--project", str(project)]) == 1


def test_a_crashed_gate_gets_a_failing_verdict_with_the_log(project, capsys, monkeypatch):
    bind_verdicts(project, ["fasteners"])               # an old passing verdict must not survive the crash
    monkeypatch.setenv("FAKE_GATE_MODE", "crash")
    monkeypatch.setenv("FAKE_GATE_TARGET", "fasteners")
    assert main(["gates", "--project", str(project), "--only", "fasteners"]) == 1
    data = json.loads((project / "exports" / "gates" / "fasteners.json").read_text())
    assert data["pass"] is False and "exit code 3" in data["findings"][0]["message"]
    assert "boom: the kernel fell over" in data["findings"][0]["message"]
    assert data["inputs"]["geometry"]["digest"]
    assert "gate-fasteners.log" in capsys.readouterr().out


def test_a_gate_that_hangs_times_out(project, capsys, monkeypatch):
    _config(project, "gates: {timeout_s: 1}\n")
    monkeypatch.setenv("FAKE_GATE_SLEEP", "5")
    assert main(["gates", "--project", str(project), "--only", "wall"]) == 1
    data = json.loads((project / "exports" / "gates" / "wall.json").read_text())
    assert "timed out after 1 s" in data["findings"][0]["message"]


def test_jobs_run_gates_at_the_same_time(project, capsys, monkeypatch):
    monkeypatch.setenv("FAKE_GATE_SLEEP", "1.5")
    assert main(["gates", "--project", str(project), "--jobs", "5", "--skip", "dossier-lint"]) == 0
    ex = project / "exports"
    spans = [(float((ex / f"started-{g}").read_text()), float((ex / f"ended-{g}").read_text()))
             for g in ("connectivity", "containment", "fasteners", "assembly", "wall")]
    first_end = min(e for _, e in spans)
    assert sum(1 for s, _ in spans if s < first_end) >= 2, spans     # overlapping, not one after another
    assert "5 at a time" in capsys.readouterr().out
    assert main(["gates", "--project", str(project), "--jobs", "0"]) == 2


def test_only_and_skip_select_gates(project, capsys):
    assert main(["gates", "--project", str(project), "--only", "wall", "connectivity"]) == 0
    written = sorted(p.stem for p in (project / "exports" / "gates").glob("*.json"))
    assert written == ["connectivity", "wall"]
    assert main(["gates", "--project", str(project), "--skip", "wall", "dossier-lint"]) == 0
    assert "SKIP wall" in capsys.readouterr().out
    with pytest.raises(SystemExit):
        main(["gates", "--project", str(project), "--only", "flux"])


def test_a_gate_with_nothing_to_check_loses_its_old_verdict(project, capsys):
    bind_verdicts(project, ["motion"])
    assert (project / "exports" / "gates" / "motion.json").is_file()
    assert main(["gates", "--project", str(project), "--only", "motion"]) == 0
    assert not (project / "exports" / "gates" / "motion.json").exists()


# ----------------------------------------------------------------------------------------------- check rows

def test_check_rows_missing_stale_skipped_and_custom(project, capsys):
    rows = _results(project, capsys)
    assert rows["gate wall"]["status"] == "fail" and "not run" in rows["gate wall"]["message"]
    assert rows["gate motion"]["status"] == "skip" and "no joint that moves" in rows["gate motion"]["message"]

    bind_verdicts(project)
    rows = _results(project, capsys)
    assert {n: r["status"] for n, r in rows.items()} == {
        "gate connectivity": "pass", "gate containment": "pass", "gate fasteners": "pass", "gate motion": "skip",
        "gate assembly": "pass", "gate wall": "pass"}
    assert rows["gate wall"]["evidence"]["label"] == "wall.md"

    geo = project / "exports" / "dossier-geometry.json"            # the hopper is rebuilt; the gates are not
    record = json.loads(geo.read_text())
    record["parts"]["hopper"]["instances"] = [{"key": "hopper", "sha256": "0" * 64}]
    geo.write_text(json.dumps(record))
    rows = _results(project, capsys)
    assert all(rows[f"gate {g}"]["status"] == "fail" and "stale: geometry changed" in rows[f"gate {g}"]["message"]
               and "hopper" in rows[f"gate {g}"]["message"]
               for g in ("connectivity", "containment", "fasteners", "assembly", "wall"))
    assert main(["check", "--project", str(project)]) == 1

    bind_verdicts(project)
    _config(project, "gates:\n  skip: {wall: printed by a vendor who checks walls}\n  assembly: {max_step_mm: 2}\n")
    rows = _results(project, capsys)
    assert rows["gate wall"]["status"] == "skip" and "vendor" in rows["gate wall"]["message"]
    assert rows["gate assembly"]["status"] == "fail" and "options changed" in rows["gate assembly"]["message"]
    assert rows["gate connectivity"]["status"] == "pass"

    bad = gr.verdict("clearance", [gr.Check("c", "pass", "ok")], assumptions=["a project's own gate"])
    (project / "exports" / "gates" / "clearance.json").write_text(json.dumps(bad))
    rows = _results(project, capsys)
    assert rows["gate clearance"]["status"] == "fail" and "no inputs" in rows["gate clearance"]["message"]


def test_check_after_a_dossier_declaration_changes(project, capsys):
    bind_verdicts(project)
    path = project / "dossier" / "sections" / "store.yaml"
    path.write_text(path.read_text().replace("count: 2", "count: 3"))
    rows = _results(project, capsys)
    row = rows["gate containment"]
    assert row["status"] == "fail" and "declarations changed" in row["message"]
    path.write_text(path.read_text().replace("count: 3", "count: 2").replace("Carries the hopper", "Holds it all"))
    rows = _results(project, capsys)
    assert rows["gate containment"]["status"] == "pass"           # card texts are not gate inputs


def test_check_and_report_need_no_cad_kernel(project):
    bind_verdicts(project)
    code = ("import sys; from cadagent.project import load_project; from cadagent.publish.report import collect; "
            "from cadagent.review.gates.run import gates_config, plan; "
            f"r = collect(load_project({str(project)!r})); "
            "assert any(f['feature_id'] == 'cad-gates' for f in r['features']); "
            "print(any(m in sys.modules for m in ('cadquery', 'OCP', 'trimesh')))")
    src = str(Path(__file__).resolve().parents[2] / "software")
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True,
                         env={"PYTHONPATH": src, "PATH": ""})
    assert out.stdout.strip() == "False", out.stderr


# ----------------------------------------------------------------------------------------------- all, site

def test_all_runs_the_gates_after_the_build(project, capsys, monkeypatch):
    calls = []
    monkeypatch.setattr(cli, "cmd_build", lambda p, a: calls.append("build") or 0)
    monkeypatch.setattr(cli, "cmd_export_3mf", lambda p, a: calls.append("3mf") or 0)
    monkeypatch.setattr(cli, "cmd_holes", lambda p, a: calls.append("holes") or 0)
    monkeypatch.setattr(cli, "cmd_report", lambda p, a: calls.append("report") or 0)
    monkeypatch.setattr(cli, "cmd_package", lambda p, a: calls.append("package") or 0)
    real = cli.cmd_gates
    monkeypatch.setattr(cli, "cmd_gates", lambda p, a: calls.append("gates") or real(p, a))
    assert main(["all", "--project", str(project)]) == 0
    assert calls == ["build", "3mf", "holes", "gates", "report", "package"]
    assert (project / "exports" / "gates" / "wall.json").is_file()
    assert (project / "exports" / "dossier-status.json").is_file()


def test_all_without_a_geometry_record_still_lints(tmp_path, capsys, monkeypatch):
    root = make_project(tmp_path, geometry=False, gates=())
    for name in ("cmd_build", "cmd_export_3mf", "cmd_report", "cmd_package"):
        monkeypatch.setattr(cli, name, lambda p, a: 0)
    assert main(["all", "--project", str(root)]) == 0
    assert "gates not run: no geometry record" in capsys.readouterr().out
    assert (root / "exports" / "dossier-status.json").is_file()


def test_site_overview_counts_current_passing_gates(project):
    from cadagent.publish.site import build_site
    bind_verdicts(project, failing=["wall"])
    build_site(project, {}, "Demo")
    assert "integrity gates" not in (project / "site" / "index.html").read_text()   # only for a gates project
    assert main(["site", "--project", str(project)]) == 0
    html = (project / "site" / "index.html").read_text()
    assert "<b>4 / 5</b><span>integrity gates pass</span>" in html
    geo = project / "exports" / "dossier-geometry.json"
    record = json.loads(geo.read_text())
    record["parts"]["lid"]["instances"] = [{"key": "lid", "sha256": "1" * 64}]
    geo.write_text(json.dumps(record))
    build_site(project, {}, "Demo", gates_exports=project / "exports")
    assert "<b>0 / 5</b><span>integrity gates pass (5 stale)</span>" in (project / "site" / "index.html").read_text()


# ----------------------------------------------------------------------------------------------- review fixes

def test_a_part_named_like_a_volatile_field_is_still_digested():
    from cadagent.review.gates.verdict import geometry_digest
    rec = {"actor": "a", "parts": {"file": {"sha256": "1" * 64, "declared_at": "x:1"}},
           "joints": {"hash": {"kind": "revolute", "range": [0, 10]}}}
    moved = {**rec, "actor": "b", "parts": {"file": {"sha256": "1" * 64, "declared_at": "x:9"}}}
    assert geometry_digest(moved) == geometry_digest(rec)
    for changed in ({**rec, "parts": {"file": {"sha256": "2" * 64}}},
                    {**rec, "joints": {"hash": {"kind": "revolute", "range": [0, 20]}}}):
        assert geometry_digest(changed) != geometry_digest(rec)


def test_a_failed_build_removes_the_old_verdicts(project, capsys, monkeypatch):
    _config(project, "gates: {build: cad/build.py}\n")
    bind_verdicts(project)
    monkeypatch.setenv("FAKE_GATE_MODE", "crash")
    monkeypatch.setenv("FAKE_GATE_TARGET", "--build")
    assert main(["gates", "--project", str(project), "--build"]) == 1
    out = capsys.readouterr().out
    assert "FAIL build" in out and "exit code 3" in out and "gate-build.log" in out
    assert not list((project / "exports" / "gates").glob("wall.*"))
    rows = _results(project, capsys)
    assert rows["gate wall"]["status"] == "fail" and "not run" in rows["gate wall"]["message"]


def test_dry_run_before_the_first_build(tmp_path, capsys):
    root = make_project(tmp_path, geometry=False)
    _config(root, "gates: {build: cad/build.py}\n")
    assert main(["gates", "--project", str(root), "--dry-run"]) == 0
    assert "would build cad/build.py first" in capsys.readouterr().out


def test_a_configured_skip_removes_the_verdict_the_lint_would_read(project, capsys):
    bind_verdicts(project)
    _config(project, "gates:\n  skip: {wall: checked by the vendor}\n")
    assert main(["gates", "--project", str(project)]) == 1      # the hopper's card asks for gate:wall
    assert not (project / "exports" / "gates" / "wall.json").exists()
    assert "SKIP wall" in capsys.readouterr().out
    status = json.loads((project / "exports" / "dossier-status.json").read_text())
    assert "gate:wall unrun" in status["parts"]["hopper"]["blocked_by"][0]     # the old verdict no longer counts
    assert status["parts"]["lid"]["status"] == "gated"


def test_the_lint_compares_declarations_and_options_for_a_project(project):
    from cadagent.review.dossier.lint import lint_project
    bind_verdicts(project)
    assert "verdict-stale" not in lint_project(load_project(project)).codes()
    _config(project, "gates:\n  assembly: {max_step_mm: 2}\n")
    res = lint_project(load_project(project))
    [f] = [f for f in res.findings if f.code == "verdict-stale"]
    assert f.item == "gate:assembly" and "options changed" in f.message


@pytest.mark.parametrize("text, error", [
    ("contains: [hopper]\n", "list of mappings"),
    ("intended_overlaps: [{parts: [a, b]}]\n", "two parts and a reason"),
    ("contains: [{what: ball}]\n", "needs container"),
    ("tools: [hex]\n", "must be a mapping"),
])
def test_a_malformed_declarations_file_is_unusable(project, capsys, text, error):
    (project / "decl.yaml").write_text(text)
    _config(project, "gates: {declarations: decl.yaml}\n")
    assert main(["gates", "--project", str(project)]) == 2
    assert error in capsys.readouterr().err
    rows = _results(project, capsys)
    assert rows["gates configuration"]["status"] == "fail"


def test_all_builds_with_the_gates_script_unless_a_step_runs_it(project, monkeypatch):
    seen = []
    for name in ("cmd_build", "cmd_export_3mf", "cmd_report", "cmd_package"):
        monkeypatch.setattr(cli, name, lambda p, a: 0)
    monkeypatch.setattr(cli, "cmd_gates", lambda p, a: seen.append(a.build) or 0)
    _config(project, "gates: {build: cad/build.py}\n")
    assert main(["all", "--project", str(project)]) == 0
    _config(project, "steps: [{name: build, run: cad/build.py}]\n")
    assert main(["all", "--project", str(project)]) == 0
    assert seen == [True, False]


def test_the_worker_path_leaves_an_installed_package_alone(monkeypatch, tmp_path):
    import cadagent
    monkeypatch.setenv("PYTHONPATH", "/somewhere")
    assert gr._env()["PYTHONPATH"].split(":")[0] == str(Path(cadagent.__file__).resolve().parents[1])
    fake = tmp_path / "lib" / "site-packages" / "cadagent" / "__init__.py"
    monkeypatch.setattr(cadagent, "__file__", str(fake))
    assert gr._env()["PYTHONPATH"] == "/somewhere"


# ----------------------------------------------------------------------------------------------- end to end
# The real gates on the gate-bench project, through the CLI: the clean bench passes every gate, and each seeded
# defect fails the gate the plan assigns it, with a finding that names the seeded part. Needs CadQuery.

BENCH = Path(__file__).resolve().parents[1] / "fixtures" / "gate_bench"


@pytest.fixture(scope="module")
def clean_bench(tmp_path_factory):
    pytest.importorskip("cadquery")
    pytest.importorskip("trimesh")
    base = tmp_path_factory.mktemp("bench")
    shutil.copytree(BENCH, base / "gate_bench", ignore=shutil.ignore_patterns("__pycache__"))
    root = base / "gate_bench" / "project"
    cache = base / "pair-cache"              # shared by every copy: the seeds reuse the clean bench's pairs
    cfg = root / "cad-agent.yaml"
    cfg.write_text(cfg.read_text().replace("  gates:\n", f"  gates:\n    cache: {cache}\n"))
    started = time.monotonic()
    code = main(["gates", "--project", str(root), "--build", "--jobs", "3"])
    return root, code, time.monotonic() - started


def _seeded(clean, tmp_path, seed: str) -> Path:
    src = clean[0].parents[0]
    dst = tmp_path / "gate_bench"
    shutil.copytree(src, dst, ignore=shutil.ignore_patterns("__pycache__", "logs"))
    params = dst / "project" / "cad" / "parameters.json"
    params.write_text(json.dumps({"seed": seed}))
    return dst / "project"


def test_clean_bench_passes_every_gate_through_the_cli(clean_bench, capsys):
    root, code, seconds = clean_bench
    gates = root / "exports" / "gates"
    summary = {g: json.loads((gates / f"{g}.json").read_text()) for g in gr.NAMES}
    bad = {g: v["findings"] for g, v in summary.items() if v["pass"] is not True}
    assert code == 0 and not bad, bad
    for g in gr.GATES:
        assert summary[g]["findings"] == [], (g, summary[g]["findings"])
        assert (gates / f"{g}.md").is_file()
    assert (gates / "connectivity.dot").is_file()
    # the screw-in-insert exemptions name fasteners in the dossier (#56) and reach the gates as exclusions
    for g in ("containment", "motion"):
        assert any(set(e["parts"]) == {"screw_0", "insert_0"} and "thread envelope" in e["reason"]
                   for e in summary[g]["exclusions"]), (g, summary[g]["exclusions"])
    status = json.loads((root / "exports" / "dossier-status.json").read_text())
    assert {s["status"] for s in status["sections"].values()} == {"gated"}, status["sections"]
    rows = _results(root, capsys)
    assert {r["status"] for r in rows.values()} == {"pass"}, rows
    print(f"clean bench, every gate through the CLI: {seconds:.1f} s")


SEEDS = ["ball_through_wall", "bracket_floats", "bracket_hovers", "screw_too_long", "screw_too_short",
         "gusset_over_screw", "flap_hits_frame", "thin_wall", "lid_before_board"]


@pytest.mark.parametrize("seed", SEEDS)
def test_each_seed_fails_its_gate_through_the_cli(clean_bench, tmp_path, capsys, seed):
    from .test_gate_bench import gb
    spec = gb.SEEDS[seed]
    root = _seeded(clean_bench, tmp_path, seed)
    assert main(["gates", "--project", str(root), "--build", "--only", spec["gate"]]) == 1
    v = json.loads((root / "exports" / "gates" / f"{spec['gate']}.json").read_text())
    assert v["pass"] is False
    named = [f for f in v["findings"] if f["status"] == "fail" and set(f.get("parts", [])) & set(spec["parts"])]
    assert named, f"{seed}: no failing finding names {spec['parts']}: {v['findings']}"
    rows = _results(root, capsys)                  # the gate fails check; the others are stale for the new build
    assert rows[f"gate {spec['gate']}"]["status"] == "fail"
    assert any("stale" in r["message"] for n, r in rows.items() if n != f"gate {spec['gate']}"
               and r["status"] == "fail"), rows


def test_the_dossier_seed_fails_the_lint_through_the_cli(clean_bench, tmp_path, capsys):
    root = _seeded(clean_bench, tmp_path, None)
    path = root / "dossier" / "sections" / "store.yaml"
    text = path.read_text()
    start = text.index("alternatives:", text.index("id: D1"))
    end = text.index("\n", text.index("rejected:", text.index("rejected:", start) + 1))
    path.write_text(text[:start] + "alternatives: []" + text[end:])
    assert main(["gates", "--project", str(root), "--only", "dossier-lint"]) == 1
    v = json.loads((root / "exports" / "gates" / "dossier-lint.json").read_text())
    named = [f for f in v["findings"] if f["evidence"]["code"] == "decision-incomplete"]
    assert named and "hopper" in named[0]["parts"], v["findings"]
    rows = _results(root, capsys)
    assert {r["status"] for r in rows.values()} == {"pass"}    # the geometric verdicts are still current

# ------------------------------------------------------------------- components declared not drawn (#722)
# What `not_drawn()` puts in the record (tests/review/dossier/test_dossier_registry.py) is stated in every verdict, the
# summary and the lint. Kernel-free except the last test, which runs the real gates.

from cadagent.review.dossier import join, load_dossier  # noqa: E402
from cadagent.review.dossier.lint import lint_project  # noqa: E402
from cadagent.review.gates.verdict import (NOT_DRAWN_NOTE_ONLY, Check, geometry_digest,  # noqa: E402
                                           is_not_drawn_check, not_drawn_of, not_drawn_summary, note_not_drawn,
                                           stale_reason, verdict)

NOT_DRAWN = {"bevel_pinion": {"reason": "sized in analysis/gears.py; no solid yet", "near": ["hopper", "lid"],
                              "declared_at": "cad/build.py:40"},
             "motor_shaft": {"reason": "vendor STEP not imported", "near": [], "declared_at": "cad/build.py:41"}}


def geometry_with(table=None):
    geo = base_geometry()
    geo["not_drawn"] = copy.deepcopy(NOT_DRAWN if table is None else table)
    return geo


def passing(gate: str):
    return verdict(gate, [Check(f"{gate}:x", "pass", "ok")], assumptions=["a test verdict"])


def test_a_record_without_declarations_leaves_every_verdict_byte_for_byte():
    for record in (base_geometry(), {}, None, {"not_drawn": {}}, {"not_drawn": "nonsense"}):
        for gate in gr.GATES:
            data = passing(gate)
            before = json.dumps(data, indent=2)
            assert note_not_drawn(data, record) is data and json.dumps(data, indent=2) == before
            assert gr.verdict_markdown(data) == gr.verdict_markdown(json.loads(before))
        assert not_drawn_of(record) == [] and not_drawn_summary(not_drawn_of(record)) == ""


@pytest.mark.parametrize("gate", gr.GATES)
def test_every_gate_verdict_names_what_is_not_drawn(gate):
    data = note_not_drawn(passing(gate), geometry_with())
    assert [m["name"] for m in data["not_drawn"]] == ["bevel_pinion", "motor_shaft"]
    assert data["not_drawn"][0] == {"name": "bevel_pinion", "reason": NOT_DRAWN["bevel_pinion"]["reason"],
                                    "near": ["hopper", "lid"]}
    said = data["assumptions"][-1]
    assert "2 components of the design are declared not drawn" in said and "did not see them" in said
    assert "bevel_pinion (near hopper, lid), motor_shaft" in said
    assert data["pass"] is True and data["physical_fit_verified"] is False
    row = [c for c in data["checks"] if c["id"] == f"{gate}:not-drawn"]
    if gate in NOT_DRAWN_NOTE_ONLY:                 # the wall of a drawn part does not depend on an absent one
        assert not row and data["status"] == "pass" and data["counts"] == {"pass": 1, "warn": 0, "fail": 0}
        assert data["findings"] == []
    else:
        assert data["status"] == "warn" and data["counts"] == {"pass": 1, "warn": 1, "fail": 0}
        assert row == data["findings"] and row[0]["status"] == "warn" and row[0]["parts"] == ["hopper", "lid"]
        assert "not in the model: bevel_pinion (near hopper, lid), motor_shaft" in row[0]["message"]
        assert row[0]["evidence"]["not_drawn"] == data["not_drawn"]
    md = gr.verdict_markdown(data)
    assert "## Not in the model" in md and md.index("## Not in the model") < md.index("## Findings")
    assert "| `bevel_pinion` | hopper, lid | sized in analysis/gears.py; no solid yet |" in md
    assert "| `motor_shaft` | - | vendor STEP not imported |" in md
    again = json.dumps(data)
    assert json.dumps(note_not_drawn(data, geometry_with())) == again          # stated once


def test_one_component_reads_in_the_singular():
    data = note_not_drawn(passing("motion"), geometry_with({"pinion": {"reason": "later", "near": ["hopper"]}}))
    assert "1 component of the design is declared not drawn (pinion (near hopper)): this gate did not see it" in \
        data["assumptions"][-1]
    assert "does not cover this component" in data["findings"][0]["message"]
    assert not_drawn_summary(data["not_drawn"]) == ("1 component of the design is declared not drawn, so no gate "
                                                    "saw it: pinion (near hopper)")


def test_a_declaration_never_turns_a_fail_into_anything_else():
    failing = verdict("motion", [Check("motion:x", "fail", "collides")], assumptions=["a"])
    data = note_not_drawn(failing, geometry_with())
    assert (data["pass"], data["status"]) == (False, "fail") and data["counts"] == {"pass": 0, "warn": 1, "fail": 1}
    assert [f["id"] for f in data["findings"]] == ["motion:x", "motion:not-drawn"]
    empty = note_not_drawn(verdict("assembly", [], assumptions=["a"]), geometry_with())
    assert (empty["pass"], empty["status"]) == (False, "fail")            # an empty gate still proves nothing
    assert [f["id"] for f in empty["findings"]] == ["assembly:nothing-checked", "assembly:not-drawn"]


def test_a_declaration_is_part_of_the_geometry_digest_but_not_its_line():
    base, declared = base_geometry(), geometry_with()
    assert geometry_digest(base) != geometry_digest(declared)
    moved = geometry_with()
    moved["not_drawn"]["bevel_pinion"]["declared_at"] = "cad/build.py:99"
    assert geometry_digest(moved) == geometry_digest(declared)
    reworded = geometry_with()
    reworded["not_drawn"]["bevel_pinion"]["near"] = ["hopper"]
    assert geometry_digest(reworded) != geometry_digest(declared)
    bound = gr.bind_inputs(passing("motion"), base)
    assert "components declared not drawn" in stale_reason(bound, declared)     # declared after the gates ran
    reason = geometry_with()                                # the reason is part of the statement, so of the digest:
    reason["not_drawn"]["bevel_pinion"]["reason"] += " (see gears.py)"         # rewording it makes verdicts stale
    assert geometry_digest(reason) != geometry_digest(declared)
    swapped = geometry_with()                               # the order of declarations is not: names are sorted
    swapped["not_drawn"] = dict(reversed(list(swapped["not_drawn"].items())))
    assert geometry_digest(swapped) == geometry_digest(declared)


def test_nothing_is_bound_to_a_record_with_declarations_without_the_statement():
    """``bind_inputs`` applies the statement, so a project's own gate gets it; a verdict that was bound some other
    way and does not name the components is stale, never current."""
    declared = geometry_with()
    own = gr.bind_inputs(passing("my_gate"), declared)                  # a project's own gate: no note_not_drawn call
    assert own["status"] == "warn" and own["pass"] is True and len(own["not_drawn"]) == 2
    assert [f["id"] for f in own["findings"]] == ["my_gate:not-drawn"] and stale_reason(own, declared) is None
    wall = gr.bind_inputs(passing("wall"), declared)
    assert wall["status"] == "pass" and len(wall["not_drawn"]) == 2 and stale_reason(wall, declared) is None
    bare = passing("my_gate")                                           # bound by hand, as if by an older toolkit
    bare["inputs"] = copy.deepcopy(own["inputs"])
    assert "does not name the component(s) the record declares not drawn (bevel_pinion, motor_shaft)" in \
        stale_reason(bare, declared)
    partly = dict(bare, not_drawn=[{"name": "bevel_pinion", "reason": "r", "near": []}])
    assert "(motor_shaft)" in stale_reason(partly, declared)
    plain = base_geometry()
    data = passing("my_gate")
    before = json.dumps(data, indent=2)
    bound = gr.bind_inputs(data, plain)                                 # nothing declared: only `inputs` is added
    assert json.dumps({k: v for k, v in bound.items() if k != "inputs"}, indent=2) == before
    assert stale_reason(bound, plain) is None
    assert is_not_drawn_check(own["findings"][0]) and not is_not_drawn_check(passing("x")["checks"][0])
    assert is_not_drawn_check({"id": "not-drawn@cad/build.py:4", "evidence": {"code": "not-drawn"}})   # the lint's


@pytest.mark.parametrize("updated", [
    {"spring": {"reason": "revised clearance", "near": ["lid"]}},
    {},
])
def test_bound_custom_verdict_requires_fresh_result_for_changed_omissions(updated):
    first = geometry_with({"spring": {"reason": "spring pending", "near": ["hopper"]}})
    next_record = dict(first, not_drawn=updated)
    original = gr.bind_inputs(passing("custom"), first)
    before = copy.deepcopy(original)
    with pytest.raises(ValueError, match="rerun"):
        gr.bind_inputs(original, next_record)
    assert original == before
    fresh = gr.bind_inputs(passing("custom"), next_record)
    assert stale_reason(fresh, next_record) is None
    # An old writer may have stamped the new geometry digest onto obsolete caveats.
    damaged = dict(original, inputs=fresh["inputs"])
    assert stale_reason(damaged, next_record)


def test_custom_gate_cannot_publish_only_the_declaration_list():
    record = geometry_with()
    supplied = verdict("custom", [Check("shape", "pass", "measured")], assumptions=["drawn shapes"],
                       extra={"not_drawn": not_drawn_of(record)})
    original = copy.deepcopy(supplied)
    bound = gr.bind_inputs(supplied, record)
    assert bound["status"] == "warn" and bound["counts"]["warn"] == 1
    assert "bevel_pinion" in bound["assumptions"][-1]
    assert bound["checks"][-1]["id"] == bound["findings"][-1]["id"] == "custom:not-drawn"
    assert stale_reason(bound, record) is None
    # Historical records can already contain a matching digest and the list alone.
    original["inputs"] = bound["inputs"]
    incomplete = copy.deepcopy(original)
    assert stale_reason(original, record)
    assert original == incomplete
    before = copy.deepcopy(bound)
    assert gr.bind_inputs(bound, record) == before


def test_custom_checks_keep_their_evidence_when_omission_warning_ids_collide():
    record = geometry_with()
    checks = [Check("custom:not-drawn", "fail", "The required lid is missing", parts=["lid"]),
              Check("custom:1:not-drawn", "warn", "Inspect the hinge", parts=["hinge"])]
    data = verdict("custom", checks, assumptions=["required parts inspected"])
    original = copy.deepcopy(data["checks"])
    bound = gr.bind_inputs(data, record)
    for field in ("checks", "findings"):
        assert bound[field][:-1] == original
        warning = bound[field][-1]
        assert warning["id"] == "custom:2:not-drawn" and is_not_drawn_check(warning)
        assert not any(is_not_drawn_check(row) for row in bound[field][:-1])
    assert bound["status"] == "fail" and not bound["pass"]
    assert bound["counts"] == {"pass": 0, "warn": 2, "fail": 1}
    before = copy.deepcopy(bound)
    assert gr.bind_inputs(bound, record) == before and stale_reason(bound, record) is None


def test_stored_verdict_that_lost_a_failed_check_must_be_rerun():
    record = geometry_with()
    data = gr.bind_inputs(verdict("custom", [Check("required", "fail", "Missing geometry")],
                                  assumptions=["required geometry inspected"]), record)
    # Earlier writers could replace a failed check with the warning, but keep the original fail count.
    for field in ("checks", "findings"):
        data[field] = [data[field][-1]]
    before = copy.deepcopy(data)
    assert stale_reason(data, record)
    with pytest.raises(ValueError, match="rerun"):
        gr.bind_inputs(data, record)
    assert data == before


def test_legacy_omission_warning_cannot_certify_a_custom_warning_survived():
    record = geometry_with()
    bound = gr.bind_inputs(passing("custom"), record)
    legacy = json.loads(json.dumps(bound))
    for field in ("checks", "findings"):
        legacy[field][-1]["evidence"].pop("code", None)
    # The old writer left these exact rows and totals when it overwrote a warning with the same ID.
    before = copy.deepcopy(legacy)
    assert stale_reason(legacy, record)
    with pytest.raises(ValueError, match="rerun"):
        gr.bind_inputs(legacy, record)
    assert before == legacy
    assert stale_reason(bound, record) is None


def test_binding_first_declaration_adds_current_caveats_only_once():
    earlier = gr.bind_inputs(passing("custom"), base_geometry())
    updated = geometry_with()
    result = gr.bind_inputs(earlier, updated)
    assert result["not_drawn"] == not_drawn_of(updated)
    assert result["status"] == "warn" and result["counts"]["warn"] == 1
    assert stale_reason(gr.bind_inputs(result, updated), updated) is None
    assert result["counts"]["warn"] == 1


def test_check_reports_all_declared_component_names(tmp_path, capsys):
    table = {f"part_{i}": {"reason": "later", "near": []} for i in range(5)}
    data = note_not_drawn(passing("motion"), geometry_with(table))
    assert gr._summary(data) == "2 checks, 1 warning(s); 5 not drawn, not seen: part_0, part_1, part_2, part_3, part_4"
    rec = geometry_with(table)
    root = make_project(tmp_path / "project", geometry=_record(rec), gates=())
    own = gr.bind_inputs(passing("custom"), rec)
    (root / "exports/gates").mkdir(exist_ok=True)
    (root / "exports/gates/custom.json").write_text(json.dumps(own))
    row = _results(root, capsys)["gate custom"]
    assert row["status"] == "pass"
    assert all(name in row["message"] for name in table)
    assert gr._summary(passing("motion")) == "1 checks, 0 warning(s)"


# ------------------------------------------------------------------------------- run_one and cad-agent gates

def _fake_gates(monkeypatch):
    """``run_one`` with the kernel left out: the record is read as JSON and every gate passes one check."""
    from cadagent.review.dossier import registry
    monkeypatch.setattr(registry, "load_geometry",
                        lambda path, shapes=True: types.SimpleNamespace(geometry=json.loads(Path(path).read_text())))
    monkeypatch.setattr(gr, "ADAPTERS", {g: (lambda g: lambda *a: passing(g))(g) for g in gr.GATES})


def _record(geo):
    return {**geo, "out_dir": "exports"}


def test_run_one_writes_the_statement_into_every_gate_file(tmp_path, monkeypatch):
    root = make_project(tmp_path / "p", geometry=_record(geometry_with()), gates=())
    _fake_gates(monkeypatch)
    project = load_project(root)
    for gate in gr.GATES:
        gr.run_one(project, gate, no_cache=True)
        data = json.loads((root / "exports" / "gates" / f"{gate}.json").read_text())
        assert len(data["not_drawn"]) == 2 and data["pass"] is True
        assert data["status"] == ("pass" if gate in NOT_DRAWN_NOTE_ONLY else "warn"), gate
        assert stale_reason(data, json.loads((root / "exports" / "dossier-geometry.json").read_text())) is None
        assert "## Not in the model" in (root / "exports" / "gates" / f"{gate}.md").read_text()
    rows = {r["name"]: r for r in gr.gate_rows(project)}                 # cad-agent check and the report
    assert rows["gate connectivity"]["status"] == "pass"
    assert "2 not drawn, not seen: bevel_pinion (near hopper, lid), motor_shaft" in rows["gate connectivity"]["message"]


def test_a_project_s_own_gate_is_never_shown_as_a_bare_pass(tmp_path, capsys):
    """A verdict a project writes itself into exports/gates/: bound with ``bind_inputs`` it names the components in
    ``cad-agent check`` and counts on the site with the caveat; bound without the statement it is stale."""
    root = make_project(tmp_path / "p", geometry=geometry_with())
    project = load_project(root)
    record = json.loads((root / "exports" / "dossier-geometry.json").read_text())
    own = root / "exports" / "gates" / "thermal.json"
    own.write_text(json.dumps(gr.bind_inputs(passing("thermal"), record)))
    row = {r["name"]: r for r in gr.gate_rows(project)}["gate thermal"]
    assert row["status"] == "pass" and "2 not drawn, not seen: bevel_pinion (near hopper, lid), motor_shaft" in \
        row["message"]
    capsys.readouterr()
    main(["check", "--project", str(root)])
    line = next(ln for ln in capsys.readouterr().out.splitlines() if "gate thermal" in ln)
    assert "PASS" in line and "2 not drawn, not seen" in line
    assert gr.site_counts(root / "exports") == {"pass": 5, "total": 5, "stale": 0, "not_drawn": 2,
                                               "not_drawn_names": ["bevel_pinion", "motor_shaft"]}
    bare = passing("thermal")                                           # the statement left out
    bare["inputs"] = json.loads(own.read_text())["inputs"]
    own.write_text(json.dumps(bare))
    row = {r["name"]: r for r in gr.gate_rows(project)}["gate thermal"]
    assert row["status"] == "fail" and "stale: does not name the component(s)" in row["message"]
    assert gr.site_counts(root / "exports") == {"pass": 4, "total": 5, "stale": 1, "not_drawn": 2,
                                               "not_drawn_names": ["bevel_pinion", "motor_shaft"]}
    plain = make_project(tmp_path / "q")
    assert gr.site_counts(plain / "exports") == {"pass": 4, "total": 4, "stale": 0}     # the key only when declared


def test_the_site_overview_stat_says_what_no_gate_saw(tmp_path):
    from cadagent.publish.site import build_site
    root = make_project(tmp_path / "p", geometry=geometry_with())
    build_site(root, {}, "Demo", gates_exports=root / "exports")
    assert ("<b>4 / 4</b><span>integrity gates pass · 2 components not drawn, not seen by any gate: bevel_pinion, motor_shaft</span>"
            in (root / "site" / "index.html").read_text())
    plain = make_project(tmp_path / "q")
    build_site(plain, {}, "Demo", gates_exports=plain / "exports")
    assert "<b>4 / 4</b><span>integrity gates pass</span>" in (plain / "site" / "index.html").read_text()


def test_run_one_without_declarations_writes_what_it_wrote_before(tmp_path, monkeypatch):
    root = make_project(tmp_path / "p", geometry=_record(base_geometry()), gates=())
    _fake_gates(monkeypatch)
    project = load_project(root)
    record = json.loads((root / "exports" / "dossier-geometry.json").read_text())
    cfg = gr.gates_config(project)
    for gate in gr.GATES:
        gr.run_one(project, gate, no_cache=True)
        expected = gr.bind_inputs(passing(gate), record, record_file="exports/dossier-geometry.json",
                                  **gr.expected_inputs(gate, cfg, gr.load_dossier(project), {}))
        assert (root / "exports" / "gates" / f"{gate}.json").read_text() == json.dumps(expected, indent=2) + "\n"
        assert "Not in the model" not in (root / "exports" / "gates" / f"{gate}.md").read_text()


@pytest.fixture
def cli_project(tmp_path, monkeypatch):
    def make(geometry):
        root = make_project(tmp_path / "p", geometry=geometry, gates=())
        script = tmp_path / "fake_worker.py"
        script.write_text(FAKE_WORKER)
        monkeypatch.setattr(gr, "worker_command", lambda r, g, no_cache=False: [sys.executable, str(script), str(r), g])
        return root
    return make


def test_the_gates_summary_says_what_is_not_in_the_model(cli_project, capsys, monkeypatch):
    root = cli_project(geometry_with())
    assert main(["gates", "--project", str(root)]) == 0                # a declaration alone fails nothing
    out = capsys.readouterr().out
    rows = {ln.split()[1]: ln.split()[0] for ln in out.splitlines() if ln.startswith("  ") and len(ln.split()) > 1}
    ran = [g for g in gr.GATES if rows.get(g) in ("PASS", "WARN")]
    assert "wall" in ran and len(ran) > 2
    for gate in ran:                                                   # the row says WARN where the verdict does
        status = json.loads((root / "exports" / "gates" / f"{gate}.json").read_text())["status"]
        assert (rows[gate], status) == (("PASS", "pass") if gate in NOT_DRAWN_NOTE_ONLY else ("WARN", "warn")), gate
        assert "; 2 not drawn, not seen: bevel_pinion (near hopper, lid), motor_shaft" in \
            next(ln for ln in out.splitlines() if ln.split()[:2] == [rows[gate], gate])
    counts = next(ln for ln in out.splitlines() if ln.startswith("gates: "))
    assert counts.startswith(f"gates: {len(ran) + 1} pass (2 components not drawn), 0 fail, ")   # + the lint
    line = next(ln for ln in out.splitlines() if ln.startswith("not in the model:"))
    assert "2 components of the design are declared not drawn, so no gate saw them: bevel_pinion (near hopper, " \
           "lid), motor_shaft" in line and "does not cover what is not drawn" in line
    assert out.index("gates: ") < out.index("not in the model:")
    assert main(["gates", "--project", str(root), "--dry-run"]) == 0
    assert "not in the model: 2 components" in capsys.readouterr().out
    monkeypatch.setenv("FAKE_GATE_MODE", "crash")                      # a gate that died still names them
    monkeypatch.setenv("FAKE_GATE_TARGET", "connectivity")
    assert main(["gates", "--project", str(root)]) == 1
    crashed = json.loads((root / "exports" / "gates" / "connectivity.json").read_text())
    assert crashed["pass"] is False and len(crashed["not_drawn"]) == 2
    assert "2 not drawn, not seen" in capsys.readouterr().out


def test_the_gates_summary_is_unchanged_without_declarations(cli_project, capsys):
    root = cli_project(None)
    assert main(["gates", "--project", str(root)]) == 0
    out = capsys.readouterr().out
    assert "not in the model" not in out and "not drawn" not in out and "WARN" not in out
    ran = [ln.split()[1] for ln in out.splitlines() if ln.startswith("  PASS")]
    assert "wall" in ran and gr.LINT in ran
    assert next(ln for ln in out.splitlines() if ln.startswith("gates: ")).startswith(f"gates: {len(ran)} pass, 0 fail, ")
    assert main(["gates", "--project", str(root), "--dry-run"]) == 0
    assert "not in the model" not in capsys.readouterr().out


# ------------------------------------------------------------------------------------------------- the lint

def test_the_lint_lists_each_component_as_a_warning_on_its_neighbours(tmp_path):
    root = make_project(tmp_path, geometry=geometry_with())
    res = lint_project(load_project(root))
    found = [f for f in res.warnings if f.code == "not-drawn"]
    assert res.passed and len(found) == 2, [f.code for f in res.errors]
    pinion = next(f for f in found if "'bevel_pinion'" in f.message)
    assert set(pinion.parts) == {"hopper", "lid"} and pinion.where.file == "cad/build.py" and pinion.where.line == 40
    assert "No gate saw it" in pinion.message and "sized in analysis/gears.py" in pinion.message
    assert not [f for f in lint_project(load_project(make_project(tmp_path / "q"))).warnings if f.code == "not-drawn"]


def test_the_lint_takes_the_parts_from_the_declaration_not_from_the_words_of_its_reason(tmp_path):
    """A reason that quotes a part name does not put the warning on that part: only ``near`` does."""
    table = {"pinion": {"reason": "replaces the 'lid' latch; see the 'ball' note", "near": ["hopper"],
                        "declared_at": "cad/build.py:40"},
             "shaft": {"reason": "sits by the 'base'", "near": [], "declared_at": "cad/build.py:41"}}
    root = make_project(tmp_path, geometry=geometry_with(table))
    found = {f.message.split("'")[1]: f for f in lint_project(load_project(root)).warnings if f.code == "not-drawn"}
    assert found["pinion"].parts == ("hopper",) and found["pinion"].item == "hopper"
    assert found["shaft"].parts == () and found["shaft"].item == ""
    issues = join(load_dossier(root / "dossier" / "project.yaml", strict=False), geometry_with(table))
    assert {i.message.split("'")[1]: i.concerns for i in issues if i.code == "not-drawn"} == \
        {"pinion": ("hopper",), "shaft": ()}
    assert all(i.concerns is None for i in issues if i.code != "not-drawn")      # every other issue as before
    assert "concerns" not in issues[0].to_dict()


def test_the_join_refuses_a_name_that_something_else_uses(tmp_path):
    root = make_project(tmp_path)
    dossier = load_dossier(root / "dossier" / "project.yaml", strict=False)
    interface = next(iter(dossier.interfaces))
    for name, what in (("hopper", "part"), ("hopper_cavity", "cavity"), ("m3:lid-hopper", "fastener"),
                       (interface, "interface")):
        geo = geometry_with({name: {"reason": "later", "near": [], "declared_at": "cad/build.py:7"}})
        clash = [i for i in join(dossier, geo) if i.code == "duplicate-id"]
        assert len(clash) == 1 and clash[0].severity == "error" and f"also the id of a {what}" in clash[0].message
    geo = geometry_with({"I-hinge": {"reason": "later", "near": [], "declared_at": "cad/build.py:7"}})
    geo["joints"] = {"I-hinge": {"kind": "fixed", "moving": "lid", "fixed": "hopper"}}
    assert "also the id of a joint" in next(i.message for i in join(dossier, geo) if i.code == "duplicate-id")
    assert not [i for i in join(dossier, geometry_with()) if i.code == "duplicate-id"]


def test_the_join_refuses_a_neighbour_that_is_not_a_part(tmp_path):
    root = make_project(tmp_path)
    geo = geometry_with({"pinion": {"reason": "later", "near": ["ghost"], "declared_at": "cad/build.py:7"}})
    issues = join(load_dossier(root / "dossier" / "project.yaml", strict=False), geo)
    assert [(i.code, i.severity) for i in issues if "pinion" in i.message] == [("not-drawn", "warning"),
                                                                              ("unknown-part", "error")]


REAL = ("connectivity", "containment", "fasteners", "motion", "assembly")


def _real_project(root: Path, build: str) -> Path:
    root = reg_fixture.make_project(root, build=build)
    (root / "cad-agent.yaml").write_text("cad:\n  name: demo\n  dossier: dossier/project.yaml\n"
                                         "  gates:\n    build: cad/build.py\n")
    return root


def _timeless(value):
    """Without the wall-clock times a gate records in its statistics (``seconds`` and keys ending ``_s``)."""
    if isinstance(value, dict):
        return {k: _timeless(v) for k, v in value.items() if not (k.endswith("_s") or k == "seconds")}
    return [_timeless(v) for v in value] if isinstance(value, list) else value


def _without_the_statement(data):
    """A verdict with exactly what ``note_not_drawn`` adds taken out again (and the geometry digest, which the
    declaration is part of)."""
    out = copy.deepcopy(data)
    out.pop("not_drawn")
    assert "declared not drawn" in out["assumptions"].pop()
    out["inputs"]["geometry"].pop("digest")
    if out["gate"] in NOT_DRAWN_NOTE_ONLY:
        return out
    for key in ("checks", "findings"):
        assert is_not_drawn_check(out[key][-1])
        out[key].pop()
    out["counts"]["warn"] -= 1
    out["status"] = "fail" if not out["pass"] else ("warn" if out["counts"]["warn"] else "pass")
    return out


def test_the_real_gates_say_what_is_not_drawn_and_change_nothing_else(tmp_path, capsys):
    """The real gates on the same build with and without two declarations: the same exit code, the same rows but
    for WARN and the statement, and verdicts that differ by the statement alone. Without a declaration no file and
    no line mentions one."""
    pytest.importorskip("cadquery")
    pytest.importorskip("trimesh")
    plain = _real_project(tmp_path / "plain", reg_fixture.BUILD)
    declared = _real_project(tmp_path / "declared", reg_fixture.DECLARED)
    args = ["--build", "--only", *REAL, "--jobs", "1", "--no-cache"]     # one at a time, uncached: the gates'
                                                                         # cache statistics are then the same too
    code_plain = main(["gates", "--project", str(plain), *args])
    out_plain = capsys.readouterr().out
    code = main(["gates", "--project", str(declared), *args])
    out = capsys.readouterr().out
    assert code == code_plain                                           # a declaration moves no exit code
    assert "not drawn" not in out_plain and "not in the model" not in out_plain and "WARN" not in out_plain
    assert "not in the model: 2 components of the design are declared not drawn" in out

    def rows(text):
        return {ln.split()[1]: ln.split()[0] for ln in text.splitlines()
                if ln.startswith("  ") and len(ln.split()) > 1 and ln.split()[1] in REAL}
    passed = sum(1 for word in rows(out_plain).values() if word == "PASS")
    assert passed and f"gates: {passed} pass, " in out_plain
    assert f"gates: {passed} pass (2 components not drawn), " in out
    for gate in REAL:
        before = json.loads((plain / "exports" / "gates" / f"{gate}.json").read_text())
        data = json.loads((declared / "exports" / "gates" / f"{gate}.json").read_text())
        assert "not_drawn" not in before and not any(is_not_drawn_check(c) for c in before["checks"]), gate
        assert "Not in the model" not in (plain / "exports" / "gates" / f"{gate}.md").read_text()
        assert all(c["id"] != f"{gate}:run" for c in data["checks"]), (gate, data["findings"])   # the gate ran
        row = next(c for c in data["checks"] if c["id"] == f"{gate}:not-drawn")
        assert row["status"] == "warn" and row["parts"] == ["hopper", "hopper_flap"]
        assert data["status"] != "pass" and [m["name"] for m in data["not_drawn"]] == ["flap_spring", "vent_plug"]
        assert data["pass"] is before["pass"]
        assert rows(out)[gate] == ("WARN" if before["pass"] else "FAIL") and rows(out_plain)[gate] == \
            ("PASS" if before["pass"] else "FAIL")
        assert "## Not in the model" in (declared / "exports" / "gates" / f"{gate}.md").read_text()
        before["inputs"]["geometry"].pop("digest")
        if gate == "motion" and "symmetry_seconds" in before["stats"]:
            # Measuring the same solids twice can take different amounts of wall-clock time.
            for verdict in (before, data):
                elapsed = verdict["stats"]["symmetry_seconds"]
                assert isinstance(elapsed, (float, int)) and elapsed >= 0
                verdict["stats"]["symmetry_seconds"] = 0
        assert json.dumps(_timeless(_without_the_statement(data)), indent=2) == \
            json.dumps(_timeless(before), indent=2), gate


def test_a_gate_called_on_a_build_writes_the_statement_to_its_out_file(tmp_path):
    """The documented direct call, ``<gate>_from_build(result, ..., out="exports/gates/<gate>.json")``: the verdict
    returned and the file written both name what is not drawn; without a declaration neither changes."""
    pytest.importorskip("cadquery")
    pytest.importorskip("trimesh")
    from cadagent.review.dossier import build_module
    from cadagent.review.gates import Assembly
    from cadagent.review.gates.assembly import assembly_from_build
    from cadagent.review.gates.connectivity import connectivity_from_build
    from cadagent.review.gates.containment import containment_gate
    from cadagent.review.gates.fasteners import fastener_gate_from_build
    from cadagent.review.gates.motion import motion_from_build

    def run_all(root, result, dossier):
        asm = Assembly.from_build(result)
        out = {g: root / "direct" / f"{g}.json" for g in REAL}
        returned = {
            "connectivity": connectivity_from_build(result, dossier, out=out["connectivity"]),
            "motion": motion_from_build(result, dossier, out=out["motion"]),
            "assembly": assembly_from_build(result, dossier, out=out["assembly"]),
            "fasteners": fastener_gate_from_build(result, dossier, out=out["fasteners"]),
            "containment": containment_gate(asm, [{"container": "hopper", "cavity": "hopper_cavity", "what": "ball",
                                                   "count": 8}], out=out["containment"])}
        return asm, returned, {g: json.loads(path.read_text()) for g, path in out.items()}

    root = reg_fixture.make_project(tmp_path / "declared", build=reg_fixture.DECLARED)
    result = build_module(root / "cad" / "build.py", root=root)
    dossier = load_dossier(root / "dossier" / "project.yaml", strict=False)
    asm, returned, written = run_all(root, result, dossier)
    assert [m["name"] for m in asm.not_drawn] == ["flap_spring", "vent_plug"]
    assert asm.posed("hopper_flap", (0, 0, 1)).not_drawn == asm.not_drawn       # a posed copy keeps it
    for gate in REAL:
        assert written[gate] == json.loads(json.dumps(returned[gate])), gate
        assert [m["name"] for m in written[gate]["not_drawn"]] == ["flap_spring", "vent_plug"], gate
        assert written[gate]["status"] != "pass" and any(is_not_drawn_check(c) for c in written[gate]["findings"])
        assert stale_reason(gr.bind_inputs(written[gate], result.geometry), result.geometry) is None
    for gate in ("assembly", "fasteners"):                              # the tables these two write beside the file
        assert "## Not in the model" in (root / "direct" / f"{gate}.md").read_text()
    root = reg_fixture.make_project(tmp_path / "plain", build=reg_fixture.BUILD)
    result = build_module(root / "cad" / "build.py", root=root)
    asm, returned, written = run_all(root, result, load_dossier(root / "dossier" / "project.yaml", strict=False))
    assert asm.not_drawn == []
    for gate in REAL:
        assert "not_drawn" not in written[gate] and not any(is_not_drawn_check(c) for c in written[gate]["checks"])
    for gate in ("assembly", "fasteners"):
        assert "Not in the model" not in (root / "direct" / f"{gate}.md").read_text()
    hand = Assembly()                                                   # the one exception: no build, no record
    assert hand.not_drawn == []
