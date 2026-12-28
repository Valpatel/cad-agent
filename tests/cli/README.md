# tests/cli

Tests for `cli.py` and the modules beside it at the top of [`software/cadagent/`](../../software/cadagent/README.md): the
project file, links, the review zip, the agent kit, lazy dependencies and the version.

Arrows: what a test imports, runs or reads.

```mermaid
flowchart TD
    C["test_cli.py<br/>test_project.py"] -->|"runs"| CLI["cadagent/cli.py<br/>project.py"]
    K["test_agentkit.py · test_update.py<br/>test_installer.py · test_links.py · test_deps.py"] -->|"imports"| T["agentkit.py · links.py<br/>_deps.py"]
    CLI --> O["throwaway projects<br/>in tmp_path"]
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class C,K here
    class CLI,T near
    class O out
```

| File | What it tests |
|---|---|
| `__init__.py` | Empty: makes the folder a package, so a test here may share a file name with one in another folder |
| `test_agentkit.py` | `cad-agent agents install`: which skills and subagents land where (`~/.claude`, `~/.agents/skills`), the move off `~/.codex/skills`, pruning and uninstalling; what each needs, its Needs line, and the notice of what can't be used yet |
| `test_cli.py` | `cad-agent ...` end to end through `cadagent.cli.main`, on throwaway projects |
| `test_command_runs.py` | The recorded run of every command (`docs/command-runs.md` and three mechanical pages): each is run again and must print the same; planted controls for a changed output, a missing marker part and the replaced times, paths and ports |
| `test_bambu_status.py` | Explicit cloud-observation dispatch, private-session failure and JSON output without a CAD project or real network. |
| `test_init.py` | Checkout starter copying and declaration parity; `python tests/cli/test_init.py --wheel-smoke` installs the committed wheel after removing its source, checks MIT and third-party notices and copied SDK bytes, exercises every SCADA scenario and swappable equations, rejects missing starter data, and verifies SDK ESM scope under a CommonJS ancestor once in full CI |
| `test_deps.py` | A missing heavy dependency raises `MissingDependency` naming the module, never a quiet skip |
| `test_installer.py` | Checked-entry guards and the real POSIX body with a stand-in uv; explicit manual Windows studies exercise the checked PowerShell 5.1/7 body/uv handoff and separately validate copied instructions/resources and foreign files; an unavailable OS-denial remains unproved. Fast tests do not claim this opt-in proof. |
| `test_links.py` | `cadagent.links`: local link checks for HTML and Markdown pages |
| `test_privacy.py` | Usage reporting off: every project step runs with the opt-outs in `OPT_OUTS`, the caller's environment is untouched, and every telemetry, update-check or export switch a vendored tool names is covered |
| `test_project.py` | `cadagent.project`: the `cad:` section of `cad-agent.yaml`, beside other tools' sections |
| `test_update.py` | `cad-agent update` against a temporary git remote: fast-forward only, the refusals, `--ref` tags, a dependency change, the changelog with "Projects must change" first, project advice, staleness and `cad: cad-agent:` in `all` |
| `test_version.py` | `cadagent.__version__` from a checkout, an editable install or a wheel |

Run: `pytest tests/cli` (with `PYTHONPATH=software`).

Related: [tests](../README.md) · [where files go](../../.github/CONTRIBUTING.md#where-files-go)
