#!/usr/bin/env python3
"""Simplifiers on identical input (rules: docs/RULES_ADDITIONAL_TESTS.md, D25).

Usage: python ablation/simplifier_table.py [results/feature_runs.json] [--timing]
The strict feature runs of the four crops are simplified by every available simplifier, at one
tolerance (setting T: one cell; for Visvalingam-Whyatt an area of one cell squared) and at one vertex
budget (setting B: the parameter is found by bisection so that the vertices retained over a site come
as close as possible to those of production Douglas-Peucker at one cell). Each output is scored for
geometry and, through EC-wrap, for evidence. Output: results/simplifier_table_r1.json;
with --timing also results/simplifier_timing_r1.json (machine-dependent, not a checked result).
"""
import json, math, platform, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ablation"))
from ecwrap import wrap, AmbiguousMatch  # noqa: E402
from ecwrap_tools import simplifiers as external_simplifiers, score  # noqa: E402
from simplification.cutil import simplify_coords, simplify_coords_vw  # noqa: E402
from shapely.geometry import LineString  # noqa: E402
import shapely  # noqa: E402


def line_distance(p, a, b):
    """Distance from p to the unbounded line through a and b (the production rule)."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    len2 = dx * dx + dy * dy
    if len2 == 0:
        return math.hypot(p[0] - a[0], p[1] - a[1])
    t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2
    return math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))


def production_dp(V, eps):
    """Port of dpIndices in ablation/reconstruct_ablation.cjs; returns the retained coordinates."""
    def rec(lo, hi):
        if hi - lo < 2:
            return list(range(lo, hi + 1))
        md, idx = -1.0, -1
        for i in range(lo + 1, hi):
            d = line_distance(V[i], V[lo], V[hi])
            if d > md:
                md, idx = d, i
        if md > eps and idx > lo:
            return rec(lo, idx)[:-1] + rec(idx, hi)
        return [lo, hi]
    return [V[i] for i in rec(0, len(V) - 1)]


def geos(V, tol, topology):
    return [list(p) for p in LineString(V).simplify(tol, preserve_topology=topology).coords]


IN_PROCESS = {
    "production DP": lambda V, p: production_dp(V, p),
    "Rust DP (simplification)": lambda V, p: [list(q) for q in simplify_coords(V, p)],
    "Rust VW (simplification)": lambda V, p: [list(q) for q in simplify_coords_vw(V, p)],
    "GEOS DP (Shapely)": lambda V, p: geos(V, p, False),
    "GEOS topology-preserving (Shapely)": lambda V, p: geos(V, p, True),
}
AREA = {"Rust VW (simplification)"}  # parameter is an area


def seg_distance(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    len2 = dx * dx + dy * dy
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) if len2 > 0 else 0.0
    return math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))


def deviation(runs, outputs, cell):
    """Largest and summed distance (cells) from source vertices to the output line, over lines with an output."""
    worst = total = 0.0; n = 0
    for (V, _), out in zip(runs, outputs):
        if out is None or len(out) < 2:
            continue
        for p in V:
            d = min(seg_distance(p, out[j], out[j + 1]) for j in range(len(out) - 1)) / cell
            worst = max(worst, d); total += d; n += 1
    return worst, total, n


def evaluate(label, setting, site, runs, outputs, parameter):
    cell = site["cellSizeM"]
    worst, total, n = deviation(runs, outputs, cell)
    s = score(runs, outputs)
    retained_all = sum(len(o) for o in outputs if o is not None)
    return {"simplifier": label, "setting": setting, "site": site["label"], "parameter": parameter,
            "parameterUnit": "cells squared" if label in AREA else "cells",
            "linesIn": len(runs), "linesAttributed": s["lines"], "linesRemovedByTool": s["linesRemovedByTool"],
            "linesNotSubsequence": s["linesNotSubsequence"], "linesAmbiguousMatch": s["linesAmbiguousMatch"],
            "sourceVerticesAll": sum(len(V) for V, _ in runs), "retainedVerticesAll": retained_all,
            "sourceVertices": s["sourceVertices"], "retainedVertices": s["retainedVertices"], "vertexReductionPct": s["vertexReductionPct"],
            "largestDistanceCells": round(worst, 3), "meanDistanceCells": round(total / n, 4) if n else None, "_dist": [total, n],
            "segments": s["spans"], "endpointPromotion": s["endpointPromotion"], "endpointPromotionPct": s["endpointPromotionPct"],
            "endpointProvenanceLoss": s["endpointProvenanceLoss"], "endpointProvenanceLossPct": s["endpointProvenanceLossPct"],
            "ecwrapPromotion": s["ecwrapPromotion"], "ecwrapProvenanceLoss": s["ecwrapProvenanceLoss"]}


def pooled(rows):
    pct = lambda a, b: round(100 * a / b, 1) if b else 0.0
    t = lambda k: sum(r[k] for r in rows)
    total, n = sum(r["_dist"][0] for r in rows), sum(r["_dist"][1] for r in rows)
    return {"simplifier": rows[0]["simplifier"], "setting": rows[0]["setting"], "site": "pooled", "parameter": None, "parameterUnit": rows[0]["parameterUnit"],
            "linesIn": t("linesIn"), "linesAttributed": t("linesAttributed"), "linesRemovedByTool": t("linesRemovedByTool"),
            "linesNotSubsequence": t("linesNotSubsequence"), "linesAmbiguousMatch": t("linesAmbiguousMatch"),
            "sourceVerticesAll": t("sourceVerticesAll"), "retainedVerticesAll": t("retainedVerticesAll"),
            "sourceVertices": t("sourceVertices"), "retainedVertices": t("retainedVertices"), "vertexReductionPct": pct(t("sourceVertices") - t("retainedVertices"), t("sourceVertices")),
            "largestDistanceCells": max(r["largestDistanceCells"] for r in rows), "meanDistanceCells": round(total / n, 4) if n else None,
            "segments": t("segments"), "endpointPromotion": t("endpointPromotion"), "endpointPromotionPct": pct(t("endpointPromotion"), t("segments")),
            "endpointProvenanceLoss": t("endpointProvenanceLoss"), "endpointProvenanceLossPct": pct(t("endpointProvenanceLoss"), t("segments")),
            "ecwrapPromotion": t("ecwrapPromotion"), "ecwrapProvenanceLoss": t("ecwrapProvenanceLoss")}


def budget_parameter(f, lines, target, hi):
    """Bisection (60 steps) on the simplifier's parameter for the retained-vertex count closest to target."""
    count = lambda p: sum(len(f(V, p)) for V in lines)
    lo, best = 0.0, None
    for _ in range(60):
        mid = (lo + hi) / 2
        c = count(mid)
        if best is None or abs(c - target) < abs(best[1] - target):
            best = (mid, c)
        if c > target:
            lo = mid
        else:
            hi = mid
    return best


def main():
    args = [a for a in sys.argv[1:] if a != "--timing"]
    timing = "--timing" in sys.argv
    sites = json.loads(Path(args[0] if args else ROOT / "results" / "feature_runs.json").read_text())
    ext, versions, missing = external_simplifiers()
    rows, times = [], []
    for site in sites:
        runs = [(r["vertices"], r["edges"]) for r in site["runs"]]
        lines = [V for V, _ in runs]
        cell = site["cellSizeM"]
        target = sum(len(production_dp(V, cell)) for V in lines)
        for label, f in IN_PROCESS.items():
            p = cell * cell if label in AREA else cell
            rows.append(evaluate(label, "T", site, runs, [f(V, p) for V in lines], 1.0))
            if label == "production DP":
                rows.append({**rows[-1], "setting": "B", "budgetTarget": target})
                continue
            bp, _ = budget_parameter(f, lines, target, 64 * p)
            r = evaluate(label, "B", site, runs, [f(V, bp) for V in lines], round(bp / p, 6))
            r["budgetTarget"] = target
            rows.append(r)
            if timing:
                reps = []
                for _ in range(5):
                    t0 = time.perf_counter(); outs = [f(V, p) for V in lines]; t1 = time.perf_counter()
                    for (V, E), o in zip(runs, outs):
                        try: wrap(V, E, o)
                        except (AmbiguousMatch, ValueError): pass
                    reps.append((t1 - t0, time.perf_counter() - t1))
                reps.sort()
                times.append({"simplifier": label, "site": site["label"], "sourceVertices": sum(map(len, lines)),
                              "simplifierMs": round(1000 * sorted(r[0] for r in reps)[2], 3), "ecwrapMs": round(1000 * sorted(r[1] for r in reps)[2], 3)})
        if timing:
            reps = []
            for _ in range(5):
                t0 = time.perf_counter(); outs = [production_dp(V, cell) for V in lines]; t1 = time.perf_counter()
                for (V, E), o in zip(runs, outs): wrap(V, E, o)
                reps.append((t1 - t0, time.perf_counter() - t1))
            times.append({"simplifier": "production DP", "site": site["label"], "sourceVertices": sum(map(len, lines)),
                          "simplifierMs": round(1000 * sorted(r[0] for r in reps)[2], 3), "ecwrapMs": round(1000 * sorted(r[1] for r in reps)[2], 3)})
        for label, f in ext.items():
            rows.append(evaluate(label, "T", site, runs, f(lines, cell), 1.0))
    out_rows = []
    for key in dict.fromkeys((r["simplifier"], r["setting"]) for r in rows):
        group = [r for r in rows if (r["simplifier"], r["setting"]) == key]
        out_rows += group + [pooled(group)]
    for r in out_rows:
        r.pop("_dist", None)
    dp = next(r for r in out_rows if r["simplifier"] == "production DP" and r["setting"] == "T" and r["site"] == "pooled")
    checks = {"ecwrapRecordsShowNoPromotionOrLoss": all(r["ecwrapPromotion"] == 0 and r["ecwrapProvenanceLoss"] == 0 for r in out_rows),
              "productionDpReproducesPublishedRow": dp["retainedVertices"] == 731 and dp["segments"] == 494 and dp["endpointPromotion"] == 51 and dp["endpointProvenanceLoss"] == 14}
    result = {"driver": "simplifiers on identical input", "rules": "docs/RULES_ADDITIONAL_TESTS.md, D25",
              "settings": {"T": "one cell; Visvalingam-Whyatt of the simplification package: one cell squared", "B": "parameter by 60-step bisection to the vertex count of production DP at one cell"},
              "versions": ["simplification 0.7.x (Rust)" if False else "simplification " + __import__("importlib.metadata").metadata.version("simplification"),
                           "Shapely " + shapely.__version__ + ", GEOS " + ".".join(map(str, shapely.geos_version))] + versions,
              "toolsNotInstalled": missing, "checks": checks, "rows": out_rows}
    (ROOT / "results" / "simplifier_table_r1.json").write_text(json.dumps(result, indent=1) + "\n")
    if timing:
        (ROOT / "results" / "simplifier_timing_r1.json").write_text(json.dumps(
            {"note": "median of five runs on one machine; depends on the machine and is not a checked result",
             "machine": platform.platform(), "python": platform.python_version(), "rows": times}, indent=1) + "\n")
    for r in out_rows:
        if r["site"] == "pooled":
            print(f"{r['simplifier']:36s} {r['setting']} lines {r['linesAttributed']:3d}/{r['linesIn']} ret {r['retainedVertices']:5d} ({r['vertexReductionPct']:5.1f}%) "
                  f"dist max {r['largestDistanceCells']:6.3f} mean {r['meanDistanceCells']:.4f} seg {r['segments']:4d} prom {r['endpointPromotionPct']:5.1f}% loss {r['endpointProvenanceLossPct']:4.1f}% "
                  f"wrap {r['ecwrapPromotion']}/{r['ecwrapProvenanceLoss']} removed {r['linesRemovedByTool']} unmatched {r['linesNotSubsequence']} ambiguous {r['linesAmbiguousMatch']}")
    print(json.dumps(checks), "missing:", missing)
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
