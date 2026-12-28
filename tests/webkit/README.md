# tests/webkit

Node and browser tests for [`software/cadagent/webkit/`](../../software/cadagent/webkit/README.md), the browser pieces.
`*.test.mjs` run under `node --test` with no browser; `*-browser.mjs` drive Chrome or WebKit through Playwright; the
rest are helpers they import.

Arrows: what a test imports, runs or reads.

```mermaid
flowchart TD
    U["webkit-*.test.mjs<br/>node --test"] -->|"imports"| K["software/cadagent/webkit/<br/>*.js"]
    B["webkit-*-browser.mjs<br/>Playwright"] --> S["webkit-server.mjs<br/>serves the kit"]
    S --> K
    V["fixtures/<br/>formula-vectors.json"] --> U
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class U,B,S here
    class K,V near
```

| File | What it tests |
|---|---|
| [fea/](fea/README.md) | Independent contained FEA panels, the public FEA/file example and the native triangle fixture. |
| [simulation/](simulation/README.md) | Recorded solver poses, interpolation and replay controls |
| [files/](files/README.md) | Original CAD file geometry, parser workers, shared themes and browser controls |
| [assembly/](assembly/README.md) | Instruction contract, bounded loading and real multipart presentation/lifecycle |
| [scada/](scada/README.md) | Equipment states, model contracts, scenario regression and real simulation controls |
| [host/](host/README.md) | Two real viewers, scoped interaction, cancellation and independent teardown |
| `__init__.py` | Empty: makes the folder a package, so a test here may share a file name with one in another folder |
| `webkit-diagrams-browser.mjs` | Real diagram lifecycle/themes/math, hostile labels, and advisory boundaries on hash-bound emitted sanitizer/math inputs |
| `webkit-fea-browser.mjs` | Actual projected-surface hover, shared tooltip/marker/readout contrast, normal and overload states, a rejected mixed-palette control in both engines, a 30-second Node deadline for initialization with frames withheld, a required post-fit render before the ready screenshot, and preservation of the original initialization error when a diagnostic screenshot fails |
| `webkit-fan-curve.test.mjs` | `<cad-fan-curve>` without a browser: every setting gives a point on both curves |
| `webkit-formulas.test.mjs` | `formulas.js` against the golden vectors the Python writes |
| `webkit-fourbar.test.mjs` | `<cad-fourbar>`'s pure parts in Node |
| `webkit-gallery.test.mjs` | `<cad-gallery>`'s pure parts: URL state, search, facets and sorting |
| `webkit-hole-clearance.test.mjs` | `<cad-hole-clearance>` without a browser: its port gives the real hole check's rows, its meshes hold the real solids' volumes |
| `webkit-model-explode-browser.mjs` | `<cad-model>` Explode by pointer and Enter, ordinary and reduced motion, with a first frame timed just before the event (#680): pose, completion, reverse, mid-flight reversal, off-screen stop |
| `webkit-model.test.mjs` | `model.js`, the `<cad-model>` decoder, against the Python reference |
| `webkit-model-touch-browser.mjs` | `<cad-model>` touch arbitration: real CDP touch drags turn both homepage models without scrolling the page, phone portrait and landscape; scrolling beside the canvas, cancel, second finger, tap; a full-screen viewer keeps vertical swipes for the page. WebKit checks only the contract and a tap |
| `webkit-part-table-browser.mjs` | The part table in a real browser |
| `webkit-part-tracker.test.mjs` | `part-tracker.js`: statuses per project, atomic imports, storage denial, cross-tab sync |
| `webkit-printed-boss.test.mjs` | `<cad-printed-boss>` without a browser, against `cadagent.mechanical.bosses` |
| `webkit-server.mjs` | Helper: serves `software/cadagent/webkit/`; no-store by default, with an explicit cacheable mode for native history tests |
| `webkit-stage-browser.mjs` | Actual floor-grid pixels against projected mathematical lines, filled-floor negative control, themes, shadows, dimming, camera changes and cleanup |
| `webkit-stage-draw-browser.mjs` | Draw on demand (#822): zero idle draws in each stage viewer, no stale picture after each picture-changing interaction (compared with the same state drawn afresh), off-screen stages, planted missed-draw and always-draw controls |
| `webkit-torsion-snap.test.mjs` | `<cad-torsion-snap>` without a browser: the port's numbers, Saint-Venant scaling |
| `webkit-vendor.test.mjs` | The kit's vendored libraries match their receipts |

Run: `npm --prefix tools/site run test:webkit-unit` and `npm --prefix tools/site run test:part-table`, `test:model-explode`, `test:model-touch`, `test:file-viewer`, `test:fea`, `test:diagrams`.
The shared-stage regression runs with `npm --prefix tools/site run test:stage` and `PLAYWRIGHT_BROWSER=chromium` or
`webkit`. It writes actual browser PNGs and JSON measurements under `TEST_OUTPUT` (default `/tmp/cad-agent-stage-grid`);
`TEST_SOURCE_REVISION` records the source commit. `CHROMIUM_EXECUTABLE` can select a local Chromium binary.
Native-line captures are retained as diagnostic controls; the intentionally filled-floor control must fail the
independent projected-line oracle. Each engine also draws both themes through a forced actual WebGL 1 context,
checking shader errors and visible grid pixels. These are automated browser renders, not physical Safari-device coverage.
Before the diagram browser suite, run `npm --prefix tools/mermaid ci --ignore-scripts` with Node 22. The suite checks
that the direct library regression modules match the actual emitted input hashes in the committed build record;
missing or different inputs fail rather than skip. Its inert template and inherited-trust controls exercise the
libraries' nondefault advisory boundaries, separately from default strict-renderer exploitability. CI installs this
maintainer context separately; production website builds do not install it.

Related: [tests](../README.md) · [where files go](../../.github/CONTRIBUTING.md#where-files-go)
