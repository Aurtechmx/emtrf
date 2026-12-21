#!/usr/bin/env bash
# One-command reproduction. Requires Node 22 and Python 3.11 (see .nvmrc / .python-version /
# requirements.txt). Any failure aborts with a non-zero exit. The real-contour benchmark and the
# 640k synthetic benchmark take ~30-60 s combined; timing is machine-dependent.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "FAILED: $1" >&2; exit 1; }

echo "== 1/23 exact-truth conformance checks (Sections 4.2 and 5.1; Supplementary Table S10) =="
node js-study/conformance_checks.cjs | tail -1 || fail "conformance checks"

echo "== 2/23 adversarial source-arc study + unsupported-gap (Sections 4.3 and 5.2; Figure 4) =="
bash js-study/reproduce.sh | tail -8 || fail "js-study"
npx --yes tsx js-study/gap_regression.ts || fail "unsupported-gap regression"

echo "== 3/23 independent oracles: semantic algebra + JS<->Python DP/EC-DP differential (Sections 4.2 and 5.1) =="
python3 oracles/semantic_oracle.py | tail -1 || fail "semantic oracle"
bash oracles/differential.sh | tail -6 || fail "js<->py differential"
python3 oracles/composition_property.py > /tmp/emtrf_composition.json || fail "composition on random chains (D11)"
python3 -c 'import json,sys;d=json.load(open("/tmp/emtrf_composition.json"));sys.exit(0 if (d["cases"],d["mismatches"])==(10000,0) else 1)' || fail "composition on random chains (D11 values)"
echo "  composition: 10,000 random operator chains, composed record equals direct record in every case"
node js-study/composition_property.cjs > /tmp/emtrf_composition_js.json || fail "composition on the JavaScript implementation (D13)"
python3 -c 'import json,sys;d=json.load(open("/tmp/emtrf_composition_js.json"));sys.exit(0 if (d["cases"],d["groups"],d["mismatches"],d["control"]["caught"])==(10000,32703,0,1860) else 1)' || fail "composition on the JavaScript implementation (D13 values)"
echo "  composition (JavaScript typedMeet): 10,000 random chains, no mismatch; broken control caught"

echo "== 4/23 real-data audit (Table 2) =="
( cd real-data-audit && ./reproduce.sh >/dev/null && shasum -a 256 -c SHA256SUMS >/dev/null ) || fail "real-data audit"
echo "  TABLE 2 + SHA256SUMS: pass"
node external-check/marsh_checkpoints.cjs >/dev/null || fail "RTK checkpoints (D10)"
python3 - <<'PYCHK' || fail "RTK checkpoints (D10 values)"
import json,sys
d=json.load(open("results/marsh_checkpoints_r1.json"));p=d["primary"];c=d["byChannel"]
got=(d["scored"],p["spearman"],p["spearman95"],c["measured"]["n"],c["measured"]["medianErrorM"],c["interpolated"]["n"],c["interpolated"]["medianErrorM"])
if got!=(104,-0.024,[-0.225,0.19],101,0.018,3,0.516): print("  CHECKPOINT MISMATCH:",got,file=sys.stderr); sys.exit(1)
m=d["measuredCellsOnly"]
if (m["n"],m["spearman"],m["spearman95"])!=(101,0.072,[-0.138,0.27]) or [(r["id"],r["support"],r["errorM"]) for r in d["interpolatedCells"]]!=[(78,6,0.268),(79,5,0.516),(80,25,1.24)]: print("  CHECKPOINT MEASURED-ONLY MISMATCH:",m,file=sys.stderr); sys.exit(1)
top=sorted(d["checkpointsScored"],key=lambda r:-r["errorM"])[:3]
if [r["channel"] for r in top]!=["interpolated"]*3 or max(r["errorM"] for r in d["checkpointsScored"] if r["channel"]=="measured")!=0.082: print("  CHECKPOINT ORDER MISMATCH",file=sys.stderr); sys.exit(1)
PYCHK
echo "  RTK checkpoints: support does not rank error within measured cells (rho +0.07, interval spans zero); the three interpolated-cell shots carry the three largest errors"
node external-check/coconino_checkpoints.cjs >/dev/null || fail "forest checkpoints (D12)"
python3 - <<'PYCHK' || fail "forest checkpoints (D12 values)"
import json,sys
d=json.load(open("results/coconino_checkpoints_r1.json"));p=d["primary"];b=d["byBand"];t=d["byType"]
got=(d["scored"],d["targetCount"],p["spearman"],p["spearman95"],d["measuredCellsOnly"]["spearman"],
     [b[k]["n"] for k in ("66 or above","33 to below 66","below 33")],[b[k]["medianErrorM"] for k in ("66 or above","33 to below 66","below 33")],
     t["NVA"]["medianSupport"],t["VVA"]["medianSupport"],t["NVA"]["medianErrorM"],t["VVA"]["medianErrorM"])
want=(60,8,-0.343,[-0.556,-0.09],-0.353,[27,22,11],[0.036,0.041,0.087],73,50,0.038,0.064)
if got!=want: print("  FOREST CHECKPOINT MISMATCH:",got,file=sys.stderr); sys.exit(1)
x=d["descriptiveNotPrespecified"]
if (x["withoutLargestError"]["spearman"],x["withinVVA"]["spearman"],x["withinNVA"]["spearman"])!=(-0.311,-0.545,-0.211): print("  FOREST DESCRIPTIVE MISMATCH",file=sys.stderr); sys.exit(1)
v=x["withinVVAMeasured"]
if (v["n"],v["spearman"],v["spearman95"])!=(20,-0.568,[-0.793,-0.165]): print("  FOREST VEGETATED MEASURED-ONLY MISMATCH",v,file=sys.stderr); sys.exit(1)
PYCHK
echo "  forest checkpoints: support ranks error within measured cells (rho -0.35, interval excludes zero); median error rises from 0.036 to 0.087 m as support falls"
node external-check/copdem_masks.cjs >/dev/null || fail "producer evidence layers (D14)"
python3 - <<'PYCHK' || fail "producer evidence layers (D14 values)"
import json,sys
d=json.load(open("results/copdem_masks_r1.json"));p=d["pooledOverRatedSites"]
got=(p["sites"],p["spans"],p["endpointPromoted"],p["endpointPromotedPct"],p["endpointProvenanceLoss"],p["completeSourcePromoted"],p["completeSourceProvenanceLoss"],
     sorted(s["endpoint"]["promotedPct"] for s in d["sites"]),sorted(s["endpoint"]["provenanceLossPct"] for s in d["sites"]))
want=(5,70867,22220,31.4,926,0,0,[23.2,24.6,31.7,34.3,34.7],[0.3,0.4,1.1,2.7,2.8])
if got!=want: print("  PRODUCER EVIDENCE MISMATCH:",got,file=sys.stderr); sys.exit(1)
u=d["descriptiveNotPrespecified"]["understatementM"]
if (u["n"],u["median"],u["q1"],u["q3"],u["p95"])!=(22220,0.157,0.055,0.331,0.717): print("  PRODUCER EVIDENCE SIZE MISMATCH:",u,file=sys.stderr); sys.exit(1)
PYCHK
echo "  producer evidence layers (Copernicus DEM GLO-90): endpoint records understate the producer's height error on 23.2-34.7 % of spans at five sites; complete-source records on none"

echo "== 5/23 P0-P3 ablation (reconstructed driver; Table 3 / S2) =="
# The paper reports STRICT mode: every eligible span retained, no result-defined exclusion.
node ablation/reconstruct_ablation.cjs --strict > /tmp/emtrf_ablation_strict.json || fail "ablation (strict)"
python3 - <<'PYCHK' || fail "ablation (strict values)"
import json,sys
t=open("/tmp/emtrf_ablation_strict.json").read(); d=json.loads(t[t.find("{"):])
def rows(o,a=None):
    a=[] if a is None else a
    if isinstance(o,dict):
        if "frozenTarget" in o: a.append(o)
        for v in o.values(): rows(v,a)
    elif isinstance(o,list):
        for v in o: rows(v,a)
    return a
want={"White Sands":(82,20,77),"Estonia Tava":(172,11,172),"StREAM":(54,12,54),"Marsh Island":(186,8,183)}
bad=[]; seen=set()
for r in rows(d):
    n=r["label"]
    if n not in want: continue
    seen.add(n)
    got=(r["spans"],r["supportPromotionCount"],r["gradeProvenanceLossCount"])
    if got!=want[n]: bad.append((n,got,want[n]))
    if r["p2SupportPromotionCount"] or r["p3SupportPromotionCount"] or r["p3ProvenanceLossCount"]:
        bad.append((n,"P2/P3 nonzero",0))
missing=set(want)-seen
if missing: bad.append(("unmatched sites",sorted(missing),""))
for b in bad: print("  ABLATION MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
echo "  ablation (strict): S2 values reproduced; P2/P3 zero"
# Archive-compatible mode is retained only as a cross-check against the 2026 archived run.
node ablation/reconstruct_ablation.cjs | grep -q '"allFrozenEventCountsMatch": true' || fail "ablation (archive cross-check)"
echo "  ablation (archive cross-check): 2026 frozen counts still reproduce"

echo "== 6/23 alternative-method comparison (DP, boundary vertices, homogeneous splitting, EC-DP) =="
node ablation/baselines.cjs >/dev/null || fail "baselines"
python3 - <<'PYCHK' || fail "baselines (values)"
import json,sys
d=json.load(open("results/baselines_r2.json"));bad=[]
dp_want={"White Sands":(82,20,0),"Estonia Tava":(172,11,13),"StREAM":(54,12,1),"Marsh Island":(186,8,0)}
split0_extra={"White Sands":163,"Estonia Tava":201,"StREAM":120,"Marsh Island":351}
for s in d["sites"]:
    m={x["method"]:x for x in s["methods"]};n=s["label"]
    dp,ec=m["DP"],m["EC-DP"]
    if (dp["spans"],dp["supportPromotionCount"],dp["provenanceLossCount"])!=dp_want[n]: bad.append((n,"DP differs from Table S2"))
    if ec["linesWithGeometryDifferentFromDP"] or ec["extraVerticesVsDP"] or ec["supportPromotionCount"] or ec["provenanceLossCount"] or ec["overstatedLengthPct"]: bad.append((n,"EC-DP not DP-identical / not zero"))
    if m["SPLIT-0"]["supportPromotionCount"] or m["SPLIT-0"]["overstatedLengthPct"]: bad.append((n,"SPLIT-0 promotes"))
    if m["SPLIT-0"]["extraVerticesVsDP"]!=split0_extra[n]: bad.append((n,"SPLIT-0 vertex cost changed"))
    st=m["SPLIT-T"]
    if st["provenanceLossCount"] or st["extraVerticesVsDP"]!={"White Sands":82,"Estonia Tava":166,"StREAM":83,"Marsh Island":43}[n]: bad.append((n,"SPLIT-T changed (S24)"))
    se=m["SPLIT-T-EC"]
    if se["retainedVertices"]!=st["retainedVertices"] or se["supportPromotionCount"] or se["provenanceLossCount"]: bad.append((n,"SPLIT-T-EC fails D9"))
    mean=m["DP-MEAN"]
    if mean["extraVerticesVsDP"] or mean["linesWithGeometryDifferentFromDP"] or mean["supportPromotionCount"]<=dp["supportPromotionCount"]: bad.append((n,"length-weighted mean no longer promotes more than endpoints"))
for b in bad: print("  BASELINE MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
echo "  baselines: DP = Table S2; EC-DP keeps DP geometry with zero promotion/loss; exact splitting costs 120-351 vertices; length-weighted mean promotes more than endpoints"

echo "== 7/23 support-profile sensitivity (reference, exponential, kriging, survey) =="
node ablation/support_profiles.cjs >/dev/null || fail "support profiles"
python3 - <<'PYCHK' || fail "support profiles (values)"
import json,sys
rows=json.load(open("results/support_profiles_r3.json"))["rows"];bad=[]
ref={"White Sands":(24.4,93.9),"Estonia Tava":(6.4,100.0),"StREAM":(22.2,100.0),"Marsh Island":(4.3,98.4)}
for r in rows:
    if r["ecdpSupportPromotionPct"] or r["ecdpProvenanceLossPct"]: bad.append((r["profile"],r["site"],"EC-DP nonzero"))
    if r["endpointSupportPromotionPct"]<=0: bad.append((r["profile"],r["site"],"no endpoint promotion"))
    if r["profile"]=="REFERENCE" and (round(r["endpointSupportPromotionPct"],1),round(r["gradeProvenanceLossPct"],1))!=ref[r["site"]]: bad.append((r["site"],"reference differs from paper"))
if len(rows)!=16: bad.append(("row count",len(rows)))
for b in bad: print("  PROFILE MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
echo "  support profiles: reference = paper; endpoint promotion under every profile; EC-DP zero under every profile"

echo "== 8/23 worked example on real data (one traced span; attribute-query task on all sites) =="
node ablation/worked_example.cjs >/dev/null || fail "worked example"
python3 - <<'PYCHK' || fail "worked example (values)"
import json,sys
d=json.load(open("results/worked_example_r2.json"));E=d["example"];bad=[]
if (E["site"],E["levelM"],E["sourceEdges"])!=("White Sands",1238,5): bad.append("selected span changed")
if (E["dpRecord"]["measuredSupport"],E["ecdpRecord"]["measuredSupport"],E["weakestCell"]["returns"])!=(84,7,2): bad.append("span records changed")
if not E["dpRecord"]["passesQuery"] or E["ecdpRecord"]["passesQuery"]: bad.append("query outcome changed")
for s in d["sites"]:
    if s["ecdp"]["falseAcceptM"]: bad.append((s["site"],s["threshold"],"EC-DP false acceptance"))
ws={s["threshold"]:s for s in d["sites"] if s["site"]=="White Sands"}
if ws[66]["dp"]["falseAcceptM"]!=13.77: bad.append("White Sands DP false acceptance changed")
for b in bad: print("  WORKED EXAMPLE MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
echo "  worked example: White Sands 1238 m span reproduced (DP record 84, EC-DP record 7); EC-DP false acceptance zero at every site"

echo "== 9/23 support-profile record (length accounting, composition, scalar bound) =="
node ablation/evidence_profile.cjs >/dev/null || fail "evidence profile"
python3 - <<'PYCHK' || fail "evidence profile (values)"
import json,sys
d=json.load(open("results/evidence_profile_r1.json"));bad=[]
if d["composition"]["mismatches"] or d["composition"]["spanChannelChecks"]<500: bad.append("composition")
if d["composition"]["emptyChannelMerges"]["emittingAFraction"] or d["composition"]["emptyChannelMerges"]["merges"]<=0: bad.append("empty-channel merges must emit no fraction (Note N4)")
if d["composition"]["mergesWithInapplicableEdges"]!=341 or d["composition"]["negativeControlTotalLengthWeights"]["wrongValue"]!=33: bad.append("applicable-length weights (Note N4)")
c=d["completeness"]
if c["applicableChannelValuesMissing"] or c["edges"]!=3215: bad.append("completeness (Note N4: 0 of 3,215 edges)")
if d["scalarBound"]["spansWhereNoUnsafeThresholdExists"] or d["scalarBound"]["spansWithEndpointAboveMinimum"]<=0: bad.append("scalar bound")
for s in d["sites"]:
    for k,v in s["channels"].items():
        if v["profileErrorM"]: bad.append((s["site"],k,"profile error"))
ws=[s for s in d["sites"] if s["site"]=="White Sands"][0]["channels"]["M>=66"]
if (ws["trueLengthM"],ws["minimumUnderstatedM"])!=(52.13,45.97): bad.append("White Sands M>=66 changed")
for b in bad: print("  PROFILE-RECORD MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
echo "  support-profile record: exact length accounting at every site; composition exact; scalar bound holds"

echo "== 10/23 horizontal position uncertainty understated by endpoint records (standard-error profile, slope floor 5 %) =="
node ablation/positional_uncertainty.cjs >/dev/null || fail "positional uncertainty"
python3 - <<'PYCHK' || fail "positional uncertainty (values)"
import json,sys
d=json.load(open("results/positional_uncertainty_r1.json"));bad=[]
want={"White Sands":(56.0,4.16),"Estonia Tava":(32.2,2.65),"StREAM":(40.5,6.37),"Marsh Island":(28.8,2.46)}
for s in d["sites"]:
    if (s["understatedLengthPct"],s["maxFactor"])!=want[s["site"]]: bad.append((s["site"],s["understatedLengthPct"],s["maxFactor"]))
    if s["understatedAboveSlopeFloorPct"] is None or s["understatedAboveSlopeFloorPct"]<=0: bad.append((s["site"],"slope-floor check"))
for b in bad: print("  POSITIONAL MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
echo "  positional uncertainty: endpoint records understate on 28.8-56.0 % of length; holds above the slope floor"

echo "== 11/23 EC-wrap on a non-DP simplifier (Visvalingam-Whyatt; needs the toolchain Python environment) =="
ECWRAP_STATUS="NOT RUN (simplification package unavailable)"
PY=${EMTRF_TOOLCHAIN_PY:-python3}
if "$PY" -c "import simplification" 2>/dev/null; then
  node ablation/export_runs.cjs results/feature_runs.json >/dev/null || fail "export runs"
  "$PY" ablation/ecwrap.py results/feature_runs.json results/ecwrap_vw_r1.json >/dev/null || fail "ecwrap"
  python3 - <<'PYCHK' || fail "ecwrap (values)"
import json,sys
d=json.load(open("results/ecwrap_vw_r1.json"));bad=[]
for s in d["sites"]:
    if s["linesNotSubsequence"] or s["linesAmbiguousMatch"] or s["ecwrapPromotion"] or s["ecwrapProvenanceLoss"] or s["endpointPromotion"]<=0: bad.append(s["site"])
for b in bad: print("  ECWRAP MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
  ECWRAP_STATUS="PASS"; echo "  ecwrap: every VW line matched; endpoint attribution promotes, wrapped records do not"
else
  echo "  ecwrap: skipped (install toolchain-audit/requirements.txt and set EMTRF_TOOLCHAIN_PY)"
fi

echo "   11b EC-wrap on QGIS and mapshaper simplifiers; contours and points published by other authors =="
ECTOOLS_STATUS="NOT RUN (toolchain Python, QGIS or mapshaper unavailable)"
EXTERNAL_STATUS="NOT RUN (toolchain Python with scipy unavailable)"
if "$PY" -c "import simplification, scipy" 2>/dev/null; then
  if "$PY" -c "import sys; sys.path.insert(0,'ablation'); import ecwrap_tools as t; sys.exit(1 if t.simplifiers()[2] else 0)" 2>/dev/null; then
    "$PY" ablation/ecwrap_tools.py results/feature_runs.json results/ecwrap_tools_r1.json >/dev/null || fail "ecwrap tools"
    python3 - <<'PYCHK' || fail "ecwrap tools (values)"
import json,sys
d=json.load(open("results/ecwrap_tools_r1.json"));R=d["rows"];bad=[]
if len(R)!=16 or d["toolsNotInstalled"]: bad.append("rows")
if sum(r["spans"] for r in R)!=2117: bad.append("spans")
if any(r["ecwrapPromotion"] or r["ecwrapProvenanceLoss"] for r in R): bad.append("ecwrap records")
p=[r["endpointPromotionPct"] for r in R]; l=[r["endpointProvenanceLossPct"] for r in R]
if (min(p),max(p),min(l),max(l))!=(2.8,32.4,0.0,8.0): bad.append("ranges %s"%((min(p),max(p),min(l),max(l)),))
if sum(r["linesNotSubsequence"] for r in R)!=1: bad.append("unmatched")
if any(r["linesAmbiguousMatch"] for r in R): bad.append("ambiguous source match")
for b in bad: print("  ECWRAP TOOLS MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
    ECTOOLS_STATUS="PASS"; echo "  ecwrap tools: endpoint promotion 2.8-32.4 % of spans under four further simplifiers; wrapped records 0"
  else
    echo "  ecwrap tools: skipped (QGIS or mapshaper not found; set QGIS_PROCESS / MAPSHAPER)"
  fi
  "$PY" -I external-audit/external_audit.py >/dev/null || fail "external audit"
  python3 - <<'PYCHK' || fail "external audit (values)"
import json,sys
d=json.load(open("results/external_audit_r1.json"));R={(r["cellSizeM"],r["simplifier"]):r for r in d["rows"]};bad=[]
if d["publishedLines"]!=1015 or d["points"]!=96502: bad.append("inputs")
if any(r["ecwrapPromotion"] or r["ecwrapProvenanceLoss"] or r["linesNotSubsequence"] for r in R.values()): bad.append("ecwrap records")
if sum(r["linesAmbiguousMatch"] for r in R.values())!=6 or len({i for r in R.values() for i in r["ambiguousLineIndices"]})!=2: bad.append("ambiguous source matches (S19: 6 line-simplifier cases, 2 source lines)")
for k,v in {(5,"Rust DP"):(4474,38.7,34.3),(5,"Rust VW"):(8023,28.1,24.7),(2.5,"Rust DP"):(7984,39.7,32.6),(10,"Rust DP"):(2672,43.8,22.2)}.items():
    r=R.get(k) or R.get((float(k[0]),k[1]))
    if not r or (r["spans"],r["endpointPromotionPct"],r["endpointProvenanceLossPct"])!=v: bad.append(str(k))
if not d["toolsNotInstalled"]:
    P=[r for (c,_),r in R.items() if c==5]
    if len(P)!=6 or sum(r["spans"] for r in P)!=35222 or (min(r["endpointPromotionPct"] for r in P),max(r["endpointPromotionPct"] for r in P))!=(28.0,40.7): bad.append("six simplifiers")
for b in bad: print("  EXTERNAL AUDIT MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
  EXTERNAL_STATUS="PASS$("$PY" -c "import json;m=json.load(open('results/external_audit_r1.json'))['toolsNotInstalled'];print(' (Rust simplifiers only)' if m else '')")"
  echo "  external audit: endpoint attribution promotes on third-party contours; wrapped records do not"
else
  echo "  ecwrap tools / external audit: skipped (install toolchain-audit/requirements.txt and set EMTRF_TOOLCHAIN_PY)"
fi

echo "   11c segment dissolve in GIS tools; raster resampling with GDAL; chords and no-data cells; command-line tool =="
DISSOLVE_STATUS="NOT RUN (toolchain Python with GeoPandas, QGIS or mapshaper unavailable)"
RESAMPLE_STATUS="NOT RUN (GDAL command-line tools or toolchain Python unavailable)"
if "$PY" -c "import geopandas, sys; sys.path.insert(0,'ablation'); import dissolve_tools as d; sys.exit(1 if d.tools()[2] else 0)" 2>/dev/null; then
  "$PY" ablation/dissolve_tools.py results/feature_runs.json results/dissolve_tools_r1.json >/dev/null || fail "dissolve tools"
  python3 - <<'PYCHK' || fail "dissolve tools (values)"
import json,sys
d=json.load(open("results/dissolve_tools_r1.json"));R=d["rows"];bad=[]
if len(R)!=48 or d["toolsNotInstalled"]: bad.append("rows")
D=[r for r in R if r["aggregation"]=="first-value" and r["featureOrder"]=="source"]
M=[r for r in R if r["aggregation"]=="mean" and r["featureOrder"]=="source"]
if sum(r["linesScored"] for r in D)!=4*214 or any(r["linesMissingOrRecordDropped"] for r in R): bad.append("lines")
p=[r["supportPromotionPct"] for r in D]; l=[r["provenanceLossPct"] for r in D]; m=[r["supportPromotionPct"] for r in M]
if (min(p),max(p),min(l),max(l),min(m),max(m))!=(26.2,75.0,5.6,25.0,56.2,92.9): bad.append("ranges %s"%((min(p),max(p),min(l),max(l),min(m),max(m)),))
for b in bad: print("  DISSOLVE MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
  DISSOLVE_STATUS="PASS"; echo "  dissolve: four GIS tools promote support on 26.2-75.0 % of lines"
else
  echo "  dissolve: skipped (needs GeoPandas in EMTRF_TOOLCHAIN_PY, QGIS and mapshaper)"
fi
if command -v gdalwarp >/dev/null 2>&1 && "$PY" -c "import numpy" 2>/dev/null; then
  "$PY" ablation/resample_gdal.py >/dev/null || fail "raster resampling"
  python3 - <<'PYCHK' || fail "raster resampling (values)"
import json,sys
d=json.load(open("results/resample_gdal_r1.json"));R=d["rows"];bad=[]
if not d["blockAlignmentCheck"] or not d["minShowsNoSupportPromotion"]: bad.append("checks")
g=lambda res,k:[r[k] for r in R if r["resampling"]==res and r.get(k) is not None]
got=(min(g("near","supportPromotionPct")),max(g("near","supportPromotionPct")),min(g("average","supportPromotionPct")),max(g("average","supportPromotionPct")),max(g("min","supportPromotion")))
if tuple(round(x,1) for x in got)!=(25.9,71.8,50.9,100.0,0): bad.append("ranges %s"%(got,))
for b in bad: print("  RESAMPLE MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
  RESAMPLE_STATUS="PASS ($(gdalinfo --version | cut -d, -f1))"; echo "  resampling: nearest and average promote support; the minimum does not"
else
  echo "  resampling: skipped (needs gdalwarp and numpy)"
fi
node ablation/chord_mask.cjs >/dev/null 2>&1 || fail "chords over unsupported cells"
python3 - <<'PYCHK' || fail "chords over unsupported cells (values)"
import json,sys
S=json.load(open("results/chord_mask_r1.json"))["sites"]
got=(sum(s["spans"] for s in S if s["unsupportedCellsPct"]>0),sum(s["chordsOverUnsupportedCell"] for s in S),sum(s["spansWithSourceSegmentOverUnsupportedCell"] for s in S))
if got!=(268,0,0): print("  CHORD MASK MISMATCH:",got,file=sys.stderr)
sys.exit(0 if got==(268,0,0) else 1)
PYCHK
echo "  chords: none of 268 one-cell chords passes through an unsupported cell on the two crops that have them"
T=$(mktemp -d)
python3 - "$T" <<'PYCHK' || fail "ecwrap_cli (fixture)"
import json,sys
V=[[0,0],[1,0.1],[2,0],[3,0.1],[4,0]]
E=[("M",90,None),("M",20,None),("X",80,60),("I",None,70)]
f=[{"type":"Feature","properties":{"line_id":7,"seq":k,"prov":p,"m_sup":m,"i_sup":i},"geometry":{"type":"LineString","coordinates":[V[k],V[k+1]]}} for k,(p,m,i) in enumerate(E)]
json.dump({"type":"FeatureCollection","features":f},open(sys.argv[1]+"/edges.geojson","w"))
json.dump({"type":"FeatureCollection","features":[{"type":"Feature","properties":{"line_id":7},"geometry":{"type":"LineString","coordinates":[V[0],V[2],V[4]]}}]},open(sys.argv[1]+"/simp.geojson","w"))
PYCHK
python3 tools/ecwrap_cli.py wrap "$T/edges.geojson" "$T/simp.geojson" "$T/out.geojson" >/dev/null || fail "ecwrap_cli"
python3 - "$T" <<'PYCHK' || fail "ecwrap_cli (values)"
import json,sys
p=[f["properties"] for f in json.load(open(sys.argv[1]+"/out.geojson"))["features"]]
want=[(0,2,"M",20,None),(2,4,"X",80,60)]
got=[(x["src_from"],x["src_to"],x["prov"],x["m_min"],x["i_min"]) for x in p]
if got!=want: print("  ECWRAP_CLI MISMATCH:",got,file=sys.stderr)
sys.exit(0 if got==want else 1)
PYCHK
python3 - "$T" <<'PYCHK' || fail "ecwrap_cli (precision and missing values)"
import json,sys,subprocess
T=sys.argv[1]
V=[[0,0],[1,0.1],[2,0],[3,0.1],[4,0],[5,0.1],[6,0]]
# line 1: true minimum 65.96 must not pass a query at 66 after export and reload
# line 2: an applicable measured value is missing, so the span's measured channel is unavailable
E={1:[("M",90.0,None),("M",65.96,None),("M",80.0,None)],2:[("M",90.0,None),("M",None,None),("X",70.0,50.0)]}
f=[{"type":"Feature","properties":{"line_id":l,"seq":k,"prov":p,"m_sup":m,"i_sup":i},"geometry":{"type":"LineString","coordinates":[V[k],V[k+1]]}}
   for l,ee in E.items() for k,(p,m,i) in enumerate(ee)]
json.dump({"type":"FeatureCollection","features":f},open(T+"/e2.geojson","w"))
json.dump({"type":"FeatureCollection","features":[{"type":"Feature","properties":{"line_id":l},"geometry":{"type":"LineString","coordinates":[V[0],V[3]]}} for l in E]},open(T+"/s2.geojson","w"))
bad=[]
for nc in (None,-1):
    args=["python3","tools/ecwrap_cli.py","wrap",T+"/e2.geojson",T+"/s2.geojson",T+"/o2.geojson"]+(["--null-code",str(nc)] if nc is not None else [])
    subprocess.run(args,check=True,capture_output=True)
    P={x["line_id"]:x for x in (g["properties"] for g in json.load(open(T+"/o2.geojson"))["features"])}
    a,b=P[1],P[2]
    if not (a["m_state"]=="value" and a["m_min"]==65.96 and not (a["m_min"]>=66)): bad.append(("precision",nc,a))
    if abs(a["m_ge66"]-sum(((V[k+1][0]-V[k][0])**2+(V[k+1][1]-V[k][1])**2)**0.5 for k in (0,2))/sum(((V[k+1][0]-V[k][0])**2+(V[k+1][1]-V[k][1])**2)**0.5 for k in (0,1,2)))>1e-15: bad.append(("profile",nc,a))
    if not (b["m_state"]=="unavailable" and b["m_min"]==nc and b["m_ge66"]==nc and b["i_state"]=="value" and b["i_min"]==50.0 and b["prov"]=="X"): bad.append(("missing",nc,b))
sys.path.insert(0,"ablation")
from ecwrap import wrap
_,r=wrap(V[:4],[{"provenance":"M","M":90},{"provenance":"M","M":None},{"provenance":"I","I":40}],[V[0],V[3]])
r=r[0]
if not (r["state"]=={"M":"unavailable","I":"value"} and r["min"]=={"M":None,"I":40} and r["profile"]["M"] is None): bad.append(("wrap",r))
_,r=wrap(V[:3],[{"provenance":"I","M":95,"I":30},{"provenance":"I","I":60}],[V[0],V[2]])
if not (r[0]["state"]["M"]=="not_applicable" and r[0]["min"]["M"] is None): bad.append(("not applicable",r[0]))
if bad: print("  ECWRAP PRECISION/MISSING MISMATCH:",bad,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
python3 - "$T" <<'PYCHK' || fail "ecwrap_cli (coverage, unsupported source, audit)"
import json,sys,subprocess
T=sys.argv[1]
V=[[0,0],[1,0.1],[2,0],[3,0.1],[4,0],[5,0.1],[6,0]]
E=[("M",90,None),("M",20,None),("X",80,60),("I",None,70),("U",None,None),("M",85,None)]
f=[{"type":"Feature","properties":{"line_id":7,"seq":k,"prov":p,"m_sup":m,"i_sup":i},"geometry":{"type":"LineString","coordinates":[V[k],V[k+1]]}} for k,(p,m,i) in enumerate(E)]
json.dump({"type":"FeatureCollection","features":f},open(T+"/e3.geojson","w"))
json.dump({"type":"FeatureCollection","features":[{"type":"Feature","properties":{"line_id":7},"geometry":{"type":"LineString","coordinates":[V[0],V[2],V[4],V[6]]}}]},open(T+"/s3.geojson","w"))
run=lambda *a: subprocess.run(["python3","tools/ecwrap_cli.py",*a],capture_output=True,text=True)
bad=[]
if run("wrap",T+"/e3.geojson",T+"/s3.geojson",T+"/o3.geojson").returncode!=0: bad.append("wrap")
P=[g["properties"] for g in json.load(open(T+"/o3.geojson"))["features"]]
# coverage: the mixed segment replaces one X and one I edge of equal length, so measured evidence speaks for half of it
if not (P[1]["prov"]=="X" and abs(P[1]["m_cover"]-0.5)<1e-12 and P[1]["i_cover"]==1.0 and P[0]["m_cover"]==1.0 and P[0]["i_cover"]==0.0): bad.append(("cover",P[:2]))
# a segment that replaces an unsupported source carries no supported record
if not (P[2]["prov"]=="U" and P[2]["m_state"]==P[2]["i_state"]=="unsupported" and P[2]["m_min"] is None and P[2]["i_min"] is None): bad.append(("unsupported",P[2]))
# audit: EC-wrap's own output passes
r=run("audit",T+"/e3.geojson",T+"/o3.geojson",T+"/r3.geojson")
if r.returncode!=0 or "3 segments audited, 0 failing" not in r.stdout: bad.append(("audit of ecwrap output",r.stdout))
# audit: an endpoint-style program is caught at each segment, by kind, and the report carries the record to use instead
segs=[(0,2,"M",90,None),(2,4,"M",80,None),(4,6,"M",85,None)]
g=[{"type":"Feature","properties":{"line_id":7,"span":j,"prov":p,"m_min":m,"i_min":i},"geometry":{"type":"LineString","coordinates":[V[a],V[b]]}} for j,(a,b,p,m,i) in enumerate(segs)]
json.dump({"type":"FeatureCollection","features":g},open(T+"/b3.geojson","w"))
r=run("audit",T+"/e3.geojson",T+"/b3.geojson",T+"/r4.geojson")
Q=[x["properties"] for x in json.load(open(T+"/r4.geojson"))["features"]]
kinds=[tuple(q[k] for k in ("ok","v_prov","v_sup","v_none","v_unsup")) for q in Q]
if not (r.returncode==1 and kinds==[(0,0,1,0,0),(0,1,0,0,0),(0,0,0,0,1)] and Q[0]["cs_m_min"]==20 and Q[1]["cs_prov"]=="X" and Q[2]["cs_prov"]=="U"): bad.append(("audit of endpoint records",kinds,r.stdout))
# audit: a value reported where a replaced segment lacks one
E2=[("M",90,None),("M",None,None)]
f=[{"type":"Feature","properties":{"line_id":1,"seq":k,"prov":p,"m_sup":m,"i_sup":i},"geometry":{"type":"LineString","coordinates":[V[k],V[k+1]]}} for k,(p,m,i) in enumerate(E2)]
json.dump({"type":"FeatureCollection","features":f},open(T+"/e4.geojson","w"))
json.dump({"type":"FeatureCollection","features":[{"type":"Feature","properties":{"line_id":1,"span":0,"prov":"M","m_min":90,"i_min":None},"geometry":{"type":"LineString","coordinates":[V[0],V[2]]}}]},open(T+"/b4.geojson","w"))
r=run("audit",T+"/e4.geojson",T+"/b4.geojson",T+"/r5.geojson")
q=json.load(open(T+"/r5.geojson"))["features"][0]["properties"]
if not (r.returncode==1 and q["v_none"]==1 and q["cs_m_state"]=="unavailable"): bad.append(("value where none",q))
if bad: print("  ECWRAP_CLI AUDIT MISMATCH:",bad,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
rm -rf "$T"; echo "  ecwrap_cli: fixture records match; exported minima keep full precision; a missing applicable value makes the channel unavailable"
echo "  ecwrap_cli: coverage shares reported; a segment over an unsupported source carries no record; audit passes conforming records and names each failure"
python3 - <<'PYCHK' || fail "ecwrap ambiguity fixture"
import sys; sys.path.insert(0,"ablation")
from ecwrap import wrap, AmbiguousMatch
# A,B,C,B,D passes through B twice with different evidence on either side: keeping A,B,D has two source mappings.
V=[[0,0],[1,0.1],[2,0],[1,0.1],[3,0]]; E=[{"provenance":"M","M":90},{"provenance":"M","M":10},{"provenance":"M","M":80},{"provenance":"M","M":90}]
try: wrap(V,E,[V[0],V[1],V[4]]); ok=False
except AmbiguousMatch: ok=True
# keeping every vertex, and a closed ring whose ends coincide, each have exactly one mapping
idx,_=wrap(V,E,V); ring=[[0,0],[1,0],[1,1],[0,0]]; idx2,_=wrap(ring,[{"provenance":"M","M":50}]*3,[ring[0],ring[2],ring[3]])
ok=ok and idx==[0,1,2,3,4] and idx2==[0,2,3]
if not ok: print("  ECWRAP AMBIGUITY FIXTURE MISMATCH",file=sys.stderr)
sys.exit(0 if ok else 1)
PYCHK
echo "  ecwrap: ambiguous source matches are rejected, unique ones recovered"

echo "== 12/23 held-out ground check (half the ground returns build the terrain, half test it; 20 seeds, ~4 min) =="
node ablation/heldout_check.cjs >/dev/null || fail "held-out check"
python3 - <<'PYCHK' || fail "held-out check (values)"
import json,sys
d=json.load(open("results/heldout_check_r1.json"));bad=[]
if d["seeds"]!=20 or len(d["sites"])!=4: bad.append(("shape",d["seeds"],len(d["sites"])))
want={"White Sands":(0.0208,0.0219,0.0261),"Estonia Tava":(0.0472,0.0507),"StREAM":(0.0264,0.0605,0.0871),"Marsh Island":(0.0047,0.009,0.013)}
for s in d["sites"]:
    v=[s[k]["median"] for k in ("rmseMeasuredSolid","rmseMeasuredDashed","rmseMeasuredGap") if s[k]]
    if len(v)<2 or v!=sorted(v) or len(set(v))!=len(v): bad.append((s["site"],"RMSE not ordered by support class",v))
    if want[s["site"]] and tuple(v)!=want[s["site"]]: bad.append((s["site"],"RMSE changed",v))
for b in bad: print("  HELD-OUT MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
echo "  held-out check: terrain error rises as support class falls at all four sites"

echo "== 13/23 fewest vertices for a geometry-only fix (exact search) =="
node ablation/optimal_bound.cjs >/dev/null || fail "optimal bound"
python3 - <<'PYCHK' || fail "optimal bound (values)"
import json,sys
d=json.load(open("results/optimal_bound_r1.json"));bad=[]
gap={"White Sands":0,"Estonia Tava":0,"StREAM":0,"Marsh Island":4}
for s in d["sites"]:
    r=s["retained"];m=s["multipleOfDP"];n=s["site"]
    if not r["OPT"]<=r["DP"]: bad.append((n,"DP below the exact minimum"))
    if not r["OPT"]<=r["OPT-SAFE"]<=r["OPT-EXACT"]<=r["SPLIT-0"]: bad.append((n,"bounds not nested"))
    if r["SPLIT-0"]-r["OPT-EXACT"]!=gap[n]: bad.append((n,"splitting vs exact optimum",r["SPLIT-0"]-r["OPT-EXACT"]))
    if not 0.96<=m["OPT-SAFE"]<=1.09 or not 1.77<=m["OPT-EXACT"]<=2.38: bad.append((n,"multiples out of reported range",m))
for b in bad: print("  OPTIMAL-BOUND MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
echo "  optimal bound: exact records need 1.77-2.38x DP's vertices (splitting is optimal at three sites, four above at one)"

echo "== 14/23 sensitivity of the position-uncertainty result (instrument precision x slope floor) =="
node ablation/positional_sensitivity.cjs >/dev/null || fail "positional sensitivity"
python3 - <<'PYCHK' || fail "positional sensitivity (values)"
import json,sys
d=json.load(open("results/positional_sensitivity_r1.json"));v=[r["understatedLengthPct"] for r in d["rows"]]
ok=len(v)==36 and (min(v),max(v))==(12.2,60.0)
if not ok: print("  SENSITIVITY MISMATCH:",len(v),min(v),max(v),file=sys.stderr)
sys.exit(0 if ok else 1)
PYCHK
echo "  positional sensitivity: understated share stays within 12.2-60.0 % over 36 settings"

echo "== 15/23 scale test on public-agency tiles (needs scale/crops; see scale/README.md) =="
SCALE_STATUS="NOT RUN (scale/crops absent)"
if [ -f scale/crops/index.json ]; then
  node scale/scale_test.cjs >/dev/null || fail "scale test"
  python3 - <<'PYCHK' || fail "scale test (values)"
import json,sys
a=json.load(open("results/scale_test_r1.json"))["all"];p=a["pooled"]
got=(a["tiles"],a["crops"],a["overlap"],a["tooFewReturns"],a["scored"],a["cropsWithPromotion"],p["spans"],p["promoted"],p["ecPromoted"],p["ecProvLoss"],p["split0Promoted"])
want=(18,162,13,20,129,125,32242,9867,0,0,0)
if got!=want: print("  SCALE MISMATCH:",got,want,file=sys.stderr)
sys.exit(0 if got==want else 1)
PYCHK
  SCALE_STATUS="PASS"
  node scale/heldout_scale.cjs >/dev/null 2>&1 || fail "held-out check on scale crops"
  python3 - <<'PYCHK' || fail "held-out check on scale crops (values)"
import json,sys
q=json.load(open("results/heldout_scale_r1.json"))["all"]["medianOverSeeds"]["q2"]
got=(q["spans"],round(q["sharePct"],1),round(q["ciLowPct"],1),round(q["ciHighPct"],1))
if got!=(7048,58.3,56.9,59.6): print("  HELD-OUT SCALE MISMATCH:",got,file=sys.stderr)
sys.exit(0 if got==(7048,58.3,56.9,59.6) else 1)
PYCHK
  echo "  held-out on scale crops: hidden segments have larger error in 58.3 % of 7,048 promoted spans"
  echo "  scale test: promotion in 125 of 129 crops, 9,867 of 32,242 spans; EC-DP none"
else
  echo "  scale test: crops not present, skipped"
fi
PREVALENCE_STATUS="NOT RUN (prevalence/crops absent)"
if [ -f prevalence/crops/index.json ]; then
  node prevalence/score_sample.cjs >/dev/null 2>&1 || fail "3DEP probability sample"
  python3 - <<'PYCHK' || fail "3DEP probability sample (values)"
import json,sys
d=json.load(open("results/prevalence_3dep_r1.json"));P1,P2,A=d["P1"],d["P2"],d["allValidCrops"]
got=(d["unitsTried"],d["validCrops"],P1["cropsWithPromotion"],tuple(P1["wilson95Pct"]),P2["cropsWithAtLeast20Spans"],P2["medianPct"],P2["q1Pct"],P2["q3Pct"],A["spans"],A["ecPromoted"],A["ecProvLoss"])
want=(62,60,59,(91.1,99.7),56,20.6,13.5,33.1,14058,0,0)
if got!=want: print("  PREVALENCE MISMATCH:",got,want,file=sys.stderr)
sys.exit(0 if got==want else 1)
PYCHK
  PREVALENCE_STATUS="PASS"; echo "  3DEP sample: promotion in 59 of 60 randomly drawn work units; EC-DP none"
  node prevalence/query_sample.cjs >/dev/null 2>&1 || fail "query on the 3DEP sample (coverage or accounting)"
  python3 - <<'PYCHK' || fail "query on the 3DEP sample (values)"
import json,sys
d=json.load(open("results/query_sample_r1.json"));c=d["coverage"];s=d["summary"]["66"];P=s["pooled"]
ok=(c["crops"],c["sourceEdges"],c["spans"],c["everyEdgeInExactlyOneSpan"],c["lengthsSum"],c["qualifyingLengthsMatch"])==(60,89071,14058,True,True,True)
got=(s["cropsWithQualifyingLength"],P["endpoint"]["falseAcceptPerKm"],P["ecdp"]["falseAcceptPerKm"],P["endpoint"]["retentionPct"],P["ecdp"]["retentionPct"])
if not ok or got!=(21,20.94,0,65.12,44.61): print("  QUERY SAMPLE MISMATCH:",c,got,file=sys.stderr); sys.exit(1)
PYCHK
  echo "  3DEP query: edges covered once; at 66 endpoint records accept 20.9 m/km failing line, EC-DP none"
  node prevalence/query_split.cjs >/dev/null 2>&1 || fail "threshold-aligned split (coverage, accounting or exactness at 66/33)"
  python3 - <<'PYCHK' || fail "threshold-aligned split (values)"
import json,sys
d=json.load(open("results/query_split_r1.json"));q=d["query"]
got=(d["cropsScored"],d["vertices"]["pooled"]["splitT"],d["vertices"]["pooled"]["endpoint"],q["66"]["splitT"]["retentionPct"],q["50"]["splitT"]["falseAcceptPerKm"],q["50"]["ecdp"]["falseAcceptPerKm"],q["66"]["endpoint"]["falseAcceptPerKm"])
h=(q["50"]["splitTEC"]["falseAcceptPerKm"],q["66"]["splitTEC"]["retentionPct"],q["50"]["splitTEC"]["retentionPct"])
if got!=(60,46108,22631,100,3.87,0,20.94) or h!=(0,100,82.55): print("  SPLIT QUERY MISMATCH:",got,h,file=sys.stderr); sys.exit(1)
PYCHK
  echo "  threshold split: exact at 66 and 33 with 2.04x DP's vertices; at 50 it accepts 3.9 m/km failing line, with complete-source records none"
  node prevalence/sensitivity_sample.cjs >/dev/null 2>&1 || fail "sample sensitivity (D8)"
  python3 - <<'PYCHK' || fail "sample sensitivity (values)"
import json,sys
S=json.load(open("results/sensitivity_sample_r1.json"))["summary"]
got=tuple((S[k]["cropsWithPromotion"],S[k]["medianPct"],S[k]["ecdpPromotions"]) for k in ("C0","C1","C2"))+(S["C1"]["cropsWithCellChanged"],)
if got!=((59,20.6,0),(56,23.9,0),(59,33.6,0),14): print("  SENSITIVITY MISMATCH:",got,file=sys.stderr); sys.exit(1)
PYCHK
  echo "  sensitivity: median promotion 20.6 % (1 m), 23.9 % (cells from point spacing), 33.6 % (two-cell tolerance)"
else
  echo "  3DEP sample: crops not present, skipped"
fi

echo "== 16/23 polyline-cluster bootstrap (reconstructed driver; Figure 5 intervals) =="
node bootstrap/reconstruct_polyline_bootstrap.cjs | grep -q '"allFrozenRoundedIntervalsMatch": true' || fail "bootstrap"
echo "  bootstrap: frozen intervals reproduced"

echo "== 17/23 figures (regenerate StREAM input from crop, then plots) =="
node data/make_stream_features.cjs >/dev/null || fail "stream features"
for s in make_figures_nextlevel make_figures_restyle make_figures_contour_example make_figure_worked_example make_figure_sample_query; do
  python3 "figures/$s.py" >/dev/null 2>&1 || fail "figure $s"
done
echo "  figures: regenerated"
if [ -f results/query_sample_r1.json ]; then
python3 - <<'PYCHK' || fail "pooled-query concentration (S23)"
import json,sys
c=json.load(open("results/query_sample_concentration.json"))
got=(c["falseAcceptLengthTop3CropsPct"],c["qualifyingLengthTop3CropsPct"],c["leaveOneOutFalseAcceptPerKm"],c["withoutTop3FalseAcceptPerKm"],c["withoutTop3EndpointRetentionPct"],c["withoutTop3EcdpRetentionPct"])
if got!=(79.8,64.0,[11.9,22.4],4.8,49.3,35.4): print("  CONCENTRATION MISMATCH:",got,file=sys.stderr); sys.exit(1)
PYCHK
fi

echo "== 18/23 synthetic EC-DP overhead benchmark (640k vertices, 30 reps) =="
bash benchmarks/reproduce.sh >/dev/null || fail "synthetic benchmark"
echo "  synthetic benchmark: ran (timing machine-dependent)"

echo "== 19/23 real-contour benchmark (289 polylines / 5,305 vertices; reconstructed driver) =="
node benchmarks/reconstruct_real_contour_timing.cjs | grep -q '"polylines": 289' || fail "real-contour benchmark"
echo "  real-contour benchmark: exact corpus identity; timing machine-dependent"

echo "== 20/23 third-party GDAL audit (Supplementary Note N3; needs GDAL 3.13.1) =="
GDAL_STATUS="NOT RUN (GDAL 3.13.1 unavailable)"
if command -v gdal_contour >/dev/null && command -v ogrinfo >/dev/null && command -v ogr2ogr >/dev/null; then
  python3 gdal-audit/thirdparty_gdal_audit.py >/dev/null 2>&1 && GDAL_STATUS="PASS" || fail "GDAL audit"
  echo "  GDAL audit: pass"
else
  echo "  GDAL audit: skipped (GDAL 3.13.1 not in PATH); core checks are independent of it"
fi

echo "== 21/23 third-party toolchains (GDAL, GRASS, SAGA, WhiteboxTools, lidR, SciPy/scikit-image) =="
TOOLCHAIN_STATUS="NOT RUN (GDAL >= 3.11 unavailable)"
if command -v gdal >/dev/null; then
  bash toolchain-audit/reproduce.sh >/dev/null || fail "toolchain audit"
  python3 - <<'PYCHK' || fail "toolchain audit (values)"
import json,sys
d=json.load(open("results/toolchain_audit_r3.json"));bad=[]
chains=[c for c in ("gdal","grass","saga","whitebox","lidr","scipy") if c in d["sites"][0]]
for s in d["sites"]:
    for ch in chains:
        r=s[ch]
        if r["unmatchedSimplifiedLines"] or r["sourceLinesWithoutMatch"]: bad.append((s["site"],ch,"line matching incomplete"))
        if r["edgesWhoseBlockDoesNotBracketLevel"]: bad.append((s["site"],ch,"edge mapped to a block that does not bracket its level"))
        if r["cellsDifferentFromStatedBinningRule"]: bad.append((s["site"],ch,"cell counts not explained by the stated binning rule"))
        if r["endpointPromotion"]<=0: bad.append((s["site"],ch,"no endpoint promotion"))
for b in bad: print("  TOOLCHAIN MISMATCH:",b,file=sys.stderr)
print("  chains run:"," ".join(chains))
sys.exit(1 if bad else 0)
PYCHK
  TOOLCHAIN_STATUS="PASS ($(head -1 results/toolchain_audit_versions.txt | sed 's/chains run: //'))"
  echo "  toolchain audit: endpoint promotion on third-party geometry at every site in every chain run"
else
  echo "  toolchain audit: skipped (needs the gdal CLI >= 3.11; other chains optional); core checks are independent of it"
fi

echo "== 22/23 second set of additional tests (rules D16-D31; ~10 min) =="
node ablation/rule_ablation.cjs >/dev/null || fail "rule ablation (D16: the full contract must show no violation)"
node js-study/fixture_sweep.cjs >/dev/null || fail "fixture sweep (D19)"
python3 ablation/ecdp_ecwrap_agreement.py >/dev/null || fail "EC-DP / EC-wrap agreement (D20)"
node ablation/chain_real.cjs >/dev/null || fail "smoothing and simplification chain (D21)"
node ablation/footprint.cjs >/dev/null || fail "footprint (D22)"
node ablation/audit_to_comparison.cjs >/dev/null || fail "audit to comparison (D26)"
node ablation/comparison_intervals.cjs >/dev/null || fail "comparison intervals (D27)"
python3 ablation/learned_selector.py >/dev/null || fail "learned vertex selector (D28)"
python3 ablation/learned_generator.py >/dev/null || fail "learned model that generates coordinates (D31)"
echo "4930079c840195f018ee6a8955b68229d01d3a6c168f3abdd2d7df532a71dcc5  results/learned_generator_lines_r1.json" | shasum -a 256 -c - >/dev/null || fail "fitted coordinates differ (D31)"
node ablation/footprint_only.cjs >/dev/null || fail "record from the cells under the line (D29)"
node prevalence/zero_length.cjs >/dev/null || fail "segments of zero length (D30)"
python3 - <<'PYCHK' || fail "second set (D16, D19-D22, D26-D31 values)"
import json,sys
L=lambda n: json.load(open("results/%s_r1.json"%n)); bad=[]
def want(name,got,exp):
    if got!=exp: bad.append((name,got))
d=L("rule_ablation"); F=d["sets"]["fourCrops"]; S=d["sets"].get("sample")
want("D16 checks",(d["checks"]["fullConformsEverywhere"],all(all(v.values()) for v in d["checks"]["exercised"].values())),(True,True))
a=F["asRecorded"]; want("D16 four crops as recorded",(a["FULL"]["segments"],a["no (iii)"]["supportPromotion"],a["no (i)"]["provenanceLoss"],a["no (vi)"]["lineageIncompletePct"]),(494,51,14,77.73))
w=F["withInjection"]; want("D16 four crops injected",(w["no (ii)"]["replacesUnsupportedPct"],w["no (iv)"]["valueWhereNonePct"],w["no (v)"]["scopeWidenedPct"],w["no (iii)"]["falseAcceptPerKm"]),(9.64,21.62,13.46,2.5))
if S:
    a=S["asRecorded"]; w=S["withInjection"]
    want("D16 sample",(a["no (iii)"]["supportPromotion"],a["no (iii)"]["falseAcceptPerKm"],a["no (i)"]["provenanceLossPct"],a["no (i)"]["falseAcceptM"],w["no (ii)"]["replacesUnsupportedPct"],w["no (iv)"]["valueWhereNonePct"],w["no (v)"]["scopeWidenedPct"],w["no (vi)"]["lineageIncompletePct"]),(3935,20.31,6.43,0.04,9.2,20.41,18.48,74.26))
d=L("fixture_sweep"); R=d["weakRunSweep"]; g=lambda r,p,t,k:[x[k] for x in R if (x["runLength"],x["position"],x["tolerance"])==(r,p,t)][0]
want("D19 checks",(all(d["checks"].values()),d["s1Check"]["segments"],d["s1Check"]["promoted"],len(R),len(d["gapSweep"])),(True,9469,7678,150,60))
want("D19 values",(g(1,0.5,0.02,"weakHiddenPct"),g(32,0.5,0.02,"weakHiddenPct"),g(1,0.5,0.1,"weakHiddenPct"),g(32,0.5,0.1,"weakHiddenPct"),g(8,0.5,0.4,"weakHiddenPct"),min(x["dpLinesOverUnsupportedPct"] for x in d["gapSweep"])),(79.0,29.9,93.4,56.8,100.0,86.0))
d=L("ecdp_ecwrap_agreement"); s=d["sets"]; want("D20 checks",(d["checks"]["noDifference"],d["checks"]["comparisonDetectsAChange"]),(True,True))
want("D20 four crops",[(s["fourCrops"][v]["segmentsCompared"],s["fourCrops"][v]["segmentsUnavailableM"],s["fourCrops"][v]["segmentsUnavailableI"],s["fourCrops"][v]["linesDeclinedAmbiguous"]+s["fourCrops"][v]["linesDeclinedNotSubsequence"]) for v in ("recorded","missing")],[(494,0,0,0),(494,43,77,0)])
if "sample" in s: want("D20 sample",[(s["sample"][v]["segmentsCompared"],s["sample"][v]["segmentsUnavailableM"],s["sample"][v]["segmentsUnavailableI"]) for v in ("recorded","missing")],[(14058,0,0),(14058,2736,868)])
d=L("chain_real"); F=d["sets"]["fourCrops"]; C=F["combinations"]
want("D21 checks",all(d["checks"].values()),True)
want("D21 four crops",(F["sourceVertices"],F["smoothedVertices"],F["simplifiedVertices"],F["largestDistanceCells"],C[0]["segments"],C[1]["supportPromotionPct"],C[2]["supportPromotionPct"],C[2]["step1Failing"],C[2]["step2Failing"],C[1]["step1Failing"],C[1]["step2Failing"],F["composition"]["missing"]["unavailableOutputs"]),(3452,6904,721,1.128,484,9.92,2.89,2978,0,0,383,126))
if "sample" in d["sets"]:
    P=d["sets"]["sample"]; C=P["combinations"]
    want("D21 sample",(C[0]["segments"],C[1]["supportPromotionPct"],C[2]["supportPromotionPct"],C[3]["supportPromotionPct"],C[1]["query"]["66"]["falseAcceptPerKm"],C[2]["step1Failing"],C[2]["step2Failing"],P["composition"]["recorded"]["compared"],P["composition"]["missing"]["unavailableOutputs"]),(13572,28.07,1.79,31.12,24.07,80498,0,13572,3551))
d=L("footprint"); P=d["sets"]["fourCrops"]["pooled"]
want("D22 checks",all(d["checks"].values()),True)
want("D22 four crops",(P["segments"],P["breakingFootprintCondition"],P["crossingUnsupportedBlock"],P["footprintClosedRecordDiffers"],P["cellBasedChordsOverUnsupportedCell"],P["operators"]["S"]["retainedVertices"],P["operators"]["U"]["retainedVertices"]),(494,181,0,8,0,1048,731))
if "sample" in d["sets"]:
    P=d["sets"]["sample"]["pooled"]; q=P["query"]
    want("D22 sample",(P["breakingFootprintCondition"],P["crossingUnsupportedBlock"],P["footprintClosedRecordDiffers"],P["medianDropInMeasuredSupport"],q["66"]["acceptedThenRejectedM"],q["66"]["retentionFootprintClosedPct"],q["33"]["acceptedThenRejectedPerKm"],P["operators"]["S"]["retainedVertices"],P["operators"]["S"]["singleSourceEdgesBreakingIt"]),(5680,0,359,19,67.26,42.9,9.29,36057,1))
ext=lambda P:(lambda E,g,z:(g["segments"],z["segments"],g["withCellNotCovered"]+z["withCellNotCovered"],g["withUnsupportedCell"]+z["withUnsupportedCell"],E["breakingExtendedCondition"],E["extendedClosedRecordDiffers"]))(P["extended"],P["extended"]["chordsAlongGridLine"],P["extended"]["segmentsOfZeroLength"])
want("D22 extension",[ext(d["sets"][n]["pooled"]) for n in ("fourCrops","fourCropsChain")],[(67,59,0,0,181,8),(8,65,0,0,210,10)])
if "sample" in d["sets"]:
    want("D22 extension, sample",[ext(d["sets"][n]["pooled"]) for n in ("sample","sampleChain")]+[d["sets"]["sample"]["pooled"]["extended"]["operators"]["S'"]["retainedVertices"]],[(1035,850,0,0,5680,359),(299,931,0,0,5933,366),36057])
d=L("audit_to_comparison"); want("D26 checks",all(d["checks"].values()),True)
want("D26 paths",[[p["promotedPct"] for p in s["path"]] for s in d["sites"]],[[13.2,19.7,19.7,24.6,23.1,22.7,24.4],[2.0,7.3,7.3,7.9,5.2,5.2,6.4],[3.9,19.7,19.9,18.6,16.3,16.3,22.2],[5.1,8.6,8.6,8.6,5.1,5.1,4.3]])
d=L("comparison_intervals"); R={r["method"]:r for r in d["pooled"]}
want("D27 checks",all(d["checks"].values()),True)
want("D27 values",(R["DP"]["promotionPct"],R["DP"]["promotion95"],R["BOUNDARY"]["promotionMinusDp95"],R["SPLIT-T"]["promotion95"],R["DP-MEAN"]["promotionPct"],all(r.get("promotionDiffersFromDp",True) for r in d["pooled"]),len(d["toolchainAudit"] or [])),(10.32,[7.74,13.15],[-6.06,-2.76],[0.43,2],63.36,True,24))
d=L("learned_selector"); P=d["rows"][-1]
want("D28 checks",all(d["checks"].values()),True)
want("D28 pooled",(P["retainedVertices"],P["segments"],P["endpointPromotion"],P["endpointProvenanceLoss"],P["ecwrapPromotion"],P["ecwrapProvenanceLoss"],P["largestDistanceCells"],P["sameDecisionAsDp"],P["interiorVertices"]),(731,494,51,13,0,0,11.9,2774,2978))
want("D28 beside no vertex kept",(P["interiorKeptByBoth"],P["interiorKeptByDp"],P["sameDecisionIfNoneKeptPct"]),(155,257,91.4))
want("D28 sites",[r["endpointPromotionPct"] for r in d["rows"][:-1]],[19.5,7.0,24.1,5.4])
d=L("learned_generator"); G=[r for r in d["rows"] if r["site"]=="pooled"]; q=lambda r,k:(r["records"][k]["supportPromotion"],r["records"][k]["provenanceLoss"],r["records"][k]["query"]["66"]["falseAcceptPerKm"],r["records"][k]["query"]["66"]["retentionPct"],r["records"][k]["query"]["33"]["retentionPct"])
want("D31 checks",(all(d["checks"].values()),d["input"]["linesFitted"],d["input"]["linesLeftOutUnder15Vertices"]),(True,47,190))
want("D31 geometry",[(r["seed"],r["sourceVertices"],r["outputVertices"],r["segments"],r["largestDistanceCells"],r["meanDistanceCells"],r["meanOutputToSourceCells"],r["linesAttributed"],r["interiorOnASourceVertex"]) for r in G],
     [(None,2496,720,673,0.895,0.0504,0.0,47,626),(20261222,2496,720,673,2.45,0.2338,0.1747,0,0),(20261223,2496,720,673,2.122,0.2413,0.1895,0,0),(20261224,2496,720,673,3.06,0.2677,0.206,0,0)])
want("D31 records, Douglas-Peucker",(q(G[0],"endpoint"),q(G[0],"completeSource")),((17,7,7.32,43.38,90.22),(0,0,0.0,6.48,89.85)))
want("D31 records, model",[(q(r,"wholeLine"),q(r,"blockMap"),q(r,"blockMapEndpoint")) for r in G[1:]],[((0,0,0.0,0.0,84.11),(0,0,0.0,0.0,88.48),(44,7,1.44,6.67,88.48))]*3)
d=L("footprint_only"); K=("segments","segmentsCompared","crossingNoBlockInterior","crossingUnsupportedBlock","footprintLacksSourceBlock","identical","supportPromotion","provenanceLoss","lowerSupport","addedTypeOrChannel","meetWithCompleteSourceDiffers")
want("D29 checks",all(d["checks"].values()),True)
want("D29 four crops",tuple(d["sets"]["fourCrops"]["pooled"][k] for k in K),(494,368,126,0,190,336,19,6,4,4,8))
want("D29 four crops, chain",tuple(d["sets"]["fourCropsChain"]["pooled"][k] for k in K),(484,411,73,0,222,378,20,4,5,5,10))
if "sample" in d["sets"]:
    P=d["sets"]["sample"]["pooled"]; C=d["sets"]["sampleChain"]["pooled"]
    want("D29 sample",tuple(P[k] for k in K)+(P["query"]["66"]["falseAcceptPerKm"],P["query"]["66"]["retentionPct"],P["query"]["33"]["falseAcceptPerKm"],P["query"]["33"]["retentionPct"],d["sets"]["sample"]["cropsWithPromotion"]),(14058,12173,1885,0,6012,10987,696,160,279,81,359,0.42,43.56,1.8,59.77,55))
    want("D29 sample, chain",tuple(C[k] for k in K)+(C["query"]["66"]["falseAcceptPerKm"],C["query"]["33"]["falseAcceptPerKm"]),(13572,12342,1230,0,6319,11178,678,142,290,77,366,0.47,2.44))
X=lambda n:(lambda e:[(e[k]["segments"],e[k]["withoutRecord"],e[k]["segmentsCompared"],e[k]["supportPromotion"],e[k]["provenanceLoss"]) for k in ("chordsAlongGridLine","segmentsOfZeroLength","allSegments")])(d["sets"][n]["pooled"]["extended"])
want("D29 extension",[X("fourCrops"),X("fourCropsChain")],[[(67,0,67,10,15),(59,0,59,13,22),(494,0,494,42,43)],[(8,0,8,2,2),(65,0,65,14,24),(484,0,484,36,30)]])
if "sample" in d["sets"]:
    q=d["sets"]["sample"]["pooled"]["extended"]["query"]
    want("D29 extension, sample",[X("sample"),X("sampleChain"),(q["66"]["falseAcceptPerKm"],q["66"]["retentionPct"],q["33"]["falseAcceptPerKm"],q["33"]["retentionPct"])],[[(1035,0,1035,270,174),(850,0,850,353,246),(14058,0,14058,1319,580)],[(299,0,299,105,30),(931,0,931,380,273),(13572,0,13572,1163,445)],(0.87,44.07,4.24,61.29)])
d=L("zero_length"); F=d["sets"]["fourCrops"]["pooled"]
want("D30 checks",all(d["checks"].values()),True)
want("D30 four crops",[(F[k]["segments"],F[k]["promoted"],F[k]["provenanceLoss"]) for k in ("all","positive","zero")],[(494,51,14),(435,47,9),(59,4,5)])
want("D30 four crops, sites",[(r["positive"]["promoted"],r["positive"]["segments"],r["zero"]["promoted"],r["zero"]["segments"]) for r in d["sets"]["fourCrops"]["perSite"]],[(20,77,0,5),(8,147,3,25),(11,51,1,3),(8,160,0,26)])
want("D30 whole-line audit",[tuple((r[t][k]["promoted"],r[t][k]["spans"]) for t in ("oneCell","twoCell") for k in ("all","positive","zero")) for r in d["sets"]["wholeLineAudit"]["sites"]],
     [((20,152),(16,139),(4,13),(25,105),(19,84),(6,21)),((6,152),(2,141),(4,11),(9,95),(3,70),(6,25)),((7,344),(2,285),(5,59),(9,225),(2,123),(7,102)),((9,175),(5,149),(4,26),(7,124),(3,98),(4,26))])
if "sample" in d["sets"]:
    s=d["sets"]["sample"]; P=s["positive"]; Z=s["zero"]; q=P["query"]["66"]
    want("D30 sample",(s["lines"],s["closedLines"],P["segments"],P["cropsWithPromotion"],P["cropsWithASegment"],P["cropsWithAtLeast20Segments"],P["medianPct"],P["median95"]["lo"],P["median95"]["hi"],P["q1Pct"],P["q3Pct"],P["promoted"],P["provenanceLoss"],q["endpointFalseAcceptPerKm"],q["endpointRetentionPct"],q["ecdpRetentionPct"],q["cropsWithFalseAcceptance"],q["cropsWithQualifyingLength"],Z["segments"],Z["promoted"],Z["provenanceLoss"],Z["cropsWithASegment"]),
         (8573,1368,13208,59,59,56,20.6,16.4,26.7,13.4,33.5,3758,874,21.31,65.15,44.65,13,21,850,177,30,54))
for b in bad: print("  SECOND SET MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
echo "  rule ablation: the full contract shows no violation; switching off any one rule produces the failure that rule names"
echo "  fixtures: EC-DP zero in 150 weak-run and 60 gap settings; EC-DP and EC-wrap write identical records on 14,552 segments"
echo "  real chain: conforming smoothing + simplification equals the direct meet on every record; a shortcut at either step is located by the per-step audit"
echo "  footprint: no chord crosses an unsupported block; the footprint-closed record differs on 8 of 494 and 359 of 14,058 segments"
echo "  learned selector: at Douglas-Peucker's vertex count endpoint records promote support on 10.3 % of segments, EC-wrap records on none"
echo "  learned generator: with as many vertices its coordinates lie 4.6-5.3 times as far from the source as Douglas-Peucker's on average; EC-wrap attributes none of its 47 lines; with the pooling blocks as source map endpoint records promote on 44 of 673 segments, complete-source records on none"
echo "  cells under the line: a record built without the source map promotes support against the sources on 19 of 368 and 696 of 12,173 segments compared"
echo "  grid lines and points: every cell under a chord along a grid line or a zero-length segment is a source cell; with them the cells-under-the-line record promotes on 42 of 494 and 1,319 of 14,058"
echo "  zero-length segments: without them the sample median stays at 20.6 %; the whole-line audit of Table 2 gives 0.7-11.5 % instead of 2.0-13.2 %"
SECOND_SAMPLE_STATUS="NOT RUN (prevalence/crops absent)"
if [ -f prevalence/crops/index.json ]; then
  node prevalence/parameter_sensitivity.cjs >/dev/null 2>&1 || fail "parameter sensitivity (D17, D18)"
  node prevalence/screening_rules.cjs >/dev/null 2>&1 || fail "screening rules (D24)"
  python3 - <<'PYCHK' || fail "second set (D17, D18, D24 values)"
import json,sys
bad=[]
def want(name,got,exp):
    if got!=exp: bad.append((name,got))
d=json.load(open("results/parameter_sensitivity_r1.json")); R={r["id"]:r for r in d["rows"]}
want("D17 checks",all(d["checks"].values()),True)
b=R["baseline"]; want("D17 baseline",(b["cropsWithPromotion"],b["medianPct"],b["median95"],b["endpointFalseAcceptPerKm"],b["endpointRetentionPct"],b["ecdpRetentionPct"]),(59,20.6,{"lo":17.8,"hi":26.1,"defined":2000},20.94,65.12,44.61))
one=[r for k,r in R.items() if k!="tol2"]
want("D17 ranges",(len(R),min(r["cropsWithPromotion"] for r in R.values()),min(r["medianPct"] for r in one),max(r["medianPct"] for r in one),R["tol2"]["medianPct"],min(r["endpointFalseAcceptPerKm"] for r in R.values()),max(r["endpointFalseAcceptPerKm"] for r in R.values()),min(r["qualifyingKm"] for r in R.values()),max(r["qualifyingKm"] for r in R.values())),(21,56,18.6,23.9,33.6,0.28,103.43,0.11,25.07))
want("D18",[(R[k]["cropsWithPromotion"],R[k]["medianPct"],R[k]["endpointFalseAcceptPerKm"],R[k]["endpointRetentionPct"],R[k]["ecdpRetentionPct"],R[k]["cropsWithMedianCountBelowTarget"]) for k in ("fixed1","fixed2","fixed4","fixed8","fixedPooled")],
     [(59,22.4,21.24,87.81,76.37,0),(59,22.4,21.24,87.81,76.37,16),(58,20.5,17.09,87.33,76.94,42),(58,18.6,11.02,86.88,75.78,53),(59,22.4,21.24,87.81,76.37,16)])
want("D18 pooled target",d["pooledMedianOfCropMedianCounts"],2)
d=json.load(open("results/screening_rules_r1.json")); P=d["profiles"]; r=P["REFERENCE"]["66"]["rules"]
want("D24 checks",all(d["checks"].values()),True)
want("D24 reference at 66",(r["ENDPOINT"]["precisionPct"],r["ENDPOINT"]["breakEvenCostRatio"],r["ENDPOINT"]["breakEven95"],r["MEAN"]["falseAcceptPerKm"],r["MEAN"]["recallPct"],r["MEAN"]["breakEvenCostRatio"],r["SHARE-90"]["falseAcceptPerKm"],r["SHARE-90"]["breakEvenCostRatio"],r["MIN"]["lossPerKm"]["1"],r["ENDPOINT"]["lossPerKm"]["1"]),(64.03,0.56,[0.51,0.68],4.33,52.8,1.08,0.03,20.97,31.7,40.9))
want("D24 other",(P["REFERENCE"]["50"]["rules"]["SPLIT-T-EC"]["recallPct"],P["REFERENCE"]["33"]["rules"]["ENDPOINT"]["breakEvenCostRatio"],max(P[p][t]["rules"]["ENDPOINT"]["breakEvenCostRatio"] for p in P for t in ("66","33","50")),sorted(P)),(82.55,0.59,2.73,["EXPONENTIAL","KRIGING","REFERENCE","SURVEY"]))
for b in bad: print("  SECOND SET (SAMPLE) MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
  SECOND_SAMPLE_STATUS="PASS"
  echo "  parameters: promotion in 56-59 of 60 crops and a median share of 18.6-23.9 % of spans in twenty one-cell settings; EC-DP none in any"
  echo "  screening: with endpoint records the minimum has the lower loss once a falsely accepted metre costs more than 0.56 of a wrongly rejected one"
else
  echo "  parameter sensitivity and screening rules: skipped (prevalence/crops absent)"
fi
SECOND_TOOLS_STATUS="NOT RUN (GDAL command-line tools or the toolchain Python environment unavailable)"
if command -v gdalwarp >/dev/null 2>&1 && "$PY" -c "import numpy, simplification, shapely" 2>/dev/null; then
  "$PY" ablation/resample_conforming.py >/dev/null || fail "conforming raster rule (D23)"
  "$PY" ablation/simplifier_table.py results/feature_runs.json >/dev/null || fail "simplifier table (D25)"
  python3 - <<'PYCHK' || fail "second set (D23, D25 values)"
import json,sys
bad=[]
d=json.load(open("results/resample_conforming_r1.json")); m=json.load(open("results/resample_gdal_r1.json"))
if not d["checks"]["noFailureOfAnyKind"]: bad.append("D23 check")
left=[r["leftEmptyThoughBlockHoldsSupportedCell"] for r in d["rows"]]
if left!=[41,21,0,0,0,0,653,541] or left!=[r["valueOverUnsupported"] for r in m["rows"] if r["resampling"]=="min"]: bad.append(("D23 left empty",left))
if [r["supportedSourceCellsRepresentedPct"] for r in d["rows"]]!=[98.81,97.63,100.0,100.0,100.0,100.0,98.71,95.49]: bad.append("D23 represented")
d=json.load(open("results/simplifier_table_r1.json")); R={(r["simplifier"],r["setting"]):r for r in d["rows"] if r["site"]=="pooled"}
if not all(d["checks"].values()): bad.append("D25 checks")
g=lambda k,s,f: R[(k,s)][f]
got=(g("production DP","T","retainedVertices"),g("production DP","T","largestDistanceCells"),g("Rust DP (simplification)","T","retainedVertices"),g("Rust VW (simplification)","T","retainedVertices"),
     g("Rust VW (simplification)","B","retainedVertices"),g("Rust VW (simplification)","B","largestDistanceCells"),g("Rust VW (simplification)","B","endpointPromotionPct"),
     g("GEOS topology-preserving (Shapely)","T","retainedVertices"),g("GEOS topology-preserving (Shapely)","B","retainedVertices"),g("GEOS topology-preserving (Shapely)","B","endpointPromotionPct"))
if got!=(731,1.126,730,858,731,8.286,13.0,964,802,8.0): bad.append(("D25 in-process rows",got))
if not d["toolsNotInstalled"]:
    got=tuple((g(k,"T","linesAttributed"),g(k,"T","retainedVertices"),g(k,"T","endpointPromotionPct")) for k in ("QGIS DP","QGIS VW","mapshaper DP","mapshaper VW"))
    if got!=((237,964,6.5),(237,880,7.9),(146,519,12.3),(141,515,14.2)): bad.append(("D25 external rows",got))
for b in bad: print("  SECOND SET (TOOLS) MISMATCH:",b,file=sys.stderr)
sys.exit(1 if bad else 0)
PYCHK
  SECOND_TOOLS_STATUS="PASS"
  echo "  raster: the conforming rule writes no value over an unsupported cell and leaves 2.4-8.2 % of coarse cells empty where such cells occur"
  echo "  simplifiers: at one vertex budget endpoint records promote 8.0-13.0 % of segments; EC-wrap records none"
else
  echo "  conforming raster rule and simplifier table: skipped (need gdalwarp and numpy, simplification and Shapely in EMTRF_TOOLCHAIN_PY)"
fi

echo "== 23/23 source manifest check =="
shasum -a 256 -c SHA256SUMS >/dev/null || fail "root SHA256SUMS"
echo "  root SHA256SUMS: all pass"

cat <<EOF

CONFORMANCE CHECKS: PASS
JS STUDY: PASS
SEMANTIC ORACLE: PASS
DP/EC-DP DIFFERENTIAL: PASS
TABLE 2 (real-data audit): PASS
ABLATION: PASS
ALTERNATIVE METHODS: PASS
SUPPORT PROFILES: PASS
WORKED EXAMPLE: PASS
SUPPORT-PROFILE RECORD: PASS
POSITIONAL UNCERTAINTY: PASS
EC-WRAP (VISVALINGAM-WHYATT): ${ECWRAP_STATUS}
EC-WRAP (QGIS, MAPSHAPER): ${ECTOOLS_STATUS}
EXTERNAL AUDIT (THIRD-PARTY CONTOURS): ${EXTERNAL_STATUS}
DISSOLVE (FOUR GIS TOOLS): ${DISSOLVE_STATUS}
RASTER RESAMPLING (GDAL): ${RESAMPLE_STATUS}
EC-WRAP COMMAND-LINE TOOL: PASS
HELD-OUT GROUND CHECK: PASS
FEWEST-VERTEX BOUNDS: PASS
POSITIONAL SENSITIVITY: PASS
SCALE TEST (PUBLIC-AGENCY TILES): ${SCALE_STATUS}
3DEP PROBABILITY SAMPLE: ${PREVALENCE_STATUS}
BOOTSTRAP: PASS
SYNTHETIC BENCHMARK: PASS
REAL-CONTOUR BENCHMARK: PASS
FIGURES: PASS
SHA256: PASS
RULE ABLATION, FIXTURE SWEEP, AGREEMENT, REAL CHAIN, FOOTPRINT, INTERVALS, LEARNED SELECTOR, LEARNED GENERATOR, CELLS UNDER THE LINE, ZERO-LENGTH SEGMENTS (D16, D19-D22, D26-D31): PASS
PARAMETER SENSITIVITY AND SCREENING RULES (D17, D18, D24): ${SECOND_SAMPLE_STATUS}
CONFORMING RASTER RULE AND SIMPLIFIER TABLE (D23, D25): ${SECOND_TOOLS_STATUS}
GDAL THIRD-PARTY AUDIT: ${GDAL_STATUS}
THIRD-PARTY TOOLCHAIN AUDIT: ${TOOLCHAIN_STATUS}
ALL CORE EMTRF REPRODUCIBILITY CHECKS PASSED
EOF
