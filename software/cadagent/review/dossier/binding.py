"""Section-local inputs for cad-agent.review/2. Never hash the lint, its status or the review itself."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from typing import Any, Dict, Mapping, Optional

from cadagent.review.gates.verdict import digest_of, geometry_digest, is_not_drawn_check

SCHEMA = "cad-agent.review/2"
Inputs = Dict[str, Optional[str]]


def design_inputs(dossier: Any, sid: str) -> Inputs:
    """The section as evaluated, independent of source locations, file splitting and computed status."""
    from .review import section_decisions

    sec = dossier.sections[sid]
    names = {card.id for card in sec.parts}
    section = sec.to_dict()
    section["parts"] = {c.id: replace(c, status="draft").to_dict() for c in sec.parts}
    inputs: Inputs = {"section": digest_of(section)}
    pending = list(sec.requirements)
    while pending:
        rid = pending.pop()
        key = "requirement:" + rid
        if key in inputs:
            continue
        req = dossier.requirements.get(rid)
        inputs[key] = digest_of(req) if req else None
        if req and req.parent:
            pending.append(req.parent)
    inputs["decisions"] = digest_of({k: dossier.decisions[k] for k in section_decisions(dossier, sid)})
    inputs["interfaces"] = digest_of({k: v for k, v in dossier.interfaces.items()
                                      if (names | {sid}).intersection(v.between)})
    inputs["assembly"] = digest_of([s for s in dossier.assembly if names.intersection([s.fit, *s.onto])])
    return inputs


def _geometry(dossier: Any, sid: str, ev: Any, inputs: Inputs) -> set:
    """Reuse the gate's stable shape and placement encoding on just this section and its attachments."""
    names = {c.id for c in dossier.sections[sid].parts}
    geo = ev.geometry or {}
    parts = geo.get("parts") or {}
    inputs["geometry"] = digest_of({k: geo[k] for k in ("schema", "units") if k in geo}) if geo else None
    fasteners = {k: v for k, v in (geo.get("fasteners") or {}).items()
                 if names.intersection((v.get("clamps"), v.get("into")))}
    for name in names:
        part = parts.get(name)
        inputs["part:" + name] = geometry_digest({"parts": {name: part}}) if part and part.get("sha256") else None
    inputs["attachments"] = geometry_digest({
        "fasteners": fasteners,
        "cavities": {k: v for k, v in (geo.get("cavities") or {}).items() if v.get("part") in names},
        "joints": {k: v for k, v in (geo.get("joints") or {}).items()
                   if names.intersection((v.get("moving"), v.get("fixed")))},
        "not_drawn": {k: v for k, v in (geo.get("not_drawn") or {}).items() if names.intersection(v.get("near") or [])},
        "assembly": {"steps": [s for s in (geo.get("assembly") or {}).get("steps") or []
                               if s.get("fit") in names or names.intersection(s.get("onto") or [])]},
    }) if ev.geometry is not None else None
    names.update(fasteners)
    names.update(i["key"] for k in list(names) for i in (parts.get(k) or fasteners.get(k) or {}).get("instances") or []
                 if i.get("key"))
    names.update(k for k, v in (geo.get("cavities") or {}).items() if v.get("part") in names)
    # The independent actor check is live policy, evaluated separately even for legacy decisions.
    cfg = dossier.gates
    inputs["conditions"] = digest_of(replace(
        cfg, require_separate_reviewer=True, grounded=[p for p in cfg.grounded if p in names],
        free_parts=[f for f in cfg.free_parts if f.part in names],
        intended_overlaps=[x for x in cfg.intended_overlaps if names.intersection(x.parts)],
        ignore_pairs=[x for x in cfg.ignore_pairs if names.intersection(x.parts)]))
    return names


def _gate_rows(data: Mapping[str, Any], field: str, names: set) -> list:
    """Keep the measurements themselves, including unattributed checks. Omissions are scoped in _geometry."""
    return [c for c in data.get(field) or [] if isinstance(c, Mapping) and not is_not_drawn_check(c)
            and (not c.get("parts") or names.intersection(c["parts"]))]


def _views(sid: str, ev: Any, inputs: Inputs, reviewed: Optional[Inputs]) -> None:
    from cadagent.review.packet import file_sha256, safe_name

    packet = ev.packets.get(sid)
    directory = ev.packet_dirs.get(sid)
    inputs["checklist"] = digest_of(packet["checklist"]) if packet and "checklist" in packet else None
    measurements = (packet or {}).get("measurements")
    gates = measurements.get("gates") if isinstance(measurements, Mapping) else None
    if isinstance(gates, Mapping) and all(isinstance(row, Mapping) for row in gates.values()):
        # Scope to the section's measurements. The full verdict digest also covers other sections.
        inputs["measurements"] = digest_of({k: row.get("section_checks") for k, row in gates.items()})
    else:
        inputs["measurements"] = None
    views = (packet or {}).get("views")
    if not isinstance(views, list) or not all(isinstance(v, Mapping) and isinstance(v.get("id"), str) for v in views):
        inputs["views"] = None
        return
    images = {v["id"]: v for v in views if v.get("file")}
    if not views or len({v["id"] for v in views}) != len(views):
        inputs["views"] = None
        return
    # A partial re-render can omit earlier views from the manifest. Their original files must still verify.
    ids = set(images) if reviewed is None else {k[5:] for k in reviewed if k.startswith("view:")}
    for vid in sorted(ids):
        v = images.get(vid)
        candidates = [safe_name(vid) + ".png", vid + ".png"]
        actual = None
        for name in ([v["file"]] if v else candidates):
            if not directory or not packet or name not in candidates or Path(name).name != name:
                continue
            path = Path(directory) / name
            try:
                if not path.is_symlink():
                    actual = file_sha256(path)
                    break
            except OSError:
                continue
        inputs["view:" + vid] = actual if not v or v.get("sha256") == actual else None


def snapshot(dossier: Any, sid: str, ev: Any, reviewed: Optional[Inputs] = None) -> Inputs:
    """SHA-256 per named input, null for missing evidence. Sorted map keys, ordered arrays, no absolute paths."""
    inputs = design_inputs(dossier, sid)
    names = _geometry(dossier, sid, ev, inputs) | {sid}
    sec = dossier.sections[sid]
    checks = {k for c in sec.parts for k in c.checks}
    for rid, req in dossier.requirements.items():
        if "requirement:" + rid in inputs:
            checks.update(req.checks)
    checks.update(d.confirmation for d in dossier.decisions.values()
                  if d.confirmation and (d.section == sid or d.part in names))
    checks.update(s.access_check for s in dossier.assembly if s.access_check and names.intersection([s.fit, *s.onto]))
    for key in sorted(checks):
        if not key.startswith("gate:"):
            inputs["check:" + key] = ev.check_inputs.get(key)
    gates = set(ev.gates) | {k[5:] for k in checks if k.startswith("gate:")}
    for g in sorted(gates):
        v = ev.gates.get(g)
        expected = ev.expected.get(g, {})
        inputs["gate:" + g] = digest_of({
            "schema": v.get("schema"), "gate": v.get("gate"), "pass": v.get("pass"),
            "options": expected.get("options"), "used_options": (v.get("inputs") or {}).get("options"),
            "limits": v.get("limits"),
            "extra": (expected.get("declarations") or {}).get("extra"),
            "checks": _gate_rows(v, "checks", names), "findings": _gate_rows(v, "findings", names),
        }) if v else None
    _views(sid, ev, inputs, reviewed)
    return inputs


def reviewed_inputs(record: Mapping[str, Any]) -> Optional[Inputs]:
    packet = record.get("packet")
    return packet.get("inputs") if isinstance(packet, Mapping) else None


def compare(record: Mapping[str, Any], dossier: Any, ev: Any, *, submitting: bool = False) -> Dict[str, str]:
    """The same verdict at submission and on every reader. Never stamp today's inputs on yesterday's answers."""
    was = reviewed_inputs(record)
    if not isinstance(was, Mapping) or ev is None:
        return {"state": "unresolved", "reason": "review inputs unavailable"}
    now = snapshot(dossier, record["section"], ev, None if submitting else was)
    required = record.get("signed_off")
    missing = sorted(k for k in set(was) | set(now)
                     if (k in now and now[k] is None and (required or was.get(k) is not None))
                     or (k in was and was[k] is None and required)
                     or (k not in now and k.startswith(("gate:", "view:"))))
    if missing:
        return {"state": "unresolved", "reason": "unavailable evidence for " + ", ".join(missing)}
    changed = sorted(k for k in set(was) | set(now) if k not in was or k not in now or now[k] != was[k])
    if changed:
        return {"state": "stale", "reason": "changed review inputs " + ", ".join(changed)}
    return {"state": "current", "reason": ""}
