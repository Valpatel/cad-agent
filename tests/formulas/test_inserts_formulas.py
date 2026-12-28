"""Threaded inserts and compression limiters (#230): the closed forms in cadagent.formulas.inserts and .limiters,
each against a hand-worked golden vector and an independent derivation (the same-material press fit, a spring
chain solved directly, the torque split of Shigley's own equation)."""
import math

import pytest

from cadagent import formulas as fx
from cadagent.manufacturing import process as pp

MM = 1e-3


# ----------------------------------------------------------------------------- the screw and the annulus

def test_proof_load_is_the_stress_area_times_the_class_proof_strength():
    # M3 x 0.5: As = pi/4 (3 - 0.9382 x 0.5)^2 = 5.0308 mm^2; class 12.9 proof strength 970 MPa -> 4880 N
    assert fx.proof_load(3 * MM, 0.5 * MM, 970e6) == pytest.approx(4879.9, abs=0.1)
    # M5 x 0.8: As = 14.18 mm^2 -> 13 755 N; M8 x 1.25: 36.6 mm^2 -> 35 503 N
    assert fx.proof_load(5 * MM, 0.8 * MM, 970e6) == pytest.approx(13755, rel=1e-3)
    assert fx.proof_load(8 * MM, 1.25 * MM, 970e6) == pytest.approx(35503, rel=1e-3)
    for bad in [(0, 0.5 * MM, 970e6), (3 * MM, 0.5 * MM, 0.0), (3 * MM, -1.0, 970e6)]:
        with pytest.raises(ValueError):
            fx.proof_load(*bad)


def test_annulus_stress_is_load_over_area():
    # 1000 N on a 6 mm head over a 3.2 mm hole: pi/4 (36 - 10.24) = 20.232 mm^2 -> 49.43 MPa
    assert fx.annulus_stress(1000.0, 6 * MM, 3.2 * MM) == pytest.approx(49.427e6, rel=1e-4)
    assert fx.annulus_stress(1000.0, 4 * MM, 0.0) == pytest.approx(1000.0 / (math.pi * 4e-6), rel=1e-12)
    assert fx.annulus_stress(0.0, 6 * MM, 3.2 * MM) == 0.0
    for bad in [(-1.0, 6 * MM, 3 * MM), (1.0, 3 * MM, 3 * MM), (1.0, 6 * MM, -1.0), (1.0, math.nan, 3 * MM)]:
        with pytest.raises(ValueError):
            fx.annulus_stress(*bad)


# ----------------------------------------------------------------------------- the limiter

def test_limiter_stack_stacks_the_tolerances_worst_case():
    r = fx.limiter_stack(5.0 * MM, 4.9 * MM, 0.05 * MM, 0.1 * MM)
    assert r["standout"]["nominal"] == pytest.approx(0.1 * MM)
    assert r["standout"]["low"] == pytest.approx(-0.05 * MM) and r["standout"]["high"] == pytest.approx(0.25 * MM)
    assert r["state"] == "either"
    assert fx.limiter_stack(5.2 * MM, 4.9 * MM, 0.05 * MM, 0.1 * MM)["state"] == "proud"
    assert fx.limiter_stack(4.7 * MM, 4.9 * MM, 0.05 * MM, 0.1 * MM)["state"] == "short"
    assert fx.limiter_stack(5 * MM, 5 * MM)["state"] == "either"          # exactly flush, no tolerance
    with pytest.raises(ValueError):
        fx.limiter_stack(5 * MM, 5 * MM, -0.1 * MM)


def test_a_short_limiter_loads_the_plastic_until_the_head_reaches_it():
    k = 2e7                                                               # N/m
    assert fx.limiter_plastic_load(0.0, k, 3000.0) == 0.0                # flush
    assert fx.limiter_plastic_load(-0.1 * MM, k, 3000.0) == 0.0          # proud
    assert fx.limiter_plastic_load(0.05 * MM, k, 3000.0) == pytest.approx(1000.0)
    assert fx.limiter_plastic_load(1.0 * MM, k, 3000.0) == 3000.0        # never reaches the limiter
    with pytest.raises(ValueError):
        fx.limiter_plastic_load(math.nan, k, 3000.0)


def test_frustum_stiffness_is_shigleys_cone_and_tends_to_the_column_when_thin():
    E, D, d = 3.0e9, 20.0 * MM, 18.0 * MM
    # a hand evaluation of Shigley's Eq. 8-19 at 30 degrees: x = 2 t tan 30 = 23.094 mm for t = 20 mm
    x = 2.0 * 20.0 * math.tan(math.radians(30.0))
    hand = math.pi * 3.0e9 * 18.0e-3 * math.tan(math.radians(30.0)) / math.log((x + 2.0) * 38.0 / ((x + 38.0) * 2.0))
    assert fx.frustum_stiffness(E, 20.0 * MM, D, d) == pytest.approx(hand, rel=1e-12)
    assert hand == pytest.approx(4.767e7, rel=1e-3)                    # 15.9 mm x E: 47.7 kN/mm
    column = E * math.pi / 4.0 * (D ** 2 - d ** 2) / (0.01 * MM)
    assert fx.frustum_stiffness(E, 0.01 * MM, D, d) == pytest.approx(column, rel=0.01)
    # a narrow ring on a thick member: the cone is several times the column
    assert fx.frustum_stiffness(E, 20.0 * MM, D, d) > 5 * E * math.pi / 4.0 * (D ** 2 - d ** 2) / (20.0 * MM)
    for bad in (dict(face_diameter=d), dict(half_angle=30.0), dict(thickness=0.0)):
        args = dict(modulus=E, thickness=20.0 * MM, face_diameter=D, hole_diameter=d) | bad
        with pytest.raises(ValueError):
            fx.frustum_stiffness(**args)


def test_press_fit_matches_the_same_material_closed_form():
    # one material: p = E delta / (2 R^3) (ro^2 - R^2)(R^2 - ri^2) / (ro^2 - ri^2), delta radial (Shigley 3-16)
    E, nu, d, D, di, dd = 2.5e9, 0.35, 5 * MM, 9 * MM, 3 * MM, 0.08 * MM
    R, ro, ri, delta = d / 2, D / 2, di / 2, dd / 2
    same = E * delta / (2 * R ** 3) * (ro ** 2 - R ** 2) * (R ** 2 - ri ** 2) / (ro ** 2 - ri ** 2)
    assert fx.press_fit_pressure(dd, d, D, E, nu, E, nu, di) == pytest.approx(same, rel=1e-12)
    # a rigid tube in plastic: only the hub term, p = delta / (R/E ((ro^2 + R^2)/(ro^2 - R^2) + nu))
    rigid = fx.press_fit_pressure(dd, d, D, E, nu, 1e30, 0.3, di)
    assert rigid == pytest.approx(delta / (R / E * ((ro ** 2 + R ** 2) / (ro ** 2 - R ** 2) + nu)), rel=1e-12)
    # golden: a steel tube (200 GPa, 0.29) of 5 x 3.2 mm in a 9 mm plastic boss (2.5 GPa, 0.35), 0.1 mm interference
    p = fx.press_fit_pressure(0.1 * MM, 5 * MM, 9 * MM, 2.5e9, 0.35, 200e9, 0.29, 3.2 * MM)
    assert p == pytest.approx(22.035e6, rel=1e-4)
    assert fx.press_fit_force(p, 5 * MM, 4 * MM, 0.3) == pytest.approx(0.3 * p * math.pi * 5 * MM * 4 * MM)
    assert fx.press_fit_pressure(0.0, d, D, E, nu, E, nu) == 0.0
    for bad in [dict(interference=-1e-5), dict(hub_outer_diameter=d), dict(shaft_inner_diameter=d),
                dict(hub_poisson=0.5), dict(shaft_modulus=0.0)]:
        args = dict(interference=dd, diameter=d, hub_outer_diameter=D, hub_modulus=E, hub_poisson=nu,
                    shaft_modulus=E, shaft_poisson=nu, shaft_inner_diameter=di)
        with pytest.raises(ValueError):
            fx.press_fit_pressure(**{**args, **bad})


def test_preload_retained_matches_a_spring_chain_solved_directly():
    # screw kb and plastic km in series at a fixed total stretch; the plastic's stiffness falls to r km
    kb, km, F0 = 4e7, 1e7, 2000.0
    total = F0 / kb + F0 / km
    for r in (0.0, 0.3, 0.6, 1.0):
        F = total / (1 / kb + 1 / (r * km)) if r > 0 else 0.0
        assert fx.preload_retained(r, km / kb) == pytest.approx(F / F0, abs=1e-12)
    assert fx.preload_retained(0.5, 0.0) == 0.5                            # a soft member passes its relaxation on
    assert fx.preload_retained(0.5, 1e9) == pytest.approx(1.0, abs=1e-8)   # a rigid one keeps it
    with pytest.raises(ValueError):
        fx.preload_retained(1.2, 0.25)


def test_a_limiter_keeps_its_own_share_and_the_plastic_relaxes():
    assert fx.preload_retained_limited(0.0, 3000.0, 0.4) == 1.0           # flush or proud: nothing in the plastic
    assert fx.preload_retained_limited(3000.0, 3000.0, 0.4) == pytest.approx(0.4)   # never reached the limiter
    assert fx.preload_retained_limited(1000.0, 3000.0, 0.4) == pytest.approx((2000 + 400) / 3000)
    with pytest.raises(ValueError):
        fx.preload_retained_limited(4000.0, 3000.0, 0.4)
    with pytest.raises(ValueError):
        fx.preload_retained_limited(1000.0, 3000.0, 0.4, screw_stiffness=1e8)    # all three stiffnesses or none


def test_the_screw_limiter_and_plastic_solved_as_three_springs():
    # an independent solve: the screw (kb) in series with the limiter (kl) and the plastic (kp) side by side; the
    # plastic was squeezed s before the head landed. Fix the total length, drop the plastic to r kp, solve again.
    kb, kl, kp, r, s = 1.2e8, 9.0e8, 2.0e7, 0.59, 0.05e-3
    F0 = 6000.0
    # before: F0 = kl x + kp (s + x), so x (the shared squeeze after landing) = (F0 - kp s) / (kl + kp)
    x = (F0 - kp * s) / (kl + kp)
    Fpl = kp * (s + x)
    total = F0 / kb + x                                     # screw stretch plus the members' squeeze
    # after: kb (total - x') = kl x' + r kp (s + x')
    x2 = (kb * total - r * kp * s) / (kb + kl + r * kp)
    F1 = kb * (total - x2)
    assert fx.preload_retained_limited(Fpl, F0, r, kb, kl, kp) == pytest.approx(F1 / F0, rel=1e-12)
    # the bound without the stiffnesses loses more; a head that never landed (kl = 0) is the plain two-spring case
    assert fx.preload_retained_limited(Fpl, F0, r) < F1 / F0
    assert fx.preload_retained_limited(F0, F0, r, kb, 0.0, kp) == pytest.approx(fx.preload_retained(r, kp / kb),
                                                                                rel=1e-12)


# ----------------------------------------------------------------------------- the insert

def test_displaced_volume_is_a_volume_balance():
    # McMaster 94459A140 (M3 x 5.7): 42.13 mm^3 of brass over 5.74 mm, its CAD's bore 2.35 mm. In a 4.0 mm hole it
    # leaves 5.10 mm^3 of the knurl's valleys empty; in a 3.8 mm hole it pushes 1.93 mm^3 aside.
    V, db, L = 42.13e-9, 2.35 * MM, 5.74 * MM
    assert fx.insert_displaced_volume(V, 4.0 * MM, db, L) == pytest.approx(-5.1045e-9, abs=0.001e-9)
    assert fx.insert_displaced_volume(V, 3.8 * MM, db, L) == pytest.approx(1.9283e-9, abs=0.001e-9)
    with pytest.raises(ValueError):
        fx.insert_displaced_volume(V, 2.0 * MM, db, L)


def test_overflow_is_the_pocket_below_the_insert():
    # a 4.0 mm hole 6.5 mm deep under a 5.7 mm insert: pi/4 x 16 x 0.8 = 10.05 mm^3
    assert fx.overflow_volume(4 * MM, 6.5 * MM, 5.7 * MM) == pytest.approx(10.053e-9, rel=1e-4)
    assert fx.overflow_volume(4 * MM, 5.0 * MM, 5.7 * MM) == 0.0


def test_shear_force_and_torque_are_the_cylinder_times_c():
    D, L, tau, c = 4.72 * MM, 5.7 * MM, 15.5e6, 0.8
    area = math.pi * D * L
    assert fx.insert_shear_force(D, L, tau, c) == pytest.approx(c * tau * area, rel=1e-12)
    assert fx.insert_shear_torque(D, L, tau, c) == pytest.approx(c * tau * area * D / 2, rel=1e-12)
    # golden: 0.8 x 15.5 MPa x pi x 4.72 x 5.7 mm^2 = 1048.1 N; times 2.36 mm = 2.4735 N m
    assert fx.insert_shear_force(D, L, tau, c) == pytest.approx(1048.1, abs=0.1)
    assert fx.insert_shear_torque(D, L, tau, c) == pytest.approx(2.4735, abs=1e-4)
    for bad in [(0, L, tau, c), (D, L, tau, 0.0), (D, L, -tau, c)]:
        with pytest.raises(ValueError):
            fx.insert_shear_force(*bad)


@pytest.mark.parametrize("recess,tol,frm,path", [
    (0.3 * MM, 0.05 * MM, "joint face", "jack-out"),
    (0.0, 0.05 * MM, "joint face", "through-insert"),
    (0.04 * MM, 0.05 * MM, "joint face", "jack-out"),        # any recess jacks out: the tolerance is proud only
    (-0.04 * MM, 0.05 * MM, "joint face", "through-insert"),
    (-0.2 * MM, 0.05 * MM, "joint face", "through-insert"),
    (1.0 * MM, 0.0, "far side", "seat"),
])
def test_clamp_path_follows_where_the_insert_sits(recess, tol, frm, path):
    r = fx.insert_clamp_path(recess, tol, frm)
    assert r["path"] == path
    assert r["knurl_preload"] == (1.0 if path == "jack-out" else 0.0)
    assert r["why"] and r["instead"]


def test_clamp_path_refuses_what_it_cannot_place():
    with pytest.raises(ValueError):
        fx.insert_clamp_path(0.0, 0.0, "far side")         # no shoulder in front of it
    with pytest.raises(ValueError):
        fx.insert_clamp_path(0.1 * MM, 0.0, "sideways")
    with pytest.raises(ValueError):
        fx.insert_clamp_path(math.nan)


def test_insert_limited_torque_splits_the_torque_as_shigley_does():
    d, p = 3 * MM, 0.5 * MM
    Fp = fx.proof_load(d, p, 970e6)
    r = fx.insert_limited_torque(d, p, "through-insert", 800.0, 0.5, Fp, (0.15, 0.25), (0.15, 0.25))
    # the thread's share: K with no collar friction over K, at the most thread and least collar friction
    share = fx.nut_factor(d, p, 0.25, 0.0) / fx.nut_factor(d, p, 0.25, 0.15)
    assert r["thread_share"] == pytest.approx(share, rel=1e-12)
    # the same share from Shigley's thread-torque equation written out
    dm = d - 0.649519 * p
    lam, sec = p / (math.pi * dm), 1 / math.cos(math.radians(30))
    thread = dm / 2 * (lam + 0.25 * sec) / (1 - 0.25 * lam * sec)
    assert share == pytest.approx(thread / (thread + 0.15 * 0.625 * d), rel=1e-12)
    assert r["ceilings"]["torque_out"] == pytest.approx(0.5 / (2.0 * share))
    assert r["ceilings"]["screw"] == pytest.approx(fx.nut_factor(d, p, 0.15, 0.15) * Fp * d)
    assert "jack_out" not in r["ceilings"] and r["governed_by"] == "torque_out"
    lo, hi = r["preload"]["low"], r["preload"]["high"]
    assert lo < hi and hi == pytest.approx(r["torque"] / (r["nut_factor"]["low"] * d))


def test_jack_out_takes_the_preload_and_the_thread_torque_together():
    d, p, Fout, Tout = 3 * MM, 0.5 * MM, 800.0, 0.5
    Fp = fx.proof_load(d, p, 970e6)
    r = fx.insert_limited_torque(d, p, "jack-out", Fout, Tout, Fp, (0.15, 0.25), (0.15, 0.25))
    T, k_lo = r["torque"], r["nut_factor"]["low"]
    assert r["governed_by"] == "jack_out"
    # at that torque the linear interaction sits exactly on 1 / margin
    assert (T / (k_lo * d)) / Fout + T * r["thread_share"] / Tout == pytest.approx(0.5, rel=1e-12)
    seated = fx.insert_limited_torque(d, p, "seat", Fout, Tout, Fp, (0.15, 0.25), (0.15, 0.25))
    assert T < seated["torque"]
    # a weak screw governs
    assert fx.insert_limited_torque(d, p, "seat", Fout, 50.0, 10.0)["governed_by"] == "screw"



def test_jack_out_leaves_room_for_the_separating_load():
    d, p, Fout, Tout, sep = 3 * MM, 0.5 * MM, 800.0, 0.5, 150.0
    Fp = fx.proof_load(d, p, 970e6)
    r = fx.insert_limited_torque(d, p, "jack-out", Fout, Tout, Fp, (0.15, 0.25), (0.15, 0.25), separating_load=sep)
    T, k_lo = r["torque"], r["nut_factor"]["low"]
    # the preload, the separating load and the thread torque together sit exactly on 1 / margin
    assert (T / (k_lo * d) + sep) / Fout + T * r["thread_share"] / Tout == pytest.approx(0.5, rel=1e-12)
    assert T < fx.insert_limited_torque(d, p, "jack-out", Fout, Tout, Fp, (0.15, 0.25), (0.15, 0.25))["torque"]
    with pytest.raises(ValueError):                         # no torque leaves room for it
        fx.insert_limited_torque(d, p, "jack-out", Fout, Tout, Fp, separating_load=400.0)


@pytest.mark.parametrize("bad", [dict(path="sideways"), dict(pull_out=0.0), dict(margin=0.5),
                                 dict(thread_friction=(0.3, 0.1)), dict(collar_friction=0.2),
                                 dict(flank_angle=60.0)])
def test_insert_limited_torque_refuses_what_it_cannot_compute(bad):
    args = dict(diameter=3 * MM, pitch=0.5 * MM, path="seat", pull_out=800.0, torque_out=0.5, proof_load=4880.0)
    with pytest.raises(ValueError):
        fx.insert_limited_torque(**{**args, **bad})


# ----------------------------------------------------------------------------- the face under a head or washer (#292)

def test_bearing_area_is_the_annulus_outside_the_hole_and_its_chamfer():
    # an ISO 4762 M3 head (dw 5.07 mm) on a 3.4 mm hole: pi/4 (5.07^2 - 3.4^2) = pi/4 (25.7049 - 11.56) = 11.1094 mm^2
    assert fx.bearing_area(5.07 * MM, 3.4 * MM) / MM ** 2 == pytest.approx(11.1094, abs=1e-4)
    # a 0.3 mm chamfer widens the hole to 4.0 mm: pi/4 (25.7049 - 16) = 7.6222 mm^2
    assert fx.bearing_area(5.07 * MM, 3.4 * MM, 0.3 * MM) / MM ** 2 == pytest.approx(7.6222, abs=1e-4)
    # a chamfer that reaches the head's edge leaves nothing to bear on
    assert fx.bearing_area(5.07 * MM, 3.4 * MM, 1.0 * MM) == 0.0
    for bad in [(0.0, 3.4 * MM), (5.07 * MM, -1.0), (5.07 * MM, 3.4 * MM, -0.1 * MM)]:
        with pytest.raises(ValueError):
            fx.bearing_area(*bad)


# the issue's M3 joint (#292): an ISO 7089 M3 washer (d2 min 6.64, h min 0.45 mm) on the end of a 4.72 mm insert, under a
# 3 +/- 0.1 mm PLA lid (E 2160 MPa through its layers) with a 3.4 mm hole, at PLA's 78.06 MPa / 2, the washer's 640 MPa / 2
W = dict(support_diameter=4.72 * MM, washer_outside=6.64 * MM, washer_thickness=0.45 * MM, hole_diameter=3.4 * MM,
         plastic_modulus=2160e6, plastic_thickness=2.9 * MM, washer_modulus=207e9, pressure=78.06e6 / 2,
         washer_strength=640e6 / 2)


def _beam(w):
    """The same beam solved by quadrature, from y = exp(-beta x)(cos beta x + sin beta x), independently of the
    closed-form integrals."""
    beta = (w["plastic_modulus"] / w["plastic_thickness"] / (4 * w["washer_modulus"] * w["washer_thickness"] ** 3 / 12)) \
        ** 0.25
    f = lambda x: math.exp(-beta * x) * (math.cos(beta * x) + math.sin(beta * x))  # noqa: E731

    def simpson(g, a, n=2000):
        h = a / n
        return h / 3 * (g(0) + g(a) + sum((4 if i % 2 else 2) * g(i * h) for i in range(1, n)))
    return beta, f, simpson


def test_washer_bearing_matches_the_beam_by_quadrature():
    r = fx.washer_bearing(**W)
    beta, f, simpson = _beam(W)
    assert r["spread_length"] == pytest.approx(1 / beta, rel=1e-12)
    assert 1 / beta / MM == pytest.approx(1.705, abs=1e-3)          # the bed's spread, hand-worked
    a = r["used"]
    rs = W["support_diameter"] / 2
    area = math.pi / 4 * (W["support_diameter"] ** 2 - W["hole_diameter"] ** 2) + \
        2 * math.pi * (rs * simpson(f, a) + simpson(lambda x: x * f(x), a))
    assert r["area"] == pytest.approx(area, rel=1e-9)
    # here the washer's bending stops it: at the overhang that bears, the stress at the insert's edge is the
    # allowed 320 MPa (6 p M / h^2, M the pressure's moment about that edge per unit length of it, the pressure at
    # radius rs + x on a ring (rs + x) / rs as long)
    assert r["by"] == "bending" and r["bending_stress"] == pytest.approx(320e6, rel=1e-9)
    ring = simpson(lambda x: x * f(x) * (rs + x) / rs, a)
    assert 6 * W["pressure"] * ring / W["washer_thickness"] ** 2 == pytest.approx(320e6, rel=1e-6)
    # as a strip of unit width the moment would be 1.2 x smaller: the ring's weight matters
    assert ring / simpson(lambda x: x * f(x), a) == pytest.approx(1.18, abs=0.02)
    # 0.70 of its 0.96 mm overhang bears: 19.8 mm^2 against the bare insert ring's pi/4 (4.72^2 - 3.4^2) = 8.42 mm^2
    assert r["overhang"] / MM == pytest.approx(0.96, abs=1e-9) and r["used"] / MM == pytest.approx(0.705, abs=1e-3)
    assert r["area"] / MM ** 2 == pytest.approx(19.84, abs=0.01)
    assert r["outside"] == pytest.approx(math.sqrt(4 * r["area"] / math.pi + W["hole_diameter"] ** 2), rel=1e-12)


def test_a_stiff_washer_bears_over_its_whole_face_and_a_long_one_lifts_off():
    # thick and short: the whole annulus, pi/4 (d2^2 - dh^2)
    stiff = fx.washer_bearing(**{**W, "washer_thickness": 5 * MM, "washer_strength": 1e12})
    assert stiff["by"] == "washer" and stiff["used"] == stiff["overhang"]
    assert stiff["area"] == pytest.approx(math.pi / 4 * (6.64 ** 2 - 3.4 ** 2) * MM ** 2, rel=2e-3)
    # thin and wide on a thin, stiff bed: past 3 pi / (4 beta) the bed would pull, so the washer lifts off there
    wide = fx.washer_bearing(**{**W, "washer_outside": 40 * MM, "plastic_thickness": 0.5 * MM, "washer_strength": 1e12})
    beta = 1 / wide["spread_length"]
    assert wide["by"] == "lift-off" and wide["used"] == pytest.approx(3 * math.pi / (4 * beta), rel=1e-12)
    # no overhang (a support as wide as the washer, or wider): the washer's own face, pressed flat
    flat = fx.washer_bearing(**{**W, "support_diameter": 7.0 * MM})
    assert flat["overhang"] == 0 and flat["area"] == pytest.approx(math.pi / 4 * (6.64 ** 2 - 3.4 ** 2) * MM ** 2)
    with pytest.raises(ValueError):
        fx.washer_bearing(**{**W, "hole_diameter": 7.0 * MM})


# ----------------------------------------------------------------------------- the printed hole (#323 phase 7)
# Golden vectors from the sources' own numbers: Nophead's Polyholes (2011) and the RepRap wiki's Arc Compensation table.

# The wiki's table for a 0.5 mm track, R -> r in mm, printed to two decimals (read 2026-11-04).
ARC_TABLE_T05 = [(1, 1.28), (1.5, 1.77), (2, 2.27), (2.5, 2.76), (3, 3.26), (3.5, 3.76), (4, 4.26), (4.5, 4.76),
                 (5, 5.26), (5.5, 5.76), (6, 6.26), (6.5, 6.75), (7, 7.25), (7.5, 7.75), (8, 8.25), (8.5, 8.75),
                 (9, 9.25), (9.5, 9.75), (10, 10.25)]


def test_facet_diameter_reproduces_nophead_s_faceting_error():
    # "You need 10 vertices to reduce the error to 5% and 22 for 1%"
    assert 1 - fx.facet_diameter(1.0, 10) == pytest.approx(0.0489, abs=1e-4)          # about 5 %
    assert 1 - fx.facet_diameter(1.0, 22) == pytest.approx(0.0102, abs=1e-4)          # about 1 %
    rule = pp.profile("fdm").verified_rule("fdm-hole-facets-nophead")                 # the stored expression, too
    for facets, error in ((10, 0.0489), (22, 0.0102)):
        assert 1 - 4.0 / rule.limit(D=4.0, facets=facets).value == pytest.approx(error, abs=1e-4)
    assert fx.facet_diameter(4.2 * MM, 4) == pytest.approx(4.2 * MM * math.sqrt(0.5), rel=1e-12)   # a square's flats
    for bad in [(4 * MM, 2), (4 * MM, 3.0), (4 * MM, True), (0.0, 12)]:
        with pytest.raises(ValueError):
            fx.facet_diameter(*bad)


def test_polyhole_takes_twice_the_size_in_mm_and_puts_the_flats_on_the_hole():
    assert fx.polyhole(1 * MM) == {"facets": 3, "diameter": pytest.approx(2 * MM, rel=1e-12)}   # 1 / cos 60
    four = fx.polyhole(4 * MM)
    assert four["facets"] == 8 and four["diameter"] == pytest.approx(4.32957 * MM, rel=1e-5)
    assert fx.polyhole(10.5 * MM)["facets"] == 21
    for d in (1.0, 2.5, 4.0, 6.0, 10.5):
        p = fx.polyhole(d * MM)
        assert fx.facet_diameter(p["diameter"], p["facets"]) == pytest.approx(d * MM, rel=1e-12)


def test_planted_defect_polyhole_rounds_halves_up_as_openscad_does():
    # 3.25 mm -> 2 d = 6.5: OpenSCAD's round() gives 7. Python's round() (to even) would give 6, a planted defect the
    # golden vector catches.
    assert fx.polyhole(3.25 * MM)["facets"] == 7
    assert round(6.5) == 6                                  # what a port with Python's round would have drawn


def test_arc_path_radius_reproduces_the_wiki_s_table():
    for R, r in ARC_TABLE_T05:
        assert fx.arc_path_radius(R * MM, 0.5 * MM) / MM == pytest.approx(r, abs=0.005), R
        # the stored rule gives the diameter to draw: the table's path, less half a track on each side
        drawn = pp.profile("fdm").verified_rule("fdm-hole-arc-floor-reprap").limit(D=2 * R, track=0.5).min
        assert drawn == pytest.approx(2 * r - 0.5, abs=0.01), R


def test_planted_defect_the_straight_wall_offset_misses_the_table():
    # r = R + t / 2 is right for a straight wall; at R = 1 mm it gives 1.25, where the table says 1.28
    assert abs((1 + 0.25) - ARC_TABLE_T05[0][1]) > 0.02
    assert abs(fx.arc_path_radius(1 * MM, 0.5 * MM) / MM - ARC_TABLE_T05[0][1]) <= 0.005


def test_arc_printed_diameter_is_the_same_balance_solved_the_other_way():
    # a path at R + t / 2 leaves an edge Re for which the compensated path is that same R + t / 2
    for D, t in ((4.2, 0.45), (3.46, 0.8), (8.0, 0.6)):
        De = fx.arc_printed_diameter(D * MM, t * MM)
        assert fx.arc_path_radius(De / 2, t * MM) == pytest.approx(D * MM / 2 + t * MM / 2, rel=1e-12)
        assert De == pytest.approx(math.sqrt(D * D - t * t) * MM, rel=1e-12)
    assert 4.2 - fx.arc_printed_diameter(4.2 * MM, 0.45 * MM) / MM == pytest.approx(0.0242, abs=1e-4)
    with pytest.raises(ValueError):
        fx.arc_printed_diameter(0.4 * MM, 0.45 * MM)
