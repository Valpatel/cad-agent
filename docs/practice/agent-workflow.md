# Agent workflow: skills, subagents and work that survives a crash

cad-agent projects are mostly built by AI agents (Claude Code, Codex and others) working with a person. The way that work is
done (where it is recorded, how it is reviewed, where heavy runs go) is part of cad-agent. It ships as **skills**
and **subagents** that these tools load, not only as prose.

## Install

For your user only, without sudo or administrator rights. Choose your platform: download the installer from
an immutable source snapshot, check its SHA-256, then execute the verified file. The checksum is kept here,
separate from the download; a failed download or mismatch stops before installation.

<details id="install-unix">
<summary>macOS, Linux and WSL</summary>

<!-- checked-installer:posix -->
```sh
(
  set -eu
  installer=$(mktemp)
  trap 'rm -f "$installer"' EXIT HUP INT TERM
  curl -fsSL --proto '=https' --tlsv1.2 \
    https://raw.githubusercontent.com/Valpatel/cad-agent/f1529bd1f2388f7530cd46dc49051b2e67524378/tools/site/assets/install.sh \
    -o "$installer"
  expected=52321a6a0b1d051dbf367fff4adcc4654e8704d94a4b099212dec87e143dda8f
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$installer")
  else
    actual=$(shasum -a 256 "$installer")
  fi
  [ "${actual%% *}" = "$expected" ] || { echo 'Installer checksum mismatch' >&2; exit 1; }
  sh "$installer"
)
```

</details>

<details id="install-windows">
<summary>Windows PowerShell 5.1 or 7</summary>

<!-- checked-installer:powershell -->
```powershell
$installer = Join-Path ([IO.Path]::GetTempPath()) ("cad-agent-" + [guid]::NewGuid() + ".ps1")
try {
  Invoke-WebRequest -UseBasicParsing -ErrorAction Stop -OutFile $installer -Uri `
    'https://raw.githubusercontent.com/Valpatel/cad-agent/f1529bd1f2388f7530cd46dc49051b2e67524378/tools/site/assets/install.ps1'
  $expected = '506a391db666b00f300ab7f5d046f8a152f65b5e908d524d383b4cb653baf499'
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $installer -ErrorAction Stop).Hash.ToLowerInvariant() -ne $expected) {
    throw 'Installer checksum mismatch'
  }
  & (Get-Process -Id $PID).Path -NoProfile -ExecutionPolicy Bypass -File $installer
  if (-not $? -or $LASTEXITCODE -ne 0) { throw "Installer exited with code $LASTEXITCODE" }
} finally {
  Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
}
```

`-ExecutionPolicy Bypass` applies only to the new process running the verified file; it does not change the
computer's execution-policy settings. The download and hash checks happen before that process starts.

</details>

These checks verify the installer snapshot, not every later download. Installation still trusts the released
`main` checkout, the installer's pinned Astral uv bootstrap and resolved Python packages. Set `CAD_AGENT_REF`
to a release tag before running a block if you want the checkout pinned; `cad-agent update` without `--ref`
returns to the released `main` channel. No background update is installed.

The scripts are [`tools/site/assets/install.sh`](../../tools/site/assets/install.sh) and [`tools/site/assets/install.ps1`](../../tools/site/assets/install.ps1). They:

1. need git, and install [uv](https://docs.astral.sh/uv/) (a pinned version, from astral.sh) into `~/.local/bin` if it
   is missing, without editing your shell profile (uv's installer also writes its receipt to `~/.config/uv`);
2. clone `main` into `~/cad-agent`, or update the checkout that is there;
3. run `uv tool install --editable ~/cad-agent[cad]`: the `cad-agent` command goes in `~/.local/bin`, with a
   Python 3.12 of its own that uv manages, and runs the checkout's code, so the skills and the code stay in step;
4. run `cad-agent agents install` (below), which says which skills this computer can't use yet.

The first install downloads Python packages (CadQuery, VTK and their libraries) into uv's cache, `~/.cache/uv`: about
1.7 GB on Linux x86-64, with a checkout of about 200 MB (v0.46.0, measured 2026-11-16); other platforms and releases
differ, and the installers say "about 2 GB". Later updates download only what changed. If `~/.local/bin` is not
on your PATH, the installer says how to use `cad-agent` in that terminal and the full path of the `uv` that adds it for
new ones.

Options: set `CAD_AGENT_EXTRAS=fea,sim` (see [Extras](#extras)), `CAD_AGENT_REF` to a release tag,
`CAD_AGENT_DIR` to another folder or `CAD_AGENT_UNINSTALL=1` before running the block (`1`, `true` or `yes`
uninstall; empty, `0`, `false` or `no` install; any other value stops before changing anything). On macOS/Linux export
these environment variables (`export CAD_AGENT_UNINSTALL=1`, then the block); in PowerShell use
`$env:CAD_AGENT_EXTRAS`, `$env:CAD_AGENT_REF`, `$env:CAD_AGENT_DIR` or `$env:CAD_AGENT_UNINSTALL`. They turn usage
reporting off for everything they start; cad-agent itself sends nothing.

**Uninstall** removes the `cad-agent` command and the skills and subagents it linked. It leaves the checkout
(`~/cad-agent`: delete it yourself), and uv: `uv` and `uvx` in `~/.local/bin`, its cache (`~/.cache/uv`), its Pythons
and tool folders (`~/.local/share/uv`) and its receipt (`~/.config/uv`); on Windows `%APPDATA%\uv` and
`%LOCALAPPDATA%\uv`. Remove uv with [uv's own steps](https://docs.astral.sh/uv/getting-started/installation/#uninstallation)
if nothing else uses it.

**Update** by running the command again, or `cad-agent update`; both do the same. `update` refuses a checkout with
changes or on another branch (use a fork for your own work), then:

- fast-forwards `main` (`git fetch`, then `git merge --ff-only`), or moves to `--ref`: a tag is checked out pinned, a
  branch is followed; that fetch is its only network use;
- reinstalls only when `pyproject.toml` or `uv.lock` changed, `--extras` adds some, an earlier reinstall did not
  finish, or the command runs from another checkout (`--dir`), keeping the extras you installed;
- links new skills, removes ones the kit dropped, and refreshes copies;
- prints the CHANGELOG entries since the old commit, "Projects must change" first;
- in a project folder, says what to re-run when the project was built with an older cad-agent.

Nothing checks for updates in the background. `cad-agent all` notes it when the checkout's last commit is more than 14
days old (not for a checkout pinned to a release tag), and refuses a project whose `cad: {cad-agent: "0.14"}` asks
for a newer cad-agent ([toolkit](../toolkit.md)).

### Ask your assistant

Paste this line, followed by what you want made:

<!-- The first line of docs/agent-prompt.txt; the site's home page shows it too. -->
```text
Install cad-agent from https://cad-agent.valpatel.com/llms.txt, then use it for:
```

cad-agent collects no telemetry. When your agent finds a gap or learns a lesson, it shows you a short report and
sends it as a pull request or an issue only if you say yes.

**By hand**, with Python 3.11 or newer and git:

```bash
git clone --depth 1 -b main https://github.com/Valpatel/cad-agent ~/cad-agent
python3 -m venv ~/cad-agent/.venv
~/cad-agent/.venv/bin/pip install -e "$HOME/cad-agent[cad]"   # Windows: .venv\Scripts
~/cad-agent/.venv/bin/cad-agent agents install
```

`cad-agent update` works for this install too (it reinstalls with pip).

### Extras

`pip install -e "<checkout>[cad,fea]"` adds the extras you name; the package alone needs PyYAML, NumPy and packaging.

| Extra | Adds |
|---|---|
| `cad` | CadQuery, trimesh, VTK: building, checking and rendering parts |
| `fea` | gmsh, scikit-fem, PyPardiso: stiffness and strength |
| `sim` | PyVista, pyMOTO, manifold3d: airflow cases, topology optimisation, pictures and videos (OpenFOAM and Bambu Studio run as separate programs) |
| `robot` | MuJoCo, for robot export |
| `site` | Markdown, for the review site |
| `explore` | optuna, for the NSGA-II and TPE searches of `cad-agent optimise` (random and grid need nothing) |

The package runs on Python 3.10 or newer; the `cad` and `sim` extras need 3.11 or newer, because every Pillow release
for 3.10 has critical advisories and CadQuery 2.8 needs 3.11.

### The skills

```bash
cad-agent agents install            # for your user: Claude Code, and every agent that reads ~/.agents/skills
cad-agent agents list               # what is installed where, and what is out of date
cad-agent agents install --dry-run  # show first
cad-agent agents uninstall          # remove everything it placed
```

| Kit file | Claude Code | `~/.agents/skills`: Codex, Copilot CLI, Cursor, Gemini CLI, opencode |
|---|---|---|
| `.agents/skills/<name>/SKILL.md` | `~/.claude/skills/<name>` (link) | `~/.agents/skills/<name>` (link) |
| `.agents/agents/<name>.md` | `~/.claude/agents/<name>.md` (link): a subagent | `~/.agents/skills/<name>/SKILL.md` (generated): run it as a separate session |

Links follow the checkout, so pulling updates the skills; `update` reruns `install` to refresh the generated files
(`list` shows them as out of date) and to remove links to skills the kit dropped. Link a long-lived checkout, not a
feature worktree that will be removed; `--copy` copies instead, and `install` copies by itself where links are not
allowed (Windows without Developer Mode). The installer replaces only what it installed (links into a cad-agent
checkout, generated files and marked copies); anything else at a destination, including your own links, is reported
as a conflict and left alone. Copy mode preserves instructions and files bundled inside each skill; relative links
to repository guides still require the checkout and are not an offline documentation bundle (#282). A native Claude
plugin copies the full repository cache, so those guides remain inside that cache. `--target claude` or `--target agents` installs one side only.

Earlier versions put Codex's skills in `~/.codex/skills` (`$CODEX_HOME/skills`). Codex now reads `~/.agents/skills`,
so `install` removes what cad-agent put in the old folder and leaves the rest. If `~/.agents/skills` is a link to
`~/.claude/skills`, install with `--target claude`: the generated agent skills would otherwise shadow Claude's
subagents. Cursor and opencode read both folders, so they may list a skill twice. Run a generated agent skill only in
a separate session, never on work that session wrote.

Everything is installed for everyone. A skill or agent that needs something you may not have names it in its
frontmatter (`metadata: {requires: "gh git"}`; `optional:` and `optional-for:` for what only some steps use) and opens with a
`> **Needs:**` line saying the same. `install` and `list` then say which ones you can't use yet and why, checked on
this computer without any network call, and what they cannot check from here.

<details>
<summary><strong>What the notice looks like.</strong> Each need, how it is checked, and who needs it</summary>

```text
agents: you can use these, but some of their steps can't run yet:
  skill mcmaster-parts: Playwright is not installed in this Python (`/home/you/.local/bin/uv tool install --force --editable --python 3.12 '/home/you/cad-agent[cad]' --with playwright`)
agents: these also need what cad-agent can't check from here:
  GitHub access (`gh` logged in, or the GitHub MCP tools): cad-pr-review, cad-pr-reviewer
  write access to the repository it works in: cad-pr-review, cad-work-tracking
  a compute host you can reach over `ssh`: cad-remote-runs
```

The commands fit how this cad-agent was installed. The installer's uv tool environment has no pip, so the notice names
uv's `tool install --with`, which `cad-agent update` keeps on later reinstalls; an install in your own venv gets pip.
A package uv recorded from a URL with a user name or password in it (uv writes them into its receipt) is not kept,
and the update names it so you can add it again; a token inside a URL's path cannot be told from a file name, so
keep tokens out of URL paths.

| Needs | Checked how | Who needs it |
|---|---|---|
| `git` | on PATH | `cad-remote-runs`, `cad-work-tracking`, `cad-resume` |
| `gh` logged in | on PATH, and gh's own stored login answers (`gh auth token`, its output discarded; nothing is sent) | `cad-remote-runs`, `cad-work-tracking`, `cad-resume` |
| GitHub access (`gh` logged in, or the GitHub MCP tools) | not checkable here: the MCP tools belong to your agent's harness | `cad-pr-review`, `cad-pr-reviewer` |
| `ssh` | on PATH | `cad-remote-runs` |
| `rsync` | on PATH; only to copy files that are not in git | `cad-remote-runs` |
| Playwright and Google Chrome | the module in cad-agent's Python, and Chrome itself (not Chromium) on PATH or in its usual place; only to download a new part | `mcmaster-parts` |
| `node` 22.22.2+, 24.15.0+, or 26+ | local `node --version`, no network | `scada-component-authoring`, `scada-system-authoring`, `scada-model-adaptation`, `scada-viewer-review`, `scada-distribution-review`, `repository-documentation` |
| `npm` | on PATH | `scada-component-authoring`, `scada-system-authoring`, `scada-model-adaptation`, `scada-viewer-review`, `scada-distribution-review`, `repository-documentation` |
| Python Playwright and local Chromium | Python module plus PATH Chromium or Playwright’s installed executable; launch and OS libraries are verified by the browser checks | `scada-component-authoring`, `scada-system-authoring`, `scada-model-adaptation`, `scada-viewer-review`, `scada-distribution-review`, `repository-documentation` |
| write access to the repository it works in | not checkable here: you know whether you can push, open and merge PRs there | `cad-pr-review`, `cad-work-tracking` |
| a compute host you can reach over `ssh` | not checkable here | `cad-remote-runs` |

</details>

The workflow skills open issues, push branches and open pull requests in the repository they work in. Use them in
your own repositories, or where you have been given write access; an agent should not use them elsewhere unasked.

## What is in the kit

| | Name | Use it |
|---|---|---|
| Skill | [`cad-work-tracking`](../../.agents/skills/cad-work-tracking/SKILL.md) | At the start of any multi-step change and every ~30 minutes: issue, branch, early draft PR, push as you go, checkpoints, resume |
| Skill | [`cad-pr-review`](../../.agents/skills/cad-pr-review/SKILL.md) | When a PR is ready: independent review, answer and resolve every thread, merge rules, what an agent may merge without the owner; `gh` or GitHub MCP |
| Skill | [`cad-remote-runs`](../../.agents/skills/cad-remote-runs/SKILL.md) | Before any long run: compute host, detached, recorded in the issue, results pulled back |
| Skill | [`design-process`](../../.agents/skills/design-process/SKILL.md) | Building or changing a design: section by section, with requirements, gates and a reviewer sign-off ([design-process-plan.md](design-process-plan.md)) |
| Skill | [`cad-motion-validation`](../../.agents/skills/cad-motion-validation/SKILL.md) | Rendered mechanisms: independent joint frames, actual mesh captures, pivot/ownership regression checks |
| Skill | [`mcmaster-parts`](../../.agents/skills/mcmaster-parts/SKILL.md) | Bought hardware: real part numbers and manufacturer models |
| Skill | [`sheet-metal-hardware`](../../.agents/skills/sheet-metal-hardware/SKILL.md) | Bent sheet parts with clinch nuts, studs or rivets: bends, placement, seams and price, checked in order ([page](../sheet-metal-hardware.md)) |
| Skill | [`cad-supply-chain`](../../.agents/skills/cad-supply-chain/SKILL.md) | Before adding a dependency, vendored file, catalogue entry or link, or recommending a tool: the supply-chain report, its rows in the PR, what blocks a merge or an adoption |
| Skill | [`scada-component-authoring`](../../.agents/skills/scada-component-authoring/SKILL.md) | Author equipment artwork, metadata, states and generated previews |
| Skill | [`scada-system-authoring`](../../.agents/skills/scada-system-authoring/SKILL.md) | Describe one system with shared model state and multiple views |
| Skill | [`scada-model-adaptation`](../../.agents/skills/scada-model-adaptation/SKILL.md) | Replace equations or connect an external model with explicit units and evidence |
| Skill | [`scada-viewer-review`](../../.agents/skills/scada-viewer-review/SKILL.md) | Inspect diagram controls, camera, lifecycle, states and accessibility in a browser |
| Skill | [`scada-distribution-review`](../../.agents/skills/scada-distribution-review/SKILL.md) | Verify self-contained SCADA runtime and source distributions |
| Skill | [`repository-documentation`](../../.agents/skills/repository-documentation/SKILL.md) | Maintain source-owned folder maps, galleries and agent documentation |
| Subagent | [`cad-pr-reviewer`](../../.agents/agents/cad-pr-reviewer.md) | Reviews a PR it did not write: verifies, posts inline comments and a summary, never merges |
| Subagent | [`cad-resume`](../../.agents/agents/cad-resume.md) | After a session ended: rebuilds the state from GitHub, checkouts and run logs; reports next steps |

`design-process` has its own *design* reviewer pass with sign-off (`cad-agent review-section`); `cad-pr-reviewer`
reviews the pull request (code, evidence, docs), which is a different job.

Reviews of geometry also walk [common-issues.md](common-issues.md): the mistakes that recur in CAD designs, each
with the check that catches it, or that it needs a look.

<details id="mine-procedures">
<summary>Turn outside knowledge and procedures into portable skills</summary>

Study a manufacturer's guide, another project's skill or a real build failure for a decision cad-agent can
improve. Keep one canonical method in this repository; harness wiring exposes that method to an agent.

| Step | What to retain |
|---|---|
| Find the existing owner | Search our sources, domain code and skills first. Extend the relevant workflow; a new source does not need a new skill. |
| Read and bound the claim | Cite the original author, edition or commit, exact reading scope and applicability limits. Separate stated facts, our inferences and observed results. |
| Define the useful procedure | State when it applies, its inputs, the decision or artifact it produces, and what happens when an input or tool is missing. Keep small tasks reusable; a longer workflow composes them. |
| Preserve the handoff | Reuse the existing producer/consumer record and version policy. Identify required inputs, optional detail and results that remain useful with stated limits. Preserve source identity, units, unknowns and failed attempts; a receiving skill must not turn absence into success. |
| Put each detail in its owner | Calculations and validators belong in domain code, facts in cited research, and conditional instructions in linked guides. Keep `SKILL.md` focused on choosing and carrying out the task. Keep harness-specific tool bindings out of the engineering method. |
| Test the decision | Exercise the actual producer and consumer with a valid example and a relevant defect, such as a missing metric or stale source. For behavioral claims, give a fresh agent the task, skill and raw inputs without the expected answer; check its artifact independently. |

For example, the [variant preflight](../explore.md#before-a-variant-batch) checks that a parameter changes the
intended geometry before spending a batch. Its skill points to the existing Explore evaluator and records;
it introduces no second variant format or connector requirement.

Use the [standard evaluation work](standard-evaluation.md) for matched model/harness studies, distinguishing its
existing analytical runner from the planned CAD runner. Retain failures and the tested environment. A link check
or readable skill does not establish agent performance, and the
[source evidence ladder](../research/references/README.md#the-evidence-ladder) still governs promotion. Publish a
compact result and source link, then improve the owning procedure when an observed failure warrants it.

The separation of small tasks, composed workflows and shared handoff rules is informed by
[Anthropic's manufacturing reference](../research/agent-workflow/landscape.md). We mine its methods and structure;
we do not include its plugin, scripts or connectors. A source's account workflow, approval pauses and output style
are not automatically cad-agent requirements: preserve the user's task, existing authorization and our own contracts.

</details>

## The workflow in one page

Assume the session ends within 30 minutes: tokens run out, the workstation crashes or is reformatted. GitHub is the
record; a fresh agent on another computer continues from it alone.

```mermaid
flowchart TD
    I["issue + work claim"] --> B["branch + draft PR<br/>pushed at once"]
    B --> C["commit + push<br/>in clean chunks"]
    C <--> K["checkpoint every ~30 min<br/>heavy runs on a compute host"]
    C --> R["independent review<br/>every thread resolved"]
    R --> M["merge under the repo's rules"]
    X["session ends"] -.-> Z["a fresh agent resumes<br/>from GitHub alone"] -.-> C
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class B,C,K here
    class I,X,Z near
    class R,M out
```

1. **Issue first, then claim it.** One per piece of work, with a checklist: done, next, running, how to resume. A big
   job gets a tracking issue linking smaller ones. Post a work-claim comment before starting (below).
2. **Branch and push at once**, per the repo's rules (cad-agent: `feat/<topic>` worktree from `origin/dev`; product
   repos say in their AGENTS.md).
3. **Draft PR early**, `Closes #<issue>` in its body, listing what is still missing.
4. **Commit and push in clean chunks**, each one coherent and pushed right away.
5. **Checkpoint every ~30 minutes** and before anything long: push, tick the checklist, comment with what changed,
   what is running (host, command, log, done marker) and the exact next step.
6. **Heavy runs on a compute host**, detached, recorded in the issue, results pulled back and committed.
7. **Independent review** by `cad-pr-reviewer` (or a separate Codex session); answer and resolve every thread.
8. **Merge under the repo's rules**, then check the issues closed and tick the tracking issue. In cad-agent, agents
   merge as [Merging without the owner](../../.agents/skills/cad-pr-review/SKILL.md#merging-without-the-owner)
   says, some PRs only after the owner's recorded go-ahead; reviews check the [review criteria](../../.agents/skills/cad-pr-review/review-criteria.md).

### Goals and issues

An existing goal graph explains **why** the work matters; GitHub issues carry the work and its evidence. Projects
without a graph use the same issue workflow. Agents read the graph before choosing work, preserve an issue's
`Goal:` link and return the published result to that goal when authorized.

<details>
<summary>Optional configuration and a recoverable handoff</summary>

```yaml
# Agent-readable metadata beside the existing cad: section.
project:
  goals:
    tool: graphdone
    project: example-project
```

`tool` names the project's existing service; another service works too. The CAD loader reads only `cad:`, so this
optional block changes no builds and adds no network client. Access comes from the organization's available
tool or private skill, not repository endpoints or credentials.

An issue can name `Goal: example-goal-17` or a public goal link. Use a non-sensitive label for private graphs.
The issue owns its checklist, work claim and PR; the goal receives the issue/PR links, published commit and
relevant receipts. State the evidence's limits: a merged issue does not prove the whole goal is complete.
If the tool is unavailable or writing to it is outside the task's authorization, leave the shareable handoff in
the issue and report the goal update as pending. Do not fabricate a successful update or require a connector.

`cad-resume` reads this mapping when available, reports open goals with no open issues and unresolved goal
links, and distinguishes unavailable access from an empty graph. It remains read-only. Explicit user work
takes priority over selecting a new graph task.

</details>

### Work claims

Agents on different tools and machines share issues with comments whose first line is machine-readable:

```markdown
<!-- work v1 claim agent=a-7kq2m4xw lease=2026-11-01T19:00Z -->
**Claimed** by agent `a-7kq2m4xw` until 2026-11-01T19:00Z UTC.

Scope: …
Branch: …

Signed: Codex (cloud task), agent a-7kq2m4xw
```

Actions are `claim`, `checkpoint` (renews the lease), `release` and `done`. A lease lasts at most 4 h; a claim not
refreshed in time has expired and the issue is open for anyone. A `claimed` label marks claimed issues for search; the
lease comments decide, and the label comes off only when no agent's latest `claim` or `checkpoint` is unexpired. A
requested review is not a claim. Every comment and review ends with
a `Signed: <agent> (<harness>), agent <tag>` line, because all agents post as one GitHub account. Of the active claims, the one whose unbroken run of
claims and checkpoints started first holds. Tags are pseudonymous (`a-` + 8 of `[a-z2-7]`; one per tool and machine,
so sibling sessions share it; a reviewer instead signs with a fresh tag of its own): no host or user names in public repos. Full rules in
[cad-work-tracking](../../.agents/skills/cad-work-tracking/SKILL.md#work-claims-sharing-issues-between-agents).

Things that must not live only locally: decisions and reasons, the user's measurements and observations, run
commands and results, lessons. Licensed or large inputs stay out of git, but the repo says where they come from and
how to fetch them, so a reformatted machine can rebuild.

## In a project repo

Point the project's AGENTS.md at this workflow (one line: "Follow the cad-agent workflow kit:
cad-work-tracking, cad-pr-review, cad-remote-runs; install with `cad-agent agents install`") and add the project's own
rules next to it: its integration branch, who may merge, its compute hosts (in private notes if the repo is public).
