# Rendered joint motion validation

`cad-agent motion-trace` compares actual renderer landmarks with independent mechanical intent. It complements
`cad-agent gates --only motion`: that gate poses CAD bodies and checks interference; it does not execute a
browser's scene graph or verify how exported meshes were recentered.

## Reference and capture

Identify the active assembly revision and mechanism before selecting a reference. Check driven and passive
joints, component ownership and loop closures. A retired reference can agree with its own capture. When a
reviewed `contract_sha256» is available for the intended revision, pass `--expect-contract-sha256 HEX»
to both `--poses-only» and validation. Take it from the independently selected record. A mismatch exits
with code 2 and leaves existing output untouched. Never consume output from a failed invocation.

Keep two independent paths. Derive the reference axes, home landmarks and component ownership from CAD source
or inspected geometry. Capture observations by applying the actual scene's world matrices to actual mesh vertices.
Do not generate observed points with the validator, and do not reuse a suspect animation manifest as the oracle.
Record the source revision and export hashes in `reference` and `capture_source`, with the full capture procedure in
the product repository. Content SHA-256 hashes of both JSON inputs are included in the report.

An axis passing through the origin, a symmetric wheel, or a screenshot at zero degrees can conceal a pivot error.
Use offset datums, landmarks on and off the shaft, all moving components, and stationary housings. A motor housing
belongs to the support's joint, while its rotor may belong to a shaft joint. Names alone cannot establish ownership.

For an imported robot description, make a frame/limit inventory before deriving the contract:

- Identify sensor, estimator, model and renderer bases independently; record each basis conversion and motor sign.
- Distinguish a stator anchor, a rotating wheel frame and the actual contact geometry. A named contact frame need
  not lie on the collision surface.
- Record why each limit exists: cable travel, self-contact, a continuous rating, a short peak or a software choice.
- Before a separate dynamics study, label mass/inertia inputs as measured, calculated, estimated or artificial.

These review prompts come from Caron and Tordjman--Levavasseur's
[Upkie description](https://github.com/upkie/upkie_description/tree/94735fbe6137276a41de0ff4cc04d2e533fa9e33)
and its linked [kinematics documentation](https://github.com/upkie/upkie/blob/68bf2c6bc097140cce40b6893b548d73a0fe7a95/docs/kinematics.md),
read on 2026-11-10. They do not prescribe Upkie's values for another robot or validate its dynamics.

Contract JSON (the example is one shaft and a fixed mount):

```json
{
  "schema_version": 1,
  "length_unit": "mm",
  "frame": "assembly-home",
  "reference": "CAD revision and source datum/mesh hashes recorded here",
  "joints": {
    "shaft": {"parent": null, "pivot": [40, 20, 30], "axis": [1, 0, 0], "range_deg": [0, 360]}
  },
  "components": {
    "rotor": {"joint": "shaft", "points": [[40, 20, 30], [41, 20, 30], [40, 22, 30], [40, 20, 33]]},
    "mount": {"joint": null, "points": [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]}
  }
}
```

Every joint's pivot and axis, and every home landmark, use the **same assembly home frame**. Parent axes carry
child axes as the parent turns; child pivots are not parent-local offsets. Matrices compose as
`parent_motion × rotation_about_home_axis`. Each range is increasing and includes zero, the CAD as-modelled
pose. Rotations are right-handed degrees; axes are normalized. `parent` and component `joint` are explicit,
including `null`. Every joint must carry captured components, directly or through descendants.

**Closed loops** (a four-bar, a five-bar leg) cannot be a tree, and sampling each of their joints alone gives poses
the linkage cannot reach. Cut the loop at one pin and give the joints a tree of parents. Then declare the loop:

```json
"loops": {"leg": {"closes": ["knee_c", "knee_d"], "pin": [0, -54.27, 10], "inputs": ["hip_a", "hip_b"]}}
```

`closes` names the two joints whose links meet at `pin` (home frame). Each runs back through its parents to where
the two chains meet: one or two joints each, so three in a four-bar and four in a five-bar. The first joint of a
two-joint chain is an input. The loop's axes must be parallel. Its other joints follow from the link lengths
(`cadagent.mechanical.linkages`), on the assembly the loop has at home. They also stay on its home circuit: the
inputs it reaches from home without coming apart. A double rocker, for example, also closes in a mirror-image range
that it cannot reach. Required poses sample each input over the span its circuit reaches, every input against every
other, and skip the combinations that cannot close or lie on another circuit. The report lists the span and the
skipped combinations. A solved angle outside its joint's range is a contract error. Each sample's angles must put
both chains' ends on the solved pin to the position tolerance: the `loop-pose` check. A renderer that leaves the loop
open, or assembles it the other way, fails there even if its landmarks match the angles it reported. A sample whose
inputs cannot close, or lie on another circuit, fails too.

Each component needs at least four affinely independent (noncoplanar) ordered landmarks. For a solid, select
actual mesh vertices spanning three dimensions and include extreme/shaft-adjacent points. Four landmarks identify
a rigid transform; additional vertices expose geometry/deformation errors. A zero-thickness surface needs
independent frame markers to constrain the missing dimension; mark that evidence limitation. Bounding-box corners
are valid frame probes only when transformed by the actual object's matrix, and do not validate the mesh shape.

Capture JSON:

```json
{
  "schema_version": 1, "length_unit": "mm", "frame": "assembly-home",
  "capture_source": "renderer revision, export hashes and capture procedure",
  "samples": [
    {"id": "home", "angles_deg": {"shaft": 0}, "components": {
      "rotor": [[40, 20, 30], [41, 20, 30], [40, 22, 30], [40, 20, 33]],
      "mount": [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]
    }}
  ]
}
```

This one-sample example intentionally fails coverage. Generate all required input poses:

```sh
cad-agent motion-trace reference.json --poses-only --output poses.json
# Drive the real renderer with poses.json and write capture.json.
cad-agent motion-trace reference.json capture.json --tolerance-mm 0.01 --output motion-report.json
```

The command needs no project config or CAD extra. Python callers use
`cadagent.mechanical.motion_trace.required_poses(contract)` and
`cadagent.mechanical.motion_trace.validate_motion_trace(contract, trace)`. Exit 0 means all supplied landmarks match and
required poses are present; exit 1 means mismatches or incomplete coverage; exit 2 means malformed/unreadable evidence.
A failed/malformed command must fail the calling build step.

Convert observations explicitly from renderer units and world coordinates to reference mm and assembly-home
coordinates. Remove only the known scene placement/basis conversion, retaining all articulated movement. Use
actual applied joint state, not merely requested controls. Force world matrices current before reading them;
capture after load/animation settling. Disable explosions only for normal assembly checks, then separately verify
explosion reset. Record all joints and all components in every sample, in the same landmark order.

## Coverage and diagnosis

Required poses include home, each joint's limits and at least three interior values with no gap over 90 degrees,
and non-home ancestor/child combinations. Multi-turn ranges cannot alias every required pose to full turns.
Ranges needing more than 4096 intervals are rejected: test bounded cycles. Add simultaneous independent-joint
motion, real firing, stop/start, repeated cycles, stage transitions and emergency recovery captures as applicable.
The minimum protocol cannot decide which application events or simultaneous loads matter.

The report gives the worst point error, sample and point index for every component, plus inferred pivot-anchor
drift and radial drift. A fixed housing must match its parent's transform; a rotor must remain on its declared
axis while its off-axis landmarks turn. The verdict compares full expected positions, so a wrong axis can fail
even when distances within the mesh and its shaft point remain constant. Anchor/radius metrics diagnose errors;
they do not replace the full comparison.

Choose the position tolerance before inspecting results, based on export precision and expected error scale.
The default is 0.01 mm; it is not a universal manufacturing tolerance. Tighten the sample spacing where geometry
or clearance requires it, and retain the CAD motion/containment checks. A sampled kinematic match does not prove
continuous collision clearance, dynamic forces, speed, timing, physical fit, or hardware safety.

## Regression proof

Break the renderer deliberately and demonstrate the check fails: offset a pivot while preserving home placement,
change an axis/sign, lose a parent, spin a stationary housing, and introduce a unit/basis mismatch. For a loop, also
pose its joints as a serial chain and on the other assembly. Restore the
correct implementation and retain the negative test. `tests/mechanical/test_motion_trace.py` exercises these classes with an
independent analytic fixture; product tests must also capture their actual exported geometry and renderer.
