# Interview controls

Each file is one passing submission for a [design problem](../../../docs/problems/README.md). Keep these answers with the interviewer. The [grader](../../../tools/evaluation/README.md) recomputes requirements independently.

| Answer | Checks exercised |
|---|---|
| [solar-window-light.json](solar-window-light.json) | Fit and night energy |
| [connector-breakout.json](connector-breakout.json) | Connector pin graph |
| [lid-rib-clearance.json](lid-rib-clearance.json) | Geometry and movement |
| [snapfit-sizing.json](snapfit-sizing.json) | Strain and force |

```mermaid
flowchart LR
    A[Reference] --> T[Regression test]
    B[Seeded defect] --> T
    T --> G[Grader]
```

[Shared fixtures](../README.md)
