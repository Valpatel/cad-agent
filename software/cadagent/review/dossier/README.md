# Design dossier

Load declared design intent, register geometric facts and check independent review sign-off; declarations do not prove a physical assembly.

```mermaid
flowchart TD
    L["load.py"] --> M["model.py"]
    R["registry.py"] --> I["lint.py"]
    M --> I
    I --> V["review.py"]
    V --> B["binding.py"]
    I --> B
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    class L,M,R,I,V,B here
```

| File or folder | Purpose |
|---|---|
| [load.py](load.py) | YAML loading, item locations and identifier resolution. |
| [plan.py](plan.py) | Canonical serial assembly-plan validation and absolute path evaluation. |
| [model.py](model.py) | Plain dossier dataclasses and serialisation. |
| [registry.py](registry.py) | CAD-side parts, cavities, axes, joints, assembly declarations and components declared not drawn. |
| [binding.py](binding.py) | Section inputs checked when submitting and reading an independent review. |
| [lint.py](lint.py) | Non-geometric dossier lint and status transitions. |
| [review.py](review.py) | Reviewer packets and hash-bound section sign-off. |

[Parent map](../README.md)

| File | Purpose |
|---|---|
| [__init__.py](__init__.py) | Package entry point; public imports and compatibility behavior are defined here. |
