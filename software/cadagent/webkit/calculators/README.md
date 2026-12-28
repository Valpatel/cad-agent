# Engineering calculators

Interactive browser calculators backed by the toolkit formula definitions. Each element owns its controls and drawing; assumptions and units remain explicit in the corresponding engineering guide.

```mermaid
flowchart LR
  Inputs --> Formulas
  Formulas --> View[Controls + plots]
```

| File | Responsibility |
| --- | --- |
| [formulas.js](formulas.js) | Browser formula implementations checked against Python golden vectors. |
| [formulas-data.js](formulas-data.js) | Generated materials and published component data; regenerate with the formula tools. |
| [cantilever.js](cantilever.js) | Snap-arm beam element and static drawing API. |
| [cantilever.css](cantilever.css) | Snap-arm element styles. |
| [fourbar.js](fourbar.js) | Four-bar linkage element, kinematics and static drawing API. |
| [fourbar.css](fourbar.css) | Four-bar element styles. |
| [fan-curve.js](fan-curve.js) | Fan/system curve element and operating-point visualization. |
| [fan-curve.css](fan-curve.css) | Fan-curve element styles. |
| [torsion-snap.js](torsion-snap.js) | Torsion snap element and static drawing API. |
| [torsion-snap.css](torsion-snap.css) | Torsion snap element styles. |
| [printed-boss.js](printed-boss.js) | Printed screw-boss element and static drawing API. |
| [printed-boss.css](printed-boss.css) | Printed screw-boss element styles. |
| [hole-clearance.js](hole-clearance.js) | A rib beside a screw hole: element, section drawing and still, with the [shared 3D viewer](../model/README.md). |
| [hole-clearance-model.js](hole-clearance-model.js) | That part's meshes and its port of the hole check, tested against `cadagent.mechanical.holes`. |
| [hole-clearance-data.js](hole-clearance-data.js) | Generated dimensions and check settings; regenerate with `tools/figures/hole_clearance.py`. |
| [hole-clearance.css](hole-clearance.css) | Hole-clearance element styles. |

[Web kit](../README.md)
