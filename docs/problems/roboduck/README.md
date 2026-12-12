# RoboDuck on a desk

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="../../img/problems/roboduck-still.svg">
  <img src="../../img/problems/roboduck.svg" alt="A desk duck alternates its feet with a rotating crank" width="640" height="168">
</picture>

Design a small desk duck that waddles in place. A single crank must raise one foot as the other lowers, then return both to their starting poses. Hide the drive behind a removable belly cover. The base stays on the desk and the moving feet carry no weight.

Hand in editable CAD, a dimensioned crank and linkage layout, a motion trace with both foot heights and minimum clearance, and a short assembly sequence. Show how someone replaces the crank without splitting glued parts.

| Interview material | Use |
|---|---|
| [Design constraints](input.json) | Treat these as project requirements. Record additional assumptions separately. |

## Review by hand

Reopen the assembly. Measure the swept envelope and both vertical excursions. Compare poses half a turn apart, including the intermediate positions between the extremes. Check the pin paths, clearances between non-mating parts and access to the crank. A mechanism that clears only at the two end poses fails. Record the sampling resolution and any untested intervals. A kinematic pass leaves drive torque, wear and tip resistance open.

Mark each requirement **met**, **failed** or **unverified**. Cite the file and measurement behind each verdict. Keep the initial submission when asking for a revision.

[All design problems](../README.md)
