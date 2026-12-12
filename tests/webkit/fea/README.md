# FEA viewer tests

Run `npm run test:fea` from `tools/site/`. The command runs the standalone viewer and contained panels. Set
`PLAYWRIGHT_BROWSER=webkit` for WebKit or `PLAYWRIGHT_BROWSER=chromium PLAYWRIGHT_CHANNEL=chromium` for Chromium.
`TEST_OUTPUT` selects the directory for screenshots and measured bounds. It defaults to `/tmp/cad-agent-fea`.

```mermaid
flowchart LR
  Browser[Browser tests] --> Viewer[FEA viewer]
  Unit[Example data test] --> Case[FEA case]
  Unit --> STL[Original STL]
```

| File | Purpose |
|---|---|
| [fixture.mjs](fixture.mjs) | A synthetic triangle in the native FEA case format, shared with the standalone browser test. |
| [contained-browser.mjs](contained-browser.mjs) | Runs the public FEA/file example, checks independent FEA panels and repeats the original full-page geometry control. |
| [example.test.mjs](example.test.mjs) | Checks that the published tensile coupon and its axial field match the documented specimen, stress and displacement. Run with `npm run test:webkit-unit` from `tools/site/`. |

[Web kit tests](../README.md)
