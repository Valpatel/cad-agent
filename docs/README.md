# Guides

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="img/architecture/toolkit-workflow-still.svg">
  <img src="img/architecture/toolkit-workflow.svg" alt="Project inputs pass through domain methods to result artifacts and human review." width="480">
</picture>

Choose a task, then follow its method, sources and checks. [The topic tree](areas.yaml) is the complete index.

| I want to… | Start here |
|---|---|
| Try a design interview | [Design problems](problems/README.md) · Choose a brief, build an answer and check it. |
| Choose a guide collection | [Mechanical design](mechanical/README.md), [design and review practice](practice/README.md), [worked examples](examples/README.md) |
| Operate a process simulation | [SCADA guide](practice/scada/README.md), [equipment library](../software/cadagent/webkit/scada/ui/README.md), [example systems](../software/cadagent/webkit/scada/sim/scenarios/README.md) |
| Embed viewers or build instructions | [Browser toolkit](../software/cadagent/webkit/README.md), [contained hosts](../software/cadagent/webkit/host/README.md), [assembly guides](../software/cadagent/webkit/assembly/README.md), [recorded robot playback](../software/cadagent/webkit/simulation/README.md) |
| Make reports, BOMs and exploded views | [Review packets](practice/review-packet.md), [part tables](practice/web-parts.md), [assembly guides](practice/assembly-guide.md), [BOMs in a design comparison](explore.md) |
| Run a simulation | [FEA, CFD and robot code](../software/cadagent/simulation/README.md), [simulation tools surveyed](research/simulation-tools.md), [robot replay example](examples/robot-replay/README.md) |
| Teach or measure agents | [Agent skills](../.agents/skills/README.md), [standard evaluation](practice/standard-evaluation.md), [from frontier to local](vision.md#from-frontier-to-local) |
| Find a source owner | [Repository map](map.md), [software domains](../software/cadagent/README.md), [agent kit](../.agents/README.md) |
| Design and check a part | [Toolkit and project format](toolkit.md), [design dossier](practice/dossier.md), [integrity gates](practice/gates.md) |
| See what a command prints | [Commands, run for real](command-runs.md) |
| Choose a joint or mechanism | [Inserts](mechanical/inserts.md), [printed joints](mechanical/printed-joints.md), [snap fits](mechanical/compliant.md), [bearings](mechanical/bearings.md), [gears](mechanical/gears.md), [linkages](mechanical/linkages.md) |
| Make sheet-metal parts | [Sheet-metal hardware](sheet-metal-hardware.md), [source survey](research/manufacturing/sheet-metal.md) |
| Compare designs | [Exploration](explore.md), [shared formulas](formulas.md), [fans](fans.md) |
| Review electronics and evidence | [PCB workflow](pcb.md), [review packets](practice/review-packet.md), [pitfall checks](practice/common-issues.md) |
| Understand an animated result | [Rendered motion](mechanical/rendered-motion.md), [figure provenance](practice/animated-figures.md), [image inputs](img/) |
| Find source-backed practice | [Research map](research/README.md), [experts](practice/experts.md), [skills](../.agents/skills/README.md) |
| Improve the system | [Evidence loop](../README.md#how-it-improves-itself), [vision and evaluation limits](vision.md), [contributor workflow](../.github/CONTRIBUTING.md) |
| Maintain upstream dependencies | [Weekly update procedure](practice/weekly-upstream-update.md), [supply-chain guidance](practice/supply-chain.md) |
| Work on the site | [Style guide](practice/style-guide.md), [web kit](toolkit.md), [page configuration](pages.yaml), [catalogue configuration](catalog.yaml) |

<details>
<summary>How the files connect</summary>

The arrows show how a guide connects to the files that support it.

```mermaid
flowchart TD
    A["areas.yaml<br/>choose a topic"] --> G["toolkit.md<br/>find a command"]
    G --> S["../software/cadagent/<br/>run the method"]
    G --> R["research/<br/>read its sources"]
    S --> T["../tests/<br/>check the result"]
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    class A,G here
    class S,R,T near
```

</details>

[Home](../README.md) · [Tests](../tests/README.md) · [Lessons](lessons/README.md) · [Recovery snapshot](lessons/process/2026-11-05-recovery-audit.md)

Release notes awaiting the next version live in [changelog fragments](changelog.d/README.md); released history stays in the root [CHANGELOG](../CHANGELOG.md).

<details>
<summary>Repository metadata and owner maps</summary>

| File or folder | Purpose |
|---|---|
| [agent-prompt.txt](agent-prompt.txt) | Canonical copyable starter prompt. |
| [areas.yaml](areas.yaml) | Topic and API ownership metadata. |
| [changelog.d/](changelog.d/README.md) | Reviewable release fragments. |
| [home.yaml](home.yaml) | Homepage content and existing product entry points. |
| [lessons/](lessons/README.md) | Evidence-backed lessons grouped by area. |
| [process-checks.md](process-checks.md) | Existing process-check catalogue. |
| [validation/](validation/README.md) | Dated source-bound validation receipts. |
| [map.md](map.md) | Generated folder ownership inventory. |

</details>
