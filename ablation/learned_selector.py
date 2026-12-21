#!/usr/bin/env python3
"""A learned vertex selector on the same lines (rules: docs/RULES_ADDITIONAL_TESTS.md, D28).

Usage: python ablation/learned_selector.py [results/feature_runs.json] [--timing]
A small network (nine features, one hidden layer of eight rectified-linear units) is trained on
three sites to reproduce the keep/drop decision of production Douglas-Peucker at one cell, and
selects vertices on the fourth site at Douglas-Peucker's vertex count. Its output is scored like
the simplifiers of D25. The model is of the type that keeps a subset of the input vertices; it
reimplements no published network and says nothing of how one performs. Standard library only;
floating-point sums are explicit left-to-right loops so that the result does not depend on the
Python version.
Output: results/learned_selector_r1.json; with --timing also results/learned_selector_timing_r1.json
(machine-dependent, not a checked result).
"""
import json, math, platform, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ablation"))
from ecwrap import wrap, AmbiguousMatch  # noqa: E402
from ecwrap_tools import score  # noqa: E402

WINDOWS = (1, 2, 4, 8)
N_FEATURES = 2 * len(WINDOWS) + 1
HIDDEN, STEPS, STEP, HALVINGS, SEED = 8, 200, 0.1, 20, 20261220
LABEL = "learned vertex selector"


def mulberry32(a):
    state = [a & 0xFFFFFFFF]

    def nxt():
        state[0] = (state[0] + 0x6D2B79F5) & 0xFFFFFFFF
        t = state[0]
        t = ((t ^ (t >> 15)) * (t | 1)) & 0xFFFFFFFF
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & 0xFFFFFFFF)) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296
    return nxt


def line_distance(p, a, b):
    """Distance from p to the unbounded line through a and b (the production rule)."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    len2 = dx * dx + dy * dy
    if len2 == 0:
        return math.hypot(p[0] - a[0], p[1] - a[1])
    t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2
    return math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))


def dp_indices(V, eps):
    """Port of dpIndices in ablation/reconstruct_ablation.cjs; returns the retained indices."""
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
    return rec(0, len(V) - 1)


def features(P, i):
    """Nine features of interior vertex i; P holds coordinates in cells."""
    n = len(P)
    out = []
    for k in WINDOWS:
        a, b, p = P[max(0, i - k)], P[min(n - 1, i + k)], P[i]
        dx, dy = b[0] - a[0], b[1] - a[1]
        len2 = dx * dx + dy * dy
        if len2 == 0:
            ex, ey = p[0] - a[0], p[1] - a[1]
            out.append(math.sqrt(ex * ex + ey * ey))
        else:
            out.append(abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / math.sqrt(len2))
        out.append(math.sqrt(len2))
    ux, uy = P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]
    wx, wy = P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]
    lu, lw = math.sqrt(ux * ux + uy * uy), math.sqrt(wx * wx + wy * wy)
    out.append((ux * wx + uy * wy) / (lu * lw) if lu > 0 and lw > 0 else 0.0)
    return out


def standardiser(X):
    n = len(X)
    mean, std = [], []
    for j in range(N_FEATURES):
        s = 0.0
        for x in X:
            s += x[j]
        m = s / n
        q = 0.0
        for x in X:
            q += (x[j] - m) * (x[j] - m)
        sd = math.sqrt(q / n)
        mean.append(m); std.append(sd if sd > 0 else 1.0)
    return mean, std


def standardise(X, mean, std):
    return [[(x[j] - mean[j]) / std[j] for j in range(N_FEATURES)] for x in X]


def initial(seed):
    r = mulberry32(seed)
    s1, s2 = math.sqrt(N_FEATURES), math.sqrt(HIDDEN)
    W1 = [[(2 * r() - 1) / s1 for _ in range(N_FEATURES)] for _ in range(HIDDEN)]
    W2 = [(2 * r() - 1) / s2 for _ in range(HIDDEN)]
    return W1, [0.0] * HIDDEN, W2, 0.0


def output(model, x):
    W1, b1, W2, b2 = model
    f = b2
    for h in range(HIDDEN):
        z = b1[h]
        w = W1[h]
        for j in range(N_FEATURES):
            z += w[j] * x[j]
        if z > 0:
            f += W2[h] * z
    return f


def loss(model, X, T):
    s = 0.0
    for x, t in zip(X, T):
        m = 1 - t * output(model, x)
        if m > 0:
            s += m * m
    return s / len(X)


def loss_and_gradient(model, X, T):
    W1, b1, W2, b2 = model
    n = len(X)
    gW1 = [[0.0] * N_FEATURES for _ in range(HIDDEN)]
    gb1, gW2, gb2, total = [0.0] * HIDDEN, [0.0] * HIDDEN, 0.0, 0.0
    for x, t in zip(X, T):
        z = []
        f = b2
        for h in range(HIDDEN):
            v = b1[h]
            w = W1[h]
            for j in range(N_FEATURES):
                v += w[j] * x[j]
            z.append(v)
            if v > 0:
                f += W2[h] * v
        m = 1 - t * f
        if m <= 0:
            continue
        total += m * m
        g = -2 * t * m / n
        gb2 += g
        for h in range(HIDDEN):
            if z[h] > 0:
                gW2[h] += g * z[h]
                d = g * W2[h]
                gb1[h] += d
                row = gW1[h]
                for j in range(N_FEATURES):
                    row[j] += d * x[j]
    return total / n, (gW1, gb1, gW2, gb2)


def stepped(model, grad, s):
    W1, b1, W2, b2 = model
    gW1, gb1, gW2, gb2 = grad
    return ([[W1[h][j] - s * gW1[h][j] for j in range(N_FEATURES)] for h in range(HIDDEN)],
            [b1[h] - s * gb1[h] for h in range(HIDDEN)], [W2[h] - s * gW2[h] for h in range(HIDDEN)], b2 - s * gb2)


def train(X, T, seed):
    model = initial(seed)
    first = last = None
    skipped = 0
    for _ in range(STEPS):
        current, grad = loss_and_gradient(model, X, T)
        if first is None:
            first = current
        s, accepted = STEP, None
        for _ in range(HALVINGS + 1):
            candidate = stepped(model, grad, s)
            value = loss(candidate, X, T)
            if value <= current:
                accepted = (candidate, value)
                break
            s /= 2
        if accepted is None:
            skipped += 1
            last = current
            continue
        model, last = accepted
    return model, first, last, skipped


def seg_distance(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    len2 = dx * dx + dy * dy
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) if len2 > 0 else 0.0
    return math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))


def deviation(runs, outputs, cell):
    worst = total = 0.0; n = 0
    for (V, _), out in zip(runs, outputs):
        for p in V:
            d = min(seg_distance(p, out[j], out[j + 1]) for j in range(len(out) - 1)) / cell
            worst = max(worst, d); total += d; n += 1
    return worst, total, n


def prepare(site):
    """Interior vertices of a site: features, labels and positions; DP's retained count."""
    cell = site["cellSizeM"]
    X, T, where, dp_total = [], [], [], 0
    for li, r in enumerate(site["runs"]):
        V = r["vertices"]
        kept = set(dp_indices(V, cell))
        dp_total += len(kept)
        P = [(v[0] / cell, v[1] / cell) for v in V]
        for i in range(1, len(V) - 1):
            X.append(features(P, i)); T.append(1.0 if i in kept else -1.0); where.append((li, i))
    return {"X": X, "T": T, "where": where, "dpRetained": dp_total}


def select(site, prep, model, mean, std):
    Xs = standardise(prep["X"], mean, std)
    ranked = sorted(range(len(Xs)), key=lambda q: (-output(model, Xs[q]), prep["where"][q][0], prep["where"][q][1]))
    k = prep["dpRetained"] - 2 * len(site["runs"])
    chosen = set(ranked[:k])
    keep = [[0, len(r["vertices"]) - 1] for r in site["runs"]]
    for q in chosen:
        li, i = prep["where"][q]
        keep[li].append(i)
    outputs = [[r["vertices"][i] for i in sorted(set(idx))] for r, idx in zip(site["runs"], keep)]
    same = sum((q in chosen) == (prep["T"][q] > 0) for q in range(len(Xs)))
    return outputs, same, sum(prep["T"][q] > 0 for q in chosen)


def main():
    args = [a for a in sys.argv[1:] if a != "--timing"]
    timing = "--timing" in sys.argv
    sites = json.loads(Path(args[0] if args else ROOT / "results" / "feature_runs.json").read_text())
    preps = [prepare(s) for s in sites]
    rows, folds, times = [], [], []
    for f, site in enumerate(sites):
        Xtr = [x for g, p in enumerate(preps) if g != f for x in p["X"]]
        Ttr = [t for g, p in enumerate(preps) if g != f for t in p["T"]]
        mean, std = standardiser(Xtr)
        model, first, last, skipped = train(standardise(Xtr, mean, std), Ttr, SEED + f + 1)
        outputs, same, both = select(site, preps[f], model, mean, std)
        runs = [(r["vertices"], r["edges"]) for r in site["runs"]]
        cell = site["cellSizeM"]
        worst, total, n = deviation(runs, outputs, cell)
        s = score(runs, outputs)
        interior = len(preps[f]["X"])
        folds.append({"heldOut": site["label"], "seed": SEED + f + 1, "trainingVertices": len(Xtr), "trainingKeptByDp": sum(t > 0 for t in Ttr),
                      "lossFirst": round(first, 6), "lossFinal": round(last, 6), "stepsSkipped": skipped})
        rows.append({"simplifier": LABEL, "setting": "B", "site": site["label"], "linesIn": len(runs), "linesAttributed": s["lines"],
                     "linesNotSubsequence": s["linesNotSubsequence"], "linesAmbiguousMatch": s["linesAmbiguousMatch"],
                     "sourceVertices": s["sourceVertices"], "retainedVertices": s["retainedVertices"], "retainedVerticesAll": sum(len(o) for o in outputs),
                     "budgetTarget": preps[f]["dpRetained"], "vertexReductionPct": s["vertexReductionPct"],
                     "largestDistanceCells": round(worst, 3), "meanDistanceCells": round(total / n, 4), "_dist": [total, n],
                     "segments": s["spans"], "endpointPromotion": s["endpointPromotion"], "endpointPromotionPct": s["endpointPromotionPct"],
                     "endpointProvenanceLoss": s["endpointProvenanceLoss"], "endpointProvenanceLossPct": s["endpointProvenanceLossPct"],
                     "ecwrapPromotion": s["ecwrapPromotion"], "ecwrapProvenanceLoss": s["ecwrapProvenanceLoss"],
                     "interiorVertices": interior, "sameDecisionAsDp": same, "sameDecisionAsDpPct": round(100 * same / interior, 1),
                     "interiorKeptByDp": sum(t > 0 for t in preps[f]["T"]), "interiorKeptByBoth": both,
                     "sameDecisionIfNoneKeptPct": round(100 * sum(t < 0 for t in preps[f]["T"]) / interior, 1)})
        if timing:
            reps = []
            for _ in range(5):
                t0 = time.perf_counter()
                p2 = prepare(site); outs = select(site, p2, model, mean, std)[0]
                t1 = time.perf_counter()
                for (V, E), o in zip(runs, outs):
                    try: wrap(V, E, o)
                    except (AmbiguousMatch, ValueError): pass
                reps.append((t1 - t0, time.perf_counter() - t1))
            times.append({"simplifier": LABEL, "site": site["label"], "sourceVertices": sum(len(V) for V, _ in runs),
                          "selectorMs": round(1000 * sorted(r[0] for r in reps)[2], 3), "ecwrapMs": round(1000 * sorted(r[1] for r in reps)[2], 3),
                          "note": "the selector time includes computing Douglas-Peucker for the vertex budget"})
    pct = lambda a, b: round(100 * a / b, 1) if b else 0.0
    t = lambda k: sum(r[k] for r in rows)
    total, n = sum(r["_dist"][0] for r in rows), sum(r["_dist"][1] for r in rows)
    pooled = {"simplifier": LABEL, "setting": "B", "site": "pooled", "linesIn": t("linesIn"), "linesAttributed": t("linesAttributed"),
              "linesNotSubsequence": t("linesNotSubsequence"), "linesAmbiguousMatch": t("linesAmbiguousMatch"),
              "sourceVertices": t("sourceVertices"), "retainedVertices": t("retainedVertices"), "retainedVerticesAll": t("retainedVerticesAll"),
              "budgetTarget": t("budgetTarget"), "vertexReductionPct": pct(t("sourceVertices") - t("retainedVertices"), t("sourceVertices")),
              "largestDistanceCells": max(r["largestDistanceCells"] for r in rows), "meanDistanceCells": round(total / n, 4),
              "segments": t("segments"), "endpointPromotion": t("endpointPromotion"), "endpointPromotionPct": pct(t("endpointPromotion"), t("segments")),
              "endpointProvenanceLoss": t("endpointProvenanceLoss"), "endpointProvenanceLossPct": pct(t("endpointProvenanceLoss"), t("segments")),
              "ecwrapPromotion": t("ecwrapPromotion"), "ecwrapProvenanceLoss": t("ecwrapProvenanceLoss"),
              "interiorVertices": t("interiorVertices"), "sameDecisionAsDp": t("sameDecisionAsDp"), "sameDecisionAsDpPct": pct(t("sameDecisionAsDp"), t("interiorVertices")),
              "interiorKeptByDp": t("interiorKeptByDp"), "interiorKeptByBoth": t("interiorKeptByBoth"),
              "sameDecisionIfNoneKeptPct": pct(t("interiorVertices") - t("interiorKeptByDp"), t("interiorVertices"))}
    for r in rows:
        r.pop("_dist")
    checks = {"retainedCountEqualsDp": all(r["retainedVerticesAll"] == r["budgetTarget"] for r in rows),
              "everyOutputIsAVertexSubsequence": all(r["linesNotSubsequence"] == 0 for r in rows),
              "ecwrapRecordsShowNoPromotionOrLoss": all(r["ecwrapPromotion"] == 0 and r["ecwrapProvenanceLoss"] == 0 for r in rows)}
    result = {"driver": "learned vertex selector on identical input", "rules": "docs/RULES_ADDITIONAL_TESTS.md, D28",
              "scope": "a small model of the type that keeps a subset of the input vertices; no published network is reimplemented",
              "model": {"features": N_FEATURES, "windows": list(WINDOWS), "hiddenUnits": HIDDEN, "steps": STEPS, "step": STEP, "halvings": HALVINGS,
                        "loss": "mean squared hinge", "label": "retained by production Douglas-Peucker at one cell", "folds": "leave one site out"},
              "folds": folds, "checks": checks, "rows": rows + [pooled]}
    (ROOT / "results" / "learned_selector_r1.json").write_text(json.dumps(result, indent=1) + "\n")
    if timing:
        (ROOT / "results" / "learned_selector_timing_r1.json").write_text(json.dumps(
            {"note": "median of five runs on one machine; depends on the machine and is not a checked result",
             "machine": platform.platform(), "python": platform.python_version(), "rows": times}, indent=1) + "\n")
    for r in rows + [pooled]:
        print(f"{r['site']:13s} lines {r['linesAttributed']:3d}/{r['linesIn']} ret {r['retainedVertices']:4d} (target {r['budgetTarget']}) "
              f"dist max {r['largestDistanceCells']:7.3f} mean {r['meanDistanceCells']:.4f} seg {r['segments']:4d} prom {r['endpointPromotionPct']:5.1f}% "
              f"loss {r['endpointProvenanceLossPct']:4.1f}% wrap {r['ecwrapPromotion']}/{r['ecwrapProvenanceLoss']} same as DP {r['sameDecisionAsDpPct']}% (none kept {r['sameDecisionIfNoneKeptPct']}%) shared {r['interiorKeptByBoth']}/{r['interiorKeptByDp']}")
    for f in folds:
        print(f"fold {f['heldOut']:13s} train {f['trainingVertices']} loss {f['lossFirst']} -> {f['lossFinal']} skipped {f['stepsSkipped']}")
    print(json.dumps(checks))
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
