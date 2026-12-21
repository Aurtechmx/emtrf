#!/usr/bin/env python3
"""Agreement of EC-DP and EC-wrap on identical geometry (rules: docs/RULES_ADDITIONAL_TESTS.md, D20).

Usage: python3 ablation/ecdp_ecwrap_agreement.py
EC-DP (JavaScript) knows which source edges each simplified segment replaces. EC-wrap (Python) is
given the source line, its edge records and the simplified coordinates only, recovers the replaced
edges by matching, and computes the same record. This compares the two on every line of the four
crops and of the sample, as recorded and with missing values injected. Python standard library only.
Output: results/ecdp_ecwrap_agreement_r1.json
"""
import json, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ablation"))
from ecwrap import wrap, AmbiguousMatch  # noqa: E402

TOL = 1e-12
FIELDS = ("interval", "provenance", "state", "min", "share66", "share33", "cover")


def close(a, b):
    return (a is None and b is None) or (a is not None and b is not None and abs(a - b) <= TOL)


def quartiles(v):
    """Median and quartiles (linear interpolation) of the share of a segment a channel applies to."""
    if not v: return None
    s = sorted(v)
    def q(f):
        h = (len(s) - 1) * f; lo = int(h); return round(s[lo] + (h - lo) * (s[min(lo + 1, len(s) - 1)] - s[lo]), 3)
    return {"q1": q(0.25), "median": q(0.5), "q3": q(0.75)}


def compare(js, py, diff):
    if js["interval"] != py["interval"]: diff["interval"] += 1
    if js["provenance"] != py["provenance"]: diff["provenance"] += 1
    for ch in ("M", "I"):
        if js["state"][ch] != py["state"][ch]: diff["state"] += 1
        if js["min"][ch] != py["min"][ch]: diff["min"] += 1
        pj, pp = js["profile"][ch], py["profile"][ch]
        if (pj is None) != (pp is None): diff["share66"] += 1; diff["share33"] += 1
        elif pj is not None:
            if not close(pj["66"], pp[66]): diff["share66"] += 1
            if not close(pj["33"], pp[33]): diff["share33"] += 1
        if not close(js["cover"][ch], py["cover"][ch]): diff["cover"] += 1


def main():
    with tempfile.TemporaryDirectory() as tmp:
        f = Path(tmp) / "ecdp_records.json"
        subprocess.run(["node", str(ROOT / "ablation" / "export_ecdp_records.cjs"), str(f)], check=True, stdout=subprocess.DEVNULL)
        data = json.loads(f.read_text())
    out = {"driver": "agreement of EC-DP and EC-wrap on identical geometry", "rules": "docs/RULES_ADDITIONAL_TESTS.md, D20",
           "tolerance": TOL, "missingValueProbability": data["missingProbability"], "seed": data["seed"], "sets": {}}
    ok = True
    for name, variants in data["sets"].items():
        out["sets"][name] = {}
        for variant, lines in variants.items():
            diff = {k: 0 for k in FIELDS}
            declined = {"ambiguous": [], "notSubsequence": []}
            compared = states = segs_total = 0
            unavailable = {"M": 0, "I": 0}; mixed = 0; cover_mixed = {"M": [], "I": []}
            for ln in lines:
                segs_total += len(ln["recs"])
                try:
                    idx, recs = wrap(ln["V"], ln["E"], ln["out"])
                except AmbiguousMatch:
                    declined["ambiguous"].append(ln["id"]); continue
                except ValueError:
                    declined["notSubsequence"].append(ln["id"]); continue
                if len(recs) != len(ln["recs"]):
                    diff["interval"] += abs(len(recs) - len(ln["recs"])) or 1; continue
                for js, py in zip(ln["recs"], recs):
                    compare(js, py, diff); compared += 1
                    for ch in ("M", "I"):
                        unavailable[ch] += py["state"][ch] == "unavailable"
                    if len(py["provenance"]) == 2:
                        mixed += 1
                        for ch in ("M", "I"):
                            cover_mixed[ch].append(py["cover"][ch])
            row = {"lines": len(lines), "segments": segs_total, "linesDeclinedAmbiguous": len(declined["ambiguous"]),
                   "linesDeclinedNotSubsequence": len(declined["notSubsequence"]), "declined": declined["ambiguous"] + declined["notSubsequence"],
                   "segmentsCompared": compared, "segmentsWithBothProvenanceTypes": mixed,
                   "segmentsUnavailableM": unavailable["M"], "segmentsUnavailableI": unavailable["I"], "differences": diff,
                   "coverOnSegmentsWithBothTypes": {ch: quartiles(cover_mixed[ch]) for ch in ("M", "I")}}
            out["sets"][name][variant] = row
            ok = ok and not any(diff.values())
            print(f"{name:9s} {variant:8s} lines {row['lines']:5d} declined {row['linesDeclinedAmbiguous']}+{row['linesDeclinedNotSubsequence']} "
                  f"segments compared {compared:6d} of {segs_total:6d} unavailable M/I {unavailable['M']}/{unavailable['I']} differences {sum(diff.values())}")
    # negative control: the comparison must see a changed minimum, state, interval and share
    ln = data["sets"]["fourCrops"]["recorded"][0]
    _, recs = wrap(ln["V"], ln["E"], ln["out"])
    seen = {}
    for field in ("min", "state", "interval", "cover"):
        js = json.loads(json.dumps(ln["recs"][0])); ch = "M" if js["state"]["M"] == "value" else "I"
        if field == "min": js["min"][ch] += 1
        elif field == "state": js["state"][ch] = "unavailable"
        elif field == "interval": js["interval"][1] += 1
        else: js["cover"][ch] += 1e-9
        d = {k: 0 for k in FIELDS}; compare(js, recs[0], d); seen[field] = d[field] > 0
    out["checks"] = {"noDifference": ok, "comparisonDetectsAChange": all(seen.values())}
    ok = ok and all(seen.values())
    (ROOT / "results" / "ecdp_ecwrap_agreement_r1.json").write_text(json.dumps(out, indent=1) + "\n")
    print(json.dumps(out["checks"]))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
