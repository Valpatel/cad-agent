# Thermal pad working compression

Use this screen when fixed stops set the distance between two clean, parallel rigid faces. The fixture pairs a synthetic processor-to-spreader gap with the Würth WE-TGF 40101010 pad. Its drawing gives a free thickness of 1.0 ±0.1 mm excluding both PET films and recommends 10–30% compression with even pressure. The calculation treats both limits as inclusive. [Part drawing and handling guidance, revision 001.001, pp. 1–2](https://www.we-online.com/components/products/datasheet/40101010.pdf) · [Family design guideline, pp. 2–5](https://www.we-online.com/components/media/o489339v410%20WE-eiSos_Thermal_Guidelines_TGF_Screen.pdf)

```mermaid
flowchart TD
    A["Face gap and free pad thickness"] --> C["Check the two controlling corners"]
    B["Working range for this pad"] --> C
    C --> D["Project check and corner evidence"]
```

From a checkout with the core dependencies installed, write the example verdict. Pass a file path or use `-` to read one JSON object from standard input.

```sh
example=docs/examples/thermal-pad
cat "$example/we-tgf-40101010.json" | PYTHONPATH=software python "$example/screen.py" - > pad-report.json &&
  jq -e '.pass' pad-report.json
```

The producer exits 0 after writing any completed report, including a violation or insufficient evidence. An invalid input exits 2 with a diagnostic on standard error. The `&&` runs the CI predicate only after a report was produced. For these reports the predicate exits 0 for a pass and 1 for a violation or insufficient evidence. Read `jq -r '.outcome' pad-report.json` to distinguish those outcomes.

| File | Use |
|---|---|
| [we-tgf-40101010.json](we-tgf-40101010.json) | Replace the named faces, material, dimensional bounds, source and geometry declaration with the project's inputs. |
| [screen.py](screen.py) | Reads the decimal dimensions and manufacturer limit, then emits a standard cad-agent gate verdict. |

For a face gap *g* and free pad thickness *t*, signed compression is 100(*t* − *g*) / *t*. Negative compression gives the extent of a possible open interface. At the 0.800 mm gap and 0.90 mm pad the minimum is 11.111%. At the 0.780 mm gap and 1.10 mm pad the maximum is 29.091%. For limits *L* and *U* in percent, the inclusive comparisons are 100*g* ≤ (100 − *L*)*t* at the minimum and 100*g* ≥ (100 − *U*)*t* at the maximum. The recipe compares exact decimal products before converting the results for display.

| Synthetic face gap (mm) | Compression (%) | Geometric outcome |
|---|---|---|
| 0.770–0.810 | 10.000 to 30.000 | Both boundaries pass with zero margin |
| 0.770–0.811 | 9.889 to 30.000 | Below minimum |
| 0.769–0.810 | 10.000 to 30.091 | Above maximum |
| 0.795–0.805 | 10.556 to 27.727 | Pass |
| 0.760–0.840 | 6.667 to 30.909 | Both limits exceeded at the same 0.800 mm nominal gap as the preceding case |
| 0.560–1.040 | −15.556 to 49.091 | Both limits exceeded, with up to 0.140 mm of air |

Supply both intervals in millimetres over the required operating conditions. Use the face datums and the actual independent tolerance contributions to obtain the face gap. A shared datum offset cancels. A floating heatsink, tilted face or flexible board needs measured or modelled separation over the loaded pad footprint. Leave `rigid_parallel_fixed_stops` false or absent until the fixed-stop assumption applies. The physical assembly also needs separate evidence for clamp load, board deflection, aging and temperature rise.

If a spreader lands on a compression limiter through a plastic spacer and the pad sits on the spacer, the face gap equals the limiter's standout. For a 5.000 ±0.020 mm limiter and a 4.200 ±0.020 mm spacer measured from the same underside, use the public tolerance formula as the upstream step. In this example all four drawing inputs lie on a 0.001 mm grid, so their sums and differences do too. Formatting its metre-valued float outputs at that known drawing resolution recovers the specified endpoints. For other datum chains, supply their own justified gap bounds. [Limiter formula](../../../software/cadagent/formulas/limiters.py)

```python
from decimal import Decimal
from cadagent.formulas import limiter_stack
from screen import read_case, screen  # in docs/examples/thermal-pad

case = read_case("we-tgf-40101010.json")
stack = limiter_stack(0.005, 0.0042, 0.000020, 0.000020)["standout"]
case["face_gap_mm"] = [Decimal(f"{1000 * stack[end]:.3f}") for end in ("low", "high")]
assert screen(**case)["outcome"] == "outside_recommendation"
```

The `recommendation` row uses the public [Limit](../../../software/cadagent/manufacturing/process.py) fields. In this recipe `applies` names the exact pad part and `verified` records that the cited material recommendation has been read. Use `null` for an unavailable range. A missing source, unverified range, different pad or unconfirmed geometry gives `insufficient_evidence`. A geometric violation gives `outside_recommendation`. Both block acceptance. A range with a named variant or evaluated process parameters also needs an applicability decision. The report retains these conditions and asks for a range valid across the intended operating conditions. The recipe reads the numeric fields from a serialized Limit. When importing limits from earlier releases, carry over the evaluation parameters that their JSON output omitted. The recipe retains the geometric witnesses whenever the geometry assumptions hold.

For a project, run the same script during its build and configure the report consumer with both booleans. It identifies a failed range as `pass is false` and also flags `evidence_complete is false` when the material or geometry evidence is missing. [Project checks](../../toolkit.md)

```yaml
cad:
  checks:
    - id: thermal-pad
      file: pad-report.json
      pass_key: [evidence_complete, pass]
```

[Worked examples](../README.md)
