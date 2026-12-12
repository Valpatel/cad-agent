# Breakout board you can probe

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="../../img/problems/breakout-pcba-still.svg">
  <img src="../../img/problems/breakout-pcba.svg" alt="Breakout board with four exposed test pads and a probe" width="640" height="168">
</picture>

Turn a four-wire harness into a probeable adapter. J1 and J2 face opposite edges. A technician must reach all four test points with both plugs fitted. The contract names pins as seen from the mating face. Select two matching, keyed connector footprints and cite the manufacturer drawings you used.

Submit editable schematic and PCB files, an exported netlist, BOM, Gerbers, drill files, STEP, native ERC and DRC reports and a marked-up view with both plugs and a probe in place.

| Interview material | Use |
|---|---|
| [Design constraints](input.json) | Treat these as project requirements. Record additional assumptions separately. |

## Review by hand

Compare every exported net against the pin numbers and test points. Reopen the fabrication layers to check the outline, drill registration, copper clearance and labels. Inspect the STEP assembly for plug insertion and vertical probe access. A board that routes cleanly but mirrors J2 fails. Confirm continuity and keying on hardware before use. For a smaller exercise, try the [netlist interview](../connector-breakout/README.md).

Mark each requirement **met**, **failed** or **unverified**. Cite the file and measurement behind each verdict. Keep the initial submission when asking for a revision.

[All design problems](../README.md)
