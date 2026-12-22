#!/usr/bin/env python3
"""Solve the insert and limiter recipes (cadagent.simulation.insert_fea) and draw docs/img/inserts/insert-fea.svg.

    PYTHONPATH=software python3 tools/figures/insert_fea_figure.py            # solve, record, draw (needs cad, fea, 13 GB; about 20 min)
    PYTHONPATH=software python3 tools/figures/insert_fea_figure.py --draw     # redraw from the committed record
    PYTHONPATH=software python3 tools/figures/insert_fea_figure.py --check    # exit 1 if the SVG is not the record's

The record, docs/img/inserts/insert-fea.json, holds every mesh's numbers, the section maps, the mesher and the commit
the run was made from; the SVG and the page's table are drawn from it and nothing is typed in. It refuses to record
from a checkout whose toolkit has uncommitted changes. tests/simulation/test_insert_fea.py solves a coarse mesh again
and holds the record to it, so a change to the recipe shows.
"""
from __future__ import annotations

import datetime
import hashlib
import json
import multiprocessing
import subprocess
import sys
import warnings
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parents[2]
for p in (ROOT / "software", Path(__file__).resolve().parent):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from cadagent.mechanical import inserts as I                          # noqa: E402
from cadagent.publish.anim import svg as S                            # noqa: E402
import insert_figures as B                                            # noqa: E402

RECORD = ROOT / "docs" / "img" / "inserts" / "insert-fea.json"
OUT = RECORD.with_suffix(".svg")
INSERT, LIMITER, PRELOAD, MAP_MM = "mcmaster-94459A140", "spirol-cl6000-m4", 1600.0, 0.2
# corner_mm: mesh_mm. The singular corner sets most of the error, so its element falls by 2.5 a step
BOSS_MESHES, CLAMP_MESHES = {0.125: 0.9, 0.05: 0.75, 0.02: 0.6}, {0.2: 0.9, 0.08: 0.75, 0.032: 0.6}
CASES = {
    "pull-rigid": dict(load="pull", interface="rigid"), "pull-uniform": dict(load="pull", interface="uniform"),
    "torque-rigid": dict(load="torque", interface="rigid"), "torque-uniform": dict(load="torque", interface="uniform"),
    "clamp-none": {}, "clamp-flush": dict(limiter_key=LIMITER),
    "clamp-short": dict(limiter_key=LIMITER, shortfall_mm=I.LIMITERS[LIMITER].tolerance_mm),
}


def meshes(name: str) -> Dict[float, float]:
    return CLAMP_MESHES if name.startswith("clamp") else BOSS_MESHES


def run_case(name: str, corner_mm: float, **more) -> Dict[str, Any]:
    from cadagent.simulation import insert_fea as F
    kw = {**CASES[name], "corner_mm": corner_mm, "mesh_mm": meshes(name)[corner_mm], **more}
    return (F.clamp_study("M4", 6.0, PRELOAD, **kw) if name.startswith("clamp") else F.boss_study(INSERT, **kw))


def _solved(name: str, corner_mm: float) -> Dict[str, Any]:
    """One mesh, without its study: what a child process hands back."""
    from cadagent.simulation import insert_fea as F
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")                           # the singular corner's notes: recorded as `peak`
        out = run_case(name, corner_mm, map_mm=MAP_MM)
    out["problems"] = F.problems(out)
    return {k: v for k, v in out.items() if k not in ("study", "limiter_study")}


def in_own_process(name: str, corner_mm: float) -> Dict[str, Any]:
    """The direct solver keeps its factors for as long as its process lives, gigabytes on the finest mesh."""
    with ProcessPoolExecutor(1, mp_context=multiprocessing.get_context("spawn")) as pool:
        return pool.submit(_solved, name, corner_mm).result()


def _plain(v, digits=5):
    """JSON-ready: numpy to lists, floats to ``digits`` significant figures, nan to null."""
    import numpy as np
    if isinstance(v, np.ndarray):
        v = v.tolist()
    if isinstance(v, dict):
        return {k: _plain(x, digits) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_plain(x, digits) for x in v]
    if isinstance(v, bool) or v is None or isinstance(v, (str, int)):
        return v
    return None if v != v else float(f"{float(v):.{digits}g}")


def _git(*args) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()


def solve() -> Dict[str, Any]:
    from cadagent.simulation import insert_fea as F
    dirty = _git("status", "--porcelain", "--", "software", "tools/figures")
    if dirty:
        raise SystemExit(f"commit the toolkit first, so the record names what made it:\n{dirty}")
    src = ("software/cadagent/simulation/insert_fea.py", "software/cadagent/simulation/fea.py",
           "software/cadagent/mechanical/inserts.py")
    source = {"commit": _git("rev-parse", "HEAD"),
              "inputs": {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest() for p in src}}
    cases = {}
    for name in CASES:
        lad = F.ladder(lambda c: in_own_process(name, c), list(meshes(name)))
        end = lad.pop("finest")
        if "map" in end:                                          # three figures are plenty for a colour band
            end["map"] = _plain(end["map"], 3)
        mesher, material = end["mesh"].pop("mesher"), end.pop("material_data")
        end.pop("limits")
        lad["mesh_mm"] = list(meshes(name).values())
        cases[name] = {"ladder": _plain(lad), "finest": _plain(end)}
        print(name, lad["tets"], {k: v["error"] for k, v in lad["values"].items()}, end["problems"], flush=True)
    return {"schema": "cadagent.insert-fea/2", "recorded": datetime.date.today().isoformat(),
            "made_by": "tools/figures/insert_fea_figure.py",
            "source": source,
            "mesher": mesher, "material_data": material, "limits": list(F.LIMITS), "cases": cases}


# ----------------------------------------------------------------------------- drawing

BANDS = (0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1.0)                       # share of the allowable; past the last: accent
_LIGHT = ("#e3edf5", "#c6dcec", "#a2c6e1", "#78abd2", "#4e8ebf", "#2d6ea4", "#194d7a")
_DARK = ("#1a2a36", "#1f3f57", "#285979", "#39769f", "#5595c3", "#82b5de", "#b8d8f2")
THEME = S.Theme(light={**B.THEME.light, "rigid": "#2b7bb9", "even": "#a8700c", **{f"b{i}": c for i, c in enumerate(_LIGHT)}},
                dark={**B.THEME.dark, "rigid": "#4a90d0", "even": "#c08326", **{f"b{i}": c for i, c in enumerate(_DARK)}})
U = S.UNITS_PER_PX
CSS = B.CSS + "".join(f".b{i}{{fill:var(--b{i})}}" for i in range(len(BANDS))) + (
    ".past{fill:var(--accent)}.grid{stroke:var(--line);stroke-width:" + str(U) + "}"
    f".l1,.l2{{fill:none;stroke-width:{2 * U};stroke-linejoin:round}}.l1{{stroke:var(--rigid)}}.l2{{stroke:var(--even)}}"
    f".mean{{stroke:var(--muted);stroke-width:{1.2 * U};stroke-dasharray:{5 * U} {4 * U}}}"
    f".outline{{fill:none;stroke:var(--edge);stroke-width:{U}}}")


def heat(grid: List[List[float]], step: float, cx: float, bottom: float, k: float, over: float) -> List[str]:
    """The half-section map mirrored about cx, one rect per run of cells in one band."""
    paths: Dict[str, List[str]] = {}
    for j, row in enumerate(grid):
        y = bottom - (j + 1) * step * k
        bands = [None if v is None else next((f"b{i}" for i, b in enumerate(BANDS) if v / over <= b), "past")
                 for v in row]
        i = 0
        while i < len(bands):
            e = i
            while e < len(bands) and bands[e] == bands[i]:
                e += 1
            if bands[i]:
                w, h = (e - i) * step * k, step * k
                for x in (cx + i * step * k, cx - e * step * k):
                    paths.setdefault(bands[i], []).append(
                        f"M{round(x * U)} {round(y * U)}h{round(w * U)}v{round((y + h) * U) - round(y * U)}h{-round(w * U)}z")
            i = e
    return [f'<path d="{"".join(d)}" class="{c}"/>' for c, d in sorted(paths.items())]


def num(v: float, digits: int = 2) -> str:
    return f"{v:.{digits}f}"


def turn_arrow(cx: float, y: float) -> List[str]:
    """An arc round the axis, for a torque seen from the side."""
    x0, x1 = cx - 20, cx + 20
    return [f'<path d="M{B.n(x0)} {B.n(y)}A{B.n(20)} {B.n(7)} 0 1 0 {B.n(x1)} {B.n(y)}" fill="none" class="arrow" '
            'style="stroke:var(--ink)"/>',
            B.poly([(x1 + 1, y - 8), (x1 - 6, y + 1), (x1 + 6, y + 2)], "tip")]


def boss_panel(rec: Dict[str, Any], x: float, top: float, k: float, title: str) -> List[str]:
    r, u = rec["cases"], []
    kind = title.split()[0].lower()
    a, b = (r[f"{'pull' if kind == 'pulled' else 'torque'}-{i}"]["finest"] for i in ("rigid", "uniform"))
    d, F = a["dims_mm"], a["case"]["amount"]
    cx, bottom = x + 130, top + d["top"] * k
    u += heat(a["map"]["bond"], a["map"]["step_mm"], cx, bottom, k, 1.0)
    ins = I.insert(a["case"]["insert"])
    for side in (-1, 1):
        u.append(B.poly(B.knurl(cx + side * ins.cad_bore_mm / 2 * k, cx + side * d["loaded"] / 2 * k, top,
                                bottom - d["tip"] * k, 0.9 * k, side), "brass"))
    u.append(B.text(x, top - 58, f"{title}, {F:.0f} N" if kind == "pulled" else f"{title}, {F:.2f} N·m", "big"))
    if kind == "pulled":
        u += [B.line(cx, top + 10, cx, top - 30, "pullarrow"), B.poly([(cx, top - 38), (cx - 6, top - 27), (cx + 6, top - 27)], "tip")]
    else:
        u += turn_arrow(cx, top - 18)
    stiff = "stiffness_kn_per_mm" if kind == "pulled" else "stiffness_nm_per_deg"
    unit, dg = ("kN/mm", 1) if kind == "pulled" else ("N·m per degree", 2)
    y = bottom + 20
    low, high = sorted(v["values"]["bond_peak"] for v in (a, b))
    u += [B.text(x, y, f"layer bond, one line in: {num(low)}–{num(high)} of allowable", "small"),
          B.text(x, y + 16, f"stiffness: {num(b['values'][stiff], dg)}–{num(a['values'][stiff], dg)} {unit}", "small")]
    return u


def shear_panel(rec: Dict[str, Any], x: float, top: float, w: float, h: float) -> List[str]:
    a, b = (rec["cases"][f"pull-{i}"]["finest"] for i in ("rigid", "uniform"))
    L, mean = a["dims_mm"]["length"], a["closed_form"]["shear_mean_mpa"]
    X = lambda z: x + 26 + (w - 26) * z / 6.0
    Y = lambda t: top + h - h * t / 6.0
    u = [B.text(x, top - 58, "Shear along the pulled insert, MPa", "big")]
    for t in (0, 2, 4, 6):
        u += [B.line(X(0), Y(t), X(6), Y(t), "grid"), B.text(X(0) - 8, Y(t) + 4, str(t), "small", "end")]
    for z in (0, 2, 4):
        u.append(B.text(X(z), top + h + 16, str(z), "small", "middle"))
    u.append(B.text(X(6), top + h + 16, "6 mm", "small", "end"))
    u.append(B.text(x, top + h + 34, "from the insert's tip to the joint face, one line in", "small"))
    u += [B.line(X(0), Y(mean), X(L), Y(mean), "mean"),
          B.text(X(L), Y(mean) - 6, f"F / (π D L) at the knurl: {num(mean, 1)}", "small", "end")]
    for rr, cls in ((a, "l1"), (b, "l2")):
        pts = [(X(z), Y(t)) for z, t in zip(rr["profile"]["from_tip_mm"], rr["profile"]["shear_mpa"]) if z >= 0]
        u.append(f'<polyline points="{" ".join(f"{B.n(p)},{B.n(q)}" for p, q in pts)}" class="{cls}"/>')
    ky = top - 38
    for j, (cls, label) in enumerate((("l1", "rigid insert"), ("l2", "load spread evenly"))):
        kx = x + j * 108
        u += [B.line(kx, ky, kx + 16, ky, cls), B.text(kx + 21, ky + 4, label, "small")]
    return u


def clamp_panel(rec: Dict[str, Any], name: str, title: str, x: float, top: float, k: float) -> List[str]:
    f = rec["cases"][name]["finest"]
    c, v = f["case"], f["values"]
    cx, bottom = x + 130, top + c["thickness_mm"] * k
    u = [B.text(x, top - 48, title, "big")]
    u += heat(f["map"]["squeeze_mpa"], f["map"]["step_mm"], cx, bottom, k, f["bearing_limit_mpa"])
    lim = I.LIMITERS[c["limiter"]] if c["limiter"] else None
    if lim:
        for side in (-1, 1):
            h = (c["thickness_mm"] - c["shortfall_mm"]) * k
            x0, x1 = sorted((cx + side * lim.bore_mm / 2 * k, cx + side * lim.body_mm / 2 * k))
            u.append(B.rect(x0, bottom - h, x1 - x0, h, "metal"))
    u.append(B.rect(cx - 2 * k, top - 9, 4 * k, c["thickness_mm"] * k + 9, "screw"))
    u.append(B.rect(cx - c["face_mm"] / 2 * k, top - 9, c["face_mm"] * k, 9, "metal"))
    u += [B.line(cx, top - 34, cx, top - 18, "pullarrow"), B.poly([(cx, top - 11), (cx - 6, top - 21), (cx + 6, top - 21)], "tip")]
    u.append(B.rect(cx - 130, bottom, 260, 7, "metal"))
    y = bottom + 26
    lines = [f"the plastic carries {v['plastic_share'] * 100:.3g} % of {c['preload_n']:.0f} N",
             f"pressure under the washer: {f['bearing_mpa']:.0f} MPa (allowed {f['bearing_limit_mpa']:.0f})"]
    return u + [B.text(x, y + 16 * j, s, "small") for j, s in enumerate(lines)]


def draw(rec: Dict[str, Any]) -> str:
    k, r = 13.0, rec["cases"]
    pull, none, flush, short = (r[n]["finest"] for n in ("pull-rigid", "clamp-none", "clamp-flush", "clamp-short"))
    tol = short["case"]["shortfall_mm"]
    title = (f"Finite-element run: an M3 insert pulled ({pull['case']['amount']:.0f} N) and turned "
             f"({r['torque-rigid']['finest']['case']['amount']:.2f} N·m) in a PLA boss, and an M4 clamp of 6 mm PLA: the "
             f"plastic carries all {none['case']['preload_n']:.0f} N with no limiter, "
             f"{flush['values']['plastic_share'] * 100:.3g} % beside a flush one, and all of it again beside one {tol:g} mm short")
    body: List[str] = []
    body += boss_panel(rec, 24, 84, k, "Pulled")
    body += boss_panel(rec, 326, 84, k, "Turned")
    body += shear_panel(rec, 636, 84, 240, 140)
    y2 = 366
    body += clamp_panel(rec, "clamp-none", "No limiter", 24, y2, k)
    body += clamp_panel(rec, "clamp-flush", "Limiter flush", 326, y2, k)
    body += clamp_panel(rec, "clamp-short", f"Limiter {tol:g} mm short", 628, y2, k)
    ly = 526
    body.append(B.text(24, ly, "stress over its allowable"))
    x = 190.0
    for i in range(len(BANDS) + 1):
        body.append(B.rect(x + i * 46, ly - 11, 46, 12, f"b{i}" if i < len(BANDS) else "past"))
        body.append(B.text(x + i * 46 + (46 if i < len(BANDS) else 23), ly + 15,
                           f"{BANDS[i]:g}" if i < len(BANDS) else "", "small", "middle"))
    body.append(B.text(x + 8 * 46 + 10, ly, "past the allowable", "small"))
    body.append(B.text(24, ly + 38, "Bosses: rigid insert, the layer bond against its allowable. Clamps: the squeeze across the "
                       "layers against half the compressive strength.", "small"))
    m = rec["mesher"]
    body.append(B.text(24, ly + 54, "The insert's end and the washer's edge are singular corners: the stress there is not a result. "
                       "The knurl is an interface; creep is not modelled.", "small"))
    body.append(B.text(24, ly + 70, f"cadagent.simulation.insert_fea at {rec['source']['commit'][:8]}, gmsh {m['gmsh']}, "
                       f"{rec['recorded']}. A simulation, not a test: it does not prove strength.", "small"))
    css = CSS + (f".tip{{fill:var(--ink)}}.pullarrow{{stroke:var(--ink);stroke-width:{2.4 * U};stroke-linecap:round}}")
    return S.document(900, 612, title, "Drawn by tools/figures/insert_fea_figure.py from the recorded run "
                      "docs/img/inserts/insert-fea.json. Half sections, mirrored, to scale.", css, body, theme=THEME)


def main(argv=None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if set(args) - {"--draw", "--check"}:
        print(__doc__)
        return 2
    if not args:
        RECORD.write_text(json.dumps(solve(), separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    text = draw(json.loads(RECORD.read_text(encoding="utf-8")))
    if "--check" in args:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
            print(f"{OUT.relative_to(ROOT)} is not what its record draws: run {Path(__file__).name} --draw")
            return 1
        return 0
    OUT.write_text(text, encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)} ({len(text) // 1024} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
