# Common issues in CAD design reviews

These mistakes recur in printed parts and assemblies. The list comes from real projects, and each entry links the
lesson that recorded it. Every review walks this list, whoever wrote the design and however small the change:

1. Run `cad-agent all`. Every row in the report must pass. A row that fails, is stale or did not run is a finding,
   never a footnote.
2. Then go through every **Review** part of the rows below. No automatic check covers those, so look at the model, the
   renders and the sources yourself. Say in the review which ones you checked and how.

`cad-agent pitfalls` prints the same list by coverage: what a check catches, what it catches only in part, and what only
a review catches. Some checks run only when the project declares something or calls them; it says which.

```mermaid
flowchart TD
    A["cad-agent all"] -->|"every row passes"| R["walk the Review rows<br/>model, renders, sources"]
    A -->|"fails, stale<br/>or did not run"| F["finding"]
    R -->|"something is off"| F
    R -->|"all checked, said how"| P["review can pass"]
    F --> N["new kind of mistake? add it to<br/>pitfalls.yaml, with the check<br/>that would catch it"]
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class A,R here
    class N near
    class F,P out
```

When a review finds a new kind of mistake, add it to [`docs/research/pitfalls.yaml`](../research/pitfalls.yaml), in the
same PR or in an issue, with the check that would catch it. The tables here are generated from that file by
`python -m cadagent.review.pitfalls`. Once a check exists, name it in the entry with the test that plants the defect.

## Geometry and modelling

<!-- pitfalls:geometry from docs/research/pitfalls.yaml; edit there -->

| Issue | How it shows up | Caught by | Lesson |
|---|---|---|---|
| **A feature added after the holes refills them**: a rib, boss, skirt or gusset unioned after the screw holes, counterbores, countersinks or insert bores were cut | The part is a valid watertight solid and every fit, strength and slice check passes, but a screw head will not seat and an insert will not go in. Found on a printed lid: stiffening ribs ran into the four socket-head counterbores | **Check:** `cad-agent holes` (the "Holes clear" rows, run by `all`): every cylindrical hole and countersink cone in each part's STEP is probed for material inside. Fix the build order so every hole is cut last, after all the added features. **Review:** the known misses, in a section view: a hole capped at one end reads as blind, a counterbore blocked right across with a hole cut through the block reads as a ledge (listed in the result), and a hole at least half covered from one side over its full depth reads as a slot end | [mechanical rules](../lessons/mechanical/design-rules.md) |
| A rib or boss ends on air: it was placed over a vent slot or an opening cut later | It looks attached in a render, but FEA puts the peak stress at the joint. A rib that is fully detached prints as a loose piece | **Check:** The "Printed parts" rows (one solid) catch a rib that is fully detached, and no other. **Review:** a section view at each rib end, and FEA for loaded parts | [mechanical rules](../lessons/mechanical/design-rules.md) |
| Coplanar or flush unions | Faces that only touch leave seams: two solids, a non-manifold edge, or an open STL | **Check:** The "Printed parts" rows (single solid, watertight). Overlap joined features by 1–2 mm | — |
| Parts collide, or a clearance was checked against a bounding box | It fits in the CAD assembly only because something was approximated or left out | **Check:** The assembly-access gate fails a part that shares volume with one already fitted, for each declared step; the motion gate fails a moving part that hits another; the project's clearance step (`cadagent.mechanical.clearance`) covers the poses it is given. The connectivity gate only warns of a contact nobody declared, unless `strict_interfaces` is set. **Review:** what is approximated or not drawn, and every hit: classify false positives explicitly | [verification](../lessons/review/verification-and-evidence.md) |
| Engraved or embossed text not fused before cutting | Floating islands; an open mesh | **Check:** The "Printed parts" rows (single solid, watertight) | [enclosure features](../lessons/mechanical/enclosure-features.md) |
| One weak feature fixed, its siblings left as they were | The same failure on the other three corners | **Review:** survey all similar features when one is found | [mechanical rules](../lessons/mechanical/design-rules.md) |

<!-- /pitfalls:geometry -->

![Section through a screw hole in two build orders: a rib unioned after the clearance hole and counterbore were cut refills both, and the hole check finds rib inside each; with the holes cut last, both are clear](../img/motion/rib-in-counterbore.svg)

*Why every hole is cut last: a rib unioned after the holes runs into the counterbore and the clearance hole, and `cad-agent holes` finds it inside both. An illustration of the counterbore plate in `tests/mechanical/test_holes.py`, in section; the volumes match the hole check's.*

### Try it: a rib beside a screw hole

Ribs are made to overlap the plate by 1 to 2 mm, so that the two fuse into one solid. Next to a screw hole that same
overlap fills the space for the screw's head. With the hole cut last, every position passes.

Switch the build order, move the rib and change the head: the material inside the hole is orange, and the row under
the controls is the one `cad-agent holes` puts in the report. The check measures from 0.05 mm inside the hole's wall,
so it finds a little less than the orange volume.

The numbers come from a browser port of the check for this one part. It is tested against the real check's rows for
127 parts built in CadQuery. The check reads the model, not a print: it does not say that the head seats, and it does
not measure room for the head or the tool above the plate.

It also has a blind spot you can reach here: an M3 countersink with the rib at 1.75 mm and 1.5 mm of overlap. The rib
leaves the countersink under 200° of wall, so the check does not count it as a hole, and passes the part with 12.75 mm³
of rib in it. The demo says so. Look at blocked holes in a section view.

<cad-hole-clearance order="before" seat="countersink" screw="M4" offset="3" overlap="1.5">
<img src="../img/fasteners/hole-clearance-explorer.svg" alt="Rib beside a screw hole, before its controls load: an M4 countersink in section with a 3 mm rib 3 mm from its axis. Added after the hole, the rib fills part of the countersink: the Holes clear check finds 11.95 mm³ inside and fails; with the hole cut last, the check passes" width="640" height="300">
</cad-hole-clearance>

From the starting part (M4 countersink, rib added after the hole), move the rib to 6 mm: it clears the countersink by
0.30 mm, so the wrong order passes too. Change the screw to M5, and it fails. Go back to M4 and the rib to 3 mm, then
set 2.5 mm of overlap: the rib also reaches the clearance hole, and the row lists both.

## Features that print or bend badly

<!-- pitfalls:making from docs/research/pitfalls.yaml; edit there -->

| Issue | How it shows up | Caught by | Lesson |
|---|---|---|---|
| Walls or ribs too thin to print or carry load | Weak parts; gaps in the slicer preview | **Check:** The wall gate (`gates`), for each part that declares its minimum wall. **Review:** FEA for loaded parts, since the gate measures thickness and not strength. A part with no declared wall is not measured; in a dossier the lint's `wall-undeclared` lists it | [simulation](../lessons/simulation/simulation-and-material.md) |
| Overhangs and unsupported bridges in the print orientation | Sagging or failed prints | **Check:** `cad-agent overhangs` lists each downward region flatter than 45° (`cadagent.geometry.downward_area` gives the total). It is a screen: it never fails a part, lists bridges that print fine, and `all` does not run it. **Review:** the slicer preview; find each "long bridging" warning in the G-code: many are internal bridges over sparse infill | [mechanical rules](../lessons/mechanical/design-rules.md), [printing without supports](../lessons/mechanical/printing-without-supports.md) |
| A sheet-metal flange, bend relief or hole too small or too near the bend | The flange cannot be held in the brake, the corner tears, or the hole pulls out of round | **Check:** `check_bends` and `feature_to_bend` in `cadagent.manufacturing.sheet_metal` ([sheet-metal rules](../research/manufacturing/sheet-metal.md)): each flange, relief and hole-to-bend distance against the cited rules and the shop's table, pass, warn or fail. **Review:** that every bend and hole was given to them: they judge the numbers a script passes, and nothing measures these in the model | — |
| Slender columns or insert bosses not tied into a wall | They crack or wobble when the screw is driven | **Review:** every boss and column has a load path; FEA | [mechanical rules](../lessons/mechanical/design-rules.md) |

<!-- /pitfalls:making -->

![A 0.9 mm FDM wall checked against five sources: Prusa's 0.45 mm and Protolabs Network's 0.8 mm pass, Xometry Europe's 0.75-1.0 mm range warns, Xometry Europe's three nozzle widths (1.2 mm) and Xometry US's 1.2-1.5 mm fail; the verdict is warn](../img/process/dfm-wall.svg)

*How thin is too thin depends on the source: [process checks](../process-checks.md) compare a 0.9 mm printed wall with
five published minimums. The wall gate needs your project to declare its own.*

## Bought parts, sources and assumptions

<!-- pitfalls:sources from docs/research/pitfalls.yaml; edit there -->

| Issue | How it shows up | Caught by | Lesson |
|---|---|---|---|
| **The wrong bought part**: a similar model, a guessed size, another revision | A printed lid 15 mm too short for the cooler that was actually fitted | **Review:** identify the exact part (vendor, part number, datasheet, photos) before sizing anything around it; record it | [simulation](../lessons/simulation/simulation-and-material.md) |
| A photo read in the wrong orientation, or a flow direction assumed | Features on the wrong side; a CFD with the fan blowing the wrong way | **Review:** record the user's observations (measurements, "the fan blows up") with the date, and check assumptions against them | [verify from source](../lessons/process/verify-from-source.md) |
| Connector windows sized from a bounding box or the board connector, not the mating plug | The cable's overmould does not fit | **Check:** `check_ports()` in `cadagent.mechanical.connectors`: windows from the modelled mating plug, plus a sweep check. **Review:** the plug's sizes against the cable you will use, and that every port was given to the check | [mechanical rules](../lessons/mechanical/design-rules.md), [cables](../lessons/wiring/cables-connectors-and-routing.md) |
| A vendor model used as if it were measured data | Hidden errors in mounting holes or heights | **Review:** say which bodies are proxies | [verify from source](../lessons/process/verify-from-source.md) |
| Vendor files committed or redistributed | A licence problem; a leak that cannot be undone | **Review:** the package and release include lists; fetch references with a script | [agent workflow](agent-workflow.md) |

<!-- /pitfalls:sources -->

![An RJ45 plug pushed in along its mating axis through two panel windows: through a window sized from the jack's bounding box the latch sweeps into the wall; through the window derived from the mated plug it clears by the 0.5 mm clearance](../img/motion/connector-window.svg)

*`cadagent.mechanical.connectors` sizes the window from the mated plug and sweeps the plug in along its mating axis. A window sized from the jack's bounding box is too short where the latch passes. An illustration of the RJ45 port in `tests/mechanical/test_connectors.py`, in section; the swept volumes match the connector check's.*

## Fasteners and assembly

<!-- pitfalls:assembly from docs/research/pitfalls.yaml; edit there -->

| Issue | How it shows up | Caught by | Lesson |
|---|---|---|---|
| Screw length from the wrong datum, or too little thread engagement | Strips, or bottoms out | **Check:** The fastener gate measures the stack, the engagement and the room under the tip in the model, for each declared screw. **Review:** screws that nobody declared; print a coupon, since the gate treats threads as envelopes and says nothing of pull-out | [fasteners](../lessons/mechanical/fasteners-and-assembly-access.md) |
| No tool access at the step where a fastener goes in | It cannot be assembled in the documented order | **Check:** The assembly-access and fastener gates sweep each declared tool to its screw at the step that drives it. **Review:** screws that nobody declared, the assembly-step renders, and room for a hand | [fasteners](../lessons/mechanical/fasteners-and-assembly-access.md) |
| A part that touches nothing, or hovers off the part it should sit on | The assembly render looks right, but nothing holds the part | **Check:** The connectivity gate: every part must reach a grounded part, and every declared interface must touch or be within its clearance. **Review:** interfaces that are not declared: a part that touches one neighbour passes although it hovers off the seat nobody declared | — |
| A moving part that hits something inside its range | It is clear in the pose that was drawn, and jams partway | **Check:** The motion gate samples each declared joint over its range; `cadagent.mechanical.clearance.sweep` does the same for the poses a project gives it. **Review:** joints and parts that are not declared, and contact shorter than the step between two samples | [verification](../lessons/review/verification-and-evidence.md) |
| Contents drawn through the wall of their container | Balls, batteries or boards that sit partly outside the cavity in the model, so they will not fit | **Check:** The containment gate: each declared item must lie inside its container's cavity, in the right count. **Review:** contents that nobody declared | — |
| Inserts, countersinks or D-holes sized without a test print | Loose inserts; bulkheads that turn | **Review:** coupons printed before the big parts (`fit_coupons` makes them for round holes) | [fasteners](../lessons/mechanical/fasteners-and-assembly-access.md) |

<!-- /pitfalls:assembly -->

![The gate bench's arm with a planted fault, swept from 0 to 60 degrees in 12 sampled poses: it shares volume with the frame beam from 49.09 degrees, the last clear pose is 43.64 degrees, and the onset is bisected to between 44.89 and 44.91 degrees](../img/motion/hinge-sweep.svg)

*A moving part that is clear where it was drawn and jams partway: the [motion gate](gates.md) samples the joint, then narrows down where the arm first touches the beam. An illustration of the gate bench in section, drawn from a 2D model; not a physical clearance measurement.*

## Cable routes

<!-- pitfalls:cables from docs/research/pitfalls.yaml; edit there -->

| Issue | How it shows up | Caught by | Lesson |
|---|---|---|---|
| Cable routes at an impossible bend radius | The plug fits, but its cable has no room to turn: it kinks at the boot, or presses on a wall, a shelf or the next plug | **Check:** [`cable_bend`](../toolkit.md#the-cable-behind-the-plug) in `cadagent.mechanical.connectors`, run by `check_ports()` for every mate with a `cable` (its diameter and the data sheet's minimum bend radius): the cable leaves the boot along the mating axis and turns at that radius each way across it; pass, warn or fail, with the clearance and the direction that works. **Review:** the rest of the route, past the first bend behind the plug | [cables](../lessons/wiring/cables-connectors-and-routing.md) |
| Tie anchors in a cable's path | A cable that cannot pass, or is pinched under an anchor | **Check:** Only an anchor behind a plug, when it is given to `cable_bend` as an obstacle. **Review:** the rest of the route. Put anchors beside it, against a wall | [cables](../lessons/wiring/cables-connectors-and-routing.md) |

<!-- /pitfalls:cables -->

![An RJ45 plug seated in its jack, and its Cat6 cable leaving the boot and turning at its 25 mm minimum bend radius: turned down, it runs 1.35 mm into the shelf the enclosure stands on; turned up, it clears](../img/motion/cable-bend.svg)

*`cable_bend` turns the cable behind the plug at its data sheet's minimum bend radius, each way across the mating axis, and finds the way it fits. An illustration of the RJ45 port in `tests/mechanical/test_connectors.py` with a Cat6 patch cord (Belden's data sheet: 6.1 mm across, 25 mm minimum bend radius) and the shelf the enclosure stands on, in section; the clearances are the check's.*

## Printed load-bearing parts

These are usually found only after printing. The checks are in `cadagent.mechanical.printed_joints`
([printed joints](../mechanical/printed-joints.md)): pass, warn or fail with its margin. They judge the loads and sizes a
project's script gives them.

<!-- pitfalls:printed-joints from docs/research/pitfalls.yaml; edit there -->

| Issue | How it shows up | Caught by | Lesson |
|---|---|---|---|
| A pin bears on a bare printed eye, too near its end, or with the eye printed on its side | The hole wears or creeps oval and the joint goes slack; the end tears out or splits along a layer through the hole | **Check:** `pin_eye`: bearing, shear-out and net tension resolved on the layers, the failure mode from e/D and w/D (bearing first from 3 and 6 in PLA, 4.5 and 9 in ABS), the pin's tilt from the build direction, a pin turning in plastic; with and without a metal bushing. **Review:** that every loaded eye was given to it, with its real load; wear and creep are not computed | [mechanical rules](../lessons/mechanical/design-rules.md) |
| A boss or rib built upright and loaded from the side | It snaps off at its root along a layer line, often after many load cycles | **Check:** `root_peel`: the root's bending stress across the layers, and the preload a through-bolt (threaded rod and nuts) must keep to hold the seam closed without crushing the boss. **Review:** that every side-loaded boss was given to it, with its real load | [mechanical rules](../lessons/mechanical/design-rules.md) |
| A screw in a vibrating printed joint, held by friction, a spring washer or threadlocker | It backs out; threadlocker stress-cracks the plastic round it | **Check:** `thread_locking`: transverse slip against friction on the kept preload (Junker), the locking element against the thread it is in, preload held by plastic. **Review:** that every screw that sees vibration was given to it | [fasteners](../lessons/mechanical/fasteners-and-assembly-access.md) |
| Pin, bushing, bearing and insert holes drawn at nominal size | The pin will not go in or the bearing falls out, found on the finished part | **Review:** print the coupons `fit_coupons` makes: one per fit, holes swept round nominal + allowance + the process profile's undersize, and a measurement sheet; the hole that fits sets the part's size. Nothing compares the part's holes with it | [fasteners](../lessons/mechanical/fasteners-and-assembly-access.md) |

<!-- /pitfalls:printed-joints -->

![Layer stress at the root of an upright 16 mm PLA boss against a side load: without a rod the tension side rises to 10 MPa at 200 N; an M5 rod's kept preload holds the seam closed to about 110 N, and its most preload squeezes the other side past the limit](../img/joints/peel.svg)

*`root_peel` on a worked example: the tension side's layer stress without a rod and with a rod's kept preload, and
the compression side at the rod's most preload, against the side load.*

## Evidence, simulation and release

<!-- pitfalls:evidence from docs/research/pitfalls.yaml; edit there -->

| Issue | How it shows up | Caught by | Lesson |
|---|---|---|---|
| Stale evidence: reports, renders or results from before the last change | A pass for geometry that no longer exists | **Check:** Results that record the hashes of their inputs (slice report, hole check, gates, CI parameter check) fail when an input changes. **Review:** renders and results that record no hash; rerun `cad-agent all` after every geometry change | [verification](../lessons/review/verification-and-evidence.md) |
| Exports that change bytes on every rebuild | The slice report, hole check or fit review goes stale with no geometry change; noisy diffs | **Review:** `git diff` after a rebuild with no change. The toolkit's writers prevent it, but nothing checks that a project uses them: the reproducible 3MF writer; `cadagent.geometry.export_step` for part and assembly STEP (fixed header date or `SOURCE_DATE_EPOCH`, product named after the file, no uuids); review zips and report pages dated by `SOURCE_DATE_EPOCH` or the last commit ([reproducible outputs](../toolkit.md#reproducible-outputs)) | [verification](../lessons/review/verification-and-evidence.md) |
| A simulation trusted before it converged, balanced and was calibrated | Confident but wrong temperatures or stresses | **Check:** For an OpenFOAM case, `cadagent.simulation.cfd.read_results` says whether it is steady and its energy balance closes; a project check must read that and fail on it. **Review:** calibration, mesh dependence, every FEA result, and inputs that match the design (fan axis and position) | [simulation](../lessons/simulation/simulation-and-material.md) |
| Material savings judged on CAD volume | The slicer disagrees by tens of percent | **Review:** compare the grams from `cad-agent slice` before and after; no check compares them | [simulation](../lessons/simulation/simulation-and-material.md) |
| A render or report published without being looked at | Wrong colours, clipped views, a stale picture | **Review:** open every image before it is shown | [verification](../lessons/review/verification-and-evidence.md) |
| Claims stronger than the evidence | "No re-breathing", "fits", "strong enough" from a model only | **Review:** every claim names its evidence and its limits; nothing physical is claimed without a print | [verification](../lessons/review/verification-and-evidence.md) |

<!-- /pitfalls:evidence -->
