**New**
- `cadagent.simulation.insert_fea`: finite-element recipes for a heat-set insert pulled and turned in its printed boss
  (`boss_study`) and for a clamped plate with no limiter, a flush one or a short one (`clamp_study`), with
  equilibrium checks and the closed forms beside each result. `ladder` estimates how much of each number is still to
  settle, and does not pass one whose steps do not shrink. The knurl is an interface and creep is not modelled. The
  inserts page shows a recorded run (#230).
- `Study.move()` pushes or turns faces as one rigid body, `Study.reaction()` gives the force and moment on held faces, and
  `Study.stress_at()` the stress at any point inside a solved part (#230).
