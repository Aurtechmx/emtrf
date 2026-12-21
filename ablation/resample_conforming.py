#!/usr/bin/env python3
"""A conforming rule for raster resampling (rules: docs/RULES_ADDITIONAL_TESTS.md, D23).

In ablation/resample_gdal.py every resampling rule, the minimum included, wrote values over blocks
that contain an unsupported cell. The rule here keeps all the rules of the contract:
  a coarse cell has no value in any band when its block contains an unsupported cell; otherwise
  measured support is the minimum over the block's measured cells, interpolation support the
  minimum over its interpolated cells, and provenance is measured (1), interpolated (2) or both (3).
The resampling is done by gdalwarp alone: `min` on the two support bands, `min` on a 0/1 raster of
supported cells, `max` on 0/1 rasters of measured and of interpolated cells; the mask is then applied.
Input, factors, alignment and scoring as resample_gdal.py; provenance loss is scored on coarse cells
that carry a value (amendment to D23).

Usage: python ablation/resample_conforming.py [directory written by export_dtm_grids.cjs]
Output: results/resample_conforming_r1.json
"""
import json, sys, tempfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from resample_gdal import run, read, warp, blocks, share, FACTORS, NODATA, EPS, ROOT  # noqa: E402


def write_raw(path, a, gt):
    """Float32 raster from a south-up array."""
    rows, cols = a.shape
    a[::-1].astype("<f4").tofile(path.with_suffix(".raw"))
    path.write_text(
        f'<VRTDataset rasterXSize="{cols}" rasterYSize="{rows}"><GeoTransform>{", ".join(repr(float(g)) for g in gt)}</GeoTransform>'
        f'<VRTRasterBand dataType="Float32" band="1" subClass="VRTRawRasterBand"><NoDataValue>{NODATA}</NoDataValue>'
        f'<SourceFilename relativeToVRT="1">{path.with_suffix(".raw").name}</SourceFilename><ImageOffset>0</ImageOffset>'
        f'<PixelOffset>4</PixelOffset><LineOffset>{4 * cols}</LineOffset><ByteOrder>LSB</ByteOrder></VRTRasterBand></VRTDataset>\n')


def main():
    if len(sys.argv) > 1:
        grid_dir, tmp = Path(sys.argv[1]), None
    else:
        tmp = tempfile.TemporaryDirectory()
        grid_dir = Path(tmp.name) / "grids"
        run("node", ROOT / "ablation" / "export_dtm_grids.cjs", grid_dir)
    work_tmp = tempfile.TemporaryDirectory()
    work = Path(work_tmp.name)
    version = run("gdalwarp", "--version").strip()
    rows_out = []
    for s in json.loads((grid_dir / "sites.json").read_text()):
        src = {b: grid_dir / f"{s['id']}_{b}.tif" for b in ("m_sup", "i_sup", "prov")}
        m, gt = read(src["m_sup"], work)
        i, _ = read(src["i_sup"], work)
        p, _ = read(src["prov"], work)
        rows, cols = p.shape
        cs = gt[1]
        flags = {"supported": (p != 0), "is_m": (p == 1), "is_i": (p == 2)}
        for name, a in flags.items():
            write_raw(work / f"{s['id']}_{name}.vrt", a.astype(np.float64), gt)
        for f in FACTORS:
            R, C = -(-rows // f), -(-cols // f)
            tr = cs * f
            te = (repr(gt[0]), repr(s["originH2"]), repr(gt[0] + C * tr), repr(s["originH2"] + R * tr))

            def out(name, method, source):
                dst = work / f"{s['id']}_{name}_x{f}_{method}.tif"
                warp(source, dst, method, te, repr(tr), "-9999")
                a, g = read(dst, work)
                if a.shape != (R, C) or g[0] != gt[0] or g[1] != tr:
                    raise SystemExit(f"unexpected output grid: {dst.name}")
                return a

            m_min, i_min = out("m_sup", "min", src["m_sup"]), out("i_sup", "min", src["i_sup"])
            all_supported = out("supported", "min", work / f"{s['id']}_supported.vrt") == 1
            any_m = out("is_m", "max", work / f"{s['id']}_is_m.vrt") == 1
            any_i = out("is_i", "max", work / f"{s['id']}_is_i.vrt") == 1
            # the mask: no value in any band where the block holds an unsupported cell
            m_out = np.where(all_supported, m_min, NODATA)
            i_out = np.where(all_supported, i_min, NODATA)
            prov_out = np.where(all_supported, any_m * 1 + any_i * 2, 0)

            pb = blocks(p, f, -1)
            has_m, has_i, has_x = (pb == 1).any(axis=2), (pb == 2).any(axis=2), (pb == 0).any(axis=2)
            scored = has_m | has_i
            n = int(scored.sum())
            ref_m = np.where(has_m, np.min(blocks(m, f, NODATA), axis=2, where=pb == 1, initial=np.inf), np.nan)
            ref_i = np.where(has_i, np.min(blocks(i, f, NODATA), axis=2, where=pb == 2, initial=np.inf), np.nan)
            valued = scored & (prov_out != 0)
            with np.errstate(invalid="ignore"):
                promo = scored & (((m_out != NODATA) & (m_out - ref_m > EPS)) | ((i_out != NODATA) & (i_out - ref_i > EPS)))
                exact = valued & ((has_m & (m_out != ref_m)) | (has_i & (i_out != ref_i)))
            loss = valued & ((has_m & ~np.isin(prov_out, (1, 3))) | (has_i & ~np.isin(prov_out, (2, 3))))
            over = scored & has_x & ((m_out != NODATA) | (i_out != NODATA) | (prov_out != 0))
            extra = (~scored) & ((m_out != NODATA) | (i_out != NODATA) | (prov_out != 0))
            min_rule_valued = scored & ((m_min != NODATA) | (i_min != NODATA))
            empty = scored & ~valued
            supported_cells = int((p != 0).sum())
            represented = int(((pb == 1) | (pb == 2))[valued].sum())
            rows_out.append({
                "site": s["label"], "factor": f, "coarseCellsScored": n,
                "supportPromotion": int(promo.sum()), "provenanceLoss": int(loss.sum()), "valueOverUnsupported": int(over.sum()),
                "valueInUnscoredCell": int(extra.sum()), "valuesNotEqualToBlockMinimum": int(exact.sum()),
                "cellsWithValue": int(valued.sum()), "cellsWithValuePct": share(int(valued.sum()), n),
                "cellsWithValueUnderMinRule": int(min_rule_valued.sum()), "cellsWithValueUnderMinRulePct": share(int(min_rule_valued.sum()), n),
                "leftEmptyThoughBlockHoldsSupportedCell": int(empty.sum()), "leftEmptyPct": share(int(empty.sum()), n),
                "blocksWithUnsupportedCell": int((scored & has_x).sum()), "blocksWithBothProvenanceTypes": int((valued & has_m & has_i).sum()),
                "supportedSourceCells": supported_cells, "supportedSourceCellsRepresentedPct": share(represented, supported_cells)})
    ok = all(r["supportPromotion"] == 0 and r["provenanceLoss"] == 0 and r["valueOverUnsupported"] == 0 and r["valueInUnscoredCell"] == 0
             and r["valuesNotEqualToBlockMinimum"] == 0 and r["leftEmptyThoughBlockHoldsSupportedCell"] == r["blocksWithUnsupportedCell"] for r in rows_out)
    result = {"driver": "a conforming rule for raster resampling", "rules": "docs/RULES_ADDITIONAL_TESTS.md, D23", "gdalVersion": version,
              "rule": "no value where the block holds an unsupported cell; otherwise per-channel minimum over the cells that carry it and provenance union",
              "gdalwarp": {"m_sup": "min", "i_sup": "min", "supported (0/1)": "min", "measured (0/1)": "max", "interpolated (0/1)": "max"},
              "checks": {"noFailureOfAnyKind": ok}, "rows": rows_out}
    (ROOT / "results" / "resample_conforming_r1.json").write_text(json.dumps(result, indent=1) + "\n")
    print(version)
    print(f"{'site':13} {'x':>1} {'scored':>7} {'prom':>5} {'loss':>5} {'over':>5} {'valued':>14} {'min rule':>14} {'left empty':>14} {'src cells kept':>14}")
    for r in rows_out:
        print(f"{r['site']:13} {r['factor']:>1} {r['coarseCellsScored']:>7} {r['supportPromotion']:>5} {r['provenanceLoss']:>5} {r['valueOverUnsupported']:>5} "
              f"{r['cellsWithValue']:>6} {r['cellsWithValuePct']:6.2f}% {r['cellsWithValueUnderMinRule']:>6} {r['cellsWithValueUnderMinRulePct']:6.2f}% "
              f"{r['leftEmptyThoughBlockHoldsSupportedCell']:>6} {r['leftEmptyPct']:6.2f}% {r['supportedSourceCellsRepresentedPct']:>13.2f}%")
    print(json.dumps(result["checks"]))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
