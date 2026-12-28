"""The CAD pitfall catalogue (#97): which recurring mistakes an automatic check catches, and which only a person can.

    from cadagent.review import pitfalls
    cat = pitfalls.load()
    cat.coverage(cat.pitfalls["thin-walls"])       # "check", "part" or "review"
    python -m cadagent.review.pitfalls             # write the tables of docs/practice/common-issues.md
    python -m cadagent.review.pitfalls --check     # exit 1 when the page differs, or a check, test or lesson is missing

``docs/research/pitfalls.yaml`` holds the rows; its header describes each field. ``cad-agent pitfalls`` prints
``report()``, and ``cadagent.review.packet`` puts ``packet_coverage()`` in each section's manifest.

**What the coverage says.** ``check``: the named checks catch the pitfall, within their own stated limits. ``part``: they
catch some of it, and ``review`` says what is left. ``review``: nothing automatic catches it. It describes what the
toolkit can check, not what ran on a project: a gate runs only on what the project declares, and a check with
``runs: call`` only when a project script calls it. A person decided each row; the tests here prove that the checks,
tests and lessons it names exist, not that the judgement is right.
"""
from __future__ import annotations

import argparse
import ast
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

ROOT = Path(__file__).resolve().parents[3]
SOURCE = "docs/research/pitfalls.yaml"
PAGE = "docs/practice/common-issues.md"
DATA = ROOT / SOURCE

RUNS = {"all": "every `cad-agent all`", "gates": "`cad-agent gates`, on what the project declares",
        "command": "only its own command", "call": "only a project script that calls it"}
OUTCOMES = ("fail", "flag")
SEVERITIES = ("high", "medium", "low")
COVERAGE = ("check", "part", "review")
REVIEW = "review"
_ID = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
_TEST = re.compile(r"(tests/[\w./-]+\.py)::(test_\w+)(?:\[([\w-]+)\])?")


class PitfallError(ValueError):
    """The catalogue is missing or malformed."""


@dataclass(frozen=True)
class Check:
    id: str
    name: str
    runs: str
    outcome: str
    api: str
    needs: str
    tests: Tuple[str, ...]
    command: Optional[str] = None
    gate: Optional[str] = None


@dataclass(frozen=True)
class Pitfall:
    id: str
    title: str
    symptom: str
    category: str
    process: str
    severity: str
    checks: Tuple[str, ...]                    # empty: review only
    lessons: Tuple[Tuple[str, str], ...]       # (title, file from the repo root)
    caught: str = ""
    review: str = ""
    detail: str = ""


@dataclass(frozen=True)
class Catalogue:
    categories: Mapping[str, str]
    checks: Mapping[str, Check]
    pitfalls: Mapping[str, Pitfall]
    path: Path = field(compare=False, default=DATA)

    @staticmethod
    def coverage(p: Pitfall) -> str:
        return REVIEW if not p.checks else "part" if p.review else "check"

    def counts(self) -> Dict[str, int]:
        found = [self.coverage(p) for p in self.pitfalls.values()]
        return {"pitfalls": len(found), **{c: found.count(c) for c in COVERAGE}}

    def untested(self) -> List[Check]:
        """The checks with no test that plants the defect."""
        return [c for c in self.checks.values() if not c.tests]


# --------------------------------------------------------------------------------------------- reading

def data_path() -> Path:
    """The catalogue in the checkout, else the copy an installed wheel carries."""
    if DATA.is_file():
        return DATA
    from cadagent.project import installed_data_file

    installed = installed_data_file("research/pitfalls.yaml")
    if installed is None:
        raise PitfallError(f"no pitfall catalogue at {DATA}: reinstall cad-agent")
    return installed


def _entry(kind: str, raw: Any, seen: Mapping[str, Any], text: Sequence[str], lists: Sequence[str],
           optional: Sequence[str]) -> Dict[str, Any]:
    """One raw mapping with its fields checked: text on one line, no unknown or missing key, an unused id."""
    if not isinstance(raw, Mapping):
        raise PitfallError(f"each {kind} is a mapping, not {raw!r}")
    name = f"{kind} {raw.get('id')!r}"
    unknown, missing = set(raw) - {*text, *lists, *optional}, {*text, *lists} - set(raw)
    if unknown or missing:
        raise PitfallError(f"{name}: " + "; ".join(f"{w} {', '.join(sorted(map(str, s)))}" for w, s in
                                                   (("unknown field", unknown), ("missing field", missing)) if s))
    for key in (*text, *optional):
        value = raw.get(key)
        if key in raw and (not isinstance(value, str) or not value.strip() or "\n" in value or "|" in value):
            raise PitfallError(f"{name}: {key} must be text on one line with no '|', not {value!r}")
    if not _ID.fullmatch(raw["id"]):
        raise PitfallError(f"{name}: an id is kebab-case")
    if raw["id"] in seen:
        raise PitfallError(f"{name}: the id is used twice")
    return dict(raw)


def _one_of(name: str, key: str, value: Any, allowed: Sequence[str]) -> None:
    if value not in allowed:
        raise PitfallError(f"{name}: {key} {value!r} is not one of {', '.join(allowed)}")


def parse(data: Any, path: Path = DATA) -> Catalogue:
    """The catalogue from its raw YAML mapping, or a ``PitfallError`` naming the entry at fault."""
    if not isinstance(data, Mapping) or data.get("version") != 1:
        raise PitfallError(f"{path}: not a version 1 pitfall catalogue")
    categories = data.get("categories")
    if not isinstance(categories, Mapping) or not all(isinstance(data.get(k), list) for k in ("checks", "pitfalls")):
        raise PitfallError(f"{path}: needs categories (a mapping), checks and pitfalls (lists)")
    checks: Dict[str, Check] = {}
    for raw in data["checks"]:
        c = _entry("check", raw, checks, ("id", "name", "runs", "outcome", "api", "needs"), ("tests",),
                   ("command", "gate"))
        name = f"check {c['id']!r}"
        _one_of(name, "runs", c["runs"], tuple(RUNS))
        _one_of(name, "outcome", c["outcome"], OUTCOMES)
        if not isinstance(c["tests"], list) or not all(isinstance(t, str) and _TEST.fullmatch(t) for t in c["tests"]):
            raise PitfallError(f"{name}: tests are tests/<file>.py::test_name, optionally with [case]")
        if (c["runs"] == "call") == ("command" in c):
            raise PitfallError(f"{name}: a check that a command runs names the command, and one a script calls does not")
        if (c["runs"] == "gates") != ("gate" in c):
            raise PitfallError(f"{name}: runs: gates and gate: go together")
        checks[c["id"]] = Check(**{**c, "tests": tuple(c["tests"])})
    pitfalls: Dict[str, Pitfall] = {}
    for raw in data["pitfalls"]:
        p = _entry("pitfall", raw, pitfalls, ("id", "title", "symptom", "category", "process", "severity"),
                   ("check", "lessons"), ("caught", "review", "detail"))
        name = f"pitfall {p['id']!r}"
        _one_of(name, "category", p["category"], tuple(categories))
        _one_of(name, "severity", p["severity"], SEVERITIES)
        named = p.pop("check")
        if named == REVIEW:
            named = []
            if "caught" in p or "review" not in p:
                raise PitfallError(f"{name}: check: review needs review: (what to look at) and no caught:")
        elif not isinstance(named, list) or not named or "caught" not in p:
            raise PitfallError(f"{name}: check is a list of check ids with caught: (what they catch), or review")
        for check in named:
            _one_of(name, "check", check, tuple(checks))
        if not isinstance(p["lessons"], list) or not all(isinstance(x, Mapping) and set(x) == {"title", "file"}
                                                         for x in p["lessons"]):
            raise PitfallError(f"{name}: lessons are {{title, file}} mappings")
        p["lessons"] = tuple((x["title"], x["file"]) for x in p["lessons"])
        pitfalls[p["id"]] = Pitfall(checks=tuple(named), **p)
    return Catalogue(dict(categories), checks, pitfalls, path)


def load(path: Optional[Path] = None) -> Catalogue:
    import yaml

    file = Path(path) if path is not None else data_path()
    try:
        return parse(yaml.safe_load(file.read_text(encoding="utf-8")), file)
    except (OSError, yaml.YAMLError) as exc:
        raise PitfallError(f"{file}: {exc}") from None


# --------------------------------------------------------------------------------------------- the page

def anchor(title: str) -> str:
    """The page's id for a row: ``issue-`` and the slug tools/site/compiler/site-discovery.mjs makes of its title."""
    words = "".join(c for c in title.lower() if c.isalnum() or c in " -")
    return "issue-" + re.sub(r"\s+", "-", words)[:100]


def _caught_by(p: Pitfall) -> str:
    cells = [f"**Check:** {p.caught.rstrip('.')}"] if p.checks else []
    if p.review:
        cells.append(f"**Review:** {p.review if not p.checks else p.review.rstrip('.')}")
    return ". ".join(cells)


def _lessons(p: Pitfall) -> str:
    base = PurePosixPath(PAGE).parent
    links = []
    for title, file in p.lessons:
        target = PurePosixPath(file)
        shared = 0
        while shared < min(len(base.parts), len(target.parts) - 1) and base.parts[shared] == target.parts[shared]:
            shared += 1
        links.append(f"[{title}]({'/'.join(['..'] * (len(base.parts) - shared) + list(target.parts[shared:]))})")
    return ", ".join(links) or "—"


def table(cat: Catalogue, category: str) -> str:
    rows = ["| Issue | How it shows up | Caught by | Lesson |", "|---|---|---|---|"]
    for p in cat.pitfalls.values():
        if p.category == category:
            title = f"**{p.title}**: {p.detail}" if p.detail else p.title
            rows.append(f"| {title} | {p.symptom} | {_caught_by(p)} | {_lessons(p)} |")
    return "\n".join(rows)


def _markers(category: str) -> Tuple[str, str]:
    return f"<!-- pitfalls:{category} from {SOURCE}; edit there -->", f"<!-- /pitfalls:{category} -->"


def render(cat: Catalogue, page: str) -> str:
    """``page`` with each category's table rewritten between its markers. The prose and figures stay as they are."""
    marked = re.findall(r"<!-- pitfalls:([\w-]+) ", page)
    if marked != list(cat.categories):
        raise PitfallError(f"{PAGE}: has the tables {marked}, and the catalogue's categories are {list(cat.categories)}")
    for category in cat.categories:
        start, end = _markers(category)
        if page.count(start) != 1 or page.count(end) != 1 or page.index(end) < page.index(start):
            raise PitfallError(f"{PAGE}: the {category} table needs one {start} and one {end} after it")
        head, tail = page[:page.index(start)], page[page.index(end):]
        page = f"{head}{start}\n\n{table(cat, category)}\n\n{tail}"
    return page


# --------------------------------------------------------------------------------------------- does it all exist

def _seeds(root: Path) -> Dict[str, str]:
    """The gate bench's seeded defects and the gate that must catch each, read without importing CadQuery."""
    tree = ast.parse((root / "tests/fixtures/gate_bench/build.py").read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.AnnAssign) and getattr(node.target, "id", "") == "SEEDS":
            return {name: seed["gate"] for name, seed in ast.literal_eval(node.value).items()}
    raise PitfallError("the gate bench has no SEEDS table")


def _test_problem(check: Check, test: str, root: Path, seeds: Mapping[str, str]) -> Optional[str]:
    file, name, case = _TEST.fullmatch(test).groups()
    path = root / file
    if not path.is_file():
        return f"no file {file}"
    text = path.read_text(encoding="utf-8")
    if name not in {n.name for n in ast.parse(text).body if isinstance(n, ast.FunctionDef)}:
        return f"no test {name} in {file}"
    if check.api.split(".")[-2] not in text:
        return f"{file} never mentions {check.api.rsplit('.', 1)[0]}"
    if case is not None and seeds.get(case) != check.gate:
        return f"[{case}] is not a gate bench seed for the {check.gate} gate"
    return None


def missing(cat: Catalogue, root: Path = ROOT) -> List[str]:
    """Every check function, command, test and lesson the catalogue names that does not exist in the checkout, and
    every check no pitfall uses."""
    import importlib

    from cadagent.cli import SUBCOMMANDS

    out: List[str] = []
    seeds = _seeds(root)
    used = {c for p in cat.pitfalls.values() for c in p.checks}
    for c in cat.checks.values():
        module, _, function = c.api.rpartition(".")
        try:
            found = callable(getattr(importlib.import_module(module), function, None))
        except ImportError as exc:
            out.append(f"check {c.id}: {module} does not import: {exc}")
        else:
            if not found:
                out.append(f"check {c.id}: no function {c.api}")
        if c.command and c.command not in SUBCOMMANDS:
            out.append(f"check {c.id}: no command cad-agent {c.command}")
        out += [f"check {c.id}: {why}" for why in (_test_problem(c, t, root, seeds) for t in c.tests) if why]
        if c.id not in used:
            out.append(f"check {c.id}: no pitfall names it")
    for p in cat.pitfalls.values():
        out += [f"pitfall {p.id}: no lesson file {file}" for _, file in p.lessons if not (root / file).is_file()]
    return out


# --------------------------------------------------------------------------------------------- reports

def plain(text: str) -> str:
    """Markdown text for a terminal: a link becomes its label, and code and bold lose their marks."""
    return re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text).replace("**", "").replace("`", "")


def report(cat: Catalogue) -> Dict[str, Any]:
    """The coverage as JSON-ready data, in catalogue order."""
    return {
        "schema": "cad-agent.pitfalls/1",
        "counts": {**cat.counts(), "checks": len(cat.checks), "untested_checks": len(cat.untested())},
        "pitfalls": [{"id": p.id, "title": p.title, "category": p.category, "process": p.process,
                      "severity": p.severity, "coverage": cat.coverage(p), "checks": list(p.checks),
                      "symptom": plain(p.symptom), "caught": plain(p.caught), "review": plain(p.review),
                      "lessons": [file for _, file in p.lessons], "anchor": anchor(p.title)}
                     for p in cat.pitfalls.values()],
        "checks": [{"id": c.id, "name": c.name, "runs": c.runs, "command": c.command, "outcome": c.outcome,
                    "api": c.api, "needs": c.needs, "tests": list(c.tests)} for c in cat.checks.values()],
        "untested_checks": [c.id for c in cat.untested()],
        "limits": list(LIMITS),
    }


LIMITS = ("This is what the toolkit can check, not what ran on a project: see the project's own report.",
          "A check covers a pitfall only within its own limits, and only for what it was given.",
          "Checks measure the CAD model. They do not prove that parts fit or hold.")


def text(cat: Catalogue) -> str:
    """The coverage for a terminal."""
    n = cat.counts()
    out = [f"{n['pitfalls']} pitfalls: {n['check']} caught by a check, {n['part']} in part, {n['review']} by review only"]
    heads = {"check": "Caught by a check", "part": "Caught in part: look at the rest yourself",
             REVIEW: "Review only: nothing automatic catches these"}
    for kind in COVERAGE:
        out += ["", heads[kind]]
        for p in cat.pitfalls.values():
            if cat.coverage(p) != kind:
                continue
            out.append(f"  {p.id} ({p.severity}): {p.title}")
            if p.checks:
                out.append(f"      check: {', '.join(p.checks)}")
            if p.review:
                out.append(f"      look at: {plain(p.review)}")
    out += ["", "Checks, by what runs them"]
    for runs, what in RUNS.items():
        out.append(f"  {plain(what)}")
        for c in cat.checks.values():
            if c.runs == runs:
                flag = "; lists findings, never fails" if c.outcome == "flag" else ""
                out.append(f"    {c.id}: {c.command and 'cad-agent ' + c.command or c.api}{flag}")
    out += ["", "Checks with no seeded-defect test: " + (", ".join(c.id for c in cat.untested()) or "none"), ""]
    return "\n".join(out + list(LIMITS))


def packet_coverage(cat: Catalogue, gates: Mapping[str, Mapping[str, Any]]) -> Dict[str, Any]:
    """What a review packet's gate measurements cover, for its manifest. ``gates`` is ``measurements.gates``.

    A pitfall is ``measured`` when one of its gates has a verdict that is current and holds a check of this section's
    parts (the warning that a component is not drawn reaches every section, and is no check of it). Every other one is
    ``not_measured``, with the reason. A packet holds gate verdicts only, so a pitfall that another check covers is not
    measured here: its reason names that check.

    Limits: one check of one part is enough for ``measured``, so another part of the section may have none; and the
    status under ``gates`` is the whole verdict's, not the section's. ``section_checks`` has both."""
    from cadagent.review.gates.verdict import NOT_DRAWN_CHECK

    measured, rest = [], []
    for p in cat.pitfalls.values():
        used, why = {}, []
        for c in (cat.checks[i] for i in p.checks):
            row = gates.get(c.gate) if c.gate else None
            if c.gate is None:
                why.append(f"{c.id} is not in a packet: "
                           + (f"see cad-agent {c.command}" if c.command else f"a project script calls {c.api}"))
            elif row is None:
                why.append(f"no {c.gate} verdict")
            elif row.get("stale"):
                why.append(f"the {c.gate} verdict is stale")
            elif not any(str(r.get("id")).split(":")[-1] != NOT_DRAWN_CHECK for r in row.get("section_checks") or ()):
                why.append(f"the {c.gate} verdict checks no part of this section")
            else:
                used[c.gate] = row.get("status")
        entry: Dict[str, Any] = {"id": p.id, "title": p.title, "severity": p.severity}
        if used:
            entry["gates"] = used
        if why or not p.checks:
            entry["why"] = "; ".join(why) or "review only: no automatic check"
        if p.review:
            entry["review"] = plain(p.review)
        (measured if used else rest).append(entry)
    return {"measured": measured, "not_measured": rest}


def main(argv: Optional[Sequence[str]] = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m cadagent.review.pitfalls",
                                 description=f"Write the tables of {PAGE} from {SOURCE}.")
    ap.add_argument("--check", action="store_true",
                    help="write nothing; exit 1 when the page differs or a check, test or lesson is missing")
    args = ap.parse_args(argv)
    page = ROOT / PAGE
    try:
        cat = load(DATA)
        problems = missing(cat)
        old = page.read_text(encoding="utf-8")
        new = render(cat, old)
    except (PitfallError, OSError) as exc:
        print(exc, file=sys.stderr)
        return 2
    if args.check and new != old:
        problems.append(f"{PAGE} is out of date: run python -m cadagent.review.pitfalls")
    elif new != old:
        page.write_text(new, encoding="utf-8")
    for problem in problems:
        print(problem)
    n = cat.counts()
    print(f"{PAGE}: {n['pitfalls']} pitfalls, {len(cat.checks)} checks, {len(problems)} problems")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
