"""The recorded run of every command (tools/figures/command_runs.py, #104) is what the command prints today.

That every command has one is the site build's rule (tools/site/compiler/site-catalog.mjs, commandRuns, tested in
tests/site/toolkit/website-catalog.test.mjs); the same rule is here too, so a missing run also fails without Node.
"""
from __future__ import annotations

import argparse
import importlib.util
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("command_runs", ROOT / "tools/figures/command_runs.py")
cr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cr)

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the recorder runs the command through a POSIX script")
FIX = "\n\nIf the change is meant, run `PYTHONPATH=software python3 tools/figures/command_runs.py` and commit the pages."


def recorded() -> list[str]:
    return [m["name"] for p in cr.pages() for m in cr.RUN.finditer(p.read_text(encoding="utf-8"))]


def test_every_command_has_one_recorded_run():
    from cadagent.cli import build_parser
    sub = next(a for a in build_parser()._actions if isinstance(a, argparse._SubParsersAction))
    names = recorded()
    assert len(names) == len(set(names)), "a command has two recorded runs"
    missing, gone = sorted(set(sub.choices) - set(names)), sorted(set(names) - set(sub.choices))
    assert not missing, (f"no recorded run of cad-agent {', '.join(missing)}: add a heading, a `<!-- run NAME: SETTING -->` "
                         "marker, the command and an empty ```text block to docs/command-runs.md (or the page that "
                         "documents it), then run tools/figures/command_runs.py")
    assert not gone, f"recorded runs of commands that are gone: {', '.join(gone)}"


@pytest.mark.parametrize("setting", sorted(cr.SETTINGS))
def test_the_command_still_prints_what_its_page_says(setting):
    for module in cr.NEEDS.get(setting, ()):
        pytest.importorskip(module)
    said = []
    diff = cr.differences(settings={setting}, say=said.append)
    assert not diff, diff + FIX
    assert all("installed here" in line for line in said), said


def test_a_changed_output_and_a_broken_block_are_found(tmp_path, monkeypatch):
    page = tmp_path / "docs" / "x.md"
    page.parent.mkdir()
    good = "# X\n\n<!-- run bambu-status: home -->\n```bash\ncad-agent bambu-status\n```\n\n```text\n```\n"
    page.write_text(good, encoding="utf-8")
    monkeypatch.setattr(cr, "pages", lambda: [page])
    real = cr.ROOT
    monkeypatch.setattr(cr, "ROOT", tmp_path)
    (tmp_path / "software").symlink_to(real / "software")
    assert "+exit code 2" in cr.differences(write=True), "an empty output is filled in"
    assert cr.differences() == "", "and then it is current"
    page.write_text(page.read_text(encoding="utf-8").replace("exit code 2", "exit code 0"), encoding="utf-8")
    assert "-exit code 0" in cr.differences()
    page.write_text(good.replace("```text\n", ""), encoding="utf-8")
    with pytest.raises(SystemExit, match="is not followed by"):
        cr.differences()


@pytest.mark.parametrize("name", ["nosuch", ""])
@pytest.mark.parametrize("check", [["--check"], []])
def test_only_refuses_a_command_with_no_recorded_run(name, check, monkeypatch):
    monkeypatch.setattr(cr, "record", lambda *a: pytest.fail("a run started"))
    with pytest.raises(SystemExit, match=f"^--only {name}: no page has a recorded run of cad-agent {name}\\.") as stop:
        cr.main([*check, "--only", name])
    assert stop.value.code not in (0, None)


def test_only_what_the_machine_puts_in_is_replaced(tmp_path):
    said = (f"  ok 11.7s -> {tmp_path}/my-box/a.log\n  WARN wall     2.5 s  1 checks\nhttp://127.0.0.1:41363/preview/\n"
            "newest main (1a2b3c4)\nmass 16.9 kg, 2.25 mm, 413 min\n0.123456789 96.00000000000001\n")
    assert cr.clean(said, tmp_path) == ("  ok #.# s -> ~/my-box/a.log\n  WARN wall #.# s  1 checks\n"
                                        "http://127.0.0.1:####/preview/\nnewest main (#######)\nmass 16.9 kg, 2.25 mm, 413 min\n"
                                        "0.123456789 96.0\n")
    assert cr.shorten("a\nb\nc\nd\n", "1+1") == "a\n… more lines, not shown …\nd\n"
    assert cr.shorten("x" * 200, None) == "x" * cr.WIDTH + " …\n"
