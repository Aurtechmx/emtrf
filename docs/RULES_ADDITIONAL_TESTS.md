# Rules for three additional tests

Written on 9 November 2026, 19:20 CST, before any of the three tests was run and before any of
their outputs existed. Every outcome is reported, whichever way it falls. A tool that is not
installed is listed as not run. No rule below is changed after a result is seen; if a rule turns
out to be unworkable, the change is recorded here as a dated amendment with the reason.

## D1. Default attribute handling when line segments are dissolved (`ablation/dissolve_tools.py`)

Question: when per-segment evidence is stored as attributes and a standard GIS tool joins the
segments of a line into one feature, which record does the tool write, and does it report more
support or less provenance than the segments it joined? No attribution code of this study is in
the loop: the tool writes the record.

Input: the production contour runs of the four crops (`results/feature_runs.json`). Each source
edge is written as one two-vertex line feature with the fields `line_id` (index of its run),
`seq` (position along the run), `prov` (`M`, `I` or `X`), `m_sup` and `i_sup` (support on the
0-100 scale, null where the channel does not apply). Features are written in source order.

Tools and calls, each with its default attribute behaviour:

| Label | Call |
|---|---|
| QGIS dissolve | `native:dissolve`, `FIELD=line_id`, all other arguments default |
| GeoPandas dissolve | `GeoDataFrame.dissolve(by="line_id")` (default `aggfunc`) |
| mapshaper dissolve | `-dissolve line_id copy-fields=prov,m_sup,i_sup` |
| GDAL/OGR SQL | `ogr2ogr -dialect SQLite -sql "SELECT ST_Union(geometry), line_id, prov, m_sup, i_sup FROM <layer> GROUP BY line_id"` |

Secondary (a common user choice, reported separately): the mean of the support fields, with
GeoPandas (`aggfunc="mean"` on `m_sup`, `i_sup`) and OGR SQL (`AVG`).

Scoring, per dissolved line with at least two source edges:
- reference record: per channel, the minimum over the line's edges that carry the channel;
  provenance, the union over its edges (`X` counts as `M` and `I`);
- support promotion: the tool's value exceeds the reference minimum by more than 1e-9 in either
  channel (a null tool value is not a promotion);
- provenance loss: a provenance type of the union is absent from the tool's `prov` value
  (scored only for the default calls, which carry `prov`).
Lines with one edge are counted and reported, not scored. If a tool drops the fields, that is
reported as "record dropped" and the tool is not scored. Sensitivity: the same calls with the
features written in reverse order.

Reported per site and tool: lines scored, promotions (count, %), provenance losses (count, %).

Note added on 9 November 2026 after the run; the rules above are unchanged. "Default attribute
behaviour" is accurate for QGIS and GeoPandas only. mapshaper drops other fields when it dissolves
unless `copy-fields` names them, and SQLite does not guarantee which row supplies a bare column of a
grouped query. The four calls were run exactly as written in the table; the reports describe them as
four dissolve workflows.

## D2. Held-out ground check on the scale-test crops (`scale/heldout_scale.cjs`)

Question: the held-out check on the four crops (Supplementary Methods S15) could not answer
whether the segments an endpoint record hides have larger terrain error, for lack of promoted
spans. The same question is put to the scale-test crops.

Crops: every crop with status `scored` in `results/scale_test_r1.json`. Definitions of split,
build, cell error, edge error, hidden edges, end edges and the three questions are those in the
header of `ablation/heldout_check.cjs`, unchanged. Grid: the crop's 100 x 100 cells of 1 m.
Seeds 1 to 5.

Primary statistic (question 2). For each promoted DP span with held-out data on at least one
hidden edge and at least one end edge, d = mean hidden-edge error - mean end-edge error. Spans
are pooled over crops within a seed. S = share of spans with d > 0. Uncertainty: 2,000 bootstrap
replicates resampling whole crops (xorshift32, seed 20261109), 2.5 and 97.5 percentiles. Reported:
the median over seeds of S and of each interval bound, the number of spans, the median of d and
the median ratio hidden/end.

Reading, fixed now: if the interval lies wholly above 50 %, hidden segments have larger held-out
error than the end segments the record reads; if it contains 50 %, the data do not show a
difference; if it lies wholly below 50 %, hidden segments have smaller error.

Also reported: question 1 per crop (number of crops in which RMSE rises from measured cells at or
above 66 to 33-66 to below 33, among crops with at least 30 cells in each class; median and
interquartile range of Spearman's rho); question 3 pooled the same way as question 2 (share of
endpoint-solid spans that EC-DP downgrades whose largest edge error exceeds the pooled median of
those it keeps, with the same bootstrap). Sensitivity: the same without the two parent tiles of
the paper's crops.

## D3. Raster resampling (`ablation/resample_gdal.py`)

Question: does the contract's failure also occur for a second representation operator, the
resampling of a terrain raster to coarser cells?

Input: the production DTM grid of each of the four crops. Three aligned GeoTIFFs are written:
`m_sup` (measured support 0-100, no-data outside measured cells), `i_sup` (interpolation support
0-100, no-data outside interpolated cells), `prov` (1 = measured, 2 = interpolated, no-data 0 =
unsupported).

Operator: GDAL `gdalwarp` to cells 2 and 4 times the source cell, aligned on the grid origin,
with resampling `near`, `average` and `mode` (`mode` for `prov` only; `average` for the support
bands only), and `min` as the contract's reference rule for the support bands.

Scoring, per coarse cell, with its block of source cells as the complete required source set:
- support promotion: the resampled value of a support band exceeds the minimum of that band over
  the block's cells that carry it, by more than 1e-6;
- provenance loss: the resampled `prov` code omits a provenance type present in the block;
- value over unsupported cells: the resampled raster carries a value in a coarse cell whose block
  contains at least one unsupported cell.
Coarse cells whose block has no supported cell are not scored. Reported per site, factor and
resampling: coarse cells scored and the count and share of each failure; and, as a check, that
`min` shows no support promotion.

## D4. Probability sample of USGS 3DEP work units (`prevalence/`)

Added on 9 November 2026, 19:32 CST, after D1-D3 had been run; the text of D1-D3 above is
unchanged. Written before any sample crop was fetched. One crop of one work unit chosen by hand
(MN_SwiftCo_2010) had been fetched earlier to test access; no evidence was computed from it, and
it has no special status in the draw.

Question: in what share of the work units of a national LiDAR programme does endpoint attribution
promote support, and at what rate?

Frame: the 2,283 work units of the public 3DEP point-cloud index,
`boundaries/resources.geojson` of github.com/hobuinc/usgs-lidar at commit `ba8a11d1`, as
downloaded (8,775,238 bytes, SHA-256 `8d11cf33fe0418b69cef4a14e795f53e3a931f998313a5c91b58fdd4a350ee08`).
Data: U.S. Government public domain.

Draw: the units are sorted by name and shuffled once (Fisher-Yates, mulberry32 seeded 20261109).
Units are taken in that order until 60 valid crops are obtained or 200 units have been tried.

Crop: for unit number i of the sorted list, points are drawn uniformly in longitude and latitude
inside the bounding box of its boundary (mulberry32 seeded 20261109 + 1 + i) until one falls
inside the boundary. The crop is the 100 m x 100 m square centred on that point in the UTM zone of
its longitude (WGS 84), origin floored to whole metres. Ground returns (class 2) are read from the
unit's public EPT resource, reprojected to that UTM zone and cut to the square. Up to three points
are tried per unit.

Valid crop: at least 1,000 ground returns, and a determined vertical unit. Vertical unit: the
EPT resources do not state it, so the median elevation of the crop is compared with the elevation
of the USGS Elevation Point Query Service at the crop centre (metres). If the crop median is
nearer to that value as metres than as feet, by at least 5 m, elevations are taken as metres; if
nearer as feet (x 0.3048) by at least 5 m, they are converted to metres; otherwise the unit is
undetermined and the crop is not valid. A unit with no valid crop after three points, or whose
data cannot be read, is recorded with the reason and the next unit in the order is taken.

Scoring: as the scale test (`scale/README.md`): 1 m cells, contours at 1 m, strict feature runs,
one-cell Douglas-Peucker, support promotion of endpoint records and of EC-DP records.

Reported:
- P1: the share of valid crops with at least one promoted span, with a Wilson 95 % interval. A
  crop with no contour span counts as having none.
- P2: among valid crops with at least 20 spans, the per-crop promotion rate: median, quartiles,
  and the mean with a 95 % interval from 2,000 bootstrap replicates over crops (xorshift32, seed
  20261109); the pooled rate as a description.
- EC-DP promotions (expected 0), the number of units tried, and every unit not used with its reason.

Limits fixed now: the sample speaks for work units with classified ground returns and a
determinable vertical unit; one 100 m crop per unit; evidence and scoring are this study's.

## D5. Attribute query on the probability sample (`prevalence/query_sample.cjs`)

Added on 10 November 2026, before any query result on the sample existed. D1-D4 above are
unchanged. Extends the four-site query (Supplementary Methods S10, Table S9) to the 60 valid
crops of D4: one crop per sampled work unit, under this study's evidence model, processing
settings and eligibility rules. It does not represent national contour length.

Query, as in S10: keep a span when its exported measured support is at or above t and its
exported provenance is measured only. t = 66 is primary; t = 33 is reported as a check. The
reference test applies the same query to each source edge's own record. Spans and records are
those of the scale test (`scale/README.md`): strict feature runs, one-cell Douglas-Peucker;
endpoint attribution reads the two end edges, EC-DP all replaced edges.

Per crop, per method, per threshold, using source-edge length:
- correctly accepted (edge passes, span accepted), falsely accepted (edge fails, span accepted),
  wrongly rejected (edge passes, span rejected), correctly rejected (edge fails, span rejected);
- false acceptance and wrong rejection in metres per kilometre of scored contour;
- retention: correctly accepted length / qualifying source length. Undefined when no source
  length qualifies; such crops are counted and reported, not set to 0 or 100.

Coverage and accounting assertions (the run fails if any is violated): every source edge of
every run lies in exactly one DP span (no gap, no overlap, spans in order from the first to the
last vertex); for each method the four lengths sum to the scored length within 1e-6 m; scored
and qualifying lengths are identical for the two methods.

Reported: the median crop value and quartiles of each measure, over the crops where it is
defined; the pooled value from summed lengths; and, for the pooled values and the paired
differences EC-DP minus endpoint, 2,000 bootstrap replicates resampling whole crops
(xorshift32, seed 20261109), recomputing each ratio from the summed lengths, 2.5 and 97.5
percentiles. Crops with no false acceptance are kept.

## D6. Threshold-aligned splitting (`ablation/baselines.cjs`, SPLIT-T; `prevalence/query_split.cjs`)

Added on 10 November 2026, before any SPLIT-T code was run or any SPLIT-T result existed. D1-D5
above are unchanged.

Method SPLIT-T. A vertex is forced wherever two consecutive source edges differ in class. The
class of an edge is its provenance (M, I, X or U) together with, for each support channel, the
band of its value: below 33, 33 to below 66, 66 or above, or no value. Each piece between forced
vertices is simplified with the production Douglas-Peucker rule at one source cell, and each span
carries the record of its first and last source edges (endpoint attribution, as for DP).

Stated beforehand:
1. For the query of D5 at t = 66 and t = 33, SPLIT-T has no false acceptance and no wrong
   rejection, because every edge of a span shares the band and provenance of its end edges. The
   run fails if either is non-zero; this is a check of the implementation, not a finding.
2. Its cost is retained vertices beyond those of DP.
3. Inside a band its records can still exceed the span minimum (support promotion), which a query
   at a threshold other than 33 or 66 can expose. The query is therefore also run at t = 50, a
   threshold not stored in the bands, for DP endpoint records, SPLIT-T and EC-DP.

Reported, on the four crops (as Supplementary Methods S7): retained vertices, their multiple of
DP's, support promotion and provenance loss as shares of spans. On the 60 valid crops of D4, with
the settings of D5: the multiple of DP's retained vertices, per crop (median and quartiles, crops
with at least 20 DP spans) and pooled; the share of spans with support promotion; and, at t = 66,
33 and 50, false acceptance and wrong rejection per kilometre and retention, with the coverage and
accounting assertions of D5 applied to every method. Pooled values carry 2,000 bootstrap
replicates resampling whole crops (xorshift32, seed 20261109). Every outcome is reported.

## D7. Threshold-aligned splitting with complete-source records (`prevalence/query_split.cjs`)

Added on 11 November 2026, before any D7 code was written or run. D1-D6 are unchanged.

Method SPLIT-T+EC: the geometry of SPLIT-T (D6), with each span carrying the complete-source
record of EC-DP (minimum support per channel and provenance union over every replaced edge).

Stated beforehand: no false acceptance at any threshold, because the record is the span minimum;
no false acceptance and no wrong rejection at t = 66 and 33, because every edge of a span lies in
one band. The run fails if either is violated; these check the implementation. Its vertices equal
SPLIT-T's. Reported with the D6 measures, on the same 60 crops and thresholds 66, 33 and 50; the
informative outcome is retention at t = 50 against EC-DP and SPLIT-T.

## D8. Sensitivity of the sample promotion rate to cell size and tolerance (`prevalence/sensitivity_sample.cjs`)

Added on 11 November 2026, before any D8 code was written or run. D1-D7 are unchanged.

On the 60 valid crops of D4, the D4 measures (crops with at least one promoted span; per-crop
promotion rate of DP endpoint records over crops with at least 20 spans: median and quartiles;
EC-DP promotions) are computed under three settings:
- C0, as D4: 1 m cells, contour interval 1 m, Douglas-Peucker tolerance of one cell.
- C1: the cell is the smallest whole metre at or above the crop's nominal point spacing,
  sqrt(10,000 m^2 / ground returns), and at least 1 m; the grid covers the same 100 m square
  (floor(100 / cell) cells per side); contour interval and tolerance equal one cell.
- C2: 1 m cells and contour interval, tolerance of two cells.
Reported: each measure under each setting, the number of crops whose cell changes under C1, and
every crop's rate under each setting. No direction is predicted.

The half-saturation constant h of Eq. 5 is not varied: promotion compares support values by order
only, and Eq. 5 is strictly increasing in return count for every h > 0, so promotion counts do not
depend on h (Methods S9). h does affect the threshold query, which D8 does not cover.

Note to D8, 11 November 2026, before any D8 run: support is stored as whole points (0-100), so two
return counts can round to the same value under one h and not another. The invariance to h above
therefore holds up to that rounding; D8 does not test it.

Correction to D8, 11 November 2026, after the D8 run: the invariance argument above is incomplete.
Lines are split into feature runs where the display grade changes, and the grade depends on h
through the thresholds 33 and 66, so the spans compared, and hence promotion counts, can change
with h. D8 results are unchanged; they hold for the published h only.

## D9. Threshold split with complete-source records on the four crops (`ablation/baselines.cjs`)

Added on 11 November 2026, before any D9 code was written or run. D1-D8 are unchanged.

On the four frozen crops and the inputs of the alternative-method comparison, one method is
added: SPLIT-T-EC, the SPLIT-T geometry of D6 with complete-source records (minimum support and
provenance union over every replaced edge), as D7 on the sample. Reported with the measures of
the other methods (extra vertices against DP, lines whose geometry differs from DP, support
promotion, provenance loss). The run fails unless SPLIT-T-EC keeps the same vertices as SPLIT-T
and has no support promotion and no provenance loss at any site.

## D10. Support against independent RTK checkpoints at Marsh Island (`external-check/marsh_checkpoints.cjs`)

Added on 11 November 2026, before any D10 code was written or run. D1-D9 are unchanged.

Disclosure: the absolute errors of these checkpoints against a DTM of this crop were computed
earlier in separate OpenLiDARViewer validation work (summary accuracy only). Their relation to
support has not been computed before these rules were committed.

Data: the 104 RTK check shots (Emlid RS3) of the USGS Marsh Island UAS release (Over et al., 2024;
NAD83(2011) UTM 19N, NAVD88), in the crop's local frame (origin 340303, 4612812), independent of the
aerial control. The DTM is the one every Marsh Island result uses (frozen snapshot, 0.5 m cells,
point-in-cell mean, buildDtmGrid).

Matching: each checkpoint takes the cell that contains it (no interpolation). Its support is the
cell's support on the 0-100 scale in the cell's channel (measured cells: measured support;
interpolated cells: interpolation support). A checkpoint in an unsupported cell or outside the grid
is not scored and is counted. Error = |DTM height of the cell - checkpoint height|.

Primary measure: Spearman rank correlation between support and error over all scored checkpoints,
with a 95% interval from 2,000 bootstrap replicates over checkpoints (xorshift32, seed 20261111).
Secondary: median error and count per support band (below 33, 33 to below 66, 66 or above) and per
channel; the primary measure without errors above 1 m (the physical bare-earth threshold of the
earlier validation, fixed independently of these results), reported alongside, not instead.
Every checkpoint's support, channel and error are written out. No result is excluded.
No direction is required for the run to pass; a negative correlation would mean higher support,
smaller error. The outcome is reported whatever it is.

## D11. Composition checked on random operator chains (`oracles/composition_property.py`)

Added on 11 November 2026, before any D11 code was written or run. A property test, not an
empirical study. In the independent Python model: 10,000 random cases (fixed seed), each a list of
source records (per channel: a support value, unavailable, or not applicable; provenance; at least
one supported source) split at random into consecutive groups. Applying the meet to each group and
then to the group results must equal applying it once to all sources: same value or unavailable
state per channel, same provenance and lineage. The run fails on any mismatch.

## D12. Support against independent checkpoints in forest terrain, Coconino (`external-check/coconino_checkpoints.cjs`)

Added on 11 November 2026, after D10 was run and before any D12 code was written or run. D12 was
designed because D10 had too little range in support to test the relation (96 of 104 checkpoints in
cells of support 94 or above). D1-D11 are unchanged.

Disclosure: the errors of these checkpoints against a 1 m DTM were computed earlier in separate
OpenLiDARViewer validation work, and it is known from that work that one vegetated checkpoint has an
error of about 0.7 m in a cell holding a single return, and that two vegetated checkpoints have no
ground return in their cell. The relation between support and error has not been computed.

Data: USGS AZ Coconino B1 2019 (3DEP project 19049, public domain): the 60 accuracy checkpoints
(38 non-vegetated NVA, 22 vegetated VVA; independent of the LiDAR control points) that fall inside
the 57 tiles of the earlier work, and the class-2 ground returns within 3 m of each (16,614 returns),
both in a local Conus Albers frame, NAVD88 (Geoid12B) for LiDAR and checkpoints alike.

Processing: for each checkpoint, the 5 x 5 block of whole 1 m cells centred on the cell that contains
it (aligned to whole metres of the local frame; the block lies inside the 6 m patch), built with the
frozen snapshot (point-in-cell mean, buildDtmGrid) as for the 1 m sites. The target return count of
the support function is one value for the whole site: the median return count over the measured
cells of all 60 blocks, fixed from counts alone. Support, channel and error as in D10. A checkpoint
whose cell is unsupported is counted, not scored.

Primary measure: Spearman rank correlation between support and error over the scored checkpoints,
95% interval from 2,000 bootstrap replicates over checkpoints (xorshift32, seed 20261111).
Secondary: the same within measured cells only; median error and count per support band and per
channel; median support and median error for NVA and for VVA checkpoints. Every checkpoint's
values are written out; nothing is excluded. No direction is required for the run to pass, and the
outcome is reported whatever it is. Limits fixed here: 6 m patches (support of interpolated cells
uses only returns within the block), one project, errors known beforehand.

## D13. Composition checked on the JavaScript implementation (`js-study/composition_property.cjs`)

Added on 11 November 2026, before any D13 code was written or run. A property test, as D11, but on
the JavaScript `typedMeet` that EC-DP and EC-wrap use, not on the Python model. 10,000 random cases
(fixed seed): 2-9 source records, each channel a value, applicable but missing, or not applicable,
with or without a declared scope, with provenance and lineage; the records are split at random into
consecutive groups. The meet of the group results must equal the meet of all sources: the same
support per channel, the same unavailable channels, scopes, provenance and lineage. The run fails
on any mismatch. A control with a deliberately broken composition must fail.

## D14. Evidence layers published by a DEM producer: Copernicus DEM GLO-90 (`external-check/copdem_masks.cjs`)

Added on 11 November 2026, before any Copernicus DEM tile was downloaded. Only the product handbook,
the licence and the bucket listing had been read. D1-D13 are unchanged.

Purpose: in every earlier test the support values come from this study's own functions. Here both
provenance and support come from the producer. Copernicus DEM (ESA/Airbus) ships, per pixel, an
editing mask (EDM) and a height error mask (HEM, the standard deviation of the height error).

Data: the GLO-90 tiles (public AWS bucket `copernicus-dem-90m`) that contain the five field sites of
this paper (White Sands, StREAM, Estonia Tava, Marsh Island, Coconino), fixed by the sites'
coordinates alone. From each tile, the window of 300 x 300 pixels centred on the site's pixel,
shifted where needed to stay inside the tile. No other tile or window is tried.

Evidence, by the producer's masks only: a pixel is measured when EDM = 1 (not edited) and HEM is a
valid value; void when EDM = 0; otherwise edited (infilled, interpolated, smoothed, flattened or
water), which carries no height error estimate. Support in the measured channel is compared by
order only: a smaller HEM is stronger.

Processing: the window is treated as a grid in pixel units. Contours at a 10 m interval with the
frozen snapshot extractor; whole stitched lines (no splitting at grades); Douglas-Peucker at a
one-pixel tolerance. Each segment takes the evidence of its 2 x 2 pixel block, as in the paper.

Measures per site and pooled: spans; spans where the endpoint record reports a smaller height error
than the largest among the measured pixels of the segments it replaces (support promotion); spans
where the endpoint record omits a provenance type present in the replaced segments (for instance a
span that crosses edited pixels and is recorded as measured only); the same two counts for
complete-source records, which must be zero for the run to pass. A site with fewer than 20 spans is
reported and not rated. No direction or size is required of the endpoint counts; they are reported
whatever they are.

## D15. Amendment to D10 and D12: the measured-channel correlation is the principal measure

Added on 11 November 2026, after D10 and D12 were run, and before the Marsh Island measured-only
correlation was computed. D1-D14 are unchanged and their results stay reported.

Reason: D10 and D12 named the Spearman correlation over all scored checkpoints as primary. Support in
measured cells and in interpolated cells are different channels, and the contract (Section 2.2) never
ranks one against the other; a pooled rank correlation does. The principal measure reported in the
paper is therefore the Spearman correlation over checkpoints in measured cells only, with the same
95% interval (2,000 bootstrap replicates over checkpoints, xorshift32, seed 20261111). Checkpoints in
interpolated cells are reported separately and descriptively (count, support, error).

Status of each value: Coconino measured-only was already specified as secondary in D12 (computed
before this amendment: -0.353, 95% interval -0.568 to -0.102). Marsh Island measured-only was not
specified in D10; it is computed by the same procedure after this amendment, and its status as a
post hoc choice of principal measure is stated in the paper. The pooled correlations of D10 (-0.024)
and D12 (-0.343) remain reported as originally specified. No direction is required of the result.

## D16-D27. Second set of additional tests

Added on 20 December 2026, before any code for D16-D27 was written or run; the commit that adds
this text carries the time. D1-D15 are unchanged. The published results of D1-D15 and their code
had been read; nothing below had been computed. Every result named under "Reported" is reported
whatever it is. Unless a check is named, no direction or size is required of any result. Where a
rule below proves unworkable, the change is recorded as a dated amendment and the original text
stays.

Note of 21 December 2026 on earlier calculations. "Nothing below had been computed" holds for this
repository, not for all of the author's files. Exploratory calculations with separate scripts, kept
outside this repository, were run on the same data on 20 December 2026 between 21:42 and 22:25
(UTC-7); this text was pushed at 22:26. They had produced values that answer, in full or in part,
the questions of D16 (constructed examples), D17 (other settings, mostly on the four crops), D18,
D19, D20 (four crops), D21 (a different smoothing pass), D22 (a different definition of the cells
under a chord), D23, D24, D25 (two simplifiers at another vertex budget) and D26, and the counts of
zero-length segments in D30. D27, D28 and D29 had no such counterpart. The text of D16-D27 was
drafted without those calculations, but the author had access to them, so these tests are not
claimed to be blind to earlier results. The rules fix what was computed and reported here, and
every result they name is reported.

Shared definitions. "Four crops": the strict feature runs of White Sands, Estonia Tava, StREAM and
Marsh Island (contours at a one-cell interval, joined, split at display-grade changes; 237 lines,
3,215 edges), the input of the alternative-method comparison. "Sample": the 60 valid crops of D4,
processed the same way. "DP": Douglas-Peucker with the production distance rule at a one-cell
tolerance. "Query at t": measured support >= t and provenance measured only, applied to an output
record and, as reference, to each source edge on its own (D5). Bootstrap intervals: 2,000
replicates resampling whole crops, xorshift32 seeded 20261220, 2.5th and 97.5th percentiles.

## D16. One rule switched off at a time (`ablation/rule_ablation.cjs`)

Question: what does each of the six rules prevent on field lines while the other five stay in
force?

Input: the four crops and, as a second set, the sample. Each source edge carries its provenance
(M, I or X), measured support where the provenance includes M, interpolation support where it
includes I (scaled to 0-1 for the reference meet), and a lineage entry of its own.

Injected conditions. Field lines hold no unsupported edge, no missing value and no scope
declaration: the extractor emits no segment in a block with an unsupported cell, and the support
functions always return a value. These three conditions are therefore injected at fixed rates, and
the results for rules (ii), (iv) and (v) depend on those rates, not on field frequency:
- unsupported: each edge that is neither first nor last of its line, with probability 0.02;
- missing value: each remaining edge loses the value of one channel that applies to it (chosen at
  random when both apply), with probability 0.05;
- scope: each line with at least four edges is, with probability 0.5, cut at an interior vertex
  chosen uniformly; with equal probability the edges before the cut declare scope {a, b} and those
  after {b} (nested), or {a} and {b} (disjoint), on every channel that applies. Other lines declare
  no scope.
Generator mulberry32, seeds 20261220 + s for s = 1..5; lines and edges are visited in the order
the pipeline produces them. Counts are summed over the five seeds.

Operators. FULL applies all six rules: a line is split at unsupported edges, each supported piece
is simplified by DP, and each output segment takes the reference meet (`typedMeet`,
`js-study/reference`) of every source edge it replaces. Six variants each replace one rule by a
shortcut and keep the other five:
- no (i): provenance is the union over the first and last replaced edge only;
- no (ii): the line is not split; DP runs over the whole line, and a segment that replaces
  unsupported edges is emitted with the meet of its supported sources (with no record when it has
  none);
- no (iii): support in each channel is the minimum over the first and last replaced edge that carry
  it; a channel neither carries is left out;
- no (iv): a source with a missing value in a channel that applies to it is skipped, and the
  minimum is taken over the rest;
- no (v): scopes are not intersected; the output carries the scope of its first replaced edge, and
  no channel is withheld for an empty scope;
- no (vi): lineage lists the first and last replaced edge only.

Reported per variant, as counts and shares of output segments: output segments and retained
vertices; support promotion (a reported value exceeds the minimum over the replaced edges that
carry the channel); provenance loss (a type present among the replaced edges is missing); segments
replacing an unsupported edge; a value reported although a replaced edge to which the channel
applies has none; scope widened (the reported scope holds a term that a replaced edge declaring a
scope for that channel lacks, or a value is reported although those scopes share no term); lineage
incomplete (a supported replaced edge is not listed), and the share of such edges not listed; and the query "measured support >= 66,
provenance measured only, valid for scope a": false acceptance per kilometre of source line and
retention. An unsupported edge, an edge whose measured value is missing, and an edge whose
declared scope lacks a fail the reference; an undeclared scope is unrestricted.

FULL, no (i), no (iii) and no (vi) are also scored on the lines as recorded, without injection.

Checks: FULL must show zero in every violation column and no false acceptance, with and without
injection; the run fails otherwise. A variant that shows no violation of its own kind is reported
as not exercised; the run does not fail on it.

## D17. Sensitivity of the sample results to parameters (`prevalence/parameter_sensitivity.cjs`)

Question: how far do the sample results of D4 and D5 depend on each parameter of the reference
support functions and on the cut-offs, cell size, contour interval and tolerance?

Input: the sample. Baseline as D4 and D5: 1 m cells and contour interval; target count n_t = the
crop's median count of ground returns over measured cells; h = 3; rho* = 1.0; beta = 0.8; no
directional guard (gamma = 1 in every cell); cut-offs 33 and 66; one-cell tolerance.

One setting changes at a time and the whole chain is rerun (support field, display grades, feature
runs, DP, records, query):
- n_t: half and twice the crop median;
- h: 0, 1 and 6;
- rho*: 0.5 and 2.0;
- beta: 0.4 and 1.0, with interpolation support recomputed as
  round(100 / (1 + d) * (1 - beta * min(1, rho / rho*))) from the grid's distance to data d and its
  Horn slope rho; the run first checks that beta = 0.8 reproduces the module's value in every
  interpolated cell;
- directional guard on with the module defaults (radius 8 cells; gamma = 0.5 where data lie on one
  side only);
- cut-offs 25 and 75, and 40 and 60: display grades move with them, and the query is asked at the
  upper cut-off;
- contour interval 0.5 m;
- cell matched to point spacing (C1 of D8) and two-cell tolerance (C2 of D8), recomputed here.

Reported per setting: crops scored; crops with a promoted span; crops with at least 20 spans, the
median and quartiles of their promotion rate, and a bootstrap interval for the median (each
replicate takes the median over its resampled crops with at least 20 spans); pooled promotion and
provenance-loss rates; for the query at the upper cut-off, false acceptance per kilometre with
endpoint records, retention with endpoint and with EC-DP records, and crops with qualifying
length; EC-DP promotions and EC-DP false acceptance.

Checks: the baseline must reproduce D4, D5 and D8 (59 of 60 crops; 56 crops with at least 20
spans; median 20.6 %, quartiles 13.5 and 33.1 %; 20.9 m per km; retention 65.1 % and 44.6 %); the
C1 and C2 rows must reproduce D8; EC-DP must show no promotion and no false acceptance in any
setting. The run fails otherwise.

## D18. The sample under one fixed evidence standard (same driver as D17)

Question: n_t is each crop's own median count, so measured support is relative to the crop. What
do the sample results become when every crop is held to the same target count?

Settings: n_t fixed for every crop at 1, 2, 4 and 8 ground returns per 1 m cell, and at the median
over the 60 crops of the crop medians (one value, fixed by this rule). Everything else as the D17
baseline. Reported: as D17, and per setting the number of crops whose median count is below the
fixed n_t. No setting is described as an agency quality level.

## D19. Adversarial fixtures swept over run length, position and tolerance (`js-study/fixture_sweep.cjs`)

Question: the fixtures of Methods S1 place one to four weak vertices at random. How does endpoint
attribution behave as the length and position of the weak run change?

Fixtures: the base line of S1 (64 vertices over 10 units, measured support 0.78-0.98 at every
vertex), generated as in S1 from seed 0xC0FFEE + s without the random weak vertices, s = 1..500.
One weak run is then written: r consecutive vertices, r in {1, 2, 4, 8, 16, 32}, centred at
fraction p in {0.1, 0.3, 0.5, 0.7, 0.9} of the vertex range and shifted where needed to stay
strictly between the two ends; weak support uniform in 0.08-0.50 from a second mulberry32
generator (seed 0xFEED00 + 1000 * cell + s, cells numbered in the order r, p). Tolerances 0.02,
0.05, 0.10, 0.20 and 0.40, as S1. Ordinary DP and the reference EC-DP run on every line.

Reported per (r, p, tolerance): output segments; segments with support promotion under endpoint
attribution; weak vertices hidden (lying strictly inside a segment whose endpoint minimum exceeds
that vertex's support) as a share of weak vertices; lines in which every weak vertex is hidden; the
largest promotion; EC-DP promotions and EC-DP geometry differences from DP.

Gap sweep: the 48-vertex lines of the gap test of S1 (seed 0xBAD5EED + s, s = 1..500) with g
consecutive unsupported vertices, g in {1, 2, 4, 8}, centred at the same five positions;
tolerances 0.05, 0.10 and 0.25. Reported per (g, p, tolerance): lines in which a DP segment has an
unsupported vertex strictly inside it; the same for EC-DP.

Checks: EC-DP promotions, EC-DP geometry differences and EC-DP segments over an unsupported vertex
must all be zero; the run fails otherwise. As a check of the generator, the S1 fixtures with their
random weak vertices are regenerated and must give the published counts at tolerance 0.10 (7,678
promoted of 9,469 segments).

## D20. Agreement of EC-DP and EC-wrap on identical geometry (`ablation/ecdp_ecwrap_agreement.py`)

Question: EC-DP (JavaScript, source intervals known) and EC-wrap (Python, intervals recovered from
coordinates) should write the same record for the same simplified line. Do they?

Input: the four crops and the sample, as recorded and again with missing values injected as in D16
(probability 0.05, seed 20261221). JavaScript side (`ablation/export_ecdp_records.cjs`): DP; for
each output segment the source interval, the provenance union, and per channel its state (value,
unavailable or not applicable), its minimum from the reference `typedMeet`, the shares of the
applicable length at or above 66 and 33, and the share of the segment's length to which the channel
applies. Python side: `ecwrap.wrap` receives the source vertices, the source edge records and the
simplified coordinates only, recovers the intervals by matching and computes the same fields.

Reported: lines; lines EC-wrap declines (ambiguous match or not a vertex subsequence), which are
listed and not compared; output segments compared; differences per field. Minima and intervals
must be identical and shares must agree within 1e-12. The run fails on any difference.

## D21. A real smoothing and simplification chain (`ablation/chain_real.cjs`)

Question: Theorem 1 was checked on random records. Does it hold on field lines through two real
operators, and does a shortcut at either step show at the end?

Input: the four crops and the sample.
Step 1, smoothing: one pass of Chaikin corner cutting (ratio 1/4), end vertices kept. A new edge
that lies on one source edge has that edge as its source; a new edge that cuts a corner has the two
source edges meeting there.
Step 2, simplification: DP on the smoothed line.
Record rules, in all four combinations: smoothing takes the meet of its sources (conforming) or the
record of its first source only (shortcut); simplification takes the meet of every smoothed edge
it replaces (conforming) or of the first and last only (shortcut).
Truth for an output segment: the reference meet of every original edge among the sources of the
smoothed edges it replaces.

Reported per combination: vertices of the source, smoothed and simplified lines; the largest
distance from a source vertex to the output line, in cells; output segments; support promotion,
provenance loss and incomplete lineage against the truth; the query at 66 and 33 (false acceptance
per kilometre and retention, lengths taken on the smoothed edges, each judged by the meet of its
own sources).

Composition check: with both steps conforming, every output record must equal the truth in each
channel (value or unavailable), in provenance and in lineage; the run fails on any difference and
reports the number of records compared. The conforming chain is run again with missing values
injected as in D16 (seed 20261221) so that the unavailable state passes through both steps; the
same equality is required.

Per-step audit: each step's output records are compared with the meet of the records that step
received. A record with more support in a channel, a missing provenance type or a missing lineage
entry fails. Reported per combination: records failing at step 1 and at step 2.

## D22. Footprint of a simplified segment (`ablation/footprint.cjs`)

Question: the source set of an output segment is the set of edges it replaces. The chord can
cross ground those edges went around. How often, and with what effect on the record?

Definitions. A block is the square between four neighbouring cell centres, the unit within which
the extractor draws a segment; its record is the meet of its four cells, and it is unsupported
when any of them has no supported elevation. The source blocks of an output segment are the blocks
of the edges it replaces. Its footprint is the set of blocks whose interior the chord crosses
(exact segment-rectangle clipping; touching an edge or corner does not count). The footprint
condition holds when the footprint lies within the source blocks. The footprint-closed record is
the meet of the complete-source record and the records of the supported blocks in the footprint
that are not source blocks.

Input: the four crops, the sample, and the conforming output of D21 (source blocks: those of the
original edges behind each segment).

Reported per site and pooled over the sample: output segments; segments replacing more than one
edge; segments that break the footprint condition; of these, segments crossing an unsupported
block, and segments whose footprint-closed record differs from the complete-source record (lower
support in a channel, an added provenance type or an added channel), with the median drop in
measured support; the query at 66 and 33 under complete-source and under footprint-closed records
(length accepted under the first and rejected under the second, per kilometre; retention under
each). The published cell-based count of Methods S11 (chords through a cell with no supported
elevation) is recomputed alongside.

Operators. Detection is the footprint test. Two variants of DP add a second split test: a chord is
kept only when it is within tolerance and (U) crosses no unsupported block, or (S) crosses no
block outside its source blocks; otherwise it is split at its farthest vertex. Reported: retained
vertices for DP, U and S; segments that still break the variant's own condition, which must be
zero for the run to pass; retention at 66 and 33 with complete-source records on each geometry.

Amendment to D22 (20 December 2026, after its first run; the text above is unchanged).
1. The check "segments that still break the variant's own condition must be zero" cannot hold for a
   segment that is one source edge. The line-joining step snaps end points closer than 10^-3 cell
   to one point, so a source edge can end up to that distance outside its own block; in the first
   run one edge of the sample (of 89,071) crossed 2.6 x 10^-4 cell into the neighbouring block, and
   none did in the four crops. An edge cannot be split. The check is therefore applied to segments
   that replace more than one edge, and single source edges that break the condition are counted
   and reported. The footprint test, its exact clipping and every reported count stay as written.
2. In the first run no chord crossed an unsupported block, so the split test of variant U never
   fired on field lines. A constructed case is added so that it is executed: a three-vertex line
   round the corner of an unsupported block on a 6 x 6 grid, whose chord cuts the corner. DP must
   emit one segment that the footprint test flags; U must emit two segments, neither flagged; S
   must leave none breaking its condition. The run fails otherwise.

## D23. A conforming rule for raster resampling (`ablation/resample_conforming.py`)

Question: in D3 every resampling rule, the minimum included, wrote values over blocks that contain
an unsupported cell. What does a rule that keeps all the rules of the contract give, and at what
cost?

Rule: a coarse cell has no value in any band when its block contains an unsupported cell;
otherwise measured support is the minimum over the block's measured cells, interpolation support
the minimum over its interpolated cells, and provenance is measured, interpolated or both.
Implemented with gdalwarp only: `min` on the two support bands, `min` on a 0/1 raster of supported
cells, `max` on 0/1 rasters of measured and of interpolated cells, then the mask.

Input, factors, alignment and scoring as D3 (four crops, factors 2 and 4). Reported per site and
factor: coarse cells scored; support promotion, provenance loss and values over unsupported cells
(all three must be zero for the run to pass); coarse cells with a value under this rule and under
the `min` rule of D3; coarse cells left empty although their block holds a supported cell.

Amendment to D23 (20 December 2026, before its first run; the text above is unchanged). "Scoring
as D3" includes D3's choice that a coarse provenance cell left without a value loses every type
present in its block. That choice was written for rules that always write a value. Here a coarse
cell is left empty on purpose when its block holds an unsupported cell, so the two statements
"scoring as D3" and "provenance loss must be zero" contradict each other on such cells. Provenance
loss is therefore scored on coarse cells that carry a value; cells left empty are counted under
"left empty although their block holds a supported cell", which is the cost of the rule. Also
reported: the share of supported source cells that lie in a coarse cell with a value.

## D24. Screening under other aggregation rules, with a cost model (`prevalence/screening_rules.cjs`)

Question: how does the complete-source minimum compare with other ways of summarising the
replaced edges when the record is used to screen lines, and at what relative cost of the two
errors is each preferable?

Input: the sample, DP geometry. Record rules: ENDPOINT (first and last replaced edge); MIN
(complete-source minimum and provenance union; EC-DP); MEAN (length-weighted mean per channel over
the replaced edges that carry it, provenance union); SHARE-90 (a segment is accepted when at least
90 % of its replaced length qualifies edge by edge, read from the sources through lineage); and
SPLIT-T with complete-source records (D7; its own geometry). Query at t = 66, 33 and 50. The
comparison is run under the reference support functions and under the three alternative support
profiles of the support-profile sensitivity (exponential, kriging variance, survey standard
error).

Reported per rule, threshold and profile, pooled from summed lengths with bootstrap intervals:
accepted length; precision (correctly accepted over accepted); recall (correctly accepted over
qualifying); false acceptance and wrong rejection per kilometre; loss per kilometre
L(c) = c * false acceptance + wrong rejection for c = 1, 2, 5, 10 and 20, c being the cost of
accepting a metre of failing line relative to rejecting a metre of qualifying line; and, for each
rule R other than MIN, the break-even ratio c* = (WR_MIN - WR_R) / (FA_R - FA_MIN) above which MIN
has the lower loss, undefined when the two false acceptances are equal.

Checks: under the reference functions the ENDPOINT and MIN rows at 66 and 33 must reproduce D5 and
the SPLIT-T row must reproduce D7; MIN must show no false acceptance at any threshold or profile.
The run fails otherwise.

## D25. Simplifiers on identical input (`ablation/simplifier_table.py`)

Question: on the same lines, at one tolerance and at one vertex budget, what do the available
simplifiers give in geometry and in evidence?

Input: the four crops. Simplifiers: production DP; Douglas-Peucker and Visvalingam-Whyatt of the
`simplification` package (Rust); GEOS Douglas-Peucker and GEOS topology-preserving simplification
through Shapely; and, where installed, QGIS (Douglas-Peucker, Visvalingam) and mapshaper
(Douglas-Peucker, Visvalingam). A tool that is absent is named in the output.
Setting T, one tolerance: one cell (for Visvalingam-Whyatt an area of one cell squared, as in
earlier tests). Setting B, one vertex budget: the in-process simplifiers have their parameter set
by bisection (60 steps) so that the vertices they retain over a site come as close as possible to
those production DP retains at one cell; the count reached is reported. QGIS and mapshaper are run
under T only.

Reported per simplifier, setting and site, and pooled: lines; retained vertices and reduction; the
largest and the mean distance from source vertices to the output line, in cells; with endpoint
records, support promotion and provenance loss as shares of output segments; with EC-wrap records,
the same two counts, which must be zero for the run to pass; lines EC-wrap cannot attribute (not a
vertex subsequence, ambiguous, or removed by the tool). Times of the simplifier and of EC-wrap are
measured on request (`--timing`), depend on the machine, and are not part of the checked results.

## D26. From the whole-line audit to the alternative-method comparison (`ablation/audit_to_comparison.cjs`)

Question: the whole-line audit of the four crops and the DP row of the alternative-method
comparison give different promotion rates for the same crop (White Sands 13.2 % and 24.4 %). The
two runs differ in four settings. What does each contribute?

Settings: scoring (support at vertices pooled over channels, as the audit; or per edge and per
channel); DP distance (to the segment; or to the unbounded line); contour interval (0.5 m; or one
cell); line unit (whole joined lines with closed rings opened at their smallest vertex and
two-vertex lines left out; or lines split at display-grade changes, every run kept).

Reported per crop for all sixteen combinations: lines, output segments, promoted segments, rate and
vertex reduction; and the path that changes one setting at a time in the order above.

Checks, in the order White Sands, Estonia Tava, StREAM, Marsh Island: the first combination must
reproduce the audit (20 of 152, 7 of 344, 6 of 152 and 9 of 175 promoted) and the last the DP row
of the comparison (20 of 82, 11 of 172, 12 of 54 and 8 of 186). The run fails otherwise.

Amendment to D26 (21 December 2026, after its first run and before any code for this amendment was
written or run; the text above is unchanged). The last step of the path changes three things at
once: closed rings start where the line builder starts them and not at their smallest vertex,
two-vertex lines are kept, and lines are split at display-grade changes. The path is extended to
change them one at a time in that order, with two combinations added between the fourth and the
fifth. The sixteen combinations and the checks stay. Known: a scratch calculation made the same day
gave, as promoted over all output segments along these four combinations, White Sands 16/65, 15/65,
15/66, 20/82; Estonia Tava 12/151, 8/154, 8/154, 11/172; StREAM 8/43, 7/43, 7/43, 12/54; Marsh
Island 15/175, 9/176, 9/176, 8/186.

## D27. Intervals for the method comparison and the toolchain audit (`ablation/comparison_intervals.cjs`)

Question: the rates of the alternative-method comparison and of the toolchain audit rest on 29 to
537 segments per site. Which differences between methods exceed resampling variability?

Method comparison (four crops): for each method, the pooled promotion and provenance-loss rates
with intervals from 2,000 bootstrap replicates that resample whole lines within each site
(xorshift32 seed 20261220); and, for each method against DP on the same resampled lines, the
difference in each rate with its interval. Toolchain audit: a Wilson 95 % interval for each
reported rate from its counts. Reported: every rate, interval and difference. A difference is
described as distinguishable only when its interval excludes zero or it holds by rule.

## D28. A learned vertex selector on the same lines (`ablation/learned_selector.py`)

Written on 20 December 2026, after D16-D27 were run and before any code for this test was written
or run.

Question: when the retained vertices are chosen by a trained model and not by a geometric rule, do
endpoint records still promote support, and does EC-wrap attach conforming records to the output?

Scope. The model is a small stand-in for learned simplifiers that keep a subset of the input
vertices. It reimplements no published network, and its geometric quality is not a result of this
study.

Input: the strict feature runs of the four crops (`results/feature_runs.json`), as in D25.
Coordinates are divided by the site's cell size.

Features of an interior vertex i of a line with n vertices (nine numbers): for k in 1, 2, 4, 8,
with a = max(0, i - k) and b = min(n - 1, i + k), the distance from vertex i to the line through
vertices a and b (to vertex a when a and b coincide), and the length of the chord from a to b; and
the cosine of the turning angle at i (0 when an adjacent edge has zero length). Each feature is
standardised with the mean and standard deviation of the training vertices (a zero standard
deviation is replaced by 1).

Label: +1 when production DP at one cell retains the vertex, otherwise -1.

Model: one hidden layer of 8 rectified-linear units and a linear output. Weights start uniform in
[-1, 1] divided by the square root of the number of inputs to the unit, biases at zero, drawn in a
fixed order (hidden weights unit by unit, then output weights) from mulberry32 with seed
20261220 + f for fold f = 1..4, sites in the order of the input file. Loss: the mean over training
vertices of max(0, 1 - label x output) squared. Training: 200 steps of full-batch gradient descent
with step 0.1; a step that would increase the loss is halved until it does not (at most 20
halvings, after which the step is skipped), and the next step starts again from 0.1. Arithmetic
uses only addition, subtraction, multiplication, division, square root and maximum, in a fixed
order.

Folds: each site is held out in turn and the model is trained on the interior vertices of the
other three.

Selection on the held-out site: every line keeps its two end vertices. The interior vertices of
all its lines are ranked by output, highest first (ties by line, then by vertex index), and the
top K are kept, where K is the number of vertices production DP retains on that site at one cell
minus twice the number of lines. The retained count therefore equals DP's.

Reported per site and pooled, as in D25: retained vertices and reduction; the largest and the mean
distance from source vertices to the output line, in cells; with endpoint records, support
promotion and provenance loss as shares of output segments; with EC-wrap records, the same two
counts. Also the share of held-out interior vertices on which the selector and DP make the same
decision, and the first and final training loss of each fold. Inference time is measured on
request (`--timing`), depends on the machine, and is not a checked result.

Checks: the retained count equals DP's at every site; every output is a vertex subsequence of its
source; EC-wrap records show no promotion and no provenance loss. The run fails otherwise. The
endpoint rates are reported whatever they are, zero included.

Addition to D28 (21 December 2026, after its first run). Two figures are added because the share of
equal decisions alone flatters the selector: the number of interior vertices kept by both the
selector and DP, and the share of decisions that would equal DP's if no interior vertex were kept.
Both follow from counts already published (2,978 interior vertices, 257 kept by each, 2,774 equal
decisions) and are therefore known: 155 of 257, and 91.4 %.

## D29. A record taken from the cells under the output line (`ablation/footprint_only.cjs`)

Written on 21 December 2026, after D16-D28 were run and before any code for this test was written
or run. The results of D21 and D22 were known.

Question: a line whose vertices are generated, or a simplified line whose source is no longer at
hand, has no source map. The evidence that can still be attached to it is that of the cells it
crosses. How does that record compare with the complete-source record where the map is known?

Definitions as D22. The footprint-only record of an output segment is the meet of the records of
the blocks whose interior the segment crosses (exact clipping, as D22). A segment that crosses an
unsupported block has no record; it is counted and left out of the comparison, as is a segment
that crosses no block interior.

Input: the four crops and the sample, each in two forms: the DP output (vertices kept from the
source) and the conforming output of D21 (Chaikin smoothing, then DP; vertices absent from the
source). In both the source map is known and gives the complete-source record, which is the
reference.

Reported per set, as counts and shares of output segments compared: segments whose footprint lacks
a block of the edges they replace; footprint-only record identical to the complete-source record;
more support in a channel both carry (support promotion against the sources); a provenance type of
the sources missing (provenance loss); a channel of the sources missing; less support in a channel
both carry; a provenance type or a channel added; and the query at 66 and 33 with footprint-only
records, false acceptance per kilometre and retention, lengths and reference as in D22.

Checks: for every segment, the meet of the footprint-only and the complete-source record must
differ from the complete-source record exactly where the footprint-closed record of D22 does, so
the four counts of D22 (8, 359, 10 and 366 segments) must be reproduced; the run fails otherwise.
No direction or size is required of any reported value.

## Amendment to D22 and D29: chords along a grid line

Written on 21 December 2026, after D22 and D29 were run and before any code for this amendment was
written or run. The texts of D22 and D29 and their results are unchanged.

What was known when this was written: under D29, 126 of 494 output segments on the four crops,
1,885 of 14,058 in the sample, and 73 of 484 and 1,230 of 13,572 on the two chain outputs cross no
block interior. A check of their geometry alone (no evidence value was read) showed that in the two
DP sets every such segment has both end points on one grid line, the line through a row or a column
of cell centres, and that each replaces more than one edge. Contour vertices lie on grid lines, so a
chord between two vertices on the same line runs along it and only touches the blocks on either
side. Under D22 such a chord has an empty footprint and meets the footprint condition, and under D29
it has no record. The ground under it is nevertheless that of the cells whose centres it runs
between. The cell-based count of Methods S11, recomputed in D22, already covers cells with no
supported elevation under any chord (none found); what D22 and D29 leave untested is whether the
supported cells under such a chord are cells of the edges it replaces.

Definitions. A chord lies along a grid line when both its end points are within 10^-9 cell of the
same line through a row or a column of cell centres and it has positive length. A grid edge is the
part of that line between two neighbouring cell centres. The cells under such a chord are the two
cells at the ends of every grid edge with which the chord shares more than 10^-9 cell of length. A
cell's record is its provenance type and its support in its own channel; a cell with no supported
elevation is unsupported. A cell is covered when it is one of the four cells of a source block of the
segment.

Extended footprint condition: the condition of D22 holds and, for a chord along a grid line, every
cell under it is covered. Extended footprint-closed record: the footprint-closed record of D22 met
with the records of the supported cells under the chord that are not covered. Extended
footprint-only record (D29): for a chord along a grid line, the meet of the records of the cells
under it; a chord with an unsupported cell under it has no record. For every other chord the
extended and the original definitions are the same.

Operators. U' and S' are U and S of D22 with the extended tests: a chord is also split when it lies
along a grid line and (U') has an unsupported cell under it, or (S') has a cell under it that is not
covered.

Reported, for the four sets of D22 (`ablation/footprint.cjs`): chords along a grid line; of these,
chords with a cell under them that is not covered, chords with an unsupported cell under them, and
chords whose extended footprint-closed record differs from the complete-source record (lower
support in a channel, an added provenance type or an added channel); segments breaking the extended
condition and segments whose extended footprint-closed record differs, over all segments; the query
at 66 and 33 under the extended footprint-closed record (length accepted under complete-source
records and rejected under it, per kilometre; retention). For the two DP sets: retained vertices of
U' and S', segments replacing more than one edge that still break the variant's own condition
(which must be zero), single source edges that break it, and retention at 66 and 33 with
complete-source records on each geometry.

Reported, for the four sets of D29 (`ablation/footprint_only.cjs`), with the extended
footprint-only record: segments without a record; segments compared; and every count of D29 over
the segments compared (identical, support promotion, provenance loss, a channel missing, lower
support, a type or channel added), with the query at 66 and 33. The counts restricted to chords
along a grid line are reported separately.

Checks. The number of chords along a grid line must equal the D29 count of segments crossing no
block interior in each set (126, 1,885, 73 and 1,230). Every count of D22 and D29 under their
original definitions must be reproduced unchanged. The run fails otherwise. No direction or size is
required of any new value.

Correction to the amendment above (21 December 2026, before any code for it was written or run;
the text above is unchanged). A second check of geometry alone, made before writing the code,
showed that the statement "every such segment has both end points on one grid line" hides two
kinds of segment. Of the segments that cross no block interior, 67, 1,035, 8 and 299 (four crops,
sample, and the two chain outputs) are chords of positive length along a grid line, to which the
amendment applies as written. The other 59, 850, 65 and 931 have zero length: each is a closed line
that DP reduces to its first vertex, so its two end points coincide. A segment of zero length has
no chord and is not a chord along a grid line. For it: the cells under the segment are the cells
at the ends of the grid edge that holds its point (the one cell whose centre the point is within
10^-9 cell of, or the four cells of its block when the point lies inside a block); it meets the
extended footprint condition when those cells are covered; and its extended footprint-only record
is the meet of their records. It is reported separately from chords along a grid line in every
count. The first check is replaced by: chords along a grid line and segments of zero length must
number 67, 1,035, 8 and 299 and 59, 850, 65 and 931, and their sum must equal the D29 count of
segments crossing no block interior in each set (126, 1,885, 73 and 1,230).

## D30. Output segments of zero length (`prevalence/zero_length.cjs`)

Written on 21 December 2026, after D16-D29 were run and before any code for this test was written
or run. Known from the geometry check named above, in which no evidence value was read: at a
one-cell tolerance DP reduces 59 of the 103 closed lines of the four crops (237 lines) and 850 of
the 1,368 closed lines of the sample (8,573 lines; 54 of 60 crops) to their first vertex. Each
gives one output segment of zero length that replaces the whole line: 59 of 494 and 850 of 14,058
output segments, 232 of 3,215 and 3,382 of 89,071 source edges, 3.91 % and 1.82 % of source length;
the longest such line is 2.84 and 3.33 cells round. These segments are counted in every published
rate that has output segments as its base.

Question: a segment of zero length still carries a record for the line it replaces, and a tool may
drop it. How far do the published results depend on these segments?

Input: the four crops and the sample, DP at a one-cell tolerance, as in D4, D5 and the DP rows of
the alternative-method comparison.

Reported three times, for all output segments (the published values), for segments of positive
length only, and for segments of zero length only:
- four crops, per site and pooled: output segments; support promotion and provenance loss under
  endpoint records (count and share of segments); EC-DP promotions;
- sample: crops with a promoted span; crops with at least 20 segments; the median and quartiles of
  their promotion rate, with a bootstrap interval for the median (2,000 replicates resampling whole
  crops, xorshift32 seed 20261220, each replicate taking the median over its resampled crops with
  at least 20 segments); pooled promotion and provenance loss; EC-DP promotions; and the query at
  66 and 33 (D5): scored and qualifying source length, false acceptance per kilometre with endpoint
  records, retention with endpoint and with EC-DP records, crops with false acceptance and crops
  with qualifying length. Lengths are those of the source edges a segment replaces, so leaving a
  set of segments out leaves their source length out of every length.

Checks: with all segments the run must reproduce the published values (four crops: 51 and 14 of
494 segments; sample: 59 of 60 crops, 56 crops with at least 20 segments, median 20.6 %, quartiles
13.5 and 33.1 %, 3,935 of 14,058 segments promoted, 20.94 m per km, retention 65.12 % and 44.61 %);
the three counts of segments must add up; EC-DP must show no promotion and no false acceptance in
any subset. The run fails otherwise. No direction or size is required of any new value.

Addition to D30: the whole-line audit of Table 2 (21 December 2026, after D30 above was run and
before any code for this addition was written or run). The audit of Table 2
(`real-data-audit/run_table6.cjs`) cuts each closed line at a fixed vertex, repeats that vertex at
the end and applies the same DP, so a small closed line gives one span of zero length there as
well. Its detail file (`real-data-audit/results/table6_full.json`, written by the audit and covered
by its checksums) lists for every line whether it is closed, its retained vertices and its promoted
spans, at the one-cell and at the two-cell tolerance. A closed line with two retained vertices is
one span of zero length; every other span has positive length. No count of zero-length spans in
that file had been made when this was written. Known: the result of D30 above. On the strict
feature runs, leaving the segments of zero length out moves the share of promoted segments from
10.3 % to 10.8 % pooled and by at most 1.6 points at one site; in the sample the median stays at
20.6 %, the pooled share moves from 28.0 % to 28.5 % and false acceptance from 20.94 to 21.31 m
per km.

Reported, per site and for each of the two tolerances, three times (all spans, spans of positive
length, spans of zero length): spans, promoted spans and their share.

Checks: with all spans the counts must equal the totals the audit wrote in the same file (retained
spans and promotions) at both tolerances, and the counts of the two subsets must add up to them.
The run fails otherwise. No direction or size is required of any new value.

## D31. A learned model that generates coordinates (`ablation/learned_generator.py`, `ablation/learned_generator_fit.cjs`)

Written on 21 December 2026, after D16-D30 were run and before any code for this test was written
or run in this repository.

Known before this text. An exploratory run with separate code, made by the author outside this
repository on 20 December 2026, fitted a model of the same layout to the 41 open lines of this
input with three seeds. At the same vertex count on every line (655 in all, 71.7 % fewer than the
source) the median over lines of the symmetric distance between output and source was 0.60-0.70
cells, against 0.096 for DP; fitting took 27 s in all, against 0.016 s for DP; and EC-wrap could
attribute no output. That run gave no record and no query result for the model's output. The
geometric, timing and attribution results below are therefore expected in direction; the record
results are not known. The number of lines given under "Input" was counted before this was written.

Question: when a learned simplifier decodes new coordinates, how do its geometry and run time
compare with DP at the same vertex count, and what can conforming records say about its output,
(a) with no source map and (b) with the source map that its pooling layout implies?

Scope. The model is of the type of the graph autoencoder of Yan and Yang (2024,
doi:10.1080/15230406.2023.2218106). Layer widths, pooling, loss and training length follow the
line configuration in the authors' public repository (github.com/xiongfengyan/simp, commit
a38a429943, read on 21 December 2026). That repository carries no licence: no code was copied, and
the authors' software was not run. The results describe this implementation on these lines, not the
published method. Nothing is tuned on these lines.

Input: the strict feature runs of the four crops (`results/feature_runs.json`), lines of at least
15 vertices, the shortest that the pooling rule below shortens: 47 of the 237 lines (41 open, 6
closed), 2,496 of the 3,452 vertices. The other 190 lines are left out and counted. Each line is
fitted on its own. Each axis is scaled to [0, 1] by its minimum and maximum over the line.

Model. The n vertices of a line are the nodes of a path graph with adjacency matrix A and degree
matrix D; X = -D^(-1/2) A D^(-1/2), the normalised Laplacian of a path rescaled to [-1, 1]. A graph
convolution maps node features H to s(T_0(X) H W_0 + ... + T_3(X) H W_3 + b), where T_k are the
Chebyshev polynomials and s is the logistic function. The layers are: convolution 2 to 14; pooling;
convolution 14 to 15; pooling; convolution 15 to 16; convolution 16 to 2. Pooling averages
consecutive pairs of nodes (an odd last node stands alone) and is applied only when at least 8
nodes remain after it. The m rows of the last layer are the output vertices in scaled coordinates.

Loss, the sum of three terms: (1) the absolute difference between input and output in the sum over
i of x_i y_(i+1) - x_(i+1) y_i with cyclic indices (twice the signed area); (2) the binary
cross-entropy between the input coordinates and the output resized to n vertices by linear
interpolation at positions (i + 0.5) m / n - 0.5, limited to [0, m - 1], summed over vertices and
axes; (3) the sum over interior output vertices of max(0, c), where c is the cosine of the angle
between the two edges that leave the vertex, with 0.0001 added to each squared edge length.

Training: weights uniform in [-0.5, 0.5] and biases zero, drawn from mulberry32 with seed
20261221 + s for s = 1, 2, 3, restarted for every line, in the order of the layers and within a
layer W_0 to W_3 row by row; Adam with step 0.01, decay rates 0.9 and 0.999 and 1e-8 in the
denominator; 3,000 steps in double precision. The output is scaled back, and its first and last
vertices are replaced by the ends of the source line. The logistic function uses an exponential
built from the four basic operations, so that the coordinates do not depend on the platform's
mathematical library. The fitted coordinates are written to `results/learned_generator_lines_r1.json`
in metres to six decimals (the two ends as in the source) and scored from that file.

Comparison: DP at the same vertex count on every line. The interval with the largest deviation
(production distance rule) is split at its farthest vertex until the line has m vertices; ties go
to the lowest source index.

Source maps for the model's output. Let B_j be the block of consecutive source vertices pooled into
output vertex j.
- No map: every output segment has the whole source line as its source set (whole-line record).
- Block map: the output segment from vertex j to vertex j + 1 has as its source set the source
  segments from the first vertex of B_j to the last vertex of B_(j+1). Sets of neighbouring output
  segments overlap. The model does not output this map; the test declares it. What the network saw
  beyond the two blocks informed where a vertex was placed, as DP's scan of the whole line informs
  which vertex it keeps; it is not what the output segment stands for.
Records: the complete-source record (provenance union, per-channel minimum) under each map, and the
endpoint record under the block map (first and last source segment of the set). For DP: endpoint
and complete-source records of the replaced arcs.

Reported per seed, per site and pooled: lines; source and output vertices; the largest and the mean
distance from source vertices to the output line, in cells, as in D25; the largest and the mean
distance from output vertices to the source line; interior output vertices that coincide with a
source vertex of the line (nine decimals); lines EC-wrap attributes; the share of interior output
vertices whose nearest source vertex lies in their own block, and their mean distance to the part
of the source line inside that block; support promotion and provenance loss as counts and shares of
output segments for every record; and the attribute query at 66 and 33 (measured only, measured
support at least t): false acceptance in metres per kilometre of source line and the share of
qualifying source length kept. A source segment that belongs to several source sets has its length
divided equally among them. Also the first and the final loss, summed over lines. Times are measured
on request (`--timing`), depend on the machine and are not checked results.

Checks: the gradient of the loss agrees with central differences to a relative 1e-5 in eighteen
random directions (lines of 15, 29 and 48 vertices, six directions each); every fitted coordinate is
finite; both methods have the same vertex count on every line; every source segment belongs to at
least one set of the block map; the three complete-source records show no promotion, no provenance
loss and no false acceptance; DP's outputs are attributed by EC-wrap on every line unless the match
is ambiguous. The run fails otherwise. No direction or size is required of any other result, and
all three seeds are reported.
