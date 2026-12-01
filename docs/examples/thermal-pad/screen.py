"""Check the working compression of one thermal pad between rigid faces on fixed stops."""
import argparse
import json
import sys
from contextlib import nullcontext
from decimal import Decimal
from fractions import Fraction
from pathlib import Path

from cadagent.manufacturing.process import Limit
from cadagent.review.gates import Check, verdict


def interval(values, name):
    if not isinstance(values, (tuple, list)) or len(values) != 2:
        raise ValueError(f"{name} needs two ordered endpoints")
    for value in values:
        if type(value) not in (int, float, Decimal) or not Decimal(str(value)).is_finite():
            raise ValueError(f"{name} endpoints must be finite numbers")
    low, high = (Fraction(str(value)) for value in values)
    if low > high:
        raise ValueError(f"{name} endpoints are reversed")
    return low, high


def screen(*, faces, pad_part, face_gap_mm, free_thickness_mm,
           rigid_parallel_fixed_stops=None, recommendation=None):
    """Apply a verified percent Limit whose applies field names the specific pad part."""
    if (not isinstance(faces, (list, tuple)) or len(faces) != 2
            or not all(isinstance(f, str) and f.strip() for f in faces) or faces[0].strip() == faces[1].strip()):
        raise ValueError("faces must name the two distinct faces that locate the interface")
    if not isinstance(pad_part, str) or not pad_part.strip():
        raise ValueError("pad_part must name the installed pad")
    if rigid_parallel_fixed_stops is not None and type(rigid_parallel_fixed_stops) is not bool:
        raise ValueError("rigid_parallel_fixed_stops must be true, false or null")
    small, large = interval(face_gap_mm, "face_gap_mm")
    thin, thick = interval(free_thickness_mm, "free_thickness_mm")
    if small < 0 or thin <= 0:
        raise ValueError("face gaps must be nonnegative and free pad thicknesses must be positive")

    rule = recommendation
    limits = {}
    if rule is not None:
        if rule.units not in ("", "percent") or rule.quantity not in ("", "compression"):
            raise ValueError("the recommendation must specify compression in percent")
        if type(rule.verified) is not bool:
            raise ValueError("verified must be true or false")
        limits = {"rule": rule.rule, "source": rule.source, "applies": rule.applies, "verified": rule.verified}
        if rule.variant:
            limits["variant"] = rule.variant
        if rule.env:
            limits["env"] = {key: str(value) for key, value in dict(rule.env).items()}
    has_window = rule is not None and rule.min is not None and rule.max is not None
    if has_window:
        least, most = interval((rule.min, rule.max), "recommended compression percent")
        if least < 0 or most >= 100:
            raise ValueError("recommended compression must be at least 0 and below 100 percent")
        limits["compression_pct"] = [str(rule.min), str(rule.max)]

    checks = []
    geometry = None
    if rigid_parallel_fixed_stops is not True:
        checks.append(Check("face-gap-evidence", "fail",
                            "Supply loaded face separation across the pad footprint and operating conditions.", faces))
    else:
        def corner(gap, free, gap_input, free_input):
            return {"gap_mm": str(gap_input), "free_thickness_mm": str(free_input),
                    "compression_pct": float(100 * (free - gap) / free)}

        geometry = {"minimum": corner(large, thin, face_gap_mm[1], free_thickness_mm[0]),
                    "maximum": corner(small, thick, face_gap_mm[0], free_thickness_mm[1]),
                    "maximum_air_gap_mm": float(max(0, large - thin))}

    if (not has_window or rule.units != "percent" or rule.quantity != "compression"
            or rule.variant or rule.env or not rule.verified or rule.applies != pad_part
            or not isinstance(rule.source, str) or not rule.source.strip()):
        checks.append(Check("material-evidence", "fail",
                            "Supply a sourced working range for this pad that applies across the operating conditions.", faces))
    enough = not checks
    if enough:
        # Exact products of the input decimals keep both recommendation endpoints inclusive.
        for name, meets, message in (
            ("minimum-compression", 100 * large <= (100 - least) * thin, "Largest gap with thinnest pad"),
            ("maximum-compression", 100 * small >= (100 - most) * thick, "Smallest gap with thickest pad"),
        ):
            checks.append(Check(name, "pass" if meets else "fail", message, faces))

    report = verdict("thermal-pad-compression", checks,
                     assumptions=["Gap and pad bounds vary independently between clean, parallel rigid faces on fixed stops.",
                                  "Geometric screen only. Clamp load, deflection and temperature require separate evidence."],
                     limits=limits, extra={"pad_part": pad_part, "faces": faces, "geometry": geometry,
                                          "rigid_parallel_fixed_stops": rigid_parallel_fixed_stops, "evidence_complete": enough})
    report["outcome"] = ("insufficient_evidence" if not enough else
                         "within_recommendation" if report["pass"] else "outside_recommendation")
    return report


def read_case(path):
    source = nullcontext(sys.stdin) if str(path) == "-" else Path(path).open(encoding="utf-8")
    with source as stream:
        case = json.load(stream, parse_float=Decimal)
    if not isinstance(case, dict):
        raise ValueError("the case must be a JSON object")
    row = case.get("recommendation")
    if row is not None:
        if not isinstance(row, dict):
            raise ValueError("recommendation must be an object or null")
        # Limit.as_dict() also supplies a formatted label for human readers.
        row.pop("text", None)
        case["recommendation"] = Limit(**{"rule": "", "quantity": "", "units": "", "source": "",
                                           "verified": False, **row})
    return case


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", type=Path, help="case JSON file, or - for stdin")
    args = parser.parse_args()
    try:
        print(json.dumps(screen(**read_case(args.case)), indent=2, allow_nan=False))
    except (OSError, ValueError, TypeError, OverflowError) as error:
        parser.error(str(error))
