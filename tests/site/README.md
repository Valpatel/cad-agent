# tests/site

Tests for cad-agent's own website (cad-agent.valpatel.com) and its build: `tools/site/build-site.mjs` and the
`tools/site/compiler/*.mjs` tools, the catalogue, the research charts. A project's site is `cadagent.publish.site`, tested in
[`publish/`](../publish/README.md).

Arrows: what a test imports, runs or reads.

Build and browser consumers

```mermaid
flowchart TD
    U["website-*.test.mjs"]
    T["tools/site/build-site.mjs<br/>tools/site/compiler/*.mjs"]
    B["website-*-browser.mjs<br/>site-*.mjs<br/>layout/*.mjs"]
    D["dist/<br/>the built site"]
    U -->|"imports"| T
    B -->|"serves"| D
    T --> D
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class U,B here
    class T near
    class D out
```

Catalogue and figure inputs

```mermaid
flowchart TD
    P["test_catalog_content.py<br/>test_research_figures.py"]
    R["docs/research/<br/>software/vendor/upstreams/"]
    P --> R
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class P here
    class R near
```

| File | What it tests |
|---|---|
| `__init__.py` | Empty: makes the folder a package, so a test here may share a file name with one in another folder |
| [toolkit/](toolkit/README.md) | Catalogue/discovery contracts, SCADA Toolkit inventory and real browser flows |
| `built-site.mjs` | Helper: the built site the `website-*` tests read, from `CAD_AGENT_SITE` or a fresh build of HEAD |
| `site-diagrams-browser.mjs` | The Python site consumer of the diagram renderer, in a real browser |
| `navigation.mjs` | Helper: the browser suite's one navigation function; a failed one keeps a bounded receipt of the browser's and the preview server's record and becomes a finding of its own part, with a planted stall in `website-browser.mjs` proving both; only the documented WebKit stall is retried, once, on the same page, reported, and at most twice per run (#686) |
| `npm-context.mjs` | Test-only dependency resolution anchored at tools/site/package.json, without a root manifest or node_modules link |
| [layout/](layout/README.md) | Shared browser geometry, reader navigation, motion and text-wall checks, including representative widescreen layouts |
| `test_catalog_content.py` | Every outside catalogue entry has a plain `what` line and a place in the topic tree |
| `test_research_figures.py` | The research charts are drawn from the tables on their pages |
| `website-browser.mjs` | The site's pages in a real browser, served as Cloudflare Pages serves them (a reference area page's filters included) |
| `website-build.test.mjs` | `tools/site/build-site.mjs`: what the build makes, links, redirects and headers |
| `website-checks.test.mjs` | `tools/site/compiler/site-checks.mjs`: link-card tags, `llms.txt` addresses read as a plain link finder reads them, the card's record, the home layer cake's section links (#804); a build of a commit whose layer cake names a missing section fails, and its draft warns |
| `website-diagrams.test.mjs` | `tools/site/compiler/site-diagrams.mjs`: Mermaid blocks drawn at build time; two whole builds with empty caches draw the same bytes, and `--client-diagrams` leaves the blocks to the reader |
| `website-drafts.test.mjs` | Builds of scratch worktrees with planted edits: a dirty checkout publishes HEAD, a `--worktree` draft shows its changes, image sizes and the diagram palette in a draft, and moved sources that go missing fail. A file of its own so that it runs beside `website-build.test.mjs` (#814) |
| `website-html.test.mjs` | `tools/site/compiler/site-html.mjs`: the sanitizer keeps our markup and drops unsafe HTML |
| `website-navigation-retry.test.mjs` | `navigation.mjs`'s classified retry (#686): only the documented WebKit stall (a `page.goto` timeout at `about:blank`, the document requested with no response, finish or failure event, no route, every same-path preview response a finished HTTP 200) is retried, once, in WebKit only, and reported; a second stall, each near miss and a stall past the run's limit fail with their own error. The retry reuses the page, so a caller's own listeners still see the first attempt's cancelled request |
| `website-preview.test.mjs` | Directory application routes preserve slash-relative modules and scenario queries under Pages-style hosting; the server's IPC record of requests and sockets, kept by time and saying when its window is truncated; idle keep-alive sockets stay open, so no client reuses one the server is closing (#686). |
| `website-references.test.mjs` | `tools/site/compiler/site-references.mjs`: the reference pages, their JSON and llms.txt lines against the committed records, `[ref:]` links, no record in the catalogue or llms-full.txt, `docs/practice/experts.md` current |
| `website-pages.test.mjs` | `tools/site/compiler/site-pages.mjs`: outputs placed on pages, section cards, folded reference; inert reader failure-receipt/bounds controls |
| `website-snap-demo.test.mjs` | The landing page's snap-fit animation shows a real engagement |
| `website-theme.test.mjs` | The light and dark colour tokens: the same tokens in both, contrast in both, no stray light-only colour, and the theme script and button on every page |

Run: `node --test tests/site/website-*.test.mjs tests/site/toolkit/website-*.test.mjs`, then `npm --prefix tools/site run test:site`; `pytest tests/site` for the Python files.

The files that read the whole site (`website-build`, `website-catalog` and the two `-browser` scripts) each build it
from HEAD into a temporary folder, unless `CAD_AGENT_SITE` names a folder already built from HEAD
(`node tools/site/build-site.mjs --out <dir> > <dir>.log`): then they all read that one, which is how CI builds the site
once per job. A folder built from another commit, or a `--worktree` draft, is refused; leave the variable unset to
build afresh.

Related: [tests](../README.md) · [where files go](../../.github/CONTRIBUTING.md#where-files-go)

| File | Purpose |
|---|---|
| [website-repo-map.test.mjs](website-repo-map.test.mjs) | Actual repository owner/link freshness plus missing-map/table/member/link/index/Unicode controls. |

Shared discovery is derived by `site-discovery.mjs`; `website-discovery.test.mjs` checks real source identities, incident destinations and compact payloads. Browser outcomes run through the existing catalogue browser harness.
