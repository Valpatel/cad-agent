# Shared parts browser and build tracking

The shipped [assembly library](../../software/cadagent/webkit/assembly/README.md) provides sortable part tables
and browser-local build tracking. The [original-file viewer](../../software/cadagent/webkit/files/README.md)
displays STL, STEP and 3MF geometry. Projects supply their own catalogs, images, engineering context and downloads.
Checking a status box never places an order.

The table must preserve stable part identities through sorting and filtering, sort numbers numerically, retain unknown values, support keyboard and touch use, and explain whether state was saved. Exported state must identify its project and schema; invalid or unrelated imports must not overwrite current progress.

The viewer must display geometry from the selected original file, fit its bounds, support fine wheel/pinch zoom and orbit/pan, and retain an original-download link. Loading and parse failures must remain readable and recoverable. CAD parsing must not freeze the interface. Format, units and triangulation limitations belong in the integration documentation and evidence.

Acceptance evidence includes generic fixtures, actual project files, narrow/landscape layouts, numeric/text sorting, persistence and import/export, malformed/stalled responses, invalid geometry, and the existing viewer/packaging checks. CAD display does not certify fit, manufacturability or physical safety.

Use the installed `cad-agent webkit` copy or a reviewed source checkout. Changes follow the
[contribution and release gates](../../.github/CONTRIBUTING.md#gates).

```mermaid
flowchart TD
    T["your table<br/>stable part keys"] --> E["enhancePartTable<br/>sort, filter, count"]
    Tr["createPartTracker<br/>ordered, in hand, printed"] --> E
    E --> V["same rows, reordered<br/>original order kept"]
    Tr <-->|"export<br/>import"| J["JSON<br/>file"]
    Tr --> LS["browser<br/>storage"]
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class E,Tr here
    class T,J near
    class V,LS out
```

## Tables and status

Include `part-table.css`, then progressively enhance a semantic table. Keep numeric source values in `data-sort-value` rather than asking the component to guess units, pack quantities or currency from display text. Unknown values use an empty sort value and remain last in either direction. Put totals in `tfoot` (or mark a body total `data-fixed`).

```html
<div id="progress"></div>
<div class="cad-table-scroll"><table id="parts">
  <caption>Frame parts</caption>
  <thead><tr><th scope="col" data-sort="text">Part</th><th scope="col" data-sort="number">Cost</th></tr></thead>
  <tbody><tr data-part-key="frame/bracket" data-part-label="Bracket">
    <td>Bracket</td><td data-sort-value="12.5">$12.50</td>
  </tr></tbody>
</table></div>
```

```js
import { createPartTracker } from './kit/assembly/part-tracker.js';
import { enhancePartTable, mountProgressTools } from './kit/assembly/part-table.js';
const tracker = createPartTracker({ project: 'my-project' });
const tools = mountProgressTools(document.getElementById('progress'), tracker);
const table = enhancePartTable(document.getElementById('parts'), {
  tracker,
  statuses: [{ id: 'ordered', label: 'Ordered' }, { id: 'inHand', label: 'In hand' }],
  printable: { project: 'My project', revision: 'source revision', notice: 'Source and qualification limits' },
});
// Before replacing the table or navigating within a single-page application:
table.dispose(); tools.dispose(); tracker.dispose();
```

Enable `printable` as above to open an isolated checklist for all parts or the current matches across every screen page. Stable IDs, quantities, source context and status marks carry through while live rows and progress remain unchanged.

<details>
<summary>Printable checklist options and DOM reference</summary>

Opt in to printable checklists with `printable: {project: 'My project', revision: 'source revision', notice: 'Source and qualification limits'}`. The toolbar opens an isolated print document for either every part or every matching part across all pages. It includes stable `data-part-key` identifiers, quantities and current status marks; pagination never truncates the matching selection. Supply source-specific context rather than implying that a saved checklist qualifies the build. Cells may supply plain `data-print-value` text to keep interactive preview/download labels out of the checklist. Both scopes retain the selected sort order. Snapshots carry numeric/status column types: plain scalar numbers and status marks stay on one line; annotated quantities/prices and multiword headers wrap between words. IDs and the first description column retain minimum readable widths. Dense lists use landscape while retaining the selected paper size. Mark source headers `data-print="omit"` only for purely decorative pictures or control-only columns. Preserve placement, setup and manufacturing instructions as plain `data-print-value` text or labelled supporting notes. The optional `pageSize` limits screen rows; `api.setFilter(predicate)` combines a consumer filter with search and resets to the first page. The optional `api.snapshot('all' | 'matched')` returns the same plain data without opening a window. Printing never changes live rows or saved progress; a blocked popup and empty selection are reported inline.


The print renderer preserves snapshot columns and row order. Supporting text cells longer than240 characters become a labelled, full-width note directly beneath their own part; the ID, primary description, numeric/currency and status cells always remain in the main row. A moved cell reads “See note below”; the note retains its entire original value and header label. Short supporting cells stay in the grid. The first text column after Part ID is the primary description. This bounded presentation rule does not truncate data or reduce the print font.

Each printed part owns one `tbody[data-print-key]` group containing one `tr[data-print-part]` and, when needed, a note row. Count or read part identities with `tbody tr[data-print-part]`, rather than treating supporting note rows as additional parts. The group's key matches the main row's Part ID; notes carry `data-print-column` labels. Print CSS keeps the group together where it fits on a sheet and repeats the main headers across pages. Arbitrarily long notes may exceed a sheet and require application-specific preparation; inspect real A4/Letter output rather than treating complete IDs or page bounds as readability proof.

Plain source extraction separates semantic block notes and line breaks even on off-page rows; it avoids layout-dependent `innerText`. Explicitly hidden/aria-hidden descendant text is excluded. Product adapters own their redundant mobile labels and can supply a complete `data-print-value`, retaining pack/cut/pricing instructions and qualification warnings. The procurement regression binds every main row/group/note to the same ordered key, checks actual name width and entire group height at printable A4/Letter dimensions, and retains PDFs for independent page/identity/readability audits.

</details>

`enhancePartTable` supplies visible header sort buttons, `aria-sort`, an alternate native sort selector, text search and visible row counts. It preserves the row nodes and original order. Sorting/filtering never changes a part's tracking identity. Each trackable table requires unique `data-part-key` values; use stable project identifiers, not the row index or translated display label. Different tables may intentionally share an identity and tracker.

`createPartTracker({project, fields, storage, events})` defaults to `ordered`, `inHand` and `printed`; projects may configure other Boolean fields. Its API provides `get`, `set`, `subscribe`, `export`, `import` and `dispose`, plus `persistent` and `warning`. Statuses are independent: an already-owned part can be in hand without being ordered. Storage is scoped by project and schema version, and valid cross-tab updates synchronize. Blocked storage or a full quota preserves in-tab changes and shows an export reminder instead of claiming a save.

Imports validate the entire file before changing anything, require the same project/schema and configured Boolean fields, then merge by part identity. Explicit imported false values replace the corresponding field; unrelated parts/fields remain. Files are limited to 10,000 parts and 2 MB, including after merging, so exported state remains importable. No server, account, order submission, inventory quantity reconciliation or multi-user conflict resolution is supplied.

## Validation

Run `npm --prefix tools/site ci`, `npm --prefix tools/site run test:webkit-unit`, and `npm --prefix tools/site run test:part-table`; the `<cad-model>` browser suites are `test:model-explode` and `test:model-touch` (real touch input in Chromium; WebKit checks only the touch-action contract and a tap, since Playwright cannot inject a WebKit touch drag). On a touch screen one finger turns a viewer and two fingers zoom the page, never the view. A viewer takes vertical drags only while it is at most half as tall as the space that scrolls past it (the visible viewport, or a shorter box around it that can scroll vertically), so a row of viewers side by side, as on the home page, always leaves at least half of the screen's height free for scrolling; a taller viewer leaves vertical swipes to the page or the box and still turns under sideways drags. `test:model-touch` measures that share with the home page's own stylesheets at 844×390, 740×360, 932×430 and 1024×768, with a loose floor at 390×844. In portrait the home viewers keep vertical turning, so with both on screen only about 40–50 % of the screen scrolls from a vertical swipe (the band between the cards and the side gutters), as before. On a page that does not scroll, a viewer taller than half the viewport turns only sideways. The rule is decided again when the viewer, the viewport or a scrolling box around it changes size, or the viewer is connected again, but not when an ancestor's overflow changes or its content starts to overflow without a resize. That is emulated touch in desktop Chromium: Safari, Chrome on Android and physical phones are not checked. Set `PLAYWRIGHT_CHANNEL=chromium` for the installed Playwright browser or `PLAYWRIGHT_BROWSER=webkit` for WebKit. The browser harness exercises native controls, correct numeric and natural text sorting, unknown values, filter counts, row identity, reload/cross-tab persistence, atomic import, actual file download, blocked storage and four phone/tablet layouts. Unit cases cover validation and state-file limits. These checks do not certify arbitrary application styling or other projects' part identifiers.
