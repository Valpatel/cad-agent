# tests/review/dossier

Tests for [`software/cadagent/review/dossier/`](../../../software/cadagent/review/dossier/README.md): the design dossier,
from its YAML and build record to the lint and the reviewer's sign-off.

Arrows: what a test imports, runs or reads.

```mermaid
flowchart TD
    Y["test_dossier_load.py<br/>the YAML"] --> D["review/dossier/"]
    R["test_dossier_registry.py<br/>the build record"] --> D
    L["test_dossier_lint.py<br/>rules and status"] --> D
    L -->|"make_project()"| S["test_dossier_review.py<br/>the sign-off"]
    S --> D
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    class Y,R,L,S here
    class D near
```

| File | What it tests |
|---|---|
| `__init__.py` | Empty: makes the folder a package, so a test here may share a file name with one in another folder |
| `test_dossier_lint.py` | The dossier lint and status machine: a failing and a passing case per rule. Its `make_project()` is shared with the gate and command tests |
| `test_dossier_load.py` | The design dossier's schema and loader |
| `test_dossier_registry.py` | The build-script registry: `@part`, `@cavity`, `@joint`, `fastener()`, `not_drawn()`, the geometry export |
| `test_dossier_review.py` | The reviewer pass and its hash-bound sign-off; a component declared not drawn after a sign-off voids it |

Run: `pytest tests/review/dossier` (with `PYTHONPATH=software`).

Related: [parent](../README.md) · [tests](../../README.md) · [where files go](../../../.github/CONTRIBUTING.md#where-files-go)
