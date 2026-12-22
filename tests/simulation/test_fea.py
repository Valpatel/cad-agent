"""The stiffness/strength solver against textbook answers: a cantilever and a twisted round shaft."""
import dataclasses
import math
from pathlib import Path

import numpy as np
import pytest

cq = pytest.importorskip('cadquery')
pytest.importorskip('gmsh')
pytest.importorskip('skfem')

from cadagent.simulation.fea import Material, Study, plane_at  # noqa: E402

STEEL = Material('steel', 200000, 0.3, 250, 7.85)


def test_direct_solve_without_pardiso_keeps_constraints_and_equilibrium(monkeypatch):
    """The existing SciPy path is usable without the architecture-specific optional acceleration."""
    import sys
    from scipy.sparse import csr_matrix

    monkeypatch.setitem(sys.modules, 'pypardiso', None)
    K = csr_matrix([[3.0, -1.0], [-1.0, 2.0]])
    force = np.array([0.0, 4.0])
    study = Study.__new__(Study)  # no CAD or mesh is needed for this algebraic solver boundary
    displacement = study._solve(K, force, np.array([0]), None)
    assert displacement == pytest.approx([0.0, 2.0])
    assert (K @ displacement - force)[1] == pytest.approx(0.0)


def test_cantilever_tip_deflection_and_root_stress():
    L, b, h, F = 100.0, 10.0, 10.0, 100.0
    st = Study(cq.Workplane('XY').box(L, b, h).translate((L / 2, 0, 0)), STEEL, mesh_mm=4.0, name='beam')
    st.fix(plane_at(0, 0.0)).force(plane_at(0, L), (0, 0, -F))
    r = st.solve()
    I = b * h ** 3 / 12
    tip = F * L ** 3 / (3 * STEEL.E_mpa * I) + F * L / (STEEL.E_mpa / 2.6 * b * h * 5 / 6)
    assert r['probe_displacement_mm'][2] == pytest.approx(-tip, rel=0.03)
    assert r['von_mises_design_mpa'] == pytest.approx(F * L * (h / 2) / I, rel=0.08)
    assert r['stiffness_n_per_mm'] == pytest.approx(F / tip, rel=0.03)


def test_printed_material_deflects_at_its_data_sheet_modulus(tmp_path):
    """#125: a PETG cantilever deflects as the data sheet's modulus across the layers says (1120 MPa), not the 1800 MPa
    the table used before; the result and the viewer data name the sheet and the print direction."""
    import json

    from cadagent.simulation.fea import MATERIALS

    petg = MATERIALS['petg']
    L, b, h, F = 100.0, 10.0, 10.0, 5.0
    st = Study(cq.Workplane('XY').box(L, b, h).translate((L / 2, 0, 0)), petg, mesh_mm=4.0, name='petg beam')
    st.fix(plane_at(0, 0.0)).force(plane_at(0, L), (0, 0, -F))
    r = st.solve()
    I, G = b * h ** 3 / 12, petg.E_mpa / (2 * (1 + petg.nu))
    tip = F * L ** 3 / (3 * 1120 * I) + F * L / (G * b * h * 5 / 6)
    assert r['probe_displacement_mm'][2] == pytest.approx(-tip, rel=0.03)
    assert r['material_source'] == 'bambu-petg-basic-tds' and r['material_direction'] == 'Z'
    assert 'across the layers (Z)' in r['assumptions']
    d = json.loads(st.export_viewer(tmp_path / 'petg.json').read_text())
    assert d['material']['E_mpa'] == 1120 and d['material']['direction'] == 'Z'
    assert d['material']['source'] == 'bambu-petg-basic-tds'


def test_layer_check_on_a_printed_bar_across_and_along_the_layers(tmp_path):
    """#144: a PETG-CF bar pulled along x, sigma = F / A = 10 MPa. Printed standing on its end (layer normal x), the
    load crosses the layers and the bond governs, at S_z / sigma; printed lying down (normal z or y), the load runs
    along them and the bulk governs, at S_xy / sigma. Judged over the middle half of the bar, where the stress is
    uniform; by default (all but the clamp and load patches) the bulk check is the study's own check at S_xy."""
    import json

    from cadagent.simulation.fea import MATERIALS, material_changes

    m = MATERIALS['petg_cf']
    xy, z = m.layer_strengths_mpa                                        # 26.55, 22 MPa
    L, b, F = 100.0, 10.0, 1000.0
    st = Study(cq.Workplane('XY').box(L, b, b).translate((L / 2, 0, 0)), m, mesh_mm=4.0, name='printed bar')
    st.fix(plane_at(0, 0.0)).force(plane_at(0, L), (F, 0, 0))
    r = st.solve()
    sigma = F / b ** 2
    assert st.sig_corner.shape == (len(st.tets), 4, 3, 3)
    centre = st.points[st.tets].mean(axis=1)
    mid = (centre[:, 0] > L / 4) & (centre[:, 0] < 3 * L / 4)

    across = st.layer_check((1, 0, 0), judge=mid)
    assert across.governed_by == 'bond' and across.safety_factor == pytest.approx(z / sigma, rel=1e-3)
    assert across.safety_factor_bulk == pytest.approx(xy / sigma, rel=1e-3)
    assert across.worst['sigma_n_mpa'] == pytest.approx(sigma, rel=1e-3) and abs(across.worst['tau_n_mpa']) < 0.01
    assert L / 4 - b < across.worst['corner_mm'][0] < 3 * L / 4 + b
    for normal in ((0, 0, 1), (0, 1, 0)):
        along = st.layer_check(normal, judge=mid)
        assert along.governed_by == 'bulk' and along.safety_factor == pytest.approx(xy / sigma, rel=1e-3)
        assert along.safety_factor_bond > 100                           # nothing crosses or slides on the layers
    t = math.radians(30)                                                 # the worst tilt for the assumed shear strength
    tilted = st.layer_check((math.cos(t), 0, math.sin(t)), judge=mid)
    assert tilted.safety_factor == pytest.approx(z / (sigma * math.sqrt(9 / 8)), rel=1e-3)
    assert tilted.safety_factor < across.safety_factor

    whole = st.layer_check((0, 0, 1))
    assert whole.safety_factor_bulk == pytest.approx(xy / st._design_stress(), rel=1e-9)
    assert whole.judged.sum() == (~st._touches_bc).sum()
    assert len(whole.factor) == len(whole.mode) == len(st.tets)

    rec = r['material_data']
    assert rec['key'] == 'petg_cf' and (rec['strength_xy_mpa'], rec['strength_z_mpa']) == (xy, z)
    assert rec['E_mpa'] == 1340 and rec['E_direction'] == 'Z' and rec['density_g_cm3'] == 1.25
    d = json.loads(st.export_viewer(tmp_path / 'bar.json').read_text())
    assert d['result']['material_data'] == rec
    assert material_changes(d['result'], r) == []


def test_layer_criteria_and_spread_on_a_printed_bar(tmp_path):
    """#144 round 2, on the same solved bar: at a 30 degree tilt, sigma_n = sigma cos^2 and tau_n = sigma sin cos make
    the two terms of the combined bond equal under the assumed S_s = S_z / sqrt 3 (tan 30 = 1 / sqrt 3), so it reads
    exactly sqrt 2 times the max-stress bond, the most the two can differ. The in-plane stress is sigma sin^2. Over the
    uniform middle every element is alike, so the 99th percentile is the peak; worst['resolution'] measures the mesh at
    the worst corner as result['mesh']['peak'] does at the design peak; render(field=) draws the check."""
    from cadagent.simulation.fea import MATERIALS

    m = MATERIALS['petg_cf']
    xy, z = m.layer_strengths_mpa
    L, b, F = 100.0, 10.0, 1000.0
    st = Study(cq.Workplane('XY').box(L, b, b).translate((L / 2, 0, 0)), m, mesh_mm=4.0, name='printed bar')
    st.fix(plane_at(0, 0.0)).force(plane_at(0, L), (F, 0, 0))
    r = st.solve()
    sigma = F / b ** 2
    centre = st.points[st.tets].mean(axis=1)
    mid = (centre[:, 0] > L / 4) & (centre[:, 0] < 3 * L / 4)
    t = math.radians(30)
    n = (math.cos(t), 0, math.sin(t))
    comb = st.layer_check(n, judge=mid)
    most = st.layer_check(n, judge=mid, criterion='max-stress', bulk_stress='in-plane')
    assert comb.safety_factor_bond == pytest.approx(z / (sigma * math.sqrt(9 / 8)), rel=1e-3)
    assert most.safety_factor_bond == pytest.approx(math.sqrt(2) * comb.safety_factor_bond, rel=1e-3)
    tension, shear = most.stats['tension'], most.stats['shear']
    assert tension['max'] == pytest.approx(sigma * math.cos(t) ** 2 / z, rel=1e-3)
    assert shear['max'] == pytest.approx(sigma * math.sin(t) * math.cos(t) / (z / math.sqrt(3)), rel=1e-3)
    assert most.stats['bulk']['max'] == pytest.approx(sigma * math.sin(t) ** 2 / xy, rel=1e-3)
    assert most.worst['in_plane_von_mises_mpa'] == pytest.approx(sigma * math.sin(t) ** 2, rel=1e-3)
    # per element, everywhere (not only the uniform middle): the combined bond within [1, sqrt 2] x the max-stress one
    every = st.layer_check(n, criterion='max-stress')
    whole = st.layer_check(n)
    assert np.all(whole.bond >= every.bond - 1e-9) and np.all(whole.bond <= math.sqrt(2) * every.bond + 1e-9)
    # the spread: in the uniform middle the 99th percentile is the peak, and nothing is past the allowable
    s = comb.stats['utilisation']
    assert s['p99'] == pytest.approx(s['max'], rel=1e-3) and s['over_1'] == 0 and s['over_1_volume_mm3'] == 0
    assert comb.as_dict()['stats']['bond']['over_1_volume_share'] == 0
    over = st.layer_check(n, strength_z=0.4 * z, judge=mid).stats['bond']   # 0.4 x S_z: every element past 1
    assert over['over_1'] == int(mid.sum()) and over['over_1_volume_share'] == pytest.approx(1.0)
    assert over['over_1_volume_mm3'] == pytest.approx(L / 2 * b * b, rel=0.1)
    res, peak = whole.worst['resolution'], r['mesh']['peak']
    assert set(res) == set(peak) - {'stress_mpa'} and res['at_mm'] == whole.worst['corner_mm']
    assert res['elements_across'] == pytest.approx(res['wall_mm'] / res['element_mm'], abs=0.06)
    png = st.render(tmp_path / 'layers.png', field=whole)
    assert Path(png).stat().st_size > 10000
    st.render(tmp_path / 'shear.png', field=every.modes['shear'], vmax=1.0)
    with pytest.raises(ValueError, match='one utilisation'):
        st.render(tmp_path / 'bad.png', field=every.modes['shear'][:-1])
    other = dataclasses.replace(whole, bond=whole.bond[:-1], bulk=whole.bulk[:-1], judged=whole.judged[:-1], modes=None)
    with pytest.raises(ValueError, match='another mesh'):
        st.render(tmp_path / 'bad.png', field=other)


def test_study_leaves_no_temp_step(tmp_path, monkeypatch):
    # a shape is exported to a temporary STEP to mesh it; the export goes once it is meshed, and when meshing fails;
    # a STEP path the caller passes (str or Path) is theirs and stays. The test's own temp folder keeps other
    # processes' studies out of the count.
    import tempfile
    tmp = tmp_path / 'tmp'
    tmp.mkdir()
    monkeypatch.setattr(tempfile, 'tempdir', str(tmp))
    box = cq.Workplane('XY').box(20, 10, 10)
    Study(box, STEEL, mesh_mm=5.0, name='box')
    assert list(tmp.iterdir()) == []
    step = tmp_path / 'box.step'
    cq.exporters.export(box.val(), str(step))
    for given in (step, str(step)):
        Study(given, STEEL, mesh_mm=5.0, name='box from a file')
        assert step.exists()

    def broken(self):
        raise RuntimeError('mesh failed')
    monkeypatch.setattr(Study, '_mesh', broken)
    with pytest.raises(RuntimeError, match='mesh failed'):
        Study(box, STEEL, mesh_mm=5.0, name='box')
    assert list(tmp.iterdir()) == []


def test_shaft_torsional_stiffness():
    r0, L, T = 10.0, 100.0, 50.0
    st = Study(cq.Workplane('YZ').circle(r0).extrude(L), STEEL, mesh_mm=3.0, name='shaft')
    st.fix(plane_at(0, 0.0)).torque(plane_at(0, L), (L, 0, 0), (1, 0, 0), T)
    r = st.solve()
    J, G = math.pi * r0 ** 4 / 2, STEEL.E_mpa / 2.6
    k = T / math.degrees(T * 1000 * L / (G * J))
    assert r['torsional_stiffness_nm_per_deg'] == pytest.approx(k, rel=0.04)
    assert r['von_mises_design_mpa'] == pytest.approx(math.sqrt(3) * T * 1000 * r0 / J, rel=0.1)


def test_torque_is_a_couple_wherever_its_point_is():
    """A torque adds no net force, whatever point it is given: the bar twists the same with the point on the end face's
    centre or 20 mm off it, and its end does not move sideways (it used to: the traction turned the face about the point
    given, which adds a force when that is not the face's centroid)."""
    import numpy as np

    L, b, T = 100.0, 10.0, 5.0
    res = []
    for off in (0.0, 20.0):
        st = Study(cq.Workplane('XY').box(L, b, b).translate((L / 2, 0, 0)), STEEL, mesh_mm=4.0, name='bar')
        st.fix(plane_at(0, 0.0)).torque(plane_at(0, L), (L, off, 0.0), (1, 0, 0), T)
        res.append(st.solve())
    d0, d1 = (np.array(r['probe_displacement_mm']) for r in res)
    assert np.allclose(d0, d1, atol=1e-9)
    assert np.abs(d1).max() < 1e-6                         # the end face turns about its centre: its mean point stays put
    assert res[0]['torsional_stiffness_nm_per_deg'] == pytest.approx(res[1]['torsional_stiffness_nm_per_deg'], rel=1e-6)
    assert res[1]['loads'][0]['about_centroid_mm'] == pytest.approx([L, 0.0, 0.0], abs=1e-6)


@pytest.mark.parametrize('load', [100.0, 2000.0])          # safety factor above 1, and failing below the design load
def test_overload_animation(tmp_path, load):
    L, b, h = 100.0, 10.0, 10.0
    st = Study(cq.Workplane('XY').box(L, b, h).translate((L / 2, 0, 0)), STEEL, mesh_mm=5.0, name='beam')
    st.fix(plane_at(0, 0.0)).force(plane_at(0, L), (0, 0, -load))
    st.solve()
    out = st.animate(tmp_path / 'beam.gif', frames=12, fps=4)
    assert out.exists() and out.stat().st_size > 1000


def _viewer(st, path):
    """Export the viewer data and decode its arrays."""
    import base64
    import json

    import numpy as np

    d = json.loads(st.export_viewer(path).read_text())
    arrs = {k: np.frombuffer(base64.b64decode(a['b64']), dtype=a['dtype']).reshape(a['shape'])
            for k, a in d['surface'].items() if isinstance(a, dict)}
    return d, arrs


def test_export_viewer(tmp_path):
    """The interactive viewer's data: arrays decode and agree, the hot spot is at the clamped root, loads and the
    overload curve are there."""
    import base64
    import json

    import numpy as np

    L, b, h, F = 100.0, 10.0, 10.0, 100.0
    st = Study(cq.Workplane('XY').box(L, b, h).translate((L / 2, 0, 0)), STEEL, mesh_mm=4.0, name='beam')
    st.fix(plane_at(0, 0.0)).force(plane_at(0, L), (0, 0, -F))
    r = st.solve()
    out = st.export_viewer(tmp_path / 'beam.json')
    assert out.exists() and out.stat().st_size < 2_000_000
    d = json.loads(out.read_text())
    assert d['format'] == 'cadagent-fea-viewer'
    s = d['surface']

    def arr(a):
        x = np.frombuffer(base64.b64decode(a['b64']), dtype=a['dtype'])
        return x.reshape(a['shape'])

    P, I, U = arr(s['positions']), arr(s['index']), arr(s['displacement'])
    vm, tvm, fl = arr(s['von_mises']), arr(s['tri_von_mises']), arr(s['flags'])
    nv, nt = s['vertices'], s['triangles']
    assert P.shape == (nv, 3) and U.shape == (nv, 3) and vm.shape == (nv,) and fl.shape == (nv,)
    assert I.shape == (nt, 3) and tvm.shape == (nt,) and I.max() == nv - 1 and I.min() == 0
    # a closed, outward-wound surface: the divergence theorem gives the box's volume
    a, bb, c = P[I[:, 0]].astype(float), P[I[:, 1]].astype(float), P[I[:, 2]].astype(float)
    assert np.einsum('ij,ij->i', a, np.cross(bb, c)).sum() / 6 == pytest.approx(L * b * h, rel=1e-3)
    # the held root face is flagged, the tip moves down by the solved amount
    assert np.all(fl[np.isclose(P[:, 0], 0.0, atol=1e-6)] & 1)
    assert U[:, 2].min() == pytest.approx(-np.linalg.norm(st.disp, axis=0).max(), rel=0.02)
    # failure: the first failure is at the safety factor, the hottest spot is near the root and fails there
    f = d['failure']
    assert f['first_failure_factor'] == pytest.approx(r['safety_factor'], rel=0.01)
    hs = d['hot_spots']
    assert 1 <= len(hs) <= 8
    assert hs[0]['position'][0] < 0.25 * L
    assert hs[0]['fails_at'] == pytest.approx(f['first_failure_factor'], rel=1e-3)
    assert all(np.linalg.norm(np.subtract(p['position'], q['position'])) >= 4 * st.mesh_mm - 1e-9
               for i, p in enumerate(hs) for q in hs[i + 1:])
    assert hs[0]['hint']
    # the overstressed volume: an exact step curve that starts at first failure and only grows
    xs, ys = f['curve']['load_factor'], f['curve']['share']
    assert xs[0] == pytest.approx(f['first_failure_factor'], abs=2e-4) and xs == sorted(xs)
    assert ys[0] > 0 and all(y1 >= y0 for y0, y1 in zip(ys, ys[1:]))
    ov = f['overstressed_volume']
    assert ov['at_design_load'] == 0 and ov['at_1.25x_first_failure'] > 0
    assert ov['at_1.25x_first_failure'] == pytest.approx(st.overstressed_share(1.25 * f['first_failure_factor']))
    ld = d['loads'][0]
    assert ld['kind'] == 'force' and ld['n'] == pytest.approx(F) and ld['origin'][0] == pytest.approx(L)


def test_viewer_stress_matches_the_safety_factor(tmp_path):
    """The per-vertex stress is the element corner peak, never averaged down: the colours, probe and black regions agree
    with the safety factor and the hot spots; support elements are capped at the design stress and excluded."""
    import numpy as np

    L, b, h, F = 100.0, 10.0, 10.0, 100.0
    st = Study(cq.Workplane('XY').box(L, b, h).translate((L / 2, 0, 0)), STEEL, mesh_mm=4.0, name='beam')
    st.fix(plane_at(0, 0.0)).force(plane_at(0, L), (0, 0, -F))
    st.solve()
    d, a = _viewer(st, tmp_path / 'beam.json')
    design = d['failure']['design_stress_mpa']
    vm, smooth, fl = a['von_mises'], a['von_mises_smoothed'], a['flags']
    tvm, tfl = a['tri_von_mises'], a['tri_flags']
    away = (fl & 4) == 0                              # vertices with at least one non-support element
    assert vm[away].max() == pytest.approx(design, rel=1e-4)          # the peak is on the skin of a beam in bending
    assert vm.max() <= design * (1 + 1e-5) and tvm.max() <= design * (1 + 1e-5)   # supports capped at the design stress
    assert tvm[tfl == 0].max() == pytest.approx(design, rel=1e-4)
    assert np.all(smooth <= vm + 1e-3)                # the average never exceeds the peak
    hs = d['hot_spots'][0]
    if hs['depth_mm'] == 0:
        assert vm[hs['vertex']] >= hs['stress_mpa'] - 1e-2
    ex = d['failure']['excluded']
    assert 0 < ex['surface_share'] < 0.5 and 0 < ex['volume_share'] < 0.5


def _solved_beam(mesh=4.0):
    st = Study(cq.Workplane('XY').box(100, 10, 10).translate((50, 0, 0)), STEEL, mesh_mm=mesh, name='beam')
    st.fix(plane_at(0, 0.0)).force(plane_at(0, 100.0), (0, 0, -100.0))
    st.solve()
    return st


def _plant_peak(st, choose):
    """Move the design peak to one corner of the first judged element that choose(nodes, surface nodes, nodes with a judged
    triangle, has a triangle) picks a corner of; returns the new design stress."""
    import numpy as np

    m = st._m
    bf = m.boundary_facets()
    own, tris = m.f2t[0, bf], m.facets[:, bf].T
    judged_nodes = set(tris[~st._touches_bc[own]].ravel().tolist())
    surface, owners = set(tris.ravel().tolist()), set(own.tolist())
    peak = 1.5 * st._design_stress()
    for e in np.where(~st._touches_bc)[0]:
        k = choose(m.t.T[e].tolist(), surface, judged_nodes, int(e) in owners)
        if k is not None:
            st.vm_corner[e, k] = st.vm_elem[e] = peak
            return peak
    raise AssertionError('no such element in this mesh')


def test_a_peak_in_an_element_without_a_surface_triangle_still_shows(tmp_path, monkeypatch):
    """An element can touch the surface with only a corner or an edge. Gmsh 4.15.2 put this beam's peak in one at a 3 mm
    mesh and Gmsh 5.0.0 at 4 mm, and the triangles, coloured by their own elements alone, then read low (#963). Here
    the peak is planted in such an element, so the case is there on any mesh."""
    import matplotlib
    import numpy as np
    from mpl_toolkits.mplot3d import art3d

    st = _solved_beam()
    before = st._surface_stress()[2]
    peak = _plant_peak(st, lambda nodes, surface, judged, owner: None if owner else next(
        (k for k, n in enumerate(nodes) if n in judged), None))
    st.result['von_mises_design_mpa'] = round(peak, 2)
    d, a = _viewer(st, tmp_path / 'beam.json')
    shown = a['tri_von_mises'][a['tri_flags'] == 0]
    assert d['failure']['design_stress_mpa'] == pytest.approx(peak, abs=1e-3)
    assert shown.max() == pytest.approx(peak, rel=1e-5) and 'read low' not in d['assumptions']
    # only the triangles round that corner change, and none of them drops
    after = st._surface_stress()[2]
    changed = after != before
    node = np.bincount(st._surface_stress()[0][changed].ravel()).argmax()
    assert 0 < changed.sum() and np.all(after >= before) and (st._surface_stress()[0][changed] == node).any(axis=1).all()

    drawn = []
    real = art3d.Poly3DCollection.__init__
    monkeypatch.setattr(art3d.Poly3DCollection, '__init__',
                        lambda self, verts, *x, **k: (drawn.append(np.asarray(k['facecolors'])), real(self, verts, *x, **k))[1])
    st.render(tmp_path / 'beam.png')
    top = np.asarray(matplotlib.colormaps['turbo'](1.0))
    assert np.all(np.isclose(drawn[0][~st._touches_bc[st._surface_stress()[1]]], top), axis=1).any()


@pytest.mark.parametrize('place, low, words', [
    ('inside the material', ['colours', 'elements'], 'The colours, the black mark and the element values read low'),
    ('beside a patch', ['elements'], 'The black mark and the element values read low'),
    ('inside, element with a triangle', ['colours'], 'The colours read low'),
])
def test_the_viewer_says_what_misses_the_peak(tmp_path, place, low, words):
    """A peak at a node inside the material, or at a surface node whose triangles all belong to elements on a clamp or
    load patch, has no checked triangle to show it. The vertex colours show the second and miss the first, also when the element has
    a triangle. The exported case names what reads low, and the exported arrays agree."""
    st = _solved_beam(3.0)
    plain = _viewer(st, tmp_path / 'plain.json')[0]
    assert plain['failure']['reads_low'] == [] and 'read low' not in plain['assumptions']
    if place == 'inside the material':
        def choose(nodes, surface, judged, owner):
            return None if owner else next((k for k, n in enumerate(nodes) if n not in surface), None)
    elif place == 'inside, element with a triangle':
        def choose(nodes, surface, judged, owner):
            return next((k for k, n in enumerate(nodes) if n not in surface), None) if owner else None
    else:
        # every judged triangle at one judged element's surface node goes to the patch, as a mesh beside a clamp can do
        import numpy as np
        m = st._m
        bf = m.boundary_facets()
        own, tris = m.f2t[0, bf], m.facets[:, bf].T
        hidden = np.where(~st._touches_bc & ~np.isin(np.arange(m.t.shape[1]), own))[0]
        node = next(int(n) for e in hidden for n in m.t.T[e] if n in tris)
        st._touches_bc = st._touches_bc.copy()
        st._touches_bc[own[(tris == node).any(axis=1)]] = True

        def choose(nodes, surface, judged, owner):
            return nodes.index(node) if node in nodes and not owner else None
    peak = _plant_peak(st, choose)
    st.vm_corner[st._touches_bc] = 10 * peak          # a clamp's spike is capped at the design stress: it must not count
    d, a = _viewer(st, tmp_path / 'low.json')
    assert a['von_mises'][a['flags'] & 4 != 0].max() == pytest.approx(peak, rel=1e-5)
    shown = {'colours': a['von_mises'][a['flags'] & 4 == 0].max(), 'elements': a['tri_von_mises'][a['tri_flags'] == 0].max()}
    for what, value in shown.items():
        assert value < 0.99 * peak if what in low else value == pytest.approx(peak, rel=1e-5), what
    assert d['failure']['reads_low'] == low
    assert words in d['assumptions'] and f'{peak:.4g} MPa' in d['assumptions']


def test_the_viewer_says_so_when_nothing_on_the_surface_is_checked(tmp_path):
    """On a thin pad between two patches every surface element touches one: the case says that nothing is checked, not that
    the peak is inside the material. With a peak inside, the colours at the checked vertices read low as well."""
    pad = Study(cq.Workplane('XY').box(60, 30, 2), STEEL, mesh_mm=4.0, name='pad')
    pad.fix(plane_at(2, -1.0)).force(plane_at(2, 1.0), (0, 0, -100.0))
    pad.solve()
    d, a = _viewer(pad, tmp_path / 'pad.json')
    assert a['tri_flags'].all() and (a['flags'] & 4).all() and d['hot_spots'] == []
    assert d['failure']['reads_low'] == ['colours', 'elements']
    assert 'The colours, the black mark and the element values are not checked' in d['assumptions']
    assert 'inside the material' not in d['assumptions'] and 'read low' not in d['assumptions']

    st = _solved_beam(3.0)
    peak = _plant_peak(st, _inside)
    st._touches_bc = st._touches_bc.copy()
    st._touches_bc[st._m.f2t[0, st._m.boundary_facets()]] = True
    d, a = _viewer(st, tmp_path / 'covered.json')
    assert a['tri_flags'].all() and a['von_mises'][a['flags'] & 4 == 0].max() < 0.99 * peak
    assert 'The black mark and the element values are not checked' in d['assumptions']
    assert 'The colours read low' in d['assumptions'] and 'show it' not in d['assumptions']


def _inside(nodes, surface, judged, owner):
    """A corner inside the material, of an element without a surface triangle."""
    return None if owner else next((k for k, n in enumerate(nodes) if n not in surface), None)


def _without_a_triangle(nodes, surface, judged, owner):
    """A corner on the surface, of an element without a surface triangle."""
    return None if owner else next((k for k, n in enumerate(nodes) if n in judged), None)


def test_only_elements_without_a_triangle_lend_their_stress():
    """An element with a surface triangle shows its stress there alone, so the region past the strength does not spread
    over its neighbours; a triangle on a clamp or load patch keeps its own element's peak."""
    import numpy as np

    st = _solved_beam()
    tris, own, before = st._surface_stress()
    patch = st._touches_bc[own]
    _plant_peak(st, lambda nodes, surface, judged, owner: next(
        (k for k, n in enumerate(nodes) if n in judged), None) if owner else None)
    changed = st._surface_stress()[2] != before
    assert changed.any() and len(set(own[changed].tolist())) == 1

    st = _solved_beam()
    m = st._m
    # an element without a triangle that reaches a corner of a patch triangle; its stress must not colour the patch
    at_patch = set(tris[patch].ravel().tolist())
    peak = _plant_peak(st, lambda nodes, surface, judged, owner: None if owner else next(
        (k for k, n in enumerate(nodes) if n in at_patch), None))
    after = st._surface_stress()[2]
    assert np.array_equal(after[patch], st.vm_elem[own][patch]) and after[patch].max() < peak


@pytest.mark.parametrize('choose, low', [(_without_a_triangle, False), (_inside, True)])
def test_the_picture_and_the_animation_show_the_peak_or_say_they_cannot(tmp_path, monkeypatch, choose, low):
    import matplotlib.pyplot as plt
    import numpy as np
    from matplotlib import animation
    from mpl_toolkits.mplot3d.art3d import Poly3DCollection

    st = _solved_beam(3.0)
    peak = _plant_peak(st, choose)
    st.result['safety_factor'] = STEEL.strength_mpa / peak     # the last frame is 1.25 x past it
    said = []
    monkeypatch.setattr(plt, 'close', lambda fig=None: said.append(' '.join(
        [t.get_text() for t in fig.texts] + [ax.get_title() for ax in fig.axes])) if hasattr(fig, 'texts') else None)
    st.render(tmp_path / 'beam.png')
    drew = []
    real = animation.FuncAnimation

    def first(fig, draw, frames, **k):
        surface = [c for c in fig.axes[0].collections if isinstance(c, Poly3DCollection)][0]
        paint = surface.set_facecolor                      # as set: get_facecolor() is in drawing order, back to front
        surface.set_facecolor = lambda c: (drew.append(np.array(c)), paint(c))
        draw(frames - 1)                                   # the last frame: past first failure
        return real(fig, draw, frames=1, **k)
    monkeypatch.setattr(animation, 'FuncAnimation', first)
    st.animate(tmp_path / 'beam.gif', frames=4, fps=4)
    assert len(said) == 2 and [('surface colours read low' in ' '.join(s.split())) for s in said] == [low, low]
    black = np.all(np.isclose(drew[0][:, :3], 0.05), axis=1)
    tris, own, _ = st._surface_stress()
    e = int(np.argmax(np.where(st._touches_bc, 0, st.vm_elem)))
    corner = int(st._m.t.T[e][int(np.argmax(st.vm_corner[e]))])
    round_it = (tris == corner).any(axis=1) & ~st._touches_bc[own]
    assert black[round_it].all() if not low else not round_it.any()
    assert st.vm_elem[e] == peak


def test_viewer_hints(tmp_path):
    """Hot-spot hints read off the CAD: a hole's diameter, a fillet's radius, a sharp inside corner."""
    plate = cq.Workplane('XY').box(80, 30, 5).translate((40, 0, 0)).faces('>Z').workplane(centerOption='CenterOfBoundBox').hole(6)
    st = Study(plate, STEEL, mesh_mm=2.0, name='plate')
    st.fix(plane_at(0, 0.0)).force(plane_at(0, 80.0), (2000, 0, 0))
    st.solve()
    assert _viewer(st, tmp_path / 'plate.json')[0]['hot_spots'][0]['hint'].endswith('Ø6 hole')

    def bracket(fillet):
        sh = cq.Workplane('XZ').polyline([(0, 0), (40, 0), (40, 6), (6, 6), (6, 40), (0, 40)]).close().extrude(-20)
        return sh.edges(cq.selectors.NearestToPointSelector((6, 10, 6))).fillet(fillet) if fillet else sh

    for fillet, want in ((3, 'R3 inside fillet'), (0, 'sharp inside corner')):
        st = Study(bracket(fillet), STEEL, mesh_mm=2.0, name='L')
        st.fix(plane_at(0, 40.0)).force(plane_at(2, 40.0), (300, 0, 0))
        st.solve()
        assert want in _viewer(st, tmp_path / f'L{fillet}.json')[0]['hot_spots'][0]['hint']


def test_viewer_torque_load(tmp_path):
    """A torque exports as an axis, a centre on that axis at the loaded faces, the patch's mean radius and N·m."""
    r0, L, T = 10.0, 100.0, 50.0
    st = Study(cq.Workplane('YZ').circle(r0).extrude(L), STEEL, mesh_mm=4.0, name='shaft')
    st.fix(plane_at(0, 0.0)).torque(plane_at(0, L), (L, 0, 0), (1, 0, 0), T)
    st.solve()
    d, _ = _viewer(st, tmp_path / 'shaft.json')
    ld = d['loads'][0]
    assert ld['kind'] == 'torque' and ld['nm'] == pytest.approx(T)
    assert ld['axis'] == pytest.approx([1, 0, 0]) and ld['center'] == pytest.approx([L, 0, 0], abs=1e-6)
    assert 0.4 * r0 < ld['radius'] < r0


def test_torque_is_exactly_the_requested_moment_on_unbalanced_faces(monkeypatch):
    """The assembled load has no net force and a moment of exactly the torque along the axis, with no bending part,
    also for faces not balanced about the axis: an inclined end face, and an end face plus a side face."""
    import numpy as np
    from cadagent.simulation.fea import any_of
    cap = {}
    orig = Study._solve

    def spy(self, K, f, D, ib):
        cap['f'], cap['ib'] = f.copy(), ib
        return orig(self, K, f, D, ib)

    monkeypatch.setattr(Study, '_solve', spy)
    T = 5.0
    bar = cq.Workplane('XY').box(100, 10, 10).translate((50, 0, 0))
    wedge = bar.cut(cq.Workplane('XY').box(30, 30, 30).rotate((0, 0, 0), (0, 1, 0), 45).translate((100, 0, 0)))
    inclined = lambda fc: fc.kind == 'Plane' and fc.center[0] > 78 and fc.center[2] > 1   # one face of the V-cut end, at 45°
    for shape, sel in ((wedge, inclined), (bar, any_of(plane_at(0, 100), plane_at(1, 5)))):
        st = Study(shape, STEEL, mesh_mm=4.0, name='bar')
        r = st.fix(plane_at(0, 0)).torque(sel, (100, 0, 0), (1, 0, 0), T).solve()
        B = Study._rigid_modes(cap['ib'])
        force = B[:, :3].T @ cap['f']
        c = np.array(r['loads'][0]['about_centroid_mm'])
        moment = (B[:, 3:].T @ cap['f'] - np.cross(c, force)) / 1000.0
        assert np.abs(force).max() < 1e-9
        assert moment == pytest.approx([T, 0.0, 0.0], abs=1e-6)


def test_viewer_draws_the_torque_about_the_faces_not_the_given_point(tmp_path):
    L, T = 100.0, 5.0
    st = Study(cq.Workplane('XY').box(L, 10, 10).translate((L / 2, 0, 0)), STEEL, mesh_mm=4.0, name='bar')
    st.fix(plane_at(0, 0.0)).torque(plane_at(0, L), (L, 20.0, 0.0), (1, 0, 0), T)
    st.solve()
    d, _ = _viewer(st, tmp_path / 'bar.json')
    assert d['loads'][0]['center'] == pytest.approx([L, 0, 0], abs=1e-6)


def test_render_at_a_fixed_colour_scale(tmp_path, monkeypatch):
    """Two variants compare by eye only at one colour scale: render(vmax=...) sets the colour bar's top, whatever the
    study's own design stress, and leaves the result alone; stress past it takes the top colour, with an arrow."""
    import matplotlib.figure
    import numpy as np
    from mpl_toolkits.mplot3d import art3d

    st = Study(cq.Workplane('XY').box(100, 10, 10).translate((50, 0, 0)), STEEL, mesh_mm=5.0, name='beam')
    st.fix(plane_at(0, 0.0)).force(plane_at(0, 100), (0, 0, -100))
    r = st.solve()
    before = dict(r)
    seen = []
    real = matplotlib.figure.Figure.colorbar

    def spy(self, mappable, *a, **k):
        seen.append((mappable.norm.vmin, mappable.norm.vmax, k.get('label'), k.get('extend')))
        return real(self, mappable, *a, **k)

    monkeypatch.setattr(matplotlib.figure.Figure, 'colorbar', spy)
    top = np.asarray(matplotlib.colormaps['turbo'](1.0))
    shares = []                                               # the share of the drawn faces in the top colour
    real_poly = art3d.Poly3DCollection.__init__

    def spy_faces(self, verts, *a, **k):
        fc = np.asarray(k.get('facecolors'))
        shares.append(float(np.all(np.isclose(fc, top), axis=1).mean()))
        return real_poly(self, verts, *a, **k)

    monkeypatch.setattr(art3d.Poly3DCollection, '__init__', spy_faces)
    assert st.render(tmp_path / 'own.png').stat().st_size > 0
    assert st.render(tmp_path / 'fixed.png', vmax=250.0, scale=40).stat().st_size > 0
    low = r['von_mises_design_mpa'] / 2                       # below the beam's own peak: clipped to the top colour
    assert st.render(tmp_path / 'clipped.png', vmax=low, scale=40).stat().st_size > 0
    assert seen[0][1] == pytest.approx(r['von_mises_design_mpa']) and seen[0][3] == 'neither'
    assert seen[1][:2] == (0, 250.0) and 'fixed scale 0-250' in seen[1][2] and seen[1][3] == 'neither'
    assert seen[2][1] == pytest.approx(low) and seen[2][3] == 'max' and 'this design' in seen[2][2]
    assert shares[1] == 0.0                                   # nothing in the beam reaches 250 MPa
    assert shares[0] < shares[2] < 1.0                        # half its design stress: more of it at the top, not all
    assert st.result == before
    for bad in (0, -1, float('nan')):
        with pytest.raises(ValueError):
            st.render(tmp_path / 'bad.png', vmax=bad)
