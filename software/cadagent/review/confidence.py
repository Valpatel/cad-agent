"""Confidence on every tool and rule (#143): a level, its estimate, and the sources and tests behind it.

    python -m cadagent.review.confidence             # exit 1 on a problem (what the tests run)
    python -m cadagent.review.confidence --write     # settle the derived fields of the rules, then check

Where it is stored:

* a **rule**: ``confidence:`` on each rule, formula and shop table of ``docs/research/process-profiles.yaml``;
* a **tool**: ``confidence:`` on each ``cad-agent`` command under ``tools:`` in ``docs/catalog.yaml``.

Both have the same four fields: ``level`` (high, medium, low or unknown), ``estimate`` (the level's, from
:data:`cadagent.review.references.LEVELS`), ``sources`` (registry ids) and ``tests`` (``tests/<file>.py::<test>``, the
tests that reproduce a source's numbers or a worked example). ``unknown`` means nobody has assessed it, not that it is
wrong; the field may say unknown but may not be missing.

**A rule's level is derived**, with the ladder of :func:`cadagent.review.references.confidence`, so it cannot drift from
the registry; and since every rule is about a physical part, ``high`` also needs a source in the ``measured`` class. A
person adds only the evidence that belongs to that rule: its tests, and after its own source any record that states the
same number (each of them, for a range). The level is for the numbers, not for the advice printed with them. That record
counts only when the registry lists it under the claim the rule encodes: a claim of the rule's source that names the rule
in ``claims[].rules``, has the record in ``corroborated_by`` and is not ``conflicting``. So a rule can rate below its
source: a source's best claim does not vouch for every number on its page.

**A tool's level is judged**, and ``basis`` says why in a sentence. The evidence sets a ceiling (:func:`tool_ceiling`);
a person may rate below it, never above.

Limits: the check sees that a source is read and that a test exists and is not marked skipped or expected to fail, on
itself or for its whole file, by a mark that ends in ``.skip`` or ``.xfail``. It does not see a mark kept under another
name (``later = pytest.mark.skip``, then ``@later``), a ``pytest.skip()`` in the body or a conditional skip: a test behind
``importorskip`` or ``skipif`` counts, and runs only where its dependency is installed. It cannot see that
``claims[].rules`` names the right claim, that a corroborating record states the rule's exact number, that a test really
reproduces the source (or would fail if the stored number moved), that two sources agree on a tool's method, or what a
``measured`` record says: ``basis`` and the review answer for that. A ``conflicting`` claim takes no second source, but a
test may still reproduce it, so its rule can be medium. The estimate is the level's round number, not a measured success
rate, and it does not say that a part will fit or hold.
"""
from __future__ import annotations

import argparse
import ast
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence

from cadagent.review import references as R

CORE = ("level", "estimate", "sources", "tests")
TOOL_EXTRA = ("basis", "assessed", "measured")
SECTIONS = ("rules", "formulas", "shop_tables")
CATALOG = "docs/catalog.yaml"
PROFILES = "docs/research/process-profiles.yaml"
UNKNOWN = {"level": "unknown", "estimate": None, "sources": [], "tests": []}
ORDER = ("unknown", "low", "medium", "high")
TEST_ID = re.compile(r"(tests/[\w/]+\.py)::(\w+)")
FIX = "run python -m cadagent.review.confidence --write"


# ----------------------------------------------------------------------------- tests

def _never_passes(mark: ast.expr) -> bool:
    """Whether a pytest mark is an unconditional skip or an expected failure."""
    return ast.unparse(mark.func if isinstance(mark, ast.Call) else mark).endswith((".skip", ".xfail"))


@lru_cache(maxsize=256)
def _tests_in(path: Path) -> Dict[str, bool]:
    """Every top-level test function of a file, and whether it always skips or is expected to fail."""
    out = {}
    body = ast.parse(path.read_text(encoding="utf-8")).body
    whole = any(_never_passes(m) for node in body if isinstance(node, ast.Assign)
                and any(isinstance(t, ast.Name) and t.id == "pytestmark" for t in node.targets)
                for m in (node.value.elts if isinstance(node.value, (ast.List, ast.Tuple)) else [node.value]))
    for node in body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test_"):
            out[node.name] = whole or any(_never_passes(d) for d in node.decorator_list)
    return out


def test_problems(ids: Any, root: Path) -> List[str]:
    """Why each test id is no evidence: not an id, no such file or function, or a test that never has to pass."""
    if not isinstance(ids, list):
        return ["tests must be a list of tests/<file>.py::<test> ids"]
    out = []
    for i in ids:
        m = TEST_ID.fullmatch(i) if isinstance(i, str) else None
        if not m:
            out.append(f"test {i!r} is not a tests/<file>.py::<test> id")
        elif not (root / m[1]).is_file():
            out.append(f"test {i}: no file {m[1]}")
        elif m[2] not in _tests_in((root / m[1]).resolve()):
            out.append(f"test {i}: {m[1]} has no test function {m[2]}")
        elif _tests_in((root / m[1]).resolve())[m[2]]:
            out.append(f"test {i} is skipped or expected to fail, so it shows nothing")
    if not out and len(set(ids)) != len(ids):
        out.append("a test is listed twice")
    return out


test_problems.__test__ = False             # a check, not a pytest test, wherever it is imported


def _shape(conf: Any, extra: Sequence[str] = ()) -> List[str]:
    """Problems of the fields themselves: all four present, no others, a known level and that level's estimate."""
    if conf is None:
        return ["no confidence field: every tool and rule has one (level unknown when nobody has assessed it)"]
    if not isinstance(conf, dict):
        return [f"confidence must be a mapping of {', '.join(CORE)}"]
    out = [f"confidence has no {k}" for k in CORE if k not in conf]
    stray = sorted(set(map(str, conf)) - set(CORE) - set(extra))
    if stray:
        out.append(f"confidence has unknown fields {stray}")
    if out:
        return out
    level = conf["level"]
    if not isinstance(level, str) or level not in R.LEVELS:
        return [f"confidence level {level!r} is not one of {', '.join(R.LEVELS)}"]
    if conf["estimate"] != R.LEVELS[level]:
        out.append(f"confidence estimate {conf['estimate']!r} is not {R.LEVELS[level]!r}, the estimate of {level}")
    if not isinstance(conf["sources"], list) or not all(isinstance(s, str) for s in conf["sources"]):
        out.append("confidence sources must be a list of registry ids")
    elif len(set(conf["sources"])) != len(conf["sources"]):
        out.append("a source is listed twice")
    return out


# ----------------------------------------------------------------------------- rules

def _evidence(source: Any, reg: R.Registry) -> Optional[R.Reference]:
    """The record behind a rule, or None when nobody has assessed it (no evidence block, or a dataset)."""
    if not isinstance(source, str) or source not in reg:
        return None
    ref = reg.resolve(source)
    return ref if R.confidence(ref, reg)["level"] != "unknown" else None


def rule_confidence(item: Mapping[str, Any], reg: R.Registry) -> Dict[str, Any]:
    """The block a rule must carry: its stored tests and the sources that agree on its own claim, and the level they
    give with the registry's evidence for its source."""
    ref, stored = _evidence(item.get("source"), reg), item.get("confidence")
    if ref is None:
        return {k: list(v) if isinstance(v, list) else v for k, v in UNKNOWN.items()}
    kept = stored if isinstance(stored, dict) else {}
    tests = [t for t in kept.get("tests") or [] if isinstance(t, str)]
    names = [s for s in kept.get("sources") or [] if isinstance(s, str) and s in reg]
    named = {reg.resolve(s).id for s in names}
    others = [o for o in R.corroborators(ref, reg, str(item.get("id"))) if o.id in named]
    level = R.grade(ref, others, reproduced=bool(tests) and ref.evidence_class in R.REPRODUCED)
    if level == "high" and ref.evidence_class != "measured":              # a rule is about a physical part
        level = "medium"
    return {"level": level, "estimate": R.LEVELS[level], "sources": [ref.id] + [o.id for o in others], "tests": tests}


def rule_problems(item: Mapping[str, Any], reg: R.Registry, root: Path = R.ROOT) -> List[str]:
    """Problems of one rule's, formula's or shop table's confidence."""
    conf = item.get("confidence")
    out = _shape(conf)
    if out:
        return out
    out = test_problems(conf["tests"], root)
    want = rule_confidence(item, reg)
    if want["level"] == "unknown" and conf["tests"]:
        out.append(f"lists tests, but its source {item.get('source')} has no evidence block in the registry: assess "
                   "the source first")
    extra = [s for s in conf["sources"] if s not in want["sources"]]
    if extra:
        rid, source = str(item.get("id")), item.get("source")
        claims = R.claims_of(reg.resolve(source), rid) if isinstance(source, str) and source in reg else []
        why = (f"{source} has no claim that names {rid} in its rules" if not claims else
               "the claim it encodes is conflicting, which is no support" if any(
                   c.get("status") == "conflicting" for c in claims) else
               "the claim it encodes does not name them in corroborated_by")
        out.append(f"sources {extra}: the registry does not list them as independent, read corroborators of this rule's "
                   f"own claim ({why})")
    if not out and conf != want:
        out.append(f"confidence {conf} is not the derived {want}: {FIX}")
    return out


def rules(root: Path = R.ROOT) -> List[Dict[str, Any]]:
    """Every rule, formula and shop table of the process profiles."""
    data = R._yaml((Path(root) / PROFILES).read_text(encoding="utf-8")) or {}
    return [i for s in SECTIONS for i in data.get(s) or []]


def _flow(conf: Mapping[str, Any]) -> List[str]:
    head = f"    confidence: {{level: {conf['level']}, estimate: {'null' if conf['estimate'] is None else conf['estimate']}, " \
           f"sources: [{', '.join(conf['sources'])}]"
    tests = f"tests: [{', '.join(conf['tests'])}]}}"
    one = f"{head}, {tests}"
    return [one] if len(one) <= 120 else [head + ",", " " * 17 + tests]


def write_rules(text: str, reg: R.Registry) -> str:
    """``process-profiles.yaml`` with every rule's confidence settled, under its ``source`` line. Every other line,
    comments included, stays as it is."""
    data = R._yaml(text) or {}
    want = {i["id"]: _flow(rule_confidence(i, reg))
            for s in SECTIONS for i in data.get(s) or []}
    out: List[str] = []
    section, item, open_ = None, None, 0
    for line in text.split("\n"):
        if open_ > 0:                                             # the rest of an old block that ran over a line
            open_ += line.count("{") - line.count("}")
            continue
        if re.match(r"[a-z_]+:", line):
            section, item = line.split(":")[0], None
        m = re.match(r"  - id: (\S+)\s*$", line)
        if m:
            item = m[1] if section in SECTIONS else None
        if item and line.startswith("    confidence:"):
            open_ = line.count("{") - line.count("}")
            continue
        out.append(line)
        if item and line.startswith("    source:"):
            out += want.pop(item)
    if want:
        raise ValueError(f"no `source:` line found for {sorted(want)}")
    return "\n".join(out)


# ----------------------------------------------------------------------------- tools

def commands() -> List[str]:
    """Every ``cad-agent`` command: the tools of the catalogue."""
    from cadagent.cli import build_parser
    return sorted(next(a for a in build_parser()._actions if isinstance(a, argparse._SubParsersAction)).choices)


def tool_ceiling(conf: Mapping[str, Any], reg: R.Registry) -> str:
    """The highest level a tool's evidence allows (#143):

    * ``high``: two or more independent primary sources, each verified at source or better, tests that reproduce
      their examples, and a ``measured`` result;
    * ``medium``: one primary source whose examples tests reproduce, or two or more independent read sources;
    * ``low``: anything else with a source or a test;
    * ``unknown``: neither."""
    refs = [reg.resolve(s) for s in conf["sources"] if s in reg]
    if not refs and not conf["tests"]:
        return "unknown"
    checked = {R.publisher(r) for r in refs if R.is_primary(r) and r.evidence_class in R.LADDER[2:]}
    if conf["tests"] and len(checked) >= 2 and conf.get("measured"):
        return "high"
    if conf["tests"] and any(R.is_primary(r) and r.evidence_class in R.REPRODUCED for r in refs):
        return "medium"
    return "medium" if len({R.publisher(r) for r in refs}) >= 2 else "low"


def tool_problems(name: str, entry: Any, reg: R.Registry, root: Path = R.ROOT) -> List[str]:
    """Problems of one command's confidence in ``docs/catalog.yaml``."""
    conf = entry.get("confidence") if isinstance(entry, dict) else None
    out = _shape(conf, TOOL_EXTRA)
    if out:
        return out
    out = test_problems(conf["tests"], root)
    for s in conf["sources"]:
        if s not in reg:
            out.append(f"source {s!r} is not in the reference registry")
        elif reg.resolve(s).kind != "source":
            out.append(f"source {s!r} is a {reg.resolve(s).kind} record, not a read source")
    if out:
        return out
    if conf["level"] == "unknown":
        given = [k for k in ("sources", "tests", *TOOL_EXTRA) if conf.get(k)]
        return [f"unknown means not assessed, yet it gives {given}: rate it, or drop them"] if given else []
    if not isinstance(conf.get("basis"), str) or not conf["basis"].strip():
        out.append("an assessed tool needs a basis: why this level, in a sentence")
    if R._date(conf.get("assessed")) is None:
        out.append("an assessed tool needs assessed: the ISO date")
    if conf.get("measured") is not None and not (isinstance(conf["measured"], str) and (
            conf["measured"].startswith("https://") or (root / conf["measured"].split("#")[0]).is_file())):
        out.append("measured must name the record of the physical result: a file here or an https link")
    top = tool_ceiling(conf, reg)
    if ORDER.index(conf["level"]) > ORDER.index(top):
        out.append(f"level {conf['level']} is above {top}, the most its sources and tests allow")
    return out


# ----------------------------------------------------------------------------- everything

def problems(root: Path = R.ROOT, names: Optional[Iterable[str]] = None) -> List[str]:
    """Every tool and rule whose confidence is missing, malformed or not what its evidence supports."""
    root = Path(root)
    reg = R.load(root / "docs" / "research" / "references.yaml")
    out = [f"{PROFILES}: {i.get('id')}: {p}" for i in rules(root) for p in rule_problems(i, reg, root)]
    tools = (R._yaml((root / CATALOG).read_text(encoding="utf-8")) or {}).get("tools") or {}
    have = sorted(commands() if names is None else names)
    out += [f"{CATALOG}: tools.{n}: {p}" for n in have for p in tool_problems(n, tools.get(n), reg, root)]
    return out + [f"{CATALOG}: tools.{n}: no such cad-agent command" for n in sorted(set(tools) - set(have))]


def main(argv: Optional[Sequence[str]] = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m cadagent.review.confidence", description=__doc__.split("\n")[0])
    ap.add_argument("--write", action="store_true", help=f"settle the derived fields in {PROFILES} first")
    args = ap.parse_args(argv)
    if args.write:
        path = R.ROOT / PROFILES
        text = path.read_text(encoding="utf-8")
        new = write_rules(text, R.load())
        if new != text:
            path.write_text(new, encoding="utf-8")
            print(f"wrote {PROFILES}")
    found = problems()
    print("\n".join(found) if found else "every tool and rule has a confidence that its evidence supports")
    return 1 if found else 0


if __name__ == "__main__":
    raise SystemExit(main())
