# Evaluation controllers

`standard_eval.py` prepares and grades the [design problems](../../docs/problems/README.md). It does not run subject code while grading. See [design and testing](../../docs/practice/standard-evaluation.md).

Its whole-checkout kit access is legacy smoke-test behavior. New controlled CAD studies need the
[planned subject boundary and qualification tests](../../docs/practice/standard-evaluation.md#planned-cad-design-evaluations);
the proposed optional adapter is not implemented or qualified yet.

```mermaid
flowchart TD
    J["Job corpus"] --> P["prepare"]
    P --> W["Fresh project<br/>task and input only"]
    W --> G["grade / ingest-run"]
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class P,G here
    class J near
    class W out
```

## File ownership

| File | Purpose |
|---|---|
| [standard_eval.py](standard_eval.py) | Validate the corpus, prepare subject inputs, independently grade artifacts and ingest run metadata. |
| [candidates.yaml](candidates.yaml) | Planning catalog. Each runnable entry links its repository-relative manifest. |
| [runner.py](runner.py) | Collect fresh Codex or Claude CLI conversations; finalize outside the retained service only after its cgroup stops, then grade settled artifacts and transcript bytes. |

[Repository tools](../README.md)
