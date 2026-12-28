**New**
- `cadagent.mechanical.pose_screen.screen` sweeps a whole assembly over its range of motion on meshes, in seconds to
  minutes where the exact motion gate takes hours: each pair's worst pose and a lower bound on its gap, with a part
  hidden inside another reported as a hit. A screen, to be confirmed with `cadagent.mechanical.clearance`. Needs the new
  `motion` extra (python-fcl) (#251).

**Changed**
- Dossier lint: when a dossier file cannot be read, the findings that only say something is missing from the dossier
  are one `not-judged` warning with their counts, so the file's own error is not buried. The lint still fails.
