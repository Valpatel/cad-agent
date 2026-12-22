"""Geometry checks shared by CAD projects (cadquery / OCP / trimesh, all lazy).

These are screens computed from the CAD model. None of them certifies that a
printed part fits, prints without support, or survives load.
"""

from __future__ import annotations

import datetime
import hashlib
import logging
import os
import re
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

from cadagent._deps import require

Rotation = Tuple[Tuple[float, float, float], float]

# The FILE_NAME time stamp export_step writes when SOURCE_DATE_EPOCH is not set: a fixed date, not the write time.
STEP_DATE = "2000-01-01T00:00:00"
# The STEP writer settings export_step uses on every call, because they are process-wide and earlier code may have
# changed them: cadquery's exportStep defaults (pcurves, precision mode 0, millimetres) and the schema, AP214 (OCCT's
# default; cadquery never sets it, but project code may choose AP242). The previous values are put back afterwards.
STEP_SETTINGS = (("write.surfacecurve.mode", 1), ("write.precision.mode", 0), ("xstep.cascade.unit", "MM"),
                 ("write.step.unit", "MM"), ("write.step.schema", "AP214IS"))
# OCCT's STEP reader ends a string early at a doubled quote followed by spaces or double quotes and then ',' or ')':
# it reads 'post (6'')' or 'a''")' back as no name at all, although Part 21 allows both. The rule matched the reader
# on 1,572 probes (review of #149). The vendored text-to-cad step_export documents the space case (_MISREAD_QUOTE)
# and rewrites the quote as \X\27 in the text; through the API that is not possible, because OCCT doubles the
# backslash, so such names are refused.
_MISREAD_QUOTE = re.compile(r"'[ \"]*[,)]")

class GeometryError(RuntimeError):
    """A part failed a hard geometry requirement (e.g. a non-watertight STL)."""

def solid_report(shape: Any) -> Dict[str, Any]:
    """Validity, solid count, volume and bounding box of a cadquery Shape."""
    bb = shape.BoundingBox()
    return {
        "cad_valid": bool(shape.isValid()),
        "solid_count": len(shape.Solids()),
        "volume_cm3": round(shape.Volume() / 1000.0, 3),
        "bounds_mm": [round(v, 3) for v in (bb.xmin, bb.ymin, bb.zmin, bb.xmax, bb.ymax, bb.zmax)],
        "size_mm": [round(v, 3) for v in (bb.xlen, bb.ylen, bb.zlen)],
    }

# The tool offsets robust_cut tries, in order, when a tool's cut fails or gives a bad shape: 0.01 mm along each axis,
# both ways, then along the diagonal (0.017 mm long). That is well under any printer's resolution, but it does move
# the cut: each nudge used is reported.
CUT_NUDGES_MM: Tuple[Tuple[float, float, float], ...] = (
    (0.01, 0.0, 0.0), (-0.01, 0.0, 0.0), (0.0, 0.01, 0.0), (0.0, -0.01, 0.0), (0.0, 0.0, 0.01), (0.0, 0.0, -0.01),
    (0.01, 0.01, 0.01))
# Relative slack on robust_union / robust_cut's volume bounds, on top of the adaptive integration's own error estimate:
# the inputs' volumes carry their own small errors and clean() can move a volume by float noise. 1 mm^3 on a 1e6 mm^3
# block, under any real cut.
_VOLUME_SLACK = 1e-6
_log = logging.getLogger(__name__)

def _shape(shape: Any, what: str) -> Any:
    """A cadquery Shape from a Shape or a one-object Workplane."""
    vals = getattr(shape, "vals", None)
    if callable(vals):
        objs = list(vals())
        if len(objs) != 1:
            raise GeometryError(f"{what}: a Workplane with {len(objs)} objects; pass one shape")
        shape = objs[0]
    return shape

def _measured(shape: Any) -> Tuple[float, float]:
    """``(volume mm^3, estimated error mm^3)`` of a solid, by the relation gate's adaptive integration
    (``cadagent.review.gates.relations``, docs/practice/volume-precision.md), which also runs that gate's strict validation:
    an open, inverted or free-faced shape raises ``ValueError``. ``Shape.Volume()``'s default overload can mismeasure
    curved, trimmed faces (by 14 mm^3 on one screw), enough to fail a good boolean's volume bound or pass a bad one."""
    from cadagent.review.gates.relations import _measure_volume   # lazy: the gate imports nothing from here

    m = _measure_volume(_wrapped(shape))
    return m.value, m.error

def _volume(shape: Any) -> float:
    return _measured(shape)[0]

def _boolean_problem(result: Any, low: float, high: float) -> Optional[str]:
    """Why ``result`` of a boolean is not usable, or None: null, invalid (``isValid``, then the relation gate's strict
    checks), no solids, or a volume outside ``[low, high]`` (mm^3, with ``_VOLUME_SLACK`` and the integration's
    estimated error). The volume bound catches what ``isValid`` does not: OCCT can
    return an empty, valid compound for a multi-argument fuse of nearly coincident solids."""
    try:
        if result is None or _wrapped(result).IsNull():
            return "null shape"
        if not result.isValid():
            return "invalid shape"
        if low > 0 and not result.Solids():
            return "no solids"
        volume, error = _measured(result)
    except Exception as exc:                              # noqa: BLE001  (OCCT raises several types)
        return f"check raised {type(exc).__name__}: {exc}"
    slack = _VOLUME_SLACK * max(abs(high), 1.0) + error
    if not low - slack <= volume <= high + slack:
        return f"volume {volume:.6g} mm^3 outside the expected [{low:.6g}, {high:.6g}]"
    return None

def _attempt(op: Any, low: float, high: float, clean: bool) -> Tuple[Any, Optional[str]]:
    """Run the boolean ``op()``, clean the result if asked (keeping the uncleaned one when cleaning breaks it) and
    check it. Returns (result, None) or (None, why it failed)."""
    try:
        raw = op()
    except Exception as exc:                              # noqa: BLE001
        return None, f"raised {type(exc).__name__}: {exc}"
    candidates = []
    if clean:
        try:
            candidates.append(raw.clean())
        except Exception:                                 # noqa: BLE001
            pass
    candidates.append(raw)
    why = None
    for candidate in candidates:
        why = _boolean_problem(candidate, low, high)
        if why is None:
            return candidate, None
    return None, why

def _check_inputs(shapes: Sequence[Any], names: Sequence[str]) -> None:
    """Refuse an input the check fails, or a compound whose solids share volume: OCCT treats such a compound as a
    boolean argument without complaint and cuts or fuses it wrong (its volume counts the shared part twice, so even
    the volume bound passes), as the relation gate's ``solid_interference`` says."""
    from cadagent.review.gates.relations import solid_interference   # lazy, as in _measured

    for shape, name in zip(shapes, names):
        why = _boolean_problem(shape, 0.0, float("inf"))
        if why is None and len(shape.Solids()) > 1:
            try:
                shared = solid_interference(shape)
            except Exception as exc:                      # noqa: BLE001
                why = f"solid interference check raised {type(exc).__name__}: {exc}"
            else:
                if shared:
                    i, j, mm3 = shared[0]
                    why = (f"a compound whose solids {i} and {j} share {mm3:.6g} mm^3; fuse its solids first "
                           "(robust_union(*shape.Solids()))")
        if why is not None:
            raise GeometryError(f"{name} is not a usable shape ({why}); fix it before the boolean")

def _note(report: Optional[List[Dict[str, Any]]], entry: Dict[str, Any]) -> None:
    _log.warning("%s", entry)
    if report is not None:
        report.append(entry)

def robust_union(*shapes: Any, clean: bool = True, report: Optional[List[Dict[str, Any]]] = None) -> Any:
    """Fuse cadquery ``shapes`` into one shape that is checked, or raise ``GeometryError``.

    First one multi-argument fuse (fast). If it raises or its result fails the check, the shapes are fused one at a
    time, each step checked. The check, after every boolean: not null, ``isValid()``, at least one solid, and a
    volume between the largest input's and the sum of the inputs' (OCCT can return an empty but *valid* compound for
    a multi-argument fuse of nearly coincident solids, which ``isValid`` alone passes). ``None`` arguments are
    skipped, and a one-object Workplane counts as its shape. Every input must pass the same check first, since an
    invalid input fuses or cuts silently wrong.

    ``report``: a list that gets one dict per fallback taken (``{"op": "union", "fallback": "sequential",
    "reason": ...}``); each is also logged as a warning on the ``cadagent.geometry`` logger. ``clean``: run
    ``Shape.clean()`` on each result (a result that cleaning breaks is kept uncleaned).

    Limits: the check proves the result is a valid solid of plausible volume, not that it is the union you meant. Each
    one-at-a-time step must keep what is already fused, but the first multi-argument fuse is bounded only by the
    largest input and the sum: one that drops a whole solid and still holds more than the largest input passes.
    """
    require("cadquery", "robust_union")
    parts = [_shape(s, f"union argument {i}") for i, s in enumerate(shapes) if s is not None]
    if not parts:
        raise GeometryError("robust_union: no shapes")
    _check_inputs(parts, [f"union argument {i}" for i in range(len(parts))])
    if len(parts) == 1:
        return parts[0]
    volumes = [_volume(p) for p in parts]
    first, rest = parts[0], parts[1:]
    result, why = _attempt(lambda: first.fuse(*rest), max(volumes), sum(volumes), clean)
    if result is not None:
        return result
    _note(report, {"op": "union", "fallback": "sequential", "shapes": len(parts), "reason": why})
    out, so_far = first, volumes[0]
    for i, (part, volume) in enumerate(zip(rest, volumes[1:]), 1):
        # each step keeps what is already fused: between max(vol(out), vol(part)) and their sum
        prev = out
        out, why = _attempt(lambda: prev.fuse(part), max(so_far, volume), so_far + volume, clean)  # noqa: B023
        if out is not None:
            so_far = _volume(out)
        if out is None:
            raise GeometryError(f"robust_union: fusing shape {i} of {len(parts)} one at a time failed ({why})")
    return out

def robust_cut(base: Any, *tools: Any, clean: bool = True, nudges: Sequence[Sequence[float]] = CUT_NUDGES_MM,
               report: Optional[List[Dict[str, Any]]] = None) -> Any:
    """Cut cadquery ``tools`` from ``base`` and return a checked shape, or raise ``GeometryError``.

    First one multi-tool cut. If it raises or its result fails the check, the tools are cut one at a time; a tool
    whose cut still fails is retried moved by each offset in ``nudges`` (mm, default ``CUT_NUDGES_MM``: 0.01 mm
    along each axis, then the diagonal) until one passes. If none does, ``GeometryError``. The check, after every
    boolean: not null, ``isValid()``, at least one solid, and a volume between ``base``'s minus the tools' and
    ``base``'s own. ``None`` tools are skipped, and inputs are checked first as in ``robust_union``.

    ``report``: a list that gets one dict per fallback (``{"op": "cut", "fallback": "one_at_a_time", ...}``) and
    per nudge used (``{"op": "cut", "tool": i, "nudge_mm": [dx, dy, dz], "reason": ...}``), each also logged as a
    warning on the ``cadagent.geometry`` logger. A nudge moves that tool's cut by the nudge's length (0.01 mm on an axis, 0.017 mm on the default diagonal): check it matters
    nowhere (a press fit, a sealing face) before shipping the part.

    Limits: a valid result can still miss a cut a tool does not reach; the check bounds volume, not intent.
    """
    require("cadquery", "robust_cut")
    base = _shape(base, "cut base")
    cutters = [_shape(t, f"cut tool {i}") for i, t in enumerate(tools) if t is not None]
    _check_inputs([base] + cutters, ["cut base"] + [f"cut tool {i}" for i in range(len(cutters))])
    if not cutters:
        return base
    base_volume = _volume(base)
    volumes = [_volume(t) for t in cutters]
    result, why = _attempt(lambda: base.cut(*cutters), base_volume - sum(volumes), base_volume, clean)
    if result is not None:
        return result
    _note(report, {"op": "cut", "fallback": "one_at_a_time", "tools": len(cutters), "reason": why})
    out = base
    for i, (tool, volume) in enumerate(zip(cutters, volumes)):
        high = _volume(out)
        attempts = [(0.0, 0.0, 0.0)] + [tuple(float(c) for c in d) for d in nudges]
        reasons = []
        for offset in attempts:
            moved = tool.translate(_vector(offset)) if any(offset) else tool
            cut, why = _attempt(lambda: out.cut(moved), high - volume, high, clean)  # noqa: B023
            if cut is not None:
                if any(offset):
                    _note(report, {"op": "cut", "tool": i, "nudge_mm": list(offset), "reason": reasons[0]})
                out = cut
                break
            reasons.append(why)
        else:
            raise GeometryError(f"robust_cut: tool {i} of {len(cutters)} failed unmoved and with every nudge "
                                f"({len(attempts) - 1}); first failure: {reasons[0]}")
    return out

def _vector(offset: Sequence[float]) -> Any:
    return require("cadquery", "boolean nudges").Vector(*offset)

def flatten_to_bed(shape: Any) -> Any:
    """Translate so the bounding box minimum sits at the origin (z=0 is the bed)."""
    bb = shape.BoundingBox()
    return shape.translate((-bb.xmin, -bb.ymin, -bb.zmin))

# The distance under which export_print_stl welds open-edge vertices of the tessellation: 1 µm. OCCT can split a
# vertex by less than that where one face meets another tangentially, which leaves a valid solid's STL open.
WELD_MM = 0.001

def weld_open_vertices(mesh: Any, tolerance_mm: float = WELD_MM) -> int:
    """Merge the vertices of ``mesh``'s open edges (edges of one face) that lie within ``tolerance_mm`` of each
    other, in place, and return how many vertices were merged away.

    Only open-edge vertices are candidates, so a closed part of the mesh is never touched, and two vertices merge
    when they are within the tolerance (chains merge transitively), not when they round to the same grid cell; a
    group whose points lie more than the tolerance from the one it keeps is left as it is.
    Each group keeps its lowest-index vertex's position. Faces that collapse are left for the caller's
    degenerate-face pass. A gap wider than the tolerance stays open: welding does not fill holes.
    """
    np = require("numpy", "vertex weld")
    trimesh = require("trimesh", "vertex weld")
    if tolerance_mm <= 0 or len(mesh.faces) == 0:
        return 0
    edges = mesh.edges_sorted
    open_edges = edges[trimesh.grouping.group_rows(edges, require_count=1)]
    candidates = np.unique(open_edges)
    if len(candidates) < 2:
        return 0
    points = np.asarray(mesh.vertices)[candidates]
    parent = {int(v): int(v) for v in candidates}

    def root(v: int) -> int:
        while parent[v] != v:
            parent[v] = parent[parent[v]]
            v = parent[v]
        return v

    cells: Dict[Tuple[int, int, int], List[int]] = {}
    for k, cell in enumerate(map(tuple, np.floor(points / tolerance_mm).astype(np.int64))):
        cells.setdefault(cell, []).append(k)
    near = [(dx, dy, dz) for dx in (-1, 0, 1) for dy in (-1, 0, 1) for dz in (-1, 0, 1)]
    for (cx, cy, cz), members in cells.items():
        for dx, dy, dz in near:
            for j in cells.get((cx + dx, cy + dy, cz + dz), ()):
                for i in members:
                    if i < j and float(np.linalg.norm(points[i] - points[j])) <= tolerance_mm:
                        a, b = root(int(candidates[i])), root(int(candidates[j]))
                        if a != b:
                            parent[max(a, b)] = min(a, b)
    groups: Dict[int, List[int]] = {}
    for v in parent:
        groups.setdefault(root(v), []).append(v)
    remap = np.arange(len(mesh.vertices))
    vertices = np.asarray(mesh.vertices)
    merged = 0
    for r, members in groups.items():
        if len(members) < 2:
            continue
        # a chain of near pairs can span more than the tolerance: leave such a group open, so the check still fails
        if float(np.linalg.norm(vertices[members] - vertices[r], axis=1).max()) > tolerance_mm:
            continue
        for v in members:
            if v != r:
                remap[v] = r
                merged += 1
    if merged:
        mesh.faces = remap[np.asarray(mesh.faces)]
    return merged

def export_print_stl(
    shape: Any,
    path: Path,
    rotation: Optional[Rotation] = None,
    tolerance: float = 0.05,
    angular: float = 0.12,
    weld_mm: float = WELD_MM,
) -> Dict[str, Any]:
    """Export ``shape`` as an STL in print orientation and report on the mesh.

    ``rotation`` is ``(axis, degrees)`` about the origin, applied before the part
    is flattened onto z=0. Open-edge vertices within ``weld_mm`` (default 1 µm,
    ``WELD_MM``; 0 turns it off) are welded (``weld_open_vertices``), degenerate
    faces (from the tessellation or the weld) are removed, and the STL is
    rewritten if either changed it. Raises ``GeometryError`` if the resulting
    mesh is not watertight: a real hole, wider than ``weld_mm``, still fails.

    The report adds ``vertices_welded`` and the mesh volume before and after the
    weld (``mesh_volume_before_weld_mm3``, ``mesh_volume_mm3``), so a weld that
    changed more than a sliver shows. ``stl_sha256`` binds these recorded checks
    to the final written STL bytes, including any weld or face-removal rewrite.
    """
    cq = require("cadquery", "STL export")
    trimesh = require("trimesh", "STL watertight check")
    path = Path(path)
    print_shape = shape
    if rotation is not None:
        axis, degrees = rotation
        print_shape = print_shape.rotate((0, 0, 0), tuple(axis), degrees)
    print_shape = flatten_to_bed(print_shape)
    cq.exporters.export(print_shape, str(path), tolerance=tolerance, angularTolerance=angular)
    mesh = trimesh.load_mesh(path)
    volume_before = float(mesh.volume)
    welded = weld_open_vertices(mesh, weld_mm)
    keep = mesh.nondegenerate_faces()
    removed = int((~keep).sum())
    if removed:
        mesh.update_faces(keep)
    if removed or welded:
        mesh.remove_unreferenced_vertices()
        mesh.export(path)
    report = {
        "stl_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "degenerate_tessellation_faces_removed": removed,
        "vertices_welded": welded,
        "cad_valid": bool(shape.isValid()),
        "solid_count": len(shape.Solids()),
        "watertight": bool(mesh.is_watertight),
        "print_bounds_mm": [round(float(v), 3) for v in mesh.extents],
        "volume_cm3": round(shape.Volume() / 1000.0, 3),
        "mesh_volume_before_weld_mm3": round(volume_before, 3),
        "mesh_volume_mm3": round(float(mesh.volume), 3),
    }
    if not report["watertight"]:
        edges = mesh.edges_sorted
        open_edges = len(trimesh.grouping.group_rows(edges, require_count=1))
        raise GeometryError(f"non-watertight STL: {path} ({open_edges} open edges after welding "
                            f"{welded} vertices within {weld_mm} mm)")
    return report

def step_timestamp() -> str:
    """The time stamp ``export_step`` writes in the STEP header's ``FILE_NAME``; never the write time.

    ``SOURCE_DATE_EPOCH`` when it is set: the reproducible-builds convention
    (https://reproducible-builds.org/specs/source-date-epoch/), seconds since 1970-01-01 UTC, written in UTC as
    ``YYYY-MM-DDThh:mm:ss``. Otherwise ``STEP_DATE``, a fixed date. A value that is not a whole number of
    seconds raises ``ValueError`` (``cadagent.project.SourceDateEpochError``), as the convention asks, rather than
    being ignored.
    """
    from cadagent.project import source_date_epoch

    epoch = source_date_epoch()
    if epoch is None:
        return STEP_DATE
    return datetime.datetime.fromtimestamp(epoch, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")

def _step_string(value: str, what: str, fix: str) -> str:
    """``value`` if it can go in a STEP string as it is and read back the same: printable ASCII, and no quote
    followed by ``,`` or ``)`` with only spaces or double quotes between (``_MISREAD_QUOTE``). OCCT doubles quotes
    and backslashes. ``fix`` ends the error."""
    if not value or not all(" " <= c <= "~" for c in value):
        raise ValueError(f"{what} {value!r} is not printable ASCII; {fix}")
    if _MISREAD_QUOTE.search(value):
        raise ValueError(f"{what} {value!r} has a quote followed by ',' or ')', with only spaces or double quotes "
                         f"between, which OCCT's STEP reader misreads (it loses the name); {fix}")
    return value

def export_step(shape: Any, path: Path, name: Optional[str] = None) -> Path:
    """Write ``shape`` as a STEP file that has the same bytes every time the same model is exported.

    ``cadquery.exporters.export`` puts three things in a STEP file that change with no geometry change: the write
    time (header ``FILE_NAME``); the product name ``Open CASCADE STEP translator <version> <n>``, where ``n`` counts
    the exports made in the process; and, for a shape of several solids, assembly-link
    (``NEXT_ASSEMBLY_USAGE_OCCURRENCE``) ids counted across the process. This writes the same geometry with the same
    writer and settings (AP214, millimetres, pcurves), and sets those three through OCCT's model after the transfer
    and before the file is written, so no text is rewritten:

    * ``FILE_NAME``: the file's name, and ``step_timestamp()`` (``SOURCE_DATE_EPOCH``, else ``STEP_DATE``);
    * the product: ``name`` (default: the file's stem). The products of a multi-solid shape keep OCCT's numbering
      under it: ``<name>.1``, ``<name>.2``, ...;
    * assembly-link ids: 1, 2, ... in file order.

    OCCT writes the name as a STEP string, doubling quotes and backslashes. The name and the file's name must be
    printable ASCII with no quote followed by ``,`` or ``)`` (spaces or double quotes between count), which OCCT's
    reader misreads (``ValueError``).
    ``shape`` is a cadquery Shape or Workplane (several objects become one compound, as ``cadquery.exporters.export``
    does), a build123d shape or an OCP ``TopoDS_Shape``, or a cadquery ``Assembly`` (#150): that is written as
    ``Assembly.save`` writes it (OCCT's XCAF writer, colours and names), with the header and link ids fixed as for a
    shape, the top product named ``name`` (default: the assembly's own name, or the file's stem when cadquery gave
    it a uuid), each node added without a name called ``<parent>.<k>`` instead of a random uuid, and the colour
    records in one order (``cadagent.geometry._assembly_step``). Sub-shape names and colours
    (``Assembly.addSubshape``) are refused (``ValueError``).

    Limits: the other header fields stay as OCCT writes them (placeholder author and organisation, OCCT's version as
    preprocessor and originating system). The writer settings in ``STEP_SETTINGS`` are set for the call and put
    back after it, so later ``cadquery.exporters.export`` calls keep the project's own. Other process-wide ones that
    cadquery never sets (``write.step.nonmanifold``, ``write.precision.val``, ...) still apply if project code
    changes them. Another OCCT version can write different bytes for the same geometry.
    The file is written next to ``path`` and renamed into place. Returns ``path``.
    """
    cq = require("cadquery", "STEP export")
    from OCP.STEPControl import STEPControl_Writer

    path = Path(path)
    _step_string(path.name, "STEP file name", "rename the file (the header's FILE_NAME is the file's own name)")
    if isinstance(shape, cq.Assembly):
        from cadagent.geometry._assembly_step import write_assembly

        write_assembly(shape, path, name, _step_string, _swap_step_settings, STEP_SETTINGS)
        return path
    name = _step_string(path.stem if name is None else name, "STEP product name", "pass export_step another name=")
    if isinstance(shape, cq.Workplane):
        objs = [o for o in shape.vals() if isinstance(o, cq.Shape)]
        if not objs:
            raise ValueError(f"{path.name}: the Workplane holds no shapes")
        shape = objs[0] if len(objs) == 1 else cq.Compound.makeCompound(objs)

    writer = STEPControl_Writer()                         # registers the settings swapped in below
    previous = _swap_step_settings(STEP_SETTINGS)
    try:
        _transfer_and_write(writer, getattr(shape, "wrapped", shape), path, name)
    finally:
        _swap_step_settings(previous)                     # the process keeps the project's own settings
    return path

def _swap_step_settings(settings: Sequence[Tuple[str, Any]]) -> List[Tuple[str, Any]]:
    """Set OCCT's process-wide writer ``settings`` ((key, value) pairs; an int value is set as an integer) and return
    the values they replaced, last first, to pass back. If OCCT refuses one, those already set are put back and
    ``GeometryError`` is raised."""
    from OCP.Interface import Interface_Static

    previous: List[Tuple[str, Any]] = []
    for key, value in settings:
        integer = isinstance(value, int)
        old = Interface_Static.IVal_s(key) if integer else Interface_Static.CVal_s(key)
        if not (Interface_Static.SetIVal_s if integer else Interface_Static.SetCVal_s)(key, value):
            _swap_step_settings(previous[::-1])
            raise GeometryError(f"OCCT refused the STEP writer setting {key}={value}")
        previous.append((key, old))
    return previous[::-1]

def _transfer_and_write(writer: Any, topo: Any, path: Path, name: str) -> None:
    """``export_step``'s work once the settings are in place: transfer, fix the header, products and links, write."""
    from OCP.APIHeaderSection import APIHeaderSection_MakeHeader
    from OCP.IFSelect import IFSelect_ReturnStatus
    from OCP.STEPControl import STEPControl_AsIs
    from OCP.StepBasic import StepBasic_Product
    from OCP.StepRepr import StepRepr_NextAssemblyUsageOccurrence
    from OCP.TCollection import TCollection_HAsciiString

    if writer.Transfer(topo, STEPControl_AsIs) != IFSelect_ReturnStatus.IFSelect_RetDone:
        raise GeometryError(f"{path.name}: OCCT could not transfer the shape to STEP")
    model = writer.Model()

    # Edited after Transfer, which builds the model the header and entities belong to. Techniques adopted:
    # - the header through APIHeaderSection_MakeHeader (SetName, SetTimeStamp): build123d's export_step
    #   (https://github.com/build123d/build123d, src/build123d/exporters3d.py, Apache-2.0);
    # - assembly-link ids renumbered 1..N on the model, and a fixed date: text-to-cad's cadgen step_export
    #   (https://github.com/earthtojake/text-to-cad, packages/cadgen/src/cadgen/step_export.py, MIT; vendored here);
    # - the fixed date 2000-01-01T00:00:00 and the product named after the file: the J501 enclosure's export_step
    #   (https://github.com/mvalancy/j501-agx-orin/issues/12), which rewrote the text after writing.
    header = APIHeaderSection_MakeHeader(model)
    if not header.IsDone():
        raise GeometryError(f"{path.name}: OCCT made no STEP header")
    header.SetName(TCollection_HAsciiString(path.name))
    header.SetTimeStamp(TCollection_HAsciiString(step_timestamp()))

    def entities(kind: Any) -> List[Any]:
        found, it = [], model.Entities()
        it.SelectType(kind.get_type_descriptor_s(), True)
        it.Start()
        while it.More():
            found.append(it.Value())
            it.Next()
        return found

    products = entities(StepBasic_Product)
    links = entities(StepRepr_NextAssemblyUsageOccurrence)
    children = {link.RelatedProductDefinition().Formation().OfProduct().Name().ToCString() for link in links}
    roots = [p for p in products if p.Name().ToCString() not in children]
    if len(roots) != 1:
        raise GeometryError(f"{path.name}: expected one top-level STEP product, found {len(roots)}")
    old = roots[0].Name().ToCString()
    for product in products:
        current = product.Name().ToCString()
        if current != old and not current.startswith(old + "."):
            # Every product of one transferred shape is numbered under the top one; anything else would keep
            # OCCT's per-process counter, so stop rather than write a file that is not reproducible.
            raise GeometryError(f"{path.name}: product {current!r} is not numbered under {old!r}")
        renamed = TCollection_HAsciiString(name + current[len(old):])
        product.SetName(renamed)
        product.SetId(renamed)
    for number, link in enumerate(links, 1):
        link.SetId(TCollection_HAsciiString(str(number)))

    part = path.with_name(f".{path.name}.{os.getpid()}.part")
    try:
        if writer.Write(str(part)) != IFSelect_ReturnStatus.IFSelect_RetDone or not part.is_file():
            raise GeometryError(f"OCCT could not write {path}")
        os.replace(part, path)
    finally:
        part.unlink(missing_ok=True)

def pairwise_intersections(
    named_shapes: Mapping[str, Any],
    skip_pairs: Iterable[Sequence[str]] = (),
) -> List[Dict[str, Any]]:
    """Exact boolean intersection volume (mm^3) for every unordered pair.

    ``skip_pairs`` lists pairs that never coexist (alternative variants of one part).
    """
    skip = {frozenset(p) for p in skip_pairs}
    names = list(named_shapes)
    rows = []
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            if frozenset((a, b)) in skip:
                continue
            volume = named_shapes[a].intersect(named_shapes[b]).Volume()
            rows.append({"parts": [a, b], "intersection_mm3": round(float(volume), 6)})
    return rows

def min_gap(a: Any, b: Any) -> float:
    """Minimum distance (mm) between two shapes; 0 when they touch or overlap."""
    extrema = require("OCP.BRepExtrema", "minimum-gap measurement")
    dist = extrema.BRepExtrema_DistShapeShape(_wrapped(a), _wrapped(b))
    dist.Perform()
    if not dist.IsDone():
        raise GeometryError("BRepExtrema_DistShapeShape did not converge")
    return float(dist.Value())

def _wrapped(shape: Any) -> Any:
    return getattr(shape, "wrapped", shape)

def downward_area(
    mesh: Any,
    max_angle_deg: float = 47.0,
    bed_z: float = 0.3,
    large_face_mm2: float = 0.5,
) -> Dict[str, Any]:
    """Overhang screen for a mesh in print orientation.

    Counts faces whose normal points down more steeply than ``max_angle_deg``
    below horizontal, excluding faces within ``bed_z`` of the bed (they sit on it).
    Accepts a trimesh-like object or an STL path. A screen, not a slicer: short
    bridges and chamfers are counted too.
    """
    np = require("numpy", "overhang screen")
    if isinstance(mesh, (str, Path)):
        mesh = require("trimesh", "overhang screen").load_mesh(mesh)
    normals = np.asarray(mesh.face_normals)
    centers = np.asarray(mesh.triangles_center)
    areas = np.asarray(mesh.area_faces)
    mask = (normals[:, 2] < -np.sin(np.deg2rad(max_angle_deg))) & (centers[:, 2] > bed_z)
    faces = np.flatnonzero(mask)
    large = faces[areas[faces] > large_face_mm2]
    return {
        "downward_area_mm2": round(float(areas[faces].sum()), 3),
        "max_angle_deg": max_angle_deg,
        "large_face_centers_mm": centers[large].round(3).tolist(),
    }

# Slack on the overhang limit: an STL stores single-precision vertices, which tilt a 45° chamfer by up to ~0.001°.
ANGLE_TOL_DEG = 0.01

def overhang_regions(
    mesh: Any,
    limit_deg: float = 45.0,
    min_area: float = 4.0,
    bed_z: float = 0.3,
) -> Dict[str, Any]:
    """The downward faces of a mesh in print orientation flatter than ``limit_deg``, grouped into connected regions.

    The angle is a face's slope from horizontal, the convention of PrusaSlicer's support threshold and Bambu Studio's
    threshold angle: 0° is a flat ceiling, 90° a vertical wall. A downward face with a slope under ``limit_deg`` is
    flagged (with the default 45°, faces that lean more than 45° from vertical); a face at the limit, such as a 45°
    chamfer, is not (``ANGLE_TOL_DEG``, 0.01°, absorbs an STL's single-precision rounding). ``downward_area``'s
    ``max_angle_deg`` is the other way round (the normal's angle below horizontal, 90° minus this slope); at 45° the
    two agree.

    Faces whose centre is within ``bed_z`` of the mesh's lowest point sit on the bed and are left out (``downward_area``
    measures from z = 0 instead, so for a part that does not sit on z = 0 the two differ). Flagged faces
    that share an edge are one region (vertices are rounded to 1e-6 mm and merged first, so an STL's unshared vertices still
    join). Regions under ``min_area`` mm² (chamfer slivers, tessellation) are counted but not listed. Each region:
    ``area_mm2``, ``faces``, ``bounds_mm`` (xmin, ymin, zmin, xmax, ymax, zmax), ``centre_mm`` (area-weighted),
    ``flattest_deg`` (its flattest face: 0 is a flat ceiling) and ``mean_slope_deg`` (area-weighted), largest first.

    Accepts a trimesh-like object (``vertices`` and ``faces``) or an STL path; needs numpy and scipy (and trimesh for
    a path). A mesh with no triangles raises ``ValueError``. A screen, not a slicer: a bridge anchored on both sides prints fine and is listed too, and a region's
    support needs depend on the slicer, material and cooling.
    """
    np = require("numpy", "overhang regions")
    csgraph = require("scipy.sparse.csgraph", "overhang regions (connected faces)")
    sparse = require("scipy.sparse", "overhang regions (connected faces)")
    if not 0.0 < float(limit_deg) <= 90.0:
        raise ValueError(f"limit_deg must be in (0, 90], not {limit_deg}")
    if isinstance(mesh, (str, Path)):
        mesh = require("trimesh", "overhang regions").load_mesh(mesh)
    vertices = np.asarray(mesh.vertices, dtype=float).reshape(-1, 3)
    faces = np.asarray(mesh.faces, dtype=np.int64).reshape(-1, 3)
    out: Dict[str, Any] = {"limit_deg": float(limit_deg), "min_area_mm2": float(min_area), "bed_z_mm": float(bed_z),
                           "angle": "slope from horizontal: 0 = flat ceiling, 90 = vertical wall",
                           "downward_area_mm2": 0.0, "regions": [], "small_regions": 0, "small_area_mm2": 0.0}
    if not len(faces):
        raise ValueError("the mesh has no triangles (an empty or unreadable STL?)")
    tri = vertices[faces]
    cross = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    double_area = np.linalg.norm(cross, axis=1)
    areas = double_area / 2.0
    nz = np.divide(cross[:, 2], double_area, out=np.zeros(len(faces)), where=double_area > 0)
    centres = tri.mean(axis=1)
    bed = float(vertices[:, 2].min()) + bed_z
    slope_all = np.degrees(np.arccos(np.clip(-nz, -1.0, 1.0)))
    flagged = np.flatnonzero((double_area > 0) & (nz < 0) & (slope_all < limit_deg - ANGLE_TOL_DEG)
                             & (centres[:, 2] > bed))
    out["downward_area_mm2"] = round(float(areas[flagged].sum()), 3)
    if not len(flagged):
        return out
    _, ids = np.unique(np.round(vertices, 6), axis=0, return_inverse=True)
    ids = ids.reshape(-1)
    f = ids[faces[flagged]]
    edges = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1)
    owner = np.tile(np.arange(len(flagged)), 3)
    order = np.lexsort((edges[:, 1], edges[:, 0]))
    edges, owner = edges[order], owner[order]
    same = np.all(edges[1:] == edges[:-1], axis=1)
    a, b = owner[:-1][same], owner[1:][same]
    n = len(flagged)
    graph = sparse.coo_matrix((np.ones(len(a)), (a, b)), shape=(n, n))
    k, label = csgraph.connected_components(graph, directed=False)
    w = areas[flagged]
    region_area = np.bincount(label, weights=w, minlength=k)
    centre = np.stack([np.bincount(label, weights=w * centres[flagged, i], minlength=k) for i in range(3)], axis=1)
    centre /= region_area[:, None]
    slope = slope_all[flagged]
    flattest = np.full(k, 90.0)
    np.minimum.at(flattest, label, slope)
    mean_slope = np.bincount(label, weights=w * slope, minlength=k) / region_area
    lo = np.full((k, 3), np.inf)
    hi = np.full((k, 3), -np.inf)
    np.minimum.at(lo, label, tri[flagged].min(axis=1))
    np.maximum.at(hi, label, tri[flagged].max(axis=1))
    count = np.bincount(label, minlength=k)
    keep = region_area >= min_area
    out["small_regions"] = int((~keep).sum())
    out["small_area_mm2"] = round(float(region_area[~keep].sum()), 3)
    for j in sorted(np.flatnonzero(keep), key=lambda j: (-region_area[j], tuple(centre[j]))):
        out["regions"].append({
            "area_mm2": round(float(region_area[j]), 2),
            "faces": int(count[j]),
            "bounds_mm": [round(float(v), 2) for v in (*lo[j], *hi[j])],
            "centre_mm": [round(float(v), 2) for v in centre[j]],
            "flattest_deg": round(float(flattest[j]), 1),
            "mean_slope_deg": round(float(mean_slope[j]), 1),
        })
    return out

def within_bed(bounds: Sequence[float], bed: Sequence[float]) -> bool:
    """True when every extent fits the bed; a 2-value bed checks X and Y only."""
    if len(bounds) < len(bed):
        raise ValueError(f"bounds {list(bounds)} has fewer axes than bed {list(bed)}")
    return all(float(b) <= float(limit) for b, limit in zip(bounds, bed))
