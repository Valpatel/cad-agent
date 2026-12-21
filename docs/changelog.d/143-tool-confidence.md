**New**
- Every `cad-agent` command and every manufacturing rule states a confidence: a level (high, medium, low or unknown), its
  estimate, and the sources and tests behind it. The catalogue, `catalog.json`, the area files and the area pages show
  it, and `python -m cadagent.review.confidence` fails when one is missing or above the ceiling its
  listed evidence allows. Whether that evidence is good enough stays a reviewer's call. `snapfit` is
  medium and `holes` is low; every other command is unknown until someone assesses it (#143).

**Changed**
- `cad-agent rules` prints each rule's own confidence, not the best its source earns. Some printed-hole, insert and boss
  rules drop a level, and rules from the filament data-sheet dataset say `unknown`, not `dataset`. No rule's numbers
  changed (#143).
