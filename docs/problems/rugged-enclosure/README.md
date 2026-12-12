# Rugged enclosure for a Seeed XIAO

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="../../img/problems/rugged-enclosure-still.svg">
  <img src="../../img/problems/rugged-enclosure.svg" alt="Removable cover above a protected board and accessible USB port" width="640" height="168">
</picture>

A field technician needs a pocket logger that can survive being dropped and can be opened with a single driver. Package a Seeed Studio XIAO SAMD21 without soldered headers. Keep USB-C accessible and allow a reset without opening the enclosure. Show how the board is retained when the cable is pulled.

Start with the [manufacturer's board documentation and drawing](https://wiki.seeedstudio.com/Seeeduino-XIAO/). The 21 × 17.8 mm outline alone cannot tell you where to cut the port. Record the exact board revision, drawing or measurements and the plug envelope. If a dimension is missing, identify the measurement that would release the design.

Hand in editable CAD, a reopened STEP assembly, a port section with the plug inserted, and a removal sequence. Include a small port coupon and a test plan for the drop target.

| Interview material | Use |
|---|---|
| [Design constraints](input.json) | Treat these as project requirements. Record additional assumptions separately. |

## Review by hand

Check the outer envelope and printed walls on the export. Sweep the plug and driver through their approach paths at the tolerance extremes. Verify reset travel and demonstrate removal without prying on the board. A clear connector shell with a blocked cable overmold fails. Reserve drop survival for a physical test with a functional check before and after.

Mark each requirement **met**, **failed** or **unverified**. Cite the file and measurement behind each verdict. Keep the initial submission when asking for a revision.

[All design problems](../README.md)
