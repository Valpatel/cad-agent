# 3D model views

Ordinary assembly/STL viewing, inline packed models and the shared Three.js stage. Geometry and camera behavior stay in this domain; host controls compose it without owning the renderer.

```mermaid
flowchart LR
  Documents --> Viewer
  Viewer --> Stage
  Stage --> Canvas
```

| File | Responsibility |
| --- | --- |
| [stage.js](stage.js) | Renderer, camera, lighting, finite antialiased mesh grid and frame lifecycle shared by 3D viewers; draws only when the picture would change (`invalidate()` for changes it cannot see). |
| [viewer.js](viewer.js) | Validated ordinary assembly/STL loading, selection, visibility, sectioning and guide state. |
| [viewer.html](viewer.html) | Standalone ordinary model and assembly guide page. |
| [model.js](model.js) | Inline `<cad-model>` element, lazy loading and presentation: a packed model from `src`, or meshes a page computes (`model`, `setMeshes`). |
| [model.css](model.css) | Layout and states for inline model elements. |

The standalone model/assembly page uses the shared [application theme](../ui/README.md) for its header,
instructions and controls. Its theme toggle preserves the loaded model, guide step and camera; the dark
3D stage keeps its independent rendering palette. Frozen assembly runtimes include the shared theme assets.

[Web kit](../README.md)
