# ablation/

Four-pipeline (P0-P3) evidence ablation on the four committed real-data crops, evaluated at
one source-cell tolerance on a single retained-geometry set. Behind Table 3 (summary) and
Supplementary Table S2 (per-site detail).

- `reconstruct_ablation.cjs` - runnable driver. Rebuilds contours from the crops, applies the
  P0-P3 metadata rules, and reports per-site spans, promotions, and provenance losses. Run:
  `node ablation/reconstruct_ablation.cjs` (add `--strict` for the production eligibility rule).
- `ablation_summary.csv` - P0-P3 promotion/loss ranges (Table 3).
- `ablation_site_results.csv` - per-site frozen values (Supplementary Table S2).

The driver reproduces every frozen P0-P3 event count and denominator. One documented difference:
the reconstructed Marsh Island vertex-reduction rounds to 87.6% versus the archived 87.5%; the
driver reports the difference rather than overwriting it. This is a reconstructed driver, not the
original: see `../docs/RECONSTRUCTED_DRIVERS.md`. Pipelines: P0 grade-derived provenance +
endpoint-only support; P1 typed endpoint provenance/support; P2 grade-derived provenance +
complete-source EC-DP support; P3 typed provenance/support + complete-source EC-DP.

## Further analyses

- `baselines.cjs` - compares ordinary DP (endpoint attribution), DP with length-weighted mean attribution over the replaced edges, DP with a vertex forced at every provenance-class change,
  DP on runs split to homogeneous evidence (exact, and with support binned at 10 and 25 points),
  and EC-DP, on the same strict feature runs and the same one-cell tolerance. Reports vertex
  cost, geometry change relative to DP, support promotion, provenance loss, and length-weighted
  over- and understatement of support. Output: `results/baselines_r2.json`,
  `baselines_site_results.csv`.
- `support_profiles.cjs` - replaces the cell support field with three alternative profiles
  (exponential count/distance, simple-kriging posterior variance, survey-style standard error)
  and re-runs the endpoint, grade-derived, and EC-DP attribution rules. Contour geometry is
  unchanged across profiles. Profile parameters are fixed in the file header. Output:
  `results/support_profiles_r3.json`, `support_profiles_site_results.csv`.
- `worked_example.cjs` - a downstream attribute query on the exported records ("measured support
  at least t and provenance measured only", with t the solid threshold 66 and, as a check, the
  dashed threshold 33). For DP with endpoint attribution and for EC-DP it reports, per site, the
  contour length the query accepts although a source edge under it fails the test, and the length
  it rejects although its source edge passes. It also traces one span chosen by a fixed rule
  (largest support promotion among DP spans that pass the query at t = 66) from the returns in
  each source cell to the two exported records. Output: `results/worked_example_r2.json`,
  `worked_example_site_results.csv`; figure: `figures/make_figure_worked_example.py`.
- `evidence_profile.cjs` - the support-profile record: per span, the fraction of represented source length
  at or above each display threshold (66, 33) in each channel, beside the minimum. Reports, per site, the
  well-supported length each record states against the true source length (endpoint, minimum, profile);
  checks that profiles of two-cell spans equal the length-weighted merge of one-cell spans; and checks that
  every scalar above the arc minimum admits a threshold at which the query accepts a partly failing span.
  Support only (no provenance condition), so lengths differ from the worked-example query. Output:
  `results/evidence_profile_r1.json`, `evidence_profile_site_results.csv`.
- `chord_mask.cjs` - counts one-cell DP chords that pass over a cell with no supported elevation; output
  `results/chord_mask_r1.json`.
- `dissolve_tools.py` - attribute handling of QGIS, GeoPandas, mapshaper and GDAL/OGR when per-segment
  records are dissolved into lines (rules: `docs/RULES_ADDITIONAL_TESTS.md`, D1); output
  `results/dissolve_tools_r1.json`.
- `export_dtm_grids.cjs` + `resample_gdal.py` - the contract applied to raster resampling with GDAL (rules: D3);
  output `results/resample_gdal_r1.json`.
- `ecwrap_tools.py` - EC-wrap on the Douglas-Peucker and Visvalingam simplifiers of QGIS and mapshaper, same runs and
  scoring (rules in `external-audit/PREREGISTRATION.md`, part A); output `results/ecwrap_tools_r1.json`. Also imported by
  `external-audit/external_audit.py`.
- `export_runs.cjs` + `ecwrap.py` - EC-wrap: given a source line with per-edge evidence and ANY simplifier's
  output that is a vertex subsequence keeping both ends, recovers the replaced interval of each output segment
  and attaches the complete-source minimum, provenance union and support profile. Demonstrated on
  Visvalingam-Whyatt (`simplification` package) at an area of one source cell squared. Output:
  `results/ecwrap_vw_r1.json`.
- `positional_uncertainty.cjs` - converts each cell's vertical standard error (standard-error profile) and the
  bilinear slope of each contour block (floored at 0.05 m/m) into a horizontal position uncertainty, and
  reports how often and by how much endpoint records understate a span's worst value. Rules are fixed in the
  file header. Output: `results/positional_uncertainty_r1.json`.
- `heldout_check.cjs` - held-out ground check. Splits each crop's ground returns at random into two halves
  (20 seeds), builds terrain, support and contours from one half and scores each cell against the mean of the
  held-out returns in it. Reports error by support class, the rank correlation of support and error, and
  whether the cells a promoted endpoint record hides have larger error. Rules are fixed in the file header.
  Output: `results/heldout_check_r1.json`.
- `optimal_bound.cjs` - exact search (shortest path over admissible shortcuts) for the fewest retained
  vertices within one-cell tolerance under four conditions: none; endpoint records never promote or lose
  provenance; endpoint records exact; and, for comparison, homogeneous splitting. Output:
  `results/optimal_bound_r1.json`.
- `positional_sensitivity.cjs` - repeats `positional_uncertainty.cjs` over a grid of instrument precision and
  slope floor (36 settings). Output: `results/positional_sensitivity_r1.json`.
- `../scale/` - the same method comparison on 129 crops cut by a fixed rule from 18 public-agency tiles; rules
  in `scale/README.md`. Output: `results/scale_test_r1.json`.
- `second_set.cjs` - helpers shared by the JavaScript drivers of rules D16-D30 (`docs/RULES_ADDITIONAL_TESTS.md`): feature runs
  under any support parameters, contour interval, cut-offs or line unit; the sample crops; record, query and
  footprint functions; the cells under a chord along a grid line or under a segment of zero length; the bootstrap.
- `rule_ablation.cjs` - the six rules switched off one at a time (D16). Each variant replaces one rule by a shortcut
  and keeps the other five; unsupported edges, missing values and scope declarations are injected at fixed rates
  with fixed seeds because field lines contain none. Reports promotion, provenance loss, the failure each rule
  names, query false acceptance and vertex counts on the four crops and the sample. Output:
  `results/rule_ablation_r1.json`.
- `export_ecdp_records.cjs` + `ecdp_ecwrap_agreement.py` - EC-DP (JavaScript) and EC-wrap (Python) on identical
  geometry, as recorded and with missing values injected (D20); every field of every record is compared, with a
  control that a changed record is detected. Output: `results/ecdp_ecwrap_agreement_r1.json`.
- `chain_real.cjs` - one pass of Chaikin corner cutting followed by Douglas-Peucker on the field lines, each step
  writing its records by the contract or by a shortcut (D21). The four combinations are scored against the meet of
  the original edges, each step is audited from its own inputs and outputs, and the composed record is compared
  with the direct one. Output: `results/chain_real_r1.json`.
- `footprint.cjs` - blocks crossed by each simplified segment against the blocks of the edges it replaces (D22):
  how often the two differ, how often an unsupported block is crossed, what the record becomes when the crossed
  blocks are added to its sources, and two Douglas-Peucker variants with a second split test (U: no unsupported
  block crossed; S: no block outside the source blocks). An amendment extends the test to chords that run along
  a line through cell centres and to segments of zero length, which cross no block interior: the cells under them
  are compared with the cells of the source blocks (variants U' and S'). The original values are written
  unchanged and the extension under `extended`. Output: `results/footprint_r1.json`.
- `resample_conforming.py` - a raster resampling rule that keeps every rule of the contract, built from `gdalwarp`
  alone (D23): no value where the block holds an unsupported cell, per-channel minima elsewhere. Reports the
  coarse cells left empty. Output: `results/resample_conforming_r1.json`.
- `simplifier_table.py` - every available simplifier on the strict feature runs at one tolerance and at one vertex
  budget (D25): vertices kept, largest and mean distance to the source line, and, through EC-wrap, promotion and
  provenance loss of endpoint records. `--timing` also writes `results/simplifier_timing_r1.json`
  (machine-dependent, not a checked result). Output: `results/simplifier_table_r1.json`.
- `learned_selector.py` - a small network trained on three sites to reproduce the keep/drop decision of
  Douglas-Peucker, applied to the fourth site at Douglas-Peucker's vertex count (D28), and scored like the
  simplifiers of D25. It is a small model of the type that keeps a subset of the input vertices and
  reimplements no published network. It also reports how many of Douglas-Peucker's interior vertices it keeps and
  the agreement that keeping none would reach. Standard library only. `--timing` also writes
  `results/learned_selector_timing_r1.json` (machine-dependent, not a checked result). Output:
  `results/learned_selector_r1.json`.
- `learned_generator.py` + `learned_generator_fit.cjs` - a model that generates new coordinates (D31): one small graph
  autoencoder per line, of the type of Yan and Yang (2024), fitted to the lines of at least 15 vertices with three
  seeds, beside Douglas-Peucker at the same vertex count. An independent implementation, not the published software.
  Reports distances to the source, what EC-wrap can attribute, and the records that conform with no source map (whole
  line) and with the map the pooling layout implies. `--score-only` scores the stored coordinates; `--timing` fits in
  one thread and also writes `results/learned_generator_timing_r1.json` (machine-dependent, not a checked result).
  Output: `results/learned_generator_lines_r1.json` (coordinates), `results/learned_generator_r1.json`.
- `footprint_only.cjs` - the record a line gets from the cells it crosses when no source map is at hand
  (D29): the meet of the blocks under each output segment, compared with the complete-source record on
  the Douglas-Peucker output and on the smoothed and simplified output of `chain_real.cjs`. It reuses the
  footprint test of `footprint.cjs` and must reproduce that test's counts. Under the amendment a chord along a
  grid line or a segment of zero length takes the meet of the cells under it (written under `extended`). Output:
  `results/footprint_only_r1.json`.
- `audit_to_comparison.cjs` - the four settings in which the whole-line audit (Table 2) and the DP row of the
  method comparison (Table 3) differ, in all sixteen combinations and along the path that changes one at a time
  (D26). The last setting changes three things at once; the path takes them one by one. Output:
  `results/audit_to_comparison_r1.json`.
- `comparison_intervals.cjs` - intervals for the method comparison (2,000 bootstrap replicates over whole lines
  within each site, each method against DP on the same lines) and Wilson intervals for the toolchain audit (D27).
  Output: `results/comparison_intervals_r1.json`.
- `../prevalence/parameter_sensitivity.cjs` - the sample rerun with one parameter of the support functions, the
  cut-offs, the contour interval, the cell size or the tolerance changed at a time (D17), and under one fixed
  target count for all crops (D18). Output: `results/parameter_sensitivity_r1.json`.
- `../prevalence/screening_rules.cjs` - the attribute query under endpoint, minimum, length-weighted mean and
  90 %-share records and under threshold splitting, for four support profiles, with precision, recall and a
  linear cost model (D24). Output: `results/screening_rules_r1.json`.
- `../prevalence/zero_length.cjs` - closed lines that Douglas-Peucker reduces to one point give an output segment
  of zero length (D30). The four-crop comparison, the sample and its query, and the whole-line audit of Table 2
  are each reported for all segments (the published values), for segments of positive length and for segments of
  zero length. Output: `results/zero_length_r1.json`.
- `../js-study/fixture_sweep.cjs` - the adversarial fixtures swept over weak-run length, position and tolerance, and
  the gap fixtures over gap length (D19). Output: `results/fixture_sweep_r1.json`.
- `../supplementary/gen_methods_s15_s18.py` - writes Supplementary Methods S15-S18 from the four result files.
