# Supply chain and resource safety

cad-agent depends on Python and npm packages, vendors other people's code into `software/vendor/` and the web kit, and sends
readers to hundreds of outside projects from its catalogue and pages. `tools/resource_audit.py` checks all of it the
same way every time: known advisories and malicious packages, pins and recorded hashes, vendored files against their
upstream, licences, and links that died, moved or now point somewhere else. Each pull request into `dev` gets the
offline checks; a weekly run adds the online ones and keeps one issue current. The latest run is in the
[supply-chain report](../research/security-report.md), and the [`cad-supply-chain` skill](../../.agents/skills/cad-supply-chain/SKILL.md)
says what to do with each finding.

![Open supply-chain findings by area and severity, from the committed report: horizontal bars for Python dependencies, npm packages, vendored projects, web kit files, links and catalogue, install advice in pages and the repository, each split into critical, high, medium and low](../img/supply-chain/findings.svg)

*Real output of `tools/resource_audit.py`, drawn from the committed [report](../research/security-report.md) of
this repository. A test redraws it from the report's JSON, so the two cannot disagree.*

## What it checks

| Area | Offline, on every PR (seconds, no network) | Online, weekly or on demand |
|---|---|---|
| Python dependencies (`pyproject.toml`, every extra, pinned SCADA capture requirements) | lower bounds, readable requirements, exact capture pins | OSV advisories at the newest and the lowest release each range allows and at each exact pin, and for every transitive package deps.dev resolves; PyPI releases, licences, "inactive" |
| npm packages (site, Mermaid rebuild and SCADA maintenance locks) | registry source over HTTPS, sha512 integrity, install scripts, licences, lockfile in step | OSV and `npm audit` in each explicit package context, deprecations |
| Vendored projects (`software/vendor/`) | full-commit pins, licence files, reviewed baselines, notices | every file against upstream at the pinned commit (git blob hashes), upstream advisories since the import, archived or moved, Scorecard |
| Web kit (`software/cadagent/webkit/vendor/`) | every file against the SHA-256 in its receipt; each receipt names its npm tarball and integrity, or `"npm": false` and each file's URL; the versions of the libraries a file bundles are in that file | OSV for each library, including DOMPurify and KaTeX inside `mermaid.min.js`; the tarball against its integrity, and each file against the package's bytes (a `patched` file must differ, from the file its `upstream_sha256` names) |
| Links (catalogue and every published page) | plain HTTP, missing licences, stale records | repository gone, moved, archived or relicensed; dead pages, redirects to another domain, HTTPS downgrades |
| Install advice in pages | installing skills or plugins from a registry, piping a download into a shell, running a package through npx or uvx without a version, pointing at a moving "latest" | |

Everything fetched is data: advisory text, package metadata, tarballs and pages are parsed, never run or followed as
instructions, and a tarball is read in memory, never unpacked to disk. Before building it we compared what exists
(the fold at the end of this page); the report calls those services rather than keeping its own advisory logic.

<details>
<summary>Maintainer tool contexts</summary>

The explicit npm contexts are `tools/site`, the maintainer-only [Mermaid rebuild](../../tools/mermaid/README.md)
and [SCADA maintenance](../../tools/webkit/scada/README.md). Their dependency rows retain every owning manifest
and pin. A new context or changed lock entry requires a PR row even when another context already uses that
package name. Both maintainer contexts use exact compiler/test inputs and disabled install hooks; production
website installation does not install those dependencies. This is not an arbitrary manifest-discovery mechanism.

The pinned Python [capture requirements](../../tools/webkit/scada/ui/requirements.txt) are a separate maintained
group in the same inventory. Their exact versions receive advisory checks even when a package extra allows a
different lowest or newest release. Missing capture inputs fail the audit; those tools are not Python runtime extras.

The maintenance decision in [issue 153](https://github.com/Valpatel/cad-agent/issues/153) keeps grouped weekly
GitHub Actions version PRs. npm and pip version campaigns are deliberately deferred during backlog closure:
the weekly online audit below and manually reviewed updates remain in use. Their missing configurations stay
visible as exact accepted policy findings, not as proof Dependabot watches those manifests. Enabled security-fix
PR creation is separate. On 2026-11-07, the independently reviewed repair enabled the dependency graph;
GitHub then returned 11 parseable manifests and an SPDX SBOM with 174 package records. The manifest query still
reported zero dependencies per manifest, while the SBOM contained 231 relationships. These are observed service
results, not complete dependency or advisory coverage; automatic dependency submission remains disabled.
[Actual setting and inventory evidence](https://github.com/Valpatel/cad-agent/issues/153#issuecomment-6709230798).

</details>

## Where it runs

```mermaid
flowchart TD
    D["into dev:<br/>a PR or a push"] -->|"whole checkout,<br/>what it adds,<br/>its rows"| G["CI's supply-chain job<br/>offline, not required"]
    M["into main: a release<br/>PR or the push after it"] -->|"whole checkout<br/>only"| G
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    class G here
    class D,M near
```

What a change adds is judged where new items enter the project, on PRs and pushes into `dev`: each added dependency,
vendored file or catalogue entry needs its row in the PR description, and none may have a medium or worse finding. A
release PR into `main` carries items that went through that gate in their own PRs. The job warns rather than blocks,
so a red result there was the reviewer's call, and items from before the job existed never went through it. Compared
with `main`, "what it adds" would be everything since the last release, which no release PR can describe, so it and
the push after it get the whole-checkout check alone: no high or critical finding anywhere.

### The weekly run

```mermaid
flowchart TD
    W["weekly schedule,<br/>or a run by hand"] --> O["report job: online checks,<br/>read-only token"]
    O -->|"the report,<br/>as an artifact"| I["issue job: one tracking<br/>issue, kept current"]
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class O here
    class W near
    class I out
```

The online checks gate nothing. The job that reads third-party answers holds no write permission; the job that may
write issues reads only the report. A service that does not answer is reported as "not verified", and the issue keeps
its earlier findings open as "not re-checked" rather than counting them as fixed.

### The reference health run

```mermaid
flowchart TD
    W["weekly schedule"] --> R["references job, read-only:<br/>lychee + resource_audit.py references<br/>from last week's state"]
    R -->|"state, page, patch:<br/>one artifact"| I["issue job: one issue,<br/>Reference health: open findings"]
    R -->|"evidence changes only"| P["PR job: one bot PR<br/>into dev, shards only"]
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class R here
    class W near
    class I,P out
```

The same workflow checks the reference registry's links on `dev` (#323): at most one request a second per host and
400 records a run, starting from last week's artifact, since link health is not kept in git. The bot PR's rules are in
[docs/research/references/README.md](../research/references/README.md).

## Run it

```bash
python3 tools/resource_audit.py report                               # the offline checks, as CI runs them
python3 tools/resource_audit.py rows --base origin/dev --online       # the rows to paste under "Supply chain"
python3 tools/resource_audit.py gate --base origin/dev --into dev --pr-body-file body.md   # CI's check, locally
python3 tools/resource_audit.py report --online --json docs/research/security-report.json \
    --md docs/research/security-report.md --svg docs/img/supply-chain/findings.svg   # refresh the committed report
python3 tools/resource_audit.py render                                # re-draw the page and figure from its JSON
python3 tools/resource_audit.py references --online --limit 20 --state last.json --json next.json   # reference links
```

Run the refresh from a checkout with nothing uncommitted: the report records the revision it read and says so when
the tree had changes. Repository settings (secret scanning, Dependabot alerts) need admin rights, so only the owner's
run with `--repo Valpatel/cad-agent` sees them.

<details>
<summary>Interpreting security settings and missing dependency inventory</summary>

Read settings separately: secret scanning can be enabled while push protection is disabled. An absent or
unrecognized value is **not verified**, not **off**. Likewise, an empty dependency-graph inventory establishes
neither the graph's setting nor complete advisory coverage. Inspect supported manifests on the default branch and
the actual discovered dependencies before relying on alerts; keep the independent audit running. Failed or partial
graph queries leave earlier findings unverified rather than marking them resolved.

</details>

## Usage reporting

cad-agent sends nothing anywhere: no telemetry, no metrics, no phoning home. The only reports are the issues and pull
requests a person chooses to send on GitHub. Every project step `cad-agent` runs gets usage reporting turned off
(`OPT_OUTS` in `cadagent/cli.py`), unless the variable is already set; your own shell is left as it was. Set the same
variables yourself for tools you or your agent start directly, such as an MCP server.

<details>
<summary><strong>Which tools report usage.</strong> The survey, and the switch that turns each off</summary>

| Tool (how it reaches you) | Reports usage? | Turned off by |
|---|---|---|
| text-to-cad's cadgen, installed from upstream | yes, analytics and an update check, on by default | `CADGEN_TELEMETRY=0`, `CADGEN_UPDATE_CHECK=0`, `DO_NOT_TRACK=1` |
| text-to-cad's cadgen, our vendored copy | no: patched off (`software/vendor/patches/text-to-cad/0001-…`) | |
| kicad-mcp-pro 4.4.0 (historical survey, do not launch) | only to an OpenTelemetry endpoint you set; off by default | `KICAD_MCP_TELEMETRY_ENABLED=false`, and leave `KICAD_MCP_OTEL_ENDPOINT` and `OTEL_EXPORTER_OTLP_ENDPOINT` unset: an endpoint turns export on |
| Cloudflare wrangler (`npm --prefix tools/site run deploy:site`) | usage data on by default; asks about each error report | `WRANGLER_SEND_METRICS=false`, `WRANGLER_SEND_ERROR_REPORTS=false`, both set in the script |
| Python extras, npm dev packages, the other vendored projects | none found (survey of 2026-11-01) | |
| Desktop programs a project step may drive: KiCad, slicers, OpenFOAM, Graphviz | not surveyed; any reporting is in each program's own settings | |

</details>

`tests/cli/test_privacy.py` fails when a vendored tool names a telemetry, update-check or export switch that
`OPT_OUTS` does not cover.

## Making it required (owner)

The `supply-chain` job is not a required check: a failure warns and does not block. To make it one, the owner adds the
check named `supply-chain` to the required checks of `dev`; on `main` it would only repeat the whole-checkout check. If
the repository's Actions event policy lists events per workflow file, `.github/workflows/supply-chain.yml` needs
`schedule` and `workflow_dispatch`. Agents do not change these settings (#153).

<details>
<summary><strong>Limits.</strong> A clean report is not proof of safety: what it cannot see</summary>

- Advisory databases only know what has been reported.
- Licences are matched by keyword from licence files and registry metadata, not reviewed by a lawyer.
- Link checks see status codes and redirects, not content: a parked or replaced page that answers 200 passes, and
  domain expiry is not checked. GitHub links are checked per repository, not per file.
- Python ranges are checked at the newest and the lowest release they allow, not at every version between. A newer
  release that a range leaves out is named in the report but not checked: read its licence and advisories before widening
  the range. The check ignores each release's Python and platform requirements. Transitive packages are checked at the versions
  deps.dev resolves, not the ones an existing environment holds.
- Python CI and the normal editable installer resolve those ranges without a hash-locked requirements file. Checking
  the installer checksum or the toolkit's source revision does not pin its resolved Python dependencies (#154).
- Libraries bundled inside a vendored file are checked at the versions its receipt records; whether the bundling
  library reaches the affected code is not assessed.
- The CI job runs the PR's own copy of the tool and of `docs/research/security-accepted.yaml`: it keeps honest work honest,
  and a reviewer reads changes to those files.

</details>

<details>
<summary>What we looked at before building it, and what we adopted</summary>

- **[OSV.dev](https://osv.dev)** (adopted): the advisory database behind pip-audit and osv-scanner, with the OpenSSF
  malicious-packages feed (`MAL-` ids). The report asks its batch API directly.
- **[osv-scanner](https://github.com/google/osv-scanner)** (not adopted): it reads lockfiles, and our Python side is
  version ranges in `pyproject.toml`, not a lockfile. It would add a Go binary for what one OSV call does.
- **[pip-audit](https://github.com/pypa/pip-audit)** (not adopted): it resolves by installing into a temporary
  environment, so covering every extra means installing CadQuery, VTK and gmsh; its OSV backend is the source used
  here anyway. `--installed` checks the installed versions of our direct dependencies only.
- **`npm audit --package-lock-only`** (adopted): the npm registry's own advisories for the lockfile, no install.
- **[Open Source Insights (deps.dev)](https://deps.dev)** (adopted): resolved dependency graphs, for the
  direct-plus-transitive counts and the transitive packages OSV is asked about.
- **[OpenSSF Scorecard](https://scorecard.dev)** (adopted): repository hygiene scores, read from its API.
- **[lychee](https://github.com/lycheeverse/lychee)** (ideas adopted): fall back from HEAD to GET, and treat 403 and
  429 as not verified rather than broken. Its binary is not needed for a few hundred links.
- **GitHub's repository API** (adopted): archived, deleted, renamed and relicensed repositories, the vendored trees
  at their pinned commits, published repository advisories.

</details>
