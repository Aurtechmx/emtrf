#!/usr/bin/env python3
"""A learned model that generates coordinates, beside Douglas-Peucker at the same vertex count
(rules: docs/RULES_ADDITIONAL_TESTS.md, D31).

Usage: python ablation/learned_generator.py [--timing] [--score-only]
Runs ablation/learned_generator_fit.cjs, which fits one small graph autoencoder per line and writes
its coordinates, and scores them from that file: geometry, what EC-wrap can attribute, and the records
that conform with no source map (whole line) and with the map the pooling layout implies (blocks).
An independent implementation of a published type of model, not the published software or its results.
Output: results/learned_generator_r1.json; with --timing also results/learned_generator_timing_r1.json
(machine-dependent, not a checked result). --score-only scores the stored coordinates without fitting.
"""
import heapq, json, math, platform, subprocess, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ablation"))
from ecwrap import wrap, AmbiguousMatch  # noqa: E402
from ecwrap_tools import prov_set  # noqa: E402
from learned_selector import line_distance, seg_distance  # noqa: E402

CHANNELS, THRESHOLDS = ("M", "I"), (66, 33)
MODEL, DP = "coordinate-generating model", "Douglas-Peucker, same vertex count"
COUNTS = ("lines", "sourceVertices", "outputVertices", "segments", "interiorOutputVertices", "interiorOnASourceVertex",
          "nearestSourceVertexInOwnBlock", "linesAttributed", "linesNotSubsequence", "linesAmbiguousMatch")


def dp_to_count(V, m):
    """Douglas-Peucker refined to m vertices: the interval with the largest deviation is split first."""
    keep, heap = {0, len(V) - 1}, []

    def push(lo, hi):
        md, idx = -1.0, -1
        for i in range(lo + 1, hi):
            d = line_distance(V[i], V[lo], V[hi])
            if d > md:
                md, idx = d, i
        if idx >= 0:
            heapq.heappush(heap, (-md, idx, lo, hi))
    push(0, len(V) - 1)
    while len(keep) < m:
        _, i, lo, hi = heapq.heappop(heap)
        keep.add(i); push(lo, i); push(i, hi)
    return sorted(keep)


def to_line(p, L):
    if len(L) == 1:
        return math.hypot(p[0] - L[0][0], p[1] - L[0][1])
    return min(seg_distance(p, L[k], L[k + 1]) for k in range(len(L) - 1))


def meet(edges):
    prov, low = set(), {}
    for e in edges:
        prov |= prov_set(e)
        for ch in CHANNELS:
            v = e.get(ch)
            if v is not None and (ch not in low or v < low[ch]):
                low[ch] = v
    return prov, low


def passes(prov, low, t):
    return prov == {"M"} and "M" in low and low["M"] >= t


def score_records(E, length, sets, endpoint):
    """Scores one record per output segment; sets holds its source segments as [a, b). A source segment
    in several sets has its length divided equally among them."""
    n = len(E)
    cover = [0] * n
    for a, b in sets:
        for k in range(a, b):
            cover[k] += 1
    o = {"segments": len(sets), "promotion": 0, "loss": 0, "uncovered": cover.count(0),
         "query": {t: {"scored": 0.0, "qualifying": 0.0, "kept": 0.0, "false": 0.0} for t in THRESHOLDS}}
    for a, b in sets:
        prov, low = meet(E[a:b])
        rp, rl = meet([E[a], E[b - 1]]) if endpoint else (prov, low)
        o["promotion"] += any(ch in rl and ch in low and rl[ch] > low[ch] + 1e-12 for ch in CHANNELS)
        o["loss"] += not prov <= rp
        for t in THRESHOLDS:
            q = o["query"][t]
            accepted = passes(rp, rl, t)
            for k in range(a, b):
                share = length[k] / cover[k]
                good = passes(*meet([E[k]]), t)
                q["scored"] += share
                q["qualifying"] += share if good else 0.0
                if accepted:
                    q["kept" if good else "false"] += share
    return o


def add(total, part):
    for k, v in part.items():
        if isinstance(v, dict):
            add(total.setdefault(k, {}), v)
        elif k.startswith("largest"):
            total[k] = max(total.get(k, 0.0), v)
        else:
            total[k] = total.get(k, 0) + v


def score_line(V, E, out, blocks, cell, model):
    """All sums for one line and one method; the caller pools them."""
    n, m = len(V), len(out)
    length = [math.hypot(V[k + 1][0] - V[k][0], V[k + 1][1] - V[k][1]) for k in range(n - 1)]
    fwd = [to_line(p, out) / cell for p in V]
    back = [to_line(p, V) / cell for p in out]
    key = lambda p: (round(p[0], 9), round(p[1], 9))
    on = {key(p) for p in V}
    a = {"lines": 1, "sourceVertices": n, "outputVertices": m, "segments": m - 1, "interiorOutputVertices": m - 2,
         "interiorOnASourceVertex": sum(key(p) in on for p in out[1:-1]),
         "sourceToOutput": math.fsum(fwd), "largestSourceToOutput": max(fwd), "outputToSource": math.fsum(back), "largestOutputToSource": max(back),
         "linesAttributed": 0, "linesNotSubsequence": 0, "linesAmbiguousMatch": 0, "records": {}}
    idx = None
    try:
        idx, _ = wrap(V, E, out)
        a["linesAttributed"] = 1
    except AmbiguousMatch:
        a["linesAmbiguousMatch"] = 1
    except ValueError:
        a["linesNotSubsequence"] = 1
    if model:
        inside = own = 0
        for j in range(1, m - 1):
            d = [math.hypot(p[0] - out[j][0], p[1] - out[j][1]) for p in V]
            low = min(d)
            lo, hi = blocks[j]
            inside += any(d[i] == low for i in range(lo, hi + 1))
            own += to_line(out[j], V[lo:hi + 1]) / cell
        a["nearestSourceVertexInOwnBlock"], a["outputToOwnBlock"] = inside, own
        sets = [(blocks[j][0], blocks[j + 1][1]) for j in range(m - 1)]
        a["records"] = {"wholeLine": score_records(E, length, [(0, n - 1)] * (m - 1), False),
                        "blockMap": score_records(E, length, sets, False),
                        "blockMapEndpoint": score_records(E, length, sets, True)}
    return a, idx, length


def finish(a, **head):
    pct = lambda x, y, k=1: round(100 * x / y, k) if y else None
    r = {**head, **{k: a[k] for k in COUNTS if k in a},
         "vertexReductionPct": pct(a["sourceVertices"] - a["outputVertices"], a["sourceVertices"]),
         "largestDistanceCells": round(a["largestSourceToOutput"], 3), "meanDistanceCells": round(a["sourceToOutput"] / a["sourceVertices"], 4),
         "largestOutputToSourceCells": round(a["largestOutputToSource"], 3), "meanOutputToSourceCells": round(a["outputToSource"] / a["outputVertices"], 4)}
    if "outputToOwnBlock" in a:
        r["nearestSourceVertexInOwnBlockPct"] = pct(a["nearestSourceVertexInOwnBlock"], a["interiorOutputVertices"])
        r["meanOutputToOwnBlockCells"] = round(a["outputToOwnBlock"] / a["interiorOutputVertices"], 4)
        r["lossFirst"], r["lossFinal"] = round(a["lossFirst"], 1), round(a["lossFinal"], 1)
    r["records"] = {name: {"supportPromotion": s["promotion"], "supportPromotionPct": pct(s["promotion"], s["segments"]),
                           "provenanceLoss": s["loss"], "provenanceLossPct": pct(s["loss"], s["segments"]),
                           "query": {str(t): {"qualifyingM": round(q["qualifying"], 2), "falseAcceptM": round(q["false"], 2),
                                              "falseAcceptPerKm": round(1000 * q["false"] / q["scored"], 2), "retentionPct": pct(q["kept"], q["qualifying"], 2)}
                                     for t, q in s["query"].items()}} for name, s in a["records"].items()}
    return r


def main():
    timing, score_only = "--timing" in sys.argv, "--score-only" in sys.argv
    fit = None
    if not score_only:
        run = subprocess.run(["node", str(ROOT / "ablation" / "learned_generator_fit.cjs")] + (["--one-thread"] if timing else []), capture_output=True, text=True)
        if run.returncode:
            sys.stderr.write(run.stdout + run.stderr)
            return 1
        fit = json.loads(run.stdout.strip().splitlines()[-1])
    fitted = json.loads((ROOT / "results" / "learned_generator_lines_r1.json").read_text())
    sites = json.loads((ROOT / "results" / "feature_runs.json").read_text())
    by_site = {s["label"]: s for s in sites}
    seeds = fitted["model"]["seeds"]
    acc = {(g, s["label"]): {} for g in [DP] + seeds for s in sites}
    same_count = covered = dp_attributed = True
    dp_ms = {s["label"]: [] for s in sites}
    for ln in fitted["lines"]:
        site = by_site[ln["site"]]
        cell, r = site["cellSizeM"], site["runs"][ln["line"]]
        V, E = [list(p[:2]) for p in r["vertices"]], r["edges"]
        reps = []
        for _ in range(5 if timing else 1):
            t0 = time.perf_counter(); idx = dp_to_count(V, ln["outputVertices"]); reps.append(1000 * (time.perf_counter() - t0))
        dp_ms[ln["site"]].append(sorted(reps)[len(reps) // 2])
        out = [V[i] for i in idx]
        a, got, length = score_line(V, E, out, None, cell, False)
        dp_attributed &= a["linesNotSubsequence"] == 0 and (got is None or got == idx)
        arcs = list(zip(idx[:-1], idx[1:]))
        a["records"] = {"completeSource": score_records(E, length, arcs, False), "endpoint": score_records(E, length, arcs, True)}
        add(acc[DP, ln["site"]], a)
        for f in ln["fits"]:
            same_count &= len(f["xy"]) == ln["outputVertices"] == len(out) == len(ln["blocks"])
            b, _, _ = score_line(V, E, f["xy"], ln["blocks"], cell, True)
            b["lossFirst"], b["lossFinal"] = f["lossFirst"], f["lossFinal"]
            covered &= b["records"]["blockMap"]["uncovered"] == 0
            add(acc[f["seed"], ln["site"]], b)
    rows = []
    for g in [DP] + seeds:
        head = {"method": DP if g == DP else MODEL, "seed": None if g == DP else g}
        pooled = {}
        for s in sites:
            add(pooled, acc[g, s["label"]])
            rows.append(finish(acc[g, s["label"]], **head, site=s["label"]))
        rows.append(finish(pooled, **head, site="pooled"))
    conforming = [r["records"][k] for r in rows for k in ("completeSource", "wholeLine", "blockMap") if k in r["records"]]
    checks = {"gradientAgreesWithCentralDifferences": fitted["checks"]["gradientAgreesWithCentralDifferences"],
              "everyCoordinateIsFinite": fitted["checks"]["everyCoordinateIsFinite"] and all(math.isfinite(v) for ln in fitted["lines"] for f in ln["fits"] for p in f["xy"] for v in p),
              "sameVertexCountOnEveryLine": same_count, "everySourceSegmentInTheBlockMap": covered, "dpOutputsAreAttributedOrAmbiguous": dp_attributed,
              "completeSourceRecordsShowNoFailure": all(c["supportPromotion"] == c["provenanceLoss"] == 0 and all(q["falseAcceptM"] == 0 for q in c["query"].values()) for c in conforming)}
    total = sum(len(s["runs"]) for s in sites)
    result = {"driver": "a learned model that generates coordinates, beside Douglas-Peucker at the same vertex count", "rules": "docs/RULES_ADDITIONAL_TESTS.md, D31",
              "scope": fitted["scope"], "input": {"linesFitted": len(fitted["lines"]), "openLines": sum(not ln["closed"] for ln in fitted["lines"]),
                                                  "linesLeftOutUnder15Vertices": total - len(fitted["lines"])},
              "records": {"wholeLine": "every output segment has the whole source line as its source set",
                          "blockMap": "source segments from the first vertex of the block behind the segment's first vertex to the last vertex of the block behind its second",
                          "blockMapEndpoint": "first and last source segment of that set", "completeSource": "the arc a Douglas-Peucker segment replaces", "endpoint": "first and last source segment of that arc"},
              "checks": checks, "rows": rows}
    (ROOT / "results" / "learned_generator_r1.json").write_text(json.dumps(result, indent=1) + "\n")
    if timing and fit:
        (ROOT / "results" / "learned_generator_timing_r1.json").write_text(json.dumps(
            {"note": "milliseconds summed over the fitted lines of a site; fits in one thread, Douglas-Peucker as the median of five runs per line; depends on the machine and is not a checked result",
             "machine": platform.platform(), "python": platform.python_version(),
             "rows": [{"site": t["site"], "fitMsPerSeed": t["fitMs"], "douglasPeuckerMs": round(sum(dp_ms[t["site"]]), 3)} for t in fit["times"]]}, indent=1) + "\n")
    for r in rows:
        q = {k: (v["supportPromotionPct"], v["provenanceLossPct"], v["query"]["66"]["falseAcceptPerKm"], v["query"]["66"]["retentionPct"], v["query"]["33"]["retentionPct"]) for k, v in r["records"].items()}
        print(f"{str(r['seed'] or 'DP'):9s} {r['site']:13s} {r['sourceVertices']:4d}->{r['outputVertices']:3d} max {r['largestDistanceCells']:7.3f} mean {r['meanDistanceCells']:.4f} "
              f"back {r['meanOutputToSourceCells']:.4f} attributed {r['linesAttributed']}/{r['lines']} on vertex {r['interiorOnASourceVertex']} own block {r.get('nearestSourceVertexInOwnBlockPct')} {q}")
    print(json.dumps(checks))
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
