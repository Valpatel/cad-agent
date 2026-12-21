# tests/review/dossier

Tests for [`software/cadagent/review/dossier/`](../../../software/cadagent/review/dossier/README.md): the design dossier's
schema, its build-script registry, its lint and the reviewer pass.

Arrows: what a test imports, runs or reads.

```mermaid
flowchart TD
    T["test_dossier_*.py"] -->|"imports"| D["review/dossier/"]
    T -->|"makes"| P["a small project<br/>make_project()"]
    P --> D
    D --> O["lint findings<br/>and sign-offs"]
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class T,P here
    class D near
    class O out
```

| File | What it tests |
|---|---|
| `__init__.py` | Empty: makes the folder a package, so a test here may share a file name with one in another folder |
| `test_dossier_lint.py` | The dossier lint and status machine: a failing and a passing case per rule |
| `test_dossier_load.py` | The design dossier's schema and loader |
| `test_dossier_registry.py` | The build-script registry: `@part`, `@cavity`, `@joint`, `fastener()`, `not_drawn()`, the geometry export |
| `test_dossier_review.py` | The reviewer pass and its hash-bound sign-off; a component declared not drawn after a sign-off voids it |

Run: `pytest tests/review/dossier` (with `PYTHONPATH=software`).

Related: [parent](../README.md) · [tests](../../README.md) · [where files go](../../../.github/CONTRIBUTING.md#where-files-go)
