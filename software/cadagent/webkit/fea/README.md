# Analysis result viewer

Inspect a surface exported by `Study.export_viewer()` using the supplied field values, loads and deformation. The [tensile specimen example](https://cad-agent.valpatel.com/kit/fea/example.html) displays an illustrative displacement field beside the original STL. The specimen has wide grips and an 8 mm gauge section. Its example field uses a one-dimensional axial model with a 240 N pull. The moving grip travels 0.32 mm and the gauge stress reaches 10 MPa. The drawing exaggerates displacement 20×. The one-dimensional field omits shoulder stress concentrations.

```mermaid
flowchart LR
  Case[Result JSON] --> Viewer[FEA viewer]
  Viewer --> Page[Standalone page]
  Viewer --> Host[Contained host]
```

| File | Responsibility |
| --- | --- |
| [fea-viewer.js](fea-viewer.js) | Load a case, colour the surface and play back deformation in a standalone page or contained host. |
| [fea.html](fea.html) | Standalone analysis result page with project navigation. |
| [contained.css](contained.css) | Styles for the FEA overlays and controls inside the host. |
| [example.html](example.html) and [example.js](example.js) | Mount independent FEA and original-file viewers and dispose them on page exit. |
| [example.json](example.json) | Illustrative axial field on the original specimen, with displacements in millimetres and stresses in MPa. |
| [example.stl](example.stl) | Original 72 × 18 × 3 mm dog-bone tensile coupon used by both viewers. |

## Embed a result

Include the kit's Three.js import map, `host/viewer-host.css` and `fea/contained.css`. Give the container a height before mounting it. Each instance owns its camera, inspector and lifetime.

```js
import { createFeaHost } from './kit/fea/fea-viewer.js';

const results = createFeaHost(document.querySelector('#analysis'), {
  caseUrl: './exports/fea/beam.json',
  title: 'Beam displacement',
});
if (await results.ready) results.viewer.setField('disp');
```

Open **Inspector** to adjust the field, load factor and display exaggeration. Hover over the surface to read the local value or click to pin a probe. Exaggeration changes the drawing. The readouts retain the case units. The host shows **Retry viewer** when a load fails. Use `results.dispose()` to release this viewer when the application removes it. For standalone viewing, open `fea/fea.html?case=<url>`.

[Contained-host lifecycle](../host/README.md) · [Web kit](../README.md)
