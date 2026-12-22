#!/usr/bin/env python3
"""The hole-clearance demo's dimensions, and the real hole check's rows its browser port is tested against.

    PYTHONPATH=software python3 tools/figures/hole_clearance.py            # write both files below
    PYTHONPATH=software python3 tools/figures/hole_clearance.py --check    # exit 1 if either is out of date

* ``software/cadagent/webkit/calculators/hole-clearance-data.js``: the plate, the rib, the three screws and the check's
  own settings (``cadagent.mechanical.holes``), which ``<cad-hole-clearance>`` draws and computes from.
* ``tests/fixtures/hole-clearance.json``: for each sampled part, its solid's volume, the volume of it inside the
  clearance hole and inside the head space (all of it: the check's probe is smaller), and the row `cad-agent holes` puts
  in the report. Each part is built in CadQuery, exported to STEP and checked the way a project's parts are.
  ``tests/webkit/webkit-hole-clearance.test.mjs`` holds the port to the same rows and volumes.

The part: a plate with one screw hole, and a rib that starts ``overlap`` mm below the plate's top face so that the two
fuse, ``offset`` mm to the side of the hole's axis. ``before`` cuts the hole and then adds the rib; ``after`` adds the
rib and cuts the hole last, with the cutter carried up through the rib so that the screw can reach its seat. Needs the
``cad`` extra.
"""
from __future__ import annotations

import csv
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "software"))

from cadagent.mechanical import holes                                # noqa: E402  (this checkout's package)
from cadagent.project import load_project                            # noqa: E402
from cadagent.publish.report import holes_feature                    # noqa: E402

DATA = ROOT / "software/cadagent/webkit/calculators/hole-clearance-data.js"
FIXTURE = ROOT / "tests/fixtures/hole-clearance.json"
TABLES = ROOT / "software/vendor/bd_warehouse/src/bd_warehouse/data"

PLATE = {"size": 24.0, "thickness": 8.0}
RIB = {"width": 3.0, "height": 6.0}
HEAD_ROOM = {"diameter": 0.4, "depth": 0.3}         # the demo's own allowance round the head, not a standard's
SCREWS = {"M3": "M3-0.5", "M4": "M4-0.7", "M5": "M5-0.8"}
# What the fixture samples of the demo's sliders. Together: the rib clear of the hole, on its edge, over the clearance
# hole and centred; and overlaps shallower and deeper than each countersink.
OFFSETS = (0.0, 2.0, 3.0, 4.5, 6.5)
OVERLAPS = (0.5, 1.5, 2.5)
# Where the check's row does not tell the whole story, which the demo has to say: a rib that leaves a countersink too
# little wall to count as a hole (the only slider position that does), and slivers the check lets pass.
NOT_TOLD = tuple({"order": "before", "seat": seat, "screw": screw, "offset": offset, "overlap": overlap}
                 for seat, screw, offset, overlaps in (("countersink", "M3", 1.75, (1.5, 1.75, 2.0, 2.25, 2.5)),
                                                       ("counterbore", "M4", 5.25, (2.5,)), ("counterbore", "M5", 6.0, (2.5,)))
                 for overlap in overlaps)


def _table(name: str) -> dict:
    with open(TABLES / f"{name}.csv", newline="") as f:
        return {row["Size"]: {k.strip(): v for k, v in row.items()} for row in csv.DictReader(f)}


def screws() -> dict:
    """Clearance hole (ISO 273 normal fit) and head space of each screw, from the vendored bd_warehouse tables."""
    clearance, socket, flat = (_table(n) for n in ("clearance_hole_sizes", "socket_head_cap_parameters",
                                                   "countersunk_head_parameters"))
    out = {}
    for key, thread in SCREWS.items():
        hole = float(clearance[key]["Normal"])
        cap, csk = float(socket[thread]["iso4762:dk"]), float(flat[thread]["iso10642:dk"])
        wide = round(csk + HEAD_ROOM["diameter"], 3)
        out[key] = {
            "hole": hole,
            "counterbore": {"head": cap, "diameter": round(cap + HEAD_ROOM["diameter"], 3),
                            "depth": round(float(socket[thread]["iso4762:k"]) + HEAD_ROOM["depth"], 3)},
            "countersink": {"head": csk, "diameter": wide, "depth": round((wide - hole) / 2, 3)},     # 90 degrees
        }
    return out


def openings(state: dict, table: dict) -> list:
    """The clearance hole and the head space as solids, up to the plate's top face."""
    import cadquery as cq

    screw, up = table[state["screw"]], cq.Vector(0, 0, 1)
    head, r = screw[state["seat"]], screw["hole"] / 2
    floor = PLATE["thickness"] - head["depth"]
    at = cq.Vector(0, 0, floor)
    return [cq.Solid.makeCylinder(r, floor, cq.Vector(0, 0, 0), up),
            cq.Solid.makeCone(r, head["diameter"] / 2, head["depth"], at, up) if state["seat"] == "countersink"
            else cq.Solid.makeCylinder(head["diameter"] / 2, head["depth"], at, up)]


def part(state: dict, table: dict):
    """The state's part as a CadQuery solid, built in the state's order."""
    import cadquery as cq

    screw, top = table[state["screw"]], PLATE["thickness"]
    head = screw[state["seat"]]
    above = top + RIB["height"] + 1
    plate = cq.Workplane("XY").box(PLATE["size"], PLATE["size"], top, centered=(True, True, False))
    rib = (cq.Workplane("XY").box(RIB["width"], PLATE["size"], RIB["height"] + state["overlap"], centered=(True, True, False))
           .translate((state["offset"], 0, top - state["overlap"])))
    up, floor = cq.Vector(0, 0, 1), top - head["depth"]
    cutter = cq.Workplane(cq.Solid.makeCylinder(screw["hole"] / 2, top + 2, cq.Vector(0, 0, -1), up))
    if state["seat"] == "countersink":
        cutter = cutter.union(cq.Solid.makeCone(screw["hole"] / 2, head["diameter"] / 2, head["depth"], cq.Vector(0, 0, floor), up))
        floor = top
    cutter = cutter.union(cq.Solid.makeCylinder(head["diameter"] / 2, above - floor, cq.Vector(0, 0, floor), up))
    built = plate.cut(cutter).union(rib) if state["order"] == "before" else plate.union(rib).cut(cutter)
    solids = built.solids().vals()
    if len(solids) != 1 or not solids[0].isValid():
        raise ValueError(f"{state}: not one valid solid")
    return solids[0]


def sampled() -> list:
    return [{"order": order, "seat": seat, "screw": screw, "offset": offset, "overlap": overlap}
            for order in ("before", "after") for seat in ("countersink", "counterbore") for screw in SCREWS
            for offset in OFFSETS for overlap in (OVERLAPS if order == "before" else OVERLAPS[1:2])] + list(NOT_TOLD)


def rows(states: list, table: dict) -> list:
    """Each state's part through STEP, `cad-agent holes` and the report, as in a project."""
    import cadquery as cq

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "exports").mkdir()
        (root / "cad-agent.yaml").write_text("cad:\n  name: demo\n  title: Demo\n")
        volumes, inside = {}, []
        for i, state in enumerate(states):
            solid = part(state, table)
            volumes[f"p{i}"] = solid.Volume()
            inside.append([round(solid.intersect(o).Volume(), 3) + 0.0 for o in openings(state, table)])
            cq.exporters.export(cq.Workplane(solid), str(root / f"exports/p{i}.step"))
        (root / "exports/geometry-checks.json").write_text(json.dumps({name: {"cad_valid": True} for name in volumes}))
        project = load_project(root)
        report = holes.check_project(project)["parts"]
        checks = {c["name"]: c for c in holes_feature(project)["checks"]}
        out = []
        for i, state in enumerate(states):
            row = report[f"p{i}"]
            if "error" in row or row["ledges"] or row["excepted"]:
                raise ValueError(f"{state}: {row}")
            shown = checks[project.part_label(f"p{i}")]
            out.append({"state": state, "volume_mm3": round(volumes[f"p{i}"], 2), "inside_mm3": inside[i], "pass": row["pass"],
                        "message": shown["message"], "details": shown.get("error", ""), "holes": row["holes"], "cones": row["cones"],
                        "findings": [{k: f[k] for k in ("label", "from_mm", "to_mm", "intrusion_mm3", "intrusion_centre_mm")}
                                     for f in row["findings"]]})
        return out


def outputs() -> dict:
    table = screws()
    check = {"tolerance": holes.TOL_MM, "minVolume": holes.MIN_VOLUME_MM3, "minArc": holes.MIN_ARC_DEG, "gapHint": holes.HINT_GAP}
    data = "".join(f"export const {name} = {json.dumps(value)};\n"
                   for name, value in (("PLATE", PLATE), ("RIB", RIB), ("SCREWS", table), ("CHECK", check)))
    cases = ",\n  ".join(json.dumps(r) for r in rows(sampled(), table))
    return {
        DATA: "// Generated by tools/figures/hole_clearance.py: do not edit by hand. Lengths in mm. Head sizes: ISO 4762 and\n"
              "// ISO 10642, clearance holes: ISO 273 normal fit, all from bd_warehouse's tables. CHECK: cadagent.mechanical.holes.\n"
              + data,
        FIXTURE: '{"generated_by": "tools/figures/hole_clearance.py", "check_version": %d, "cases": [\n  %s\n]}\n'
                 % (holes.VERSION, cases),
    }


def main(argv=None) -> int:
    check = "--check" in (sys.argv[1:] if argv is None else argv)
    stale = []
    for path, text in outputs().items():
        if check:
            if not path.is_file() or path.read_text(encoding="utf-8") != text:
                stale.append(str(path.relative_to(ROOT)))
        else:
            path.write_text(text, encoding="utf-8")
            print(path.relative_to(ROOT))
    if stale:
        print(f"out of date: {', '.join(stale)}: run PYTHONPATH=software python3 tools/figures/hole_clearance.py")
    elif check:
        print("the hole-clearance demo's data and fixture are current")
    return 1 if stale else 0


if __name__ == "__main__":
    raise SystemExit(main())
