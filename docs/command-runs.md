# Commands, run for real

Every `cad-agent` command, run on an example in this repository, with what it printed. A script made these runs; nobody
typed the output. How to use each command is in [Tools](toolkit.md#commands).

```mermaid
flowchart TD
    I["start and build<br/>init, all, build, export-3mf"] --> C["check<br/>holes, gates, overhangs"]
    C --> H["hand over<br/>report, site, view, release"]
    S["size and choose<br/>rules, snapfit, inserts"] --> I
    S --> D["compare designs<br/>compare, optimise"]
    H --> R["review a larger design<br/>dossier, review-packet"]
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class I,C,S,D here
    class H,R out
```

- **What is changed:** temporary folders read `~`, times `#.# s`, ports and commits `#`. Long lines are cut with `…`,
  and long outputs say where lines are left out.
- **What a run shows:** what the command prints and how it ends. It does not show that a part fits or holds.
- **Refusals are real too.** The recorder has no slicer, printer, display or network, so
  [four commands](#programs-and-accounts-outside-cad-agent) show how they refuse.

## Start and build

The [starter box](examples/starter-box/README.md): a box and a lid on four M3 inserts.

### `cad-agent init`

Copies the starter project.

<!-- run init: home -->
```bash
cad-agent init my-box
```

```text
init: the starter box, 8 files, in ~/my-box
next:
  cd my-box
  cad-agent all          # build, print files, every check, report; then edit cad/build.py (README.md)
```

### `cad-agent all`

Builds, checks, reports and packages in one go. The first and last lines:

<!-- run all: box show=5+9 -->
```bash
cad-agent all
```

```text
[1/2] build: cad/build.py
  ok #.# s -> ~/my-box/exports/build.log
[2/2] checks: tools/checks.py
  ok #.# s -> ~/my-box/exports/checks.log
build ok: 2 step(s) in #.# s
… more lines, not shown …
  SKIP  gate fasteners                       not applicable: no fastener in the geometry record
  SKIP  gate motion                          not applicable: no joint that moves in the geometry record
  SKIP  gate assembly                        not applicable: no assembly steps (registry or dossier)
  PASS  gate wall                            1 checks, 0 warning(s); 2 not drawn, not seen: lid-screws (near lid, box), threaded-inserts (near box) · …
11 pass / 0 fail / 4 skip · CAD only: physical fit not verified, slicer not run
results: ~/my-box/exports/cad-agent-results.json
report:  ~/my-box/docs/cad-agent-report.html
packaged 22 file(s): ~/my-box/exports/my-box-revA.zip
manifest: ~/my-box/exports/my-box-revA-manifest.json
```

### `cad-agent build`

Runs only the project's own steps.

<!-- run build: box -->
```bash
cad-agent build
```

```text
[1/2] build: cad/build.py
  ok #.# s -> ~/my-box/exports/build.log
[2/2] checks: tools/checks.py
  ok #.# s -> ~/my-box/exports/checks.log
build ok: 2 step(s) in #.# s
```

### `cad-agent export-3mf`

Writes the print files, reads each one back and lays the parts out on the bed.

<!-- run export-3mf: box -->
```bash
cad-agent export-3mf
```

```text
  box.3mf  3420 triangles  watertight  16918.7 mm3
  lid.3mf  2140 triangles  watertight  7067.9 mm3
2 3MF file(s) written and read back
  plate 1  Bambu PLA Basic              2 part(s)  15 % covered
  note: Bambu Studio is not installed, so the file carries no project settings: Bambu Studio will open it on one plate (run export-3mf where it is ins …
2 copies on 1 plate(s), read back -> my-box-plates.3mf
```

![The starter box's two parts, box and lid, laid out side by side on one 180 mm build plate, with the wiper corner kept clear](img/plates/starter-box-plates.svg)

*The plate picture this run wrote (`exports/my-box-plates.svg`).*

## Check a part

The same box, already built.

### `cad-agent check`

Reads the results the build left behind and prints one row per check.

<!-- run check: box show=12+1 -->
```bash
cad-agent check
```

```text
Printed parts
  PASS  box                                  recorded valid single solid · watertight · STL bytes match recorded build checks · 60 × 40 × 22 mm · fits …
  PASS  lid                                  recorded valid single solid · watertight · STL bytes match recorded build checks · 60 × 40 × 3 mm · fits …
Print files
  PASS  box                                  STL + 3MF (print orientation), STEP (assembly)
  PASS  lid                                  STL + 3MF (print orientation), STEP (assembly)
Holes clear
  PASS  box                                  4 hole(s) clear
  PASS  lid                                  4 hole(s) clear
Design checks
  PASS  inserts · Insert joints              pass true in exports/inserts.json
  PASS  overhangs · No overhangs to support  pass true in exports/overhangs.json
… more lines, not shown …
11 pass / 0 fail / 4 skip · CAD only: physical fit not verified, slicer not run
```

### `cad-agent holes`

Looks for material left inside a hole.

<!-- run holes: box -->
```bash
cad-agent holes
```

```text
  PASS  box: 4 hole(s) clear
  PASS  lid: 4 hole(s) clear
holes: ~/my-box/exports/hole-checks.json
```

### `cad-agent overhangs`

Lists faces that may need support. Nothing here does.

<!-- run overhangs: box -->
```bash
cad-agent overhangs
```

```text
  box                            0.0 mm2 flatter than 45 deg, 0 region(s) of 4 mm2 or more
  lid                            0.0 mm2 flatter than 45 deg, 0 region(s) of 4 mm2 or more
overhangs: ~/my-box/exports/overhang-screen.json
```

### `cad-agent gates`

Measures how the parts sit together. The warning is real: the screws are not drawn, so no gate saw them.

<!-- run gates: box -->
```bash
cad-agent gates
```

```text
running 2 gate(s) on exports/dossier-geometry.json
  WARN connectivity #.# s  4 checks, 1 warning(s); 2 not drawn, not seen: lid-screws (near lid, box), threaded-inserts (near box)
  PASS wall #.# s  1 checks, 0 warning(s); 2 not drawn, not seen: lid-screws (near lid, box), threaded-inserts (near box)
  N/A  containment   no contains declaration (cards or the declarations file)
  N/A  fasteners     no fastener in the geometry record
  N/A  motion        no joint that moves in the geometry record
  N/A  assembly      no assembly steps (registry or dossier)
gates: 2 pass (2 components not drawn), 0 fail, 4 not applicable, 0 skipped in #.# s (exports/dossier-geometry.json) · checks of the CAD model, physic …
not in the model: 2 components of the design are declared not drawn, so no gate saw them: lid-screws (near lid, box), threaded-inserts (near box). A p …
```

![A graph of the gate bench's parts linked by contacts and fasteners, grouped into the static frame and the arm's body](img/gates/bench-connectivity.svg)

*What the connectivity gate finds on a larger design, the repository's gate bench: which part touches which.*

### `cad-agent pitfalls`

Says which common mistakes a check can catch. It needs no project.

<!-- run pitfalls: home show=12+0 -->
```bash
cad-agent pitfalls
```

```text
33 pitfalls: 2 caught by a check, 19 in part, 12 by review only

Caught by a check
  coplanar-unions (medium): Coplanar or flush unions
      check: printed-parts
  text-not-fused (medium): Engraved or embossed text not fused before cutting
      check: printed-parts

Caught in part: look at the rest yourself
  feature-refills-holes (high): A feature added after the holes refills them
      check: holes
      look at: the known misses, in a section view: a hole capped at one end reads as blind, a counterbore blocked right across with a hole cut throug …
… more lines, not shown …
```

## Hand it over

### `cad-agent report`

Prints the rows of `check`, then writes them as one HTML page.

<!-- run report: box show=3+3 -->
```bash
cad-agent report
```

```text
Printed parts
  PASS  box                                  recorded valid single solid · watertight · STL bytes match recorded build checks · 60 × 40 × 22 mm · fits …
  PASS  lid                                  recorded valid single solid · watertight · STL bytes match recorded build checks · 60 × 40 × 3 mm · fits …
… more lines, not shown …
11 pass / 0 fail / 4 skip · CAD only: physical fit not verified, slicer not run
results: ~/my-box/exports/cad-agent-results.json
report:  ~/my-box/docs/cad-agent-report.html
```

### `cad-agent package`

Zips the review files with a hash for each.

<!-- run package: box -->
```bash
cad-agent package
```

```text
packaged 22 file(s): ~/my-box/exports/my-box-revA.zip
manifest: ~/my-box/exports/my-box-revA-manifest.json
```

### `cad-agent release`

Makes the page a person prints from. It warns about what this project has not supplied.

<!-- run release: box -->
```bash
cad-agent release --date 2026-01-01
```

```text
  WARN whole print set not linked: native printer/process/filament settings are missing
  WARN box: no thumbnail (preview/part-box.png)
  WARN box: not sliced (no slice report (run cad-agent slice))
  WARN lid: no thumbnail (preview/part-lid.png)
  WARN lid: not sliced (no slice report (run cad-agent slice))
release: 2 part(s), 14 file(s): ~/my-box/release/my-box-revA/index.html
zip: ~/my-box/release/my-box-revA.zip
```

### `cad-agent webkit`

Copies the browser parts into the project.

<!-- run webkit: box -->
```bash
cad-agent webkit
```

```text
webkit: copied to ~/my-box/web/kit
```

### `cad-agent view`

Writes the assembled parts for the 3D viewer.

<!-- run view: box -->
```bash
cad-agent view
```

```text
view: ~/my-box/exports/view/view.json (2 parts)
open it with `cad-agent site --serve` (3D model link) or webkit/model/viewer.html
```

![The 3D viewer on a project enclosure: a dark vented box with ports on its front, and a panel with explode, section and light controls](img/viewer.jpg)

*The viewer that `view` writes for, here on a real enclosure.*

### `cad-agent site`

Builds the review site.

<!-- run site: box -->
```bash
cad-agent site
```

```text
site: ~/my-box/site/index.html (0 pages, 0 milestones, 0 decisions, 0 designs)
review: ~/my-box/site/review/ (0 section page(s), requirements, gates; connectivity graph drawn by the built-in layout)
```

### `cad-agent serve`

Serves the project on this computer. It runs until you stop it; the recorder stopped it after this line.

<!-- run serve: box stop=1 -->
```bash
cad-agent serve --port 0
```

```text
http://127.0.0.1:####/preview/
```

![The review site's front page for the gate bench: counts and a table of its four sections with their status, parts, gates and review state](img/gates/bench-sections.webp)

*A review site built by `cad-agent site`, for the gate bench.*

## Review a larger design

The [gate bench](practice/gates.md): a hopper, a lid, a bracket and a swinging arm, with its committed build and gate results.

### `cad-agent dossier`

Checks the written design against the build, section by section.

<!-- run dossier: bench show=7+3 -->
```bash
cad-agent dossier
```

```text
GATED      S-arm  Arm
  gated      hinge_block  (no current reviewer record)
  gated      pin  (no current reviewer record)
  gated      arm  (no current reviewer record)
  gated      stop  (no current reviewer record)
GATED      S-bracket  Bracket
  gated      bracket  (no current reviewer record)
… more lines, not shown …
dossier: 0 error(s), 0 warning(s); sections 4 gated · declarations only, physical fit not verified
status:  ~/gate-bench/exports/dossier-status.json
verdict: ~/gate-bench/exports/gates/dossier-lint.json
```

### `cad-agent review-packet`

Plans the pictures a reviewer gets. `--list` renders nothing; without it the command draws them.

<!-- run review-packet: bench -->
```bash
cad-agent review-packet S-arm --list
```

```text
S-arm  Arm  (gated)  -> exports/review/S-arm
  solid-iso                          The section in place. Measurements first: see the manifest.
  solid-rear                         From behind and the other side: what the front iso hides.
  xray-iso                           Section parts translucent; free items, fasteners and declared cavities shown inside.
  cut-joint-I-pin-arm                Plane containing the revolute axis of I-pin-arm: arm on pin.
  pose-I-pin-arm-min                 The moving body at the min end of its declared range; declared contacts: arm-pin, arm-hinge_block, arm-stop.
  pose-I-pin-arm-max                 The moving body at the max end of its declared range; declared contacts: arm-pin, arm-hinge_block, arm-stop.
  exploded                           Each part backed out along its step's direction, later steps further; screws along their axis.
  9 checklist question(s); 0 failing finding(s), 0 warning(s) · renders are for diagnosis, not proof
  common pitfalls: a gate here measured 5, 28 not measured (pitfalls in the manifest)
```

![The gate bench's store section exploded: lid, screws, inserts and hopper backed out along their assembly directions](img/packets/clean-store-exploded.webp)

*One view that `cad-agent review-packet` rendered for the bench's store section.*

### `cad-agent review-section`

Bundles a section for a reviewer. It exits 1 because the packet is not rendered yet and nobody is named as the builder.

<!-- run review-section: bench -->
```bash
cad-agent review-section S-store
```

```text
S-store  Store  (gated)  -> exports/review-bundle/S-store
  packet: 0 question(s), no review packet in exports/review/S-store (cad-agent review-packet S-store)
  diff: not a git checkout: no diff
  BLOCKER packet: no review packet in exports/review/S-store (cad-agent review-packet S-store)
  BLOCKER unavailable evidence for checklist, measurements, views
  BLOCKER the build actor of ball, board, hopper, insert_0, insert_1, insert_2, insert_3, lid is unknown: rebuild with CAD_AGENT_ACTOR set
  reviewer: read exports/review-bundle/S-store/PROMPT.md; submit with CAD_AGENT_ACTOR=<you> cad-agent review-section S-store --submit <your record.jso …
exit code 1
```

## Size and choose

Three more are recorded beside the file they read: [`snapfit`](mechanical/compliant.md#declaring-snaps),
[`inserts`](mechanical/inserts.md#check-a-joint) and [`bearings`](mechanical/bearings.md).

### `cad-agent rules`

Prints the cited rules for one feature.

<!-- run rules: home -->
```bash
cad-agent rules thread --process fdm
```

```text
rules thread: thread rules | fdm | 4 rules (MUST: non-negotiable; guide: has wiggle room; ?: no source says)
- fdm-thread-printed-min-hubs: smallest thread worth printing: at least 5 mm | guide conf unknown [ref:hubs-3dp-threaded-fasteners]
  when a thread printed in FDM; not: below M5 use an insert, a tapped hole or a self-tapping screw -> insert-hole, fdm-self-tap-engagement-hubs
  ? wiggle, cost
- fdm-thread-wall-min-hubs: wall around a threaded hole or insert: at least D mm | guide conf unknown [ref:hubs-3dp-threaded-fasteners]
  when the wall round a threaded hole or an insert in a print
  a rule of thumb; too thin bulges and distorts, and in FDM may delaminate or crack; ? not-when, cost
- fdm-nut-pocket-clearance-hubs: total offset around an embedded nut (0.1 mm per side) for a loose fit: 0.2 mm | guide conf unknown [ref:hubs-3dp-thre …
  when a nut embedded in a printed pocket, for a loose fit; not: nuts above M12 may need more
  a starting point, iterated for the printer; cost: small test prints, which save time and material against reprinting the part
- fdm-self-tap-engagement-hubs: thread engagement to size a self-tapping screw's pilot hole for: 75-80 % | guide conf unknown [ref:hubs-3dp-threaded-f …
  when a self-tapping screw whose maker gives no pilot size; one-off assembly; not: parts taken apart often take an insert or an embedded nut -> inser …
  75-80 % is a start; the screw maker's pilot governs; ? cost
```

### `cad-agent choose`

Picks a joint and says why, and when the runner-up wins.

<!-- run choose: home -->
```bash
cad-agent choose joining --load 200 --material petg --cycles 50
```

```text
choose joining | process fdm, material petg, load 200.0, cycles 50, qty 1
choice: heat-set insert (row repeated)
because:
- 50 assemblies: self-tapping screws are a one-off method, not for repeated disassembly [ref:hubs-3dp-threaded-fasteners]; parts disassembled regularl …
- M3 x 5.7 insert (McMaster-Carr 94459A140): pull-out 493 N low band in petg-bambu-hf, the weakest petg sheet, over margin 2 = 246 N >= 200 N (model c …
  computed by: cadagent.mechanical.inserts.capacity
runner-up: thread-forming screw into the plastic; wins when: the joint is re-assembled only a few times, each time with the screw put back by hand int …
gap: no registry source puts a number on 'a few' re-assemblies [ref:covestro-screws]; this table takes an insert from the second assembly, the cautiou …
unused: qty: no registry source ties the joining choice to quantity; SPIROL only suggests installation machines for volume production [ref:spirol-3dp]
cards: cad-agent rules insert-hole --process fdm --material petg; cad-agent rules insert-boss --process fdm --material petg; cad-agent rules insert-in …
runner-up cards: cad-agent rules thread --process fdm --material petg
```

### `cad-agent motion-trace`

Compares where a renderer drew a moving part with where the CAD puts it. This renderer has a planted fault: its rotor turns about a point 48 mm off the shaft.

<!-- run motion-trace: shaft show=3+19 -->
```bash
cad-agent motion-trace shaft.json capture.json
```

```text
{
  "schema_version": 1,
  "status": "fail",
… more lines, not shown …
    {
      "check": "rendered-landmarks",
      "component": "rotor",
      "points": 4,
      "joint": "spin",
      "max_error_mm": 96.0,
      "max_anchor_error_mm": 96.0,
      "max_radius_error_mm": 96.0,
      "worst_sample": "6",
      "worst_point": 0
    }
  ],
  "limits": [
    "Reference datums and component ownership must be independent of the renderer under test; matching an incorrect shared manifest proves nothing abo …
    "Only supplied landmarks and sampled joint poses are checked. This is not a swept-volume, collision, force, speed, timing, hardware safety or phys …
    "Four affinely independent points identify a rigid transform, but do not prove the right mesh, complete geometry, or correct reference coordinates …
    "A declared loop is solved as rigid links on ideal pins in one plane, on the assembly it has at home and the circuit it reaches from home (traced …
  ]
}
exit code 1
```

![A shaft that yaws a housing and spins a rotor on it: renderer A draws every landmark on the CAD's reference and passes, renderer B spins the rotor about a pivot 48 mm off the shaft and fails](img/motion/motion-trace.svg)

*The same check drawn: renderer B is the capture above.*

## Compare designs

A [two-wheel robot](explore.md) with made-up parts and prices.

### `cad-agent catalogue`

Checks the part list, and each design against it.

<!-- run catalogue: two_wheel -->
```bash
cad-agent catalogue
```

```text
  warn  catalogue/power-and-electronics.yaml depth-camera: no price_usd: it is left out of cost totals
catalogue: 12 parts in 3 file(s) (battery 3, compute 2, leg_actuator 3, sensor 1, wheel_motor 3); 0 errors, 1 warnings
designs: 4 checked against it, 0 errors
```

### `cad-agent compare`

Ranks the four designs.

<!-- run compare: two_wheel -->
```bash
cad-agent compare
```

```text
  rank  design      verdict          cost ↓          mass ↓       runtime ↑       top speed  lean it can catch
  1*    Light       ok         849 USD est.     5.7 kg est.    167 min est.   4.5 km/h est.      55.1° est.
  1*    Standard    ok       1,612 USD est.    10.3 kg est.    413 min est.  14.9 km/h est.      62.5° est.
  2     Strong      ok       2,921 USD est.    16.0 kg est.    289 min est.  14.7 km/h est.      60.7° est.
  -     Long range  fail     ≥ 1,682 USD est.    11.1 kg est.    471 min est.  19.4 km/h est.      60.7° est.
4 designs: 3 feasible, 2 on the Pareto front (*), 0 could not be evaluated · est. = estimate, ≥ = total leaves out unpriced or unweighed parts · on pa …
catalogue: 0 errors, 1 warnings (cad-agent catalogue lists them)
comparison: ~/two-wheel/exports/explore/comparison.json
page:       ~/two-wheel/exports/explore/compare.html
site cards: ~/two-wheel/exports/explore/designs.json (cad: site: designs:)
```

### `cad-agent optimise`

Tries twelve random combinations. Most break a limit.

<!-- run optimise: two_wheel show=3+3 -->
```bash
cad-agent optimise --trials 12 --no-confirm
```

```text
  trial 1: ok  cost_usd=1612 mass_kg=10.3 runtime_min=413
  trial 2: fail  cost_usd=1501 mass_kg=10.87 runtime_min=85
  trial 3: fail  cost_usd=1651 mass_kg=12.45 runtime_min=262
… more lines, not shown …
search (random): 12 new trial(s) in #.# s (12 evaluated, 0 repeats of earlier combinations), 12 in total; 1 feasible, 1 on the Pareto front
  front: trial 1: wheel_motor hub-165-36v · leg_actuator qdd-17nm · battery pack-10s-10ah · compute computer-small · length_mm 160
leaderboard: ~/two-wheel/exports/explore/search/leaderboard.html
```

![The search leaderboard for the two-wheel robot: 60 trials by cost and mass, with the feasible ones and the best trade-offs marked](img/explore/search-trade-off.webp)

*The page a longer search writes: 60 trials of the same example.*

## Circuit boards

### `cad-agent library`

Writes KiCad symbols and footprints.

<!-- run library: home -->
```bash
cad-agent library build parts --no-models
```

```text
6 footprints in parts/cad-agent.pretty, 0 models in parts/cad-agent.3dshapes, 6 symbols in parts/cad-agent.kicad_dbl
```

### `cad-agent pcb-check`

Ties KiCad's reports to the board files. KiCad has not run here, so there is nothing to tie: it fails and says what is missing. The manifest is the one in [Circuit boards](pcb.md).

<!-- run pcb-check: board -->
```bash
cad-agent pcb-check hardware/evidence-manifest.json
```

```text
  exports/erc.json is not a regular file
  exports/drc.json is not a regular file
  hardware/board.kicad_pcb is not a regular file
  hardware/board.kicad_sch is not a regular file
  hardware/board.kicad_pro is not a regular file
  hardware/board.kicad_dru is not a regular file
  erc: Unusable erc evidence: exports/erc.json rejected
  drc: Unusable drc evidence: exports/drc.json rejected
PCB checks: FAIL; production: not released
exit code 1
```

## Programs and accounts outside cad-agent

These four need something the recorder does not have. Each one exits 2 and says what it needs.

### `cad-agent slice`

Needs Bambu Studio or PrusaSlicer. With one, it prints grams and print time ([example](toolkit.md#real-grams-cadagentmanufacturingslicer-cad-agent-slice)).

<!-- run slice: box -->
```bash
cad-agent slice
```

```text
cad-agent: slice: Bambu Studio is not installed (snap install bambu-studio); nothing was sliced
exit code 2
```

### `cad-agent prusa-view`

Needs PrusaSlicer and a screen.

<!-- run prusa-view: box -->
```bash
cad-agent prusa-view exports/box.3mf
```

```text
cad-agent: WARN cad.slicer.engine is not prusa: using PrusaSlicer's default presets (or give --config)
cad-agent: prusa-view: no display (DISPLAY is not set): PrusaSlicer's window needs an X11 or XWayland display
exit code 2
```

### `cad-agent bambu-status`

Needs your own saved Bambu session. It only reads; it cannot start a print.

<!-- run bambu-status: home -->
```bash
cad-agent bambu-status
```

```text
cad-agent: bambu-status: cannot read a valid private cached session
exit code 2
```

### `cad-agent mcmaster`

Needs Playwright, Chrome and a network, to download a part's CAD file.

<!-- run mcmaster: home -->
```bash
cad-agent mcmaster 91290A242
```

```text
cad-agent: mcmaster: McMaster downloads need Playwright in the environment that runs cad-agent: python -m pip install playwright. With Google Chrome i …
exit code 2
```

## The toolkit itself

### `cad-agent agents`

Links the skills into your agents. `--dry-run` only says what it would do.

<!-- run agents: checkout show=4+0 -->
```bash
cad-agent agents install --dry-run
```

```text
would link ~/.claude/skills/cad-motion-validation
would link ~/.agents/skills/cad-motion-validation
would link ~/.claude/skills/cad-pr-review
would link ~/.agents/skills/cad-pr-review
… more lines, not shown …
```

### `cad-agent update`

Pulls the newest release. This checkout follows a folder instead of GitHub and is already current.

<!-- run update: checkout show=2+0 -->
```bash
cad-agent update
```

```text
update: already at the newest main (#######)
update: dependencies unchanged, nothing to reinstall
… more lines, not shown …
```

## How the runs are kept honest

`tools/figures/command_runs.py` runs each command again and writes the output here; `--check` fails when it differs.
The tests run that check, and the site does not build while a command has no run. To add one, put its marker, command
and an empty `text` block on a page, then run the script.

[Tools](toolkit.md) · [Guides](README.md)
