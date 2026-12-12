# Design interviews

Give a person or an agent a design brief. Save their first answer, check it, then change one requirement and ask what breaks.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="../img/problems/window-light-cycle-still.svg">
  <img src="../img/problems/window-light-cycle.svg" alt="Daylight charges the store for a double flash after dark" width="640" height="168">
</picture>

## Choose a problem

| Problem | What you hand in | Review |
|---|---|---|
| [Solar window light](solar-window-light/README.md) | Panel and supercapacitor selection, placement and LED timing | Automatic |
| [Rugged enclosure](rugged-enclosure/README.md) | Printable case for a Seeed XIAO, port coupon and service sequence | By hand |
| [RoboDuck](roboduck/README.md) | One-crank mechanism and a full cycle of motion | By hand |
| [Breakout PCBA](breakout-pcba/README.md) | Editable board, fabrication files and probe access | By hand |
| [Connector breakout](connector-breakout/README.md) | Pin and test-point connections | Automatic |
| [Ribbed lid](lid-rib-clearance/README.md) | A minimal edit that clears the service holes | Automatic |
| [Snap arm](snapfit-sizing/README.md) | Beam dimensions, strain and force | Automatic |

For a hands-on build, give the designer the brief and its `input.json`. Review the returned files against the criteria in that folder. The illustrations are concept sketches. Use the specified dimensions for design work.

## Run an interview

From the repository root, use Python 3.10 or newer. The automatic problems need only the standard library. Each folder name is its problem ID.

```sh
grader=tools/evaluation/standard_eval.py
python3 "$grader" list
job=solar-window-light
work=$(mktemp -d)
python3 "$grader" prepare --job "$job" --work "$work"
cat "$work/prompt.txt"
```

Give the designer only the prompt and `project/input.json` in a fresh workspace. Keep the checkout with the interviewer. Put the returned `solution.json` in `$work/project/`. In the same shell, run:

```sh
python3 "$grader" grade --job "$job" --work "$work" > "$work/result.json" &&
  python3 -m json.tool "$work/result.json"
```

Read `passed` and the individual `checks`. A completed grade exits zero even for a failed design. In CI, use `jq -e '.passed'` on the result to fail the job. A missing answer fails `readable_valid_solution`. For the light, `usable_storage` can fail even when the panel harvests enough energy. Ask which part or timing change would fix it.

These are public practice problems. For a comparison, retain the job and grader hashes with the answer and use the [evaluation guide](../practice/standard-evaluation.md) for trial controls. [Guides](../README.md)
