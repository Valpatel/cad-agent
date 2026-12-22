**New**
- Every `cad-agent` command and every manufacturing rule states a confidence: a level (high, medium, low or unknown), its
  estimate, and the sources and tests behind it. The catalogue, `catalog.json`, the area files and the area pages show
  it, and `python -m cadagent.review.confidence` fails when one is missing or above the ceiling its
  listed evidence allows. Whether that evidence is good enough stays a reviewer's call. `snapfit` is
  medium and `holes` is low; every other command is unknown until someone assesses it (#143).
- A registry claim can name the rules that encode it (`claims[].rules`). A second source raises a rule only through its own
  claim, and never when that claim is marked `conflicting` (#143).

**Changed**
- `cad-agent rules` prints each rule's own confidence, not the best its source earns. Some printed-hole, insert and boss
  rules drop a level, and rules from the filament data-sheet dataset say `unknown`, not `dataset`. No rule's numbers
  changed (#143).
- `cad-agent rules --why` labels the level of a source `source conf`, beside the rule's own `conf` (#143).
- A profiles file of your own that has no `confidence` on its rules now prints `conf unknown` for each of them, where it
  printed the source's level. Add the field to state one (#143).
