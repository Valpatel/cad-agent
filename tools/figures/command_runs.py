#!/usr/bin/env python3
"""Record what each `cad-agent` command really prints, on the docs pages that show it (#104).

    PYTHONPATH=software python3 tools/figures/command_runs.py                 # run every command again, rewrite the pages
    PYTHONPATH=software python3 tools/figures/command_runs.py --check         # run them, change nothing, exit 1 on a difference
    PYTHONPATH=software python3 tools/figures/command_runs.py --only holes    # one command (and what runs before it)

A recorded run is a marker, the exact command and its output. The page holds the command; this script fills in the
output, so nobody types it:

    <!-- run holes: box -->
    ```bash
    cad-agent holes
    ```

    ```text
    (written by this script)
    ```

`box` is the setting the command runs in (SETTINGS below: a fresh copy of an example already in this repository). The
runs of one setting share its folder, in page order. Options after the setting: `show=4+6` keeps the first 4 and the
last 6 lines, `stop=1` stops a command that would run for ever after its first line.

Commands run without a shell, a display, a slicer, a proxy or the caller's home folder, and only `cad-agent` and
`git` are on PATH, so two machines record the same thing. What still differs is replaced: temporary folders become `~`,
times `#.# s`, ports and git commits `#`, and numbers with ten or more decimals are rounded to six. A line over WIDTH characters is cut. A run that ends with another exit code than 0 says so.

The site build (tools/site/compiler/site-catalog.mjs) refuses a command with no recorded run;
tests/cli/test_command_runs.py runs `--check`.
"""
from __future__ import annotations

import argparse
import difflib
import importlib.util
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PICTURE = "docs/img/plates/starter-box-plates.svg"       # what export-3mf draws in the box setting, kept as it is
WIDTH = 150
RUN = re.compile(r"<!-- run (?P<name>[a-z0-9-]+): (?P<setting>\w+)(?P<options>(?: \w+=\S+)*) -->\n"
                 r"```bash\n(?P<command>[^\n]+)\n```\n\n```text\n(?P<output>.*?)```\n", re.S)
MARKER = re.compile(r"^<!-- run ", re.M)


def git(cwd: Path, *args: str) -> None:
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args], cwd=cwd, check=True,
                   capture_output=True, env={"PATH": os.environ["PATH"], "GIT_CONFIG_GLOBAL": os.devnull})


# ------------------------------------------------------------------ settings: (work folder, page text) -> project folder
def home(work: Path, page: str) -> Path:
    """No project."""
    return work


def box(work: Path, page: str) -> Path:
    """The starter project, as `cad-agent init my-box` copies it."""
    skip = shutil.ignore_patterns("exports", "__pycache__")
    return Path(shutil.copytree(ROOT / "docs/examples/starter-box", work / "my-box", ignore=skip, dirs_exist_ok=True))


def bench(work: Path, page: str) -> Path:
    """The gate bench, with the build and gate results committed beside it (no CAD kernel needed)."""
    fixture = ROOT / "tests/fixtures/gate_bench"
    root = Path(shutil.copytree(fixture / "project", work / "gate-bench"))
    shutil.copytree(fixture / "site_snapshot", root / "exports")
    return root


def two_wheel(work: Path, page: str) -> Path:
    """The two-wheel robot whose parts and prices are made up."""
    return Path(shutil.copytree(ROOT / "docs/examples/explore-two-wheel", work / "two-wheel",
                                ignore=shutil.ignore_patterns("exports", "__pycache__")))


def page(work: Path, page: str) -> Path:
    """The files a page shows: each ```yaml block that opens with `# name.yaml`."""
    for name, body in re.findall(r"```yaml\n# ([\w-]+\.yaml)\b[^\n]*\n(.*?)```", page, re.S):
        (work / name).write_text(body, encoding="utf-8")
    return work


def board(work: Path, page: str) -> Path:
    """A project with docs/pcb.md's evidence manifest and nothing it names: KiCad has not run."""
    manifest = re.search(r'```json\n(\{"reports".*?)```', (ROOT / "docs/pcb.md").read_text(encoding="utf-8"), re.S)
    root = work / "board"
    (root / "hardware").mkdir(parents=True)
    (root / "hardware/evidence-manifest.json").write_text(manifest.group(1), encoding="utf-8")
    (root / "cad-agent.yaml").write_text("cad: {name: board}\n", encoding="utf-8")
    return root


def shaft(work: Path, page: str) -> Path:
    """The motion figures' analytic shaft, and a capture from their renderer with its pivot 48 mm off."""
    sys.path.insert(0, str(ROOT / "tools/figures"))
    import motion_figures as mf
    from cadagent.mechanical.motion_trace import required_poses
    contract = mf.MT_CONTRACT
    samples = [{"id": str(i), "angles_deg": p, "components": mf.mt_render(p, mf.MT_OFFSET)}
               for i, p in enumerate(required_poses(contract))]
    (work / "shaft.json").write_text(json.dumps(contract), encoding="utf-8")
    (work / "capture.json").write_text(json.dumps({
        "schema_version": 1, "length_unit": "mm", "frame": contract["frame"],
        "capture_source": "independent analytic test renderer", "samples": samples}), encoding="utf-8")
    return work


def checkout(work: Path, page: str) -> Path:
    """An installed checkout of this toolkit (without its web kit) on main, whose `origin` is a folder, not GitHub."""
    origin, clone = work / "origin", work / "cad-agent"
    skip = shutil.ignore_patterns("__pycache__", "webkit", "exports")
    shutil.copytree(ROOT / "software/cadagent", origin / "software/cadagent", ignore=skip)
    shutil.copytree(ROOT / ".agents", origin / ".agents", ignore=skip)
    for name in ("pyproject.toml", "CHANGELOG.md"):
        shutil.copy(ROOT / name, origin / name)
    git(origin, "init", "-q", "-b", "main")
    git(origin, "add", "-A")
    git(origin, "commit", "-q", "-m", "release")
    git(work, "clone", "-q", str(origin), str(clone))
    return work


SETTINGS = {f.__name__: f for f in (home, box, bench, two_wheel, page, board, shaft, checkout)}
NEEDS = {"box": ("cadquery", "trimesh", "markdown")}          # Python packages a setting's commands need
ABSENT = {"mcmaster": "playwright"}                           # with it, the command would really download


def pages() -> list[Path]:
    return [p for p in sorted((ROOT / "docs").rglob("*.md")) if MARKER.search(p.read_text(encoding="utf-8"))]


def why_not(name: str, setting: str) -> str | None:
    """Why this machine cannot repeat a recorded run, or None."""
    missing = [m for m in NEEDS.get(setting, ()) if importlib.util.find_spec(m) is None]
    if missing:
        return f"needs {', '.join(missing)}"
    if name in ABSENT and importlib.util.find_spec(ABSENT[name]):
        return f"recorded without {ABSENT[name]}, which is installed here"
    return None


def clean(text: str, work: Path) -> str:
    """What the machine puts in the output, replaced (see the module docstring)."""
    for path, name in ((work.resolve(), "~"), (work, "~"), (Path(sys.executable), "python"), (ROOT, "~/cad-agent")):
        text = text.replace(str(path), name)
    text = re.sub(r" +\d+\.\d ?s\b", " #.# s", text)
    text = re.sub(r"(127\.0\.0\.1:)\d+", r"\1####", text)
    text = re.sub(r"\([0-9a-f]{7}\)", "(#######)", text)
    # 96.00000000000001 with one numpy release is 96.0 with the next
    return re.sub(r"\b\d+\.\d{10,}(e-?\d+)?\b", lambda m: repr(round(float(m[0]), 6)), text)


def shorten(text: str, show: str | None) -> str:
    lines = [line.rstrip() if len(line) <= WIDTH else line[:WIDTH].rstrip() + " …" for line in text.rstrip().splitlines()]
    if show:
        head, tail = map(int, show.split("+"))
        if len(lines) > head + tail:
            lines = lines[:head] + ["… more lines, not shown …"] + (lines[-tail:] if tail else [])
    return "\n".join(lines) + "\n"


def execute(command: str, cwd: Path, work: Path, stop: bool) -> tuple[str, int]:
    words = shlex.split(command)
    if words[:1] != ["cad-agent"]:
        raise SystemExit(f"{command}: a recorded run is one cad-agent command")
    tools = work / ".bin"
    tools.mkdir(exist_ok=True)
    if not (tools / "git").exists():
        (tools / "git").symlink_to(shutil.which("git"))
        (tools / "cad-agent").write_text(f'#!/bin/sh\nexec "{sys.executable}" -m cadagent.cli "$@"\n')
        (tools / "cad-agent").chmod(0o755)
    source = work / "cad-agent/software"                      # `update` updates the checkout it runs from
    env = {"PATH": str(tools), "HOME": str(work), "LANG": "C.UTF-8", "PYTHONUTF8": "1", "PYTHONUNBUFFERED": "1",
           "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CEILING_DIRECTORIES": str(work.parent),
           "PYTHONPATH": str(source if source.is_dir() else ROOT / "software")}
    run = subprocess.Popen([str(tools / "cad-agent"), *words[1:]], cwd=cwd, env=env, text=True,
                           encoding="utf-8", stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if stop:
        out = run.stdout.readline()
        run.terminate()
        run.communicate()
        return out, 0
    return run.communicate(timeout=600)[0], run.returncode


def record(path: Path, only: str | None = None, settings: set[str] | None = None, say=print) -> tuple[str, str, str | None]:
    """(the page as committed, the page with its runs made again, the plates picture if export-3mf drew it)."""
    text = path.read_text(encoding="utf-8")
    runs = list(RUN.finditer(text))
    if len(runs) != len(MARKER.findall(text)):
        raise SystemExit(f"{path.relative_to(ROOT)}: a `<!-- run ... -->` marker is not followed by one ```bash line, a "
                         "blank line and a ```text block")
    wanted = [r for r in runs if (settings is None or r["setting"] in settings)]
    if only:                                                  # and what the same setting runs before it
        last = max((i for i, r in enumerate(wanted) if r["name"] == only), default=-1)
        wanted = [r for r in wanted[:last + 1] if r["setting"] == wanted[last]["setting"]]
    new, picture = {}, None
    with tempfile.TemporaryDirectory(prefix="command-runs-") as tmp:
        folders: dict[str, tuple[Path, Path]] = {}
        for r in wanted:
            name, setting = r["name"], r["setting"]
            if setting not in SETTINGS:
                raise SystemExit(f"{path.relative_to(ROOT)}: run {name}: no setting {setting!r} ({', '.join(SETTINGS)})")
            reason = why_not(name, setting)
            if reason:
                say(f"not repeated here: {name} ({reason})")
                continue
            if setting not in folders:
                work = Path(tmp) / setting
                work.mkdir()
                folders[setting] = work, SETTINGS[setting](work, text)
            work, cwd = folders[setting]
            options = dict(o.split("=", 1) for o in r["options"].split())
            out, code = execute(r["command"], cwd, work, "stop" in options)
            out = shorten(clean(out, work), options.get("show")) + (f"exit code {code}\n" if code else "")
            new[r.start("output")] = (r.end("output"), out)
            if name == "export-3mf":
                picture = (cwd / "exports/my-box-plates.svg").read_text(encoding="utf-8")
    made, at = "", 0
    for start in sorted(new):
        end, out = new[start]
        made, at = made + text[at:start] + out, end
    return text, made + text[at:], picture


def differences(settings: set[str] | None = None, only: str | None = None, write: bool = False, say=print) -> str:
    """The difference between the committed runs and the same commands run now ('' when there is none)."""
    recorded = {m["name"] for p in pages() for m in RUN.finditer(p.read_text(encoding="utf-8"))}
    if only is not None and only not in recorded:
        raise SystemExit(f"--only {only}: no page has a recorded run of cad-agent {only}. Recorded: {', '.join(sorted(recorded))}")
    out = ""
    for path in pages():
        old, new, picture = record(path, only, settings, say)
        files = [(path, old, new)]
        if picture is not None:
            target = ROOT / PICTURE
            files.append((target, target.read_text(encoding="utf-8") if target.is_file() else "", picture))
        for target, was, now in files:
            if was == now:
                continue
            name = str(target.relative_to(ROOT))
            out += "".join(difflib.unified_diff(was.splitlines(True), now.splitlines(True), name, name + " (run now)", n=1))
            if write:
                target.write_text(now, encoding="utf-8")
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--check", action="store_true", help="change nothing; exit 1 when a recorded output differs")
    ap.add_argument("--only", metavar="COMMAND", help="only this command, and what its setting runs before it")
    args = ap.parse_args(argv)
    diff = differences(only=args.only, write=not args.check)
    print(diff or "recorded runs are current")
    return 1 if diff and args.check else 0


if __name__ == "__main__":
    sys.exit(main())
