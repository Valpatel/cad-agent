# cadagent.library

The parts library: KiCad footprints and 3D bodies for real parts, drawn from their datasheets; the hardware tables
the bodies are built from; and the checks that a board shows every part. It sits in the shared core, beside
`geometry/` and `formulas/`, because boards and mechanical assemblies both use it (#287). Its place in the topic tree is
electrical/circuit-boards/parts-library.

## Build and register the library

From a KiCad project folder, run `cad-agent library build "Generated Parts" --project .`:

    Generated Parts/cad-agent.kicad_dbl                 symbol library for the KiCad chooser
    Generated Parts/cad-agent.sqlite3                   part IDs, stock symbol IDs and assigned footprints
    Generated Parts/cad-agent.pretty/*.kicad_mod         footprints with model paths relative to the project
    Generated Parts/cad-agent.3dshapes/*.step            coloured STEP models (requires the cad extra)

Use `--no-models` to generate symbols and footprints with Python's standard library. Use `--parts` to
build selected parts. Subsequent builds in the same folder update those parts and retain earlier ones.

1. Install the stock KiCad symbol libraries and an SQLite ODBC driver visible to KiCad. On Debian the
   driver is provided by `libsqliteodbc`. For Flatpak KiCad, install `org.kicad.KiCad.ODBCDriver.sqliteodbc`.
   The build uses the registered name `SQLite3` by default. If your platform registers a different name,
   pass its name, for example `--odbc-driver "SQLite3 ODBC Driver"`. Subsequent builds remember this setting.
2. In the Schematic Editor, open **Preferences → Manage Symbol Libraries → Project Specific Libraries**.
   Add the generated `.kicad_dbl` under the nickname `cad-agent`. In the Footprint Editor, use
   **Manage Footprint Libraries** to add the `.pretty` directory under the same nickname.
   For projects that manage their tables as text, `--project` prints the two entries to insert into the
   existing `sym-lib-table` and `fp-lib-table`.
3. In **Place Symbols**, search for a part key such as `shunt_css2h_3920`. The symbol carries its
   assigned `cad-agent` footprint. Keep the SQLite file beside its `.kicad_dbl`. The project and
   its generated files can move together when registered using the printed project-relative paths.
   Choose a path free of semicolons because the SQLite ODBC driver uses them to separate settings.

The six parts use the same stock symbols and pin connections as the Gyropup fuse board.

| Generated chooser key | Stock symbol | Numbered connections |
|---|---|---|
| `fuseholder_mini_fl1` | `Device:Fuse` | Terminals 1 and 2. The locating slot is unnumbered. |
| `shunt_css2h_3920` | `Device:R_Shunt` | Current 1 and 4, Kelvin sense 2 and 3. The footprint joins 1–2 and 3–4. |
| `lug_stud_m4`, `lug_stud_m6` | `Connector_Generic:Conn_01x01` | Stud and thermal vias share pin 1. |
| `bond_hole_m5` | `Mechanical:MountingHole_Pad` | Bond and thermal vias share pin 1. |
| `slot_4x10` | `Mechanical:MountingHole` | The non-plated slot has no pins. |

[KiCad database libraries and ODBC setup](https://docs.kicad.org/9.0/en/eeschema/eeschema.html#database-libraries) ·
[Gyropup fuse board schematic](https://github.com/Valpatel/gyropup/blob/41c5c266569d6141ecda28711188343b54ab43d8/hardware/fuse-board/fuse-board.kicad_sch)

**What it adopts, and the licences** (the survey is on #287):
- KiCad's stock libraries for the parts they have (0603, 2512, TSSOP-10, JST GH), used by name and
  `${KICAD10_3DMODEL_DIR}`, never copied. Copying them would bring in CC-BY-SA 4.0 and its own LICENSE file.
- The conventions of KiCad's generators (`kicad-library-tools`), but not their GPL code: millimetres, the origin at the
  footprint's, z = 0 on the board's top face, and y up in the 3D frame.
- The ISO head tables of the vendored `bd_warehouse` (Apache-2.0), checked row by row.
- Vendor and aggregator CAD (SnapEDA, Ultra Librarian, SamacSys, EasyEDA) is **never committed**. A project may fetch
  it for its own use and cite it, as the `mcmaster-parts` skill does for McMaster models.

Everything here is drawn from datasheet numbers, so it is MIT like the rest of cad-agent.

Arrows follow the data:

```mermaid
flowchart TD
    DS["datasheets<br/>Littelfuse · Bourns · ISO"] --> PA["parts.py<br/>golden vectors, sources"]
    HW["hardware.py<br/>ISO tables, register()"] --> BO["bodies.py<br/>CadQuery envelopes"]
    PA --> FP["footprints.py<br/>.kicad_mod writer"]
    PA --> BO
    PA --> SY["symbols.py<br/>stock symbol to generated footprint"]
    FP & BO & SY --> B["cad-agent library build<br/>.kicad_dbl · .sqlite3 · .pretty · .3dshapes"]
    B --> K["a KiCad project<br/>sym-lib-table · fp-lib-table"]
    K --> AU["audit.py<br/>model audit, registration"]
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class PA,HW,FP,BO,AU,SY here
    class DS,K near
    class B out
```

| Module | What it does |
|---|---|
| `parts.py` | The parts: footprint, body, the datasheet's numbers with the page each comes from, source and licence; `build()` |
| `symbols.py` | Writes the KiCad database configuration and its SQLite part rows |
| `footprints.py` | Footprints as data and the `.kicad_mod` writer (KiCad 9 format, stable UUIDs, no pcbnew); the parametric generators |
| `bodies.py` | CadQuery bodies in KiCad's model frame, their children named for the pads they meet (`pin<n>`, `terminal<n>`, `peg`); coloured STEP |
| `hardware.py` | Socket and button heads (ISO 4762, 7380-1), their bearing faces and cheese heads' (ISO 14580, 1207), ISO 7089, 7090 and 7093-1 washers, nyloc nuts and ring lugs by size, each with its source; `register()` for other families (#283's clinch hardware) |
| `audit.py` | `model_audit`: every footprint of a board or library has a model that resolves, or a waiver with its reason. `registration`: a body sits on the board, its pins pass through their pads' holes and its terminals lie over their pads |
| `sexp.py` | Reads and writes KiCad's S-expression files (standard library only) |

**The parts so far** are the ones Gyropup's fuse board needed first:
- the Littelfuse MINI FL1 holder 178.6764.0001, with MINI blade fuses by rating;
- the Bourns CSS2H-3920 shunt on a Kelvin layout;
- M4 and M6 lug studs;
- an M5 bonding mounting hole;
- a non-plated slot.

<details>
<summary>Adding a part</summary>

1. Write its footprint generator and its body.
2. Add a `Part` with its stock symbol ID, the datasheet's numbers and the page each comes from.
   Check numbered footprint pads against the symbol pins, including any Kelvin taps.
3. Add a test that holds the footprint and body to those numbers. `tests/library/test_bodies.py` already runs the
   registration check on every part with a body.

</details>

**Limits:**
- The bodies are envelopes: right for pictures, layout and clearance, but not the manufacturer's model.
- An assumed dimension is marked where it is used.
- The audit checks what the files say, not that the part matches its datasheet. A footprint that matches its datasheet
  can still be the wrong footprint for the part fitted, so check the part number.
- CAD does not prove fit, solderability or current rating.

<details>
<summary>When to split or extract the library</summary>

- Split it into `kicad/` and `mechanical/` when either side reaches three modules of its own, for example when #283
  brings PEM and rivet bodies.
- Move it to its own repository only on a trigger: clones grow by tens of MB, the licences diverge (KiCad content
  adopted), or people want the parts without the toolkit.

</details>

Related: [package map](../README.md) · [electrical](../electrical/README.md) (board evidence) ·
[mechanical](../mechanical/README.md) (`mcmaster`, fastener envelopes) · [tests](../../../tests/library/README.md)

| File | Purpose |
|---|---|
| [__init__.py](__init__.py) | Package entry point; public imports and compatibility behavior are defined here. |
