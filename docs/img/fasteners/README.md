# Fasteners

Existing figures for fasteners. The caption/source index distinguishes illustrative diagrams from recorded outputs; these pictures do not prove current physical performance.

<img src="screw-boss-explorer.svg" width="520" alt="Fasteners">

```mermaid
flowchart TD
    A["README.md"]
    B["screw-boss-explorer.svg<br/>hole-clearance-explorer.svg"]
    C["../../pages.yaml"]
    A --> B
    C --> B
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    class A here
    class B,C near
```

<details>
<summary>Files and sources</summary>

| File or folder | Purpose |
|---|---|
| [hole-clearance-explorer.svg](hole-clearance-explorer.svg) | SVG: A rib beside an M4 countersink in section: added after the hole, the hole check finds 11.95 mm³ of it inside and fails; with the hole cut last it passes. Drawn by [hole-clearance-still.mjs](../../../tools/site/figures/hole-clearance-still.mjs) |
| [screw-boss-explorer.svg](screw-boss-explorer.svg) | SVG: Screw-boss explorer: a DELTA PT 30 screw (3 mm) in a 6 mm boss of Bambu PLA Basic, printed upright, 6 mm of thread, tightened to 0.30 N·m: clamp 22 to 374 N (the low end if the… |

</details>

[Figure index](../README.md) · [Captions and tool inputs](https://github.com/Valpatel/cad-agent/blob/dev/docs/pages.yaml)
