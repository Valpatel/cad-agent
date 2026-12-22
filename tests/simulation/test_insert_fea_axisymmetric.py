"""The committed insert run against a second solver: the same parts in two dimensions, r and z, solved here from scratch.

Nothing but the dimensions and the loads comes from cadagent. The parts and their loads are round, so the pull and the
clamp need two displacements (u_r, u_z) and the turn one (u_theta), and a half section can afford elements of a micrometre
at the sharp corners, where the solid mesh cannot go. The run's stated errors are held to the difference.
"""
import dataclasses
import functools
import json
import math
from pathlib import Path

import numpy as np
import pytest

from tests.simulation.test_insert_fea import ROWS, page_text, table_row

for name in ("cadquery", "gmsh", "skfem"):
    pytest.importorskip(name)
from cadagent.mechanical import inserts as I  # noqa: E402
from cadagent.simulation import insert_fea as F  # noqa: E402

RECORD = json.loads((Path(__file__).resolve().parents[2] / "docs" / "img" / "inserts" / "insert-fea.json").read_text("utf-8"))
E, NU, BOND, LINE = 2060.0, 0.35, 25.0, 0.42       # PLA: MPa, and its allowable across the layers; one printed line, mm


def half_section(points, arcs, corners, h, fine):
    """A triangle mesh of the outline ``points``; ``arcs`` maps an edge's index to its centre. Elements are ``fine`` at the
    ``corners``, 0.3 of the distance from them further out, and at most ``h``."""
    import gmsh
    from skfem import MeshTri
    gmsh.initialize()
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        g, n = gmsh.model.geo, len(points)
        p = [g.addPoint(*q, 0) for q in points]
        edges = [g.addCircleArc(p[i], g.addPoint(*arcs[i], 0), p[(i + 1) % n]) if i in arcs else
                 g.addLine(p[i], p[(i + 1) % n]) for i in range(n)]
        g.addPlaneSurface([g.addCurveLoop(edges)])
        g.synchronize()
        gmsh.option.setNumber("Mesh.MeshSizeMin", fine)
        near = [tuple(c) for c in corners]
        gmsh.model.mesh.setSizeCallback(
            lambda dim, tag, x, y, z, lc: min(h, max(fine, 0.3 * min(math.hypot(x - a, y - b) for a, b in near))))
        gmsh.model.mesh.generate(2)
        tags, xyz, _ = gmsh.model.mesh.getNodes()
        kinds, _, nodes = gmsh.model.mesh.getElements(2)
        gmsh.model.mesh.removeSizeCallback()
    finally:
        gmsh.finalize()
    tri = np.searchsorted(np.sort(tags), nodes[list(kinds).index(2)]).reshape(-1, 3)
    xy = np.asarray(xyz).reshape(-1, 3)[np.argsort(tags), :2]
    used, tri = np.unique(tri, return_inverse=True)
    return MeshTri(xy[used].T, tri.reshape(-1, 3).T)


class Round:
    """A round part held on z = 0; ``wall(r, z)`` picks the edge that moves or is loaded. ``turn`` solves for u_theta."""

    def __init__(self, mesh, wall, turn, e=E, nu=NU):
        from skfem import Basis, BilinearForm, ElementTriP2, ElementVector
        self.mesh, self.turn, self.mu, self.lam = mesh, turn, e / (2 * (1 + nu)), e * nu / ((1 + nu) * (1 - 2 * nu))
        self.b = Basis(mesh, ElementTriP2() if turn else ElementVector(ElementTriP2()), intorder=5)
        self.edge = mesh.facets_satisfying(lambda x: wall(x[0], x[1]), boundaries_only=True)

        def work(u, v, w):
            r, a, b = w.x[0], self._strain(u, w.x[0]), self._strain(v, w.x[0])
            if turn:
                return 2 * math.pi * r * self.mu * (a[0] * b[0] + a[1] * b[1])
            tr, tv = a[0] + a[1] + a[2], b[0] + b[1] + b[2]
            return 2 * math.pi * r * (self.lam * tr * tv + 2 * self.mu * (a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
                                      + self.mu * a[3] * b[3])
        self.K = BilinearForm(work).assemble(self.b)

    def _strain(self, u, r):
        """(rr, theta, zz, rz) or, turned, the shears (r theta, theta z)."""
        if self.turn:
            return u.grad[0] - u.value / r, u.grad[1]
        return u.grad[0][0], u.value[0] / r, u.grad[1][1], u.grad[0][1] + u.grad[1][0]

    def _solve(self, f, held, value):
        from skfem import condense, solve
        self.u = solve(*condense(self.K, f, x=value, D=held))
        self.f = self.K @ self.u
        return self

    def moved(self):
        """The wall moved as one body by 1 mm along z (or 1 rad); ``load`` is what that takes, N (or N mm)."""
        base = self.b.get_dofs(self.mesh.facets_satisfying(lambda x: np.abs(x[1]) < 1e-9, boundaries_only=True)).all()
        w = self.b.get_dofs(self.edge)
        up, value = (w.all() if self.turn else w.all("u^2")), np.zeros(self.b.N)
        value[up] = self.b.doflocs[0, up] if self.turn else 1.0
        self._solve(np.zeros(self.b.N), np.unique(np.r_[base, w.all()]), value)
        self.part, self.at = self.f[up] * (self.b.doflocs[0, up] if self.turn else 1.0), self.b.doflocs[1, up]
        self.load = float(self.part.sum())
        return self

    def spread(self):
        """1 N (or 1 N mm) spread evenly over the wall; ``travel`` is the wall's mean movement."""
        from skfem import FacetBasis, Functional, LinearForm
        fb = FacetBasis(self.mesh, self.b.elem, facets=self.edge, intorder=5)
        whole = Functional(lambda w: 2 * math.pi * w.x[0] ** (2 if self.turn else 1)).assemble(fb)
        f = LinearForm(lambda v, w: 2 * math.pi * w.x[0] * (v if self.turn else v[1])).assemble(fb) / whole
        base = self.b.get_dofs(self.mesh.facets_satisfying(lambda x: np.abs(x[1]) < 1e-9, boundaries_only=True)).all()
        self._solve(f, base, np.zeros(self.b.N))
        self.travel, self.load = float(f @ self.u), 1.0
        return self

    def stress(self, r, z):
        """(zz, shear on the cylinder, bond) at points: MPa for the load the part carries now."""
        cells = self.mesh.element_finder()(r, z)
        local = self.mesh.mapping().invF(np.stack([r, z])[:, :, None], tind=cells)
        got = [self.b.elem.gbasis(self.mesh.mapping(), local, i, tind=cells)[0] for i in range(self.b.Nbfun)]
        dofs = self.b.element_dofs[:, cells]
        s = sum(self.u[dofs[i]][:, None] * np.stack(self._strain(g, r[:, None])) for i, g in enumerate(got))[..., 0]
        if self.turn:
            return 0 * r, self.mu * s[0], math.sqrt(3) * self.mu * np.abs(s[1]) / BOND
        zz, rz = self.lam * (s[0] + s[1] + s[2]) + 2 * self.mu * s[2], self.mu * s[3]
        return zz, rz, np.sqrt(np.maximum(zz, 0) ** 2 + 3 * rz ** 2) / BOND


def boss_section(d, h, fine):
    ri, rh, ro, rb, f = d["loaded"] / 2, d["hole"] / 2, d["outside"] / 2, d["base_outside"] / 2, d["fillet"]
    b, tip, top = d["base"], d["tip"], d["top"]
    step = [(ri, tip)] if ri == rh else [(ri, tip), (rh, tip)]               # none where the hole's own wall is loaded
    return half_section([(0, 0), (rb, 0), (rb, b), (ro + f, b), (ro, b + f), (ro, top), (ri, top), *step,
                         (rh, d["pocket"]), (0, d["pocket"])], {3: (ro + f, b + f)},
                        [(ri, tip), (ri, top), (rh, d["pocket"])], h, fine)


@pytest.fixture(scope="module")
def second():
    """{case: {value: this solver's}} for every number of the run that a mesh can move."""
    out = {}
    cases = {n: c["finest"] for n, c in RECORD["cases"].items()}
    d = cases["pull-rigid"]["dims_mm"]
    mesh, R = boss_section(d, 0.15, 0.001), d["loaded"] / 2
    for name in ("pull-rigid", "pull-uniform", "torque-rigid", "torque-uniform"):
        turn, rec = name.startswith("torque"), cases[name]
        s = Round(mesh, lambda r, z: (np.abs(r - R) < 1e-6) & (z > d["tip"] - 1e-6), turn)
        s = s.moved() if name.endswith("rigid") else s.spread()
        k = rec["case"]["amount"] * (1000 if turn else 1) / s.load
        z = np.array(rec["profile"]["from_tip_mm"])
        _, shear, bond = s.stress(np.full(len(z), R + LINE), z + d["tip"])
        stiff = (s.load if name.endswith("rigid") else 1 / s.travel) / 1000
        out[name] = {"stiffness_nm_per_deg" if turn else "stiffness_kn_per_mm": stiff * (math.pi / 180 if turn else 1),
                     "shear_peak_mpa": np.abs(shear).max() * k, "bond_peak": bond.max() * k,
                     "load_centre": float(np.sum(s.part * (s.at - d["tip"])) / s.load / d["length"]) if name.endswith("rigid")
                     else 0.5}

    def ring(points, corners, face, t, e, nu, inner):
        """Pressed between flat faces: kN/mm, and the mean squeeze at half height per newton."""
        s = Round(half_section(points, {}, corners, 0.15, 0.001), lambda r, z: (np.abs(z - t) < 1e-6) & (r < face + 1e-6),
                  False, e, nu).moved()
        edges = np.linspace(inner, face, 201)
        r = (edges[1:] + edges[:-1]) / 2
        return s.load / 1000, float(np.sum(s.stress(r, np.full(200, t / 2))[0] * r) / np.sum(r)) / s.load
    from cadagent.mechanical.inserts import LIMITERS, POISSON_METAL
    for name in ("clamp-none", "clamp-flush", "clamp-short"):
        c = cases[name]["case"]
        t, hole, face, ro, F = c["thickness_mm"], c["hole_mm"] / 2, c["face_mm"] / 2, c["outside_mm"] / 2, c["preload_n"]
        kp, squeeze = ring([(hole, 0), (ro, 0), (ro, t), (face, t), (hole, t)], [(face, t), (hole, t), (hole, 0)], face, t,
                           E, NU, hole)
        got, share = {"plate_stiffness_kn_per_mm": kp}, 1.0
        if c["limiter"]:
            lim, gap = LIMITERS[c["limiter"]], c["shortfall_mm"]
            a, b, tl = lim.bore_mm / 2, lim.body_mm / 2, t - gap
            kl = ring([(a, 0), (b, 0), (b, tl), (a, tl)], [(a, 0), (b, 0), (a, tl), (b, tl)], b, tl, lim.modulus_pa / 1e6,
                      POISSON_METAL[lim.material], a)[0]
            got["limiter_stiffness_kn_per_mm"] = kl
            if kp * 1000 * gap < F:                               # two springs under one head, once it has come down the gap
                share = kp * (F / 1000 + kl * gap) / (kp + kl) / (F / 1000)
        out[name] = {**got, "plastic_share": share, "travel_um": share * F / kp, "mid_plane_mpa": squeeze * share * F}
    return out


def test_this_solver_turns_a_sleeve_exactly():
    ri, ro, L = 3.0, 6.0, 8.0
    mesh = half_section([(ri, 0), (ro, 0), (ro, L), (ri, L)], {}, [(ri, 0)], 0.3, 0.05)
    s = Round(mesh, lambda r, z: np.abs(r - ri) < 1e-6, True)
    base = s.b.get_dofs(mesh.facets_satisfying(lambda x: np.abs(x[0] - ro) < 1e-9, boundaries_only=True)).all()
    w = s.b.get_dofs(s.edge).all()
    value = np.zeros(s.b.N)
    value[w] = ri                                                 # one radian at the bore, the outside held
    s._solve(np.zeros(s.b.N), np.r_[base, w], value)
    exact = 4 * math.pi * s.mu * L * ri ** 2 * ro ** 2 / (ro ** 2 - ri ** 2)
    assert float(s.f[w].sum() * ri) == pytest.approx(exact, rel=1e-4)


def test_the_run_is_within_its_stated_error_of_this_solver(second):
    """The page says 2.5 %. Where the ladder gives an error it has to cover the difference, but for one percent: the
    ladder refines the corner, and the rest of the solid mesh leaves a little of its own."""
    for name, values in second.items():
        rows = RECORD["cases"][name]["ladder"]["values"]
        assert set(rows) == set(values), name
        for key, v in values.items():
            off, stated = abs(rows[key]["at"][-1] / v - 1), rows[key]["error"]
            assert off <= 0.025, (name, key, off)
            assert stated is None or off <= stated + 0.01, (name, key, off, stated)


@functools.lru_cache(maxsize=4)
def unread_section(key, crests, boss, h, fine):
    """The boss with the knurl's crests at ``crests`` mm, or None: not read. Its dimensions and its mesh."""
    d = F.boss_solid(dataclasses.replace(I.insert(key), outer_mm=crests), boss)[1]
    return d, boss_section(d, h, fine)


def per_load(key, crests, boss, turn, rigid, h=0.15, fine=0.002):
    """The bond's and the shear's peaks one line in per unit of load, and the stiffness, with the knurl's crests at
    ``crests`` mm, or None: not read."""
    d, mesh = unread_section(key, crests, boss, h, fine)
    R, n = d["loaded"] / 2, 96
    s = Round(mesh, lambda r, z: (np.abs(r - R) < 1e-6) & (z > d["tip"] - 1e-6), turn)
    s = s.moved() if rigid else s.spread()
    z = d["tip"] - 1 + (np.arange(n) + 0.5) * (d["length"] + 1) / n
    _, shear, bond = s.stress(np.full(n, R + LINE), z)
    return {"bond": bond.max() / s.load, "shear": -shear.min() / s.load,             # along the pull, as the run
            "stiffness": s.load if rigid else 1 / s.travel}


def shift(key, crests, boss, turn, rigid, **mesh):
    """Each number with the hole's wall loaded, over the same with the crests loaded."""
    wall, read = (per_load(key, c, boss, turn, rigid, **mesh) for c in (None, crests))
    return {q: wall[q] / read[q] for q in wall}


@pytest.mark.parametrize("key, crests, boss, turn, rigid, low, high", [
    ("mcmaster-94459A160", 6.6, 8.3, True, False, 0.75, 0.80),          # thin wall, evenly turned: a quarter low
    ("mcmaster-94459A778", 10.6, 12.28, True, False, 0.71, 0.74),       # the lowest of all: the M8 in its thinnest wall
    ("mcmaster-94459A778", 10.6, 12.6, False, False, 0.75, 0.85),       # evenly pulled
    ("mcmaster-94459A160", 6.6, 11.2, True, False, 0.92, 0.96),         # the recommended boss: at most 8 % low
    ("mcmaster-94459A778", 10.6, 19.2, True, False, 0.92, 0.96),
    ("mcmaster-94459A130", 5.0, 40.0, True, True, 1.35, 1.4),           # the highest: a small insert in a wide boss
    ("mcmaster-94459A160", 6.6, 8.3, True, True, 0.965, 1.0),           # rigid: 3 % low
    ("mcmaster-94459A160", 6.4, 8.1, False, True, 1.1, 1.2)])           # to a fifth high
def test_the_hole_s_wall_shifts_the_bond_by_this_much(key, crests, boss, turn, rigid, low, high):
    got = shift(key, crests, boss, turn, rigid)["bond"]
    assert low < got < high
    least, most = F.WALL_SHIFT["rigid" if rigid else "uniform"]["bond"]
    assert least <= got <= most


@pytest.mark.parametrize("key", [k for k in sorted(I.INSERTS) if I.INSERTS[k].thread != "M2"])
def test_the_stated_bounds_hold_every_insert_s_extremes(key):
    """WALL_SHIFT, which the results' text and the page quote, at the ends of the range it is stated for: the thinnest wall
    outside the widest crests, a boss too wide to matter, and the nearest crests. A sweep of every size between, in PLA's and
    PETG's Poisson's ratio, found its extremes at these ends."""
    hole = I.hole_design(I.insert(key))["diameter_mm"]
    near, far = (hole + c for c in F.UNREAD_CRESTS_MM)
    for crests, boss in ((far, far + 4 * F.OFFSET_MM), (far, 60.0), (near, near + 4 * F.OFFSET_MM), (near, 2 * near)):
        for turn in (False, True):
            for rigid in (True, False):
                for q, got in shift(key, crests, boss, turn, rigid, h=0.3, fine=0.01).items():
                    low, high = F.WALL_SHIFT["rigid" if rigid else "uniform"][q]
                    assert low <= got <= high, (crests, boss, turn, rigid, q)


def test_the_page_quotes_this_solver(second):
    page = page_text()
    assert "Every value the run records is within 2.5 %" in page
    for row in ROWS:
        label, name, key, digits, scale = row
        said = page.split(table_row(RECORD, *row), 1)[1].split("|")[0]
        assert float(said) == pytest.approx(second[name][key] * scale, rel=0.003), label
    seat = second["clamp-flush"]["plate_stiffness_kn_per_mm"] * RECORD["cases"]["clamp-short"]["finest"]["case"]["shortfall_mm"]
    said = page.split("(the second solver: ", 1)[1].split(" N)")[0]
    assert float(said) == pytest.approx(1000 * seat, rel=0.003)
