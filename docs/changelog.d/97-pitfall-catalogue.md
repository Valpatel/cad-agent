**New**
- `cad-agent pitfalls` lists the common CAD mistakes by coverage: caught by a check, caught in part, or found by review
  only, and which checks have no test that plants the defect (#97).
- Each review packet's `manifest.json` lists under `pitfalls` the common mistakes its gates measured and the ones nothing
  in the packet looked at, with the reason (#97).

**Changed**
- The tables in `docs/practice/common-issues.md` are generated from `docs/research/pitfalls.yaml`. Each row
  says what the check catches and what a review still has to look at, and four rows are new: small sheet-metal bends,
  floating parts, moving parts that collide, and contents through a wall (#97).

**Projects must change**
- Go over a reviewed or signed-off section again after its packet is next rendered: the packet's instructions changed, and a review
  is bound to them. Until then its result stands; after it, the section reads `gated`, stale on `checklist` (#97).
