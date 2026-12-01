# Thermal pad working compression

The example's 0.780–0.800 mm processor-to-spreader gap passes the Würth WE-TGF 40101010 recommendation. With both PET films removed, the pad is 1.0 ±0.1 mm thick. The drawing recommends 10–30% compression with even pressure. Both limits are inclusive. [Part drawing and handling guidance, revision 001.001, pp. 1–2](https://www.we-online.com/components/products/datasheet/40101010.pdf) · [Family design guideline, pp. 2–5](https://www.we-online.com/components/media/o489339v410%20WE-eiSos_Thermal_Guidelines_TGF_Screen.pdf)

| Synthetic face gap (mm) | Compression (%) | Geometric outcome |
|---|---|---|
| 0.780–0.800 | 11.111 to 29.091 | Example passes |
| 0.770–0.810 | 10.000 to 30.000 | Both boundaries pass with zero margin |
| 0.770–0.811 | 9.889 to 30.000 | Below minimum |
| 0.769–0.810 | 10.000 to 30.091 | Above maximum |
| 0.795–0.805 | 10.556 to 27.727 | Pass |
| 0.760–0.840 | 6.667 to 30.909 | Both limits exceeded at the same 0.800 mm nominal gap as the preceding case |
| 0.560–1.040 | −15.556 to 49.091 | Both limits exceeded, with up to 0.140 mm of air |

```mermaid
flowchart TD
    A["Face gap and free pad thickness"] --> C["Check the two controlling corners"]
    B["Working range for this pad"] --> C
    C --> D["Project check and corner evidence"]
```

Use the screen when fixed stops set the separation between clean, parallel rigid faces. Supply the gap and free-thickness bounds in millimetres over the operating conditions. A floating heatsink, tilted face or flexible board needs measured or modelled separation over the loaded pad footprint. Check clamp load, board deflection, aging and temperature rise separately.

| File | Use |
|---|---|
| [we-tgf-40101010.json](we-tgf-40101010.json) | Example faces, dimensions, geometry declaration and cited pad limits. |
| [screen.py](screen.py) | Reads a case and writes the project verdict with its controlling corners. |

<details>
<summary>Run the example and read its verdict</summary>

From a checkout with the core dependencies installed, run this command. Pass a file path or use `-` to read one JSON object from standard input.

```sh
example=docs/examples/thermal-pad
PYTHONPATH=software python "$example/screen.py" "$example/we-tgf-40101010.json" > pad-report.json &&
  jq -e '.pass' pad-report.json
```

A completed report exits 0, including a violation or insufficient evidence. Invalid input exits 2 and writes a diagnostic to standard error. The `&&` runs the predicate after the report succeeds. The predicate exits 0 for a pass and 1 for a violation or insufficient evidence. Read `jq -r '.outcome' pad-report.json` to distinguish the latter two.

</details>

<details>
<summary>Calculate the controlling corners or derive the gap from a limiter</summary>

For face gap *g* and free thickness *t*, signed compression is 100(*t* − *g*) / *t*. A negative value indicates a possible air gap. In the example the 0.800 mm gap and 0.90 mm pad give the minimum, 11.111%. The 0.780 mm gap and 1.10 mm pad give the maximum, 29.091%. For percentage limits *L* and *U*, the recipe checks 100*g* ≤ (100 − *L*)*t* at minimum compression and 100*g* ≥ (100 − *U*)*t* at maximum compression, using exact decimal products before rounding for display.

Derive the gap from the face datums and independent tolerance contributions. Shared datum offsets cancel. If a spreader lands on a compression limiter through a spacer and the pad sits on the spacer, the gap is the limiter's standout. For a 5.000 ±0.020 mm limiter and 4.200 ±0.020 mm spacer measured from the same underside, the inputs and their differences fall on a 0.001 mm grid. Formatting the metre-valued result at that drawing resolution recovers the specified endpoints. Use bounds justified by the drawing for any other chain. [Limiter formula](../../../software/cadagent/formulas/limiters.py)

```python
from decimal import Decimal
from cadagent.formulas import limiter_stack
from screen import read_case, screen  # in docs/examples/thermal-pad

case = read_case("we-tgf-40101010.json")
stack = limiter_stack(0.005, 0.0042, 0.000020, 0.000020)["standout"]
case["face_gap_mm"] = [Decimal(f"{1000 * stack[end]:.3f}") for end in ("low", "high")]
assert screen(**case)["outcome"] == "outside_recommendation"
```

</details>

<details>
<summary>Set the material limits and configure a project check</summary>

In the serialized `recommendation`, `applies` names the exact pad part and `verified` records that the cited recommendation was read. Use `null` for an unavailable range. Missing source or verification, a different part, or unconfirmed geometry gives `insufficient_evidence`. Leave `rigid_parallel_fixed_stops` false or absent until the assumption applies. A named variant or evaluated process parameters require an applicability decision. The report retains these conditions and asks for a range valid across the operating conditions. Carry over evaluation parameters omitted by older serialized limits. [Limit fields](../../../software/cadagent/manufacturing/process.py)

A geometric violation gives `outside_recommendation`. The report retains geometric witnesses whenever the fixed-stop assumptions hold. To block an out-of-range result or missing evidence, run the script during the project build and require both booleans. [Project checks](../../toolkit.md)

```yaml
cad:
  checks:
    - id: thermal-pad
      file: pad-report.json
      pass_key: [evidence_complete, pass]
```

</details>

[Worked examples](../README.md)
