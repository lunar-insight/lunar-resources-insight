# The polar rasters after the ESRI PE rewrite, against their previous version, on the host with
# QGIS's Python (QGIS writes .aux.xml next to the files it opens: run it on copies):
#   python-qgis-ltr.bat polar-esri-pe-file.py <folder of the previous files> <folder of the rewritten files>
# For each file: base and overview pixels equal, every other GDAL property but IMAGE_STRUCTURE equal,
# CRS IsSame, COG validation (full check), LAYOUT=COG, ESRI PE string in the header, GDAL and QGIS
# identification of the CRS.
import json, os, sys
from osgeo import gdal
from osgeo_utils.samples import validate_cloud_optimized_geotiff as vcog

gdal.UseExceptions()
gdal.SetConfigOption("GDAL_PAM_ENABLED", "NO")
PREV, NEW = sys.argv[1], sys.argv[2]

from qgis.core import QgsApplication, QgsRasterLayer
QgsApplication.setPrefixPath(os.environ.get("QGIS_PREFIX_PATH", ""), True)
app = QgsApplication([], False)
app.initQgis()


def describe(path):
    ds = gdal.Open(path)
    b = ds.GetRasterBand(1)
    levels = [b] + [b.GetOverview(i) for i in range(b.GetOverviewCount())]
    info = {"size": [ds.RasterXSize, ds.RasterYSize, ds.RasterCount], "gt": ds.GetGeoTransform(),
            "nodata": b.GetNoDataValue(), "type": gdal.GetDataTypeName(b.DataType), "block": b.GetBlockSize(),
            "metadata": ds.GetMetadata(), "band_metadata": b.GetMetadata(),
            "overviews": [[o.XSize, o.YSize] for o in levels[1:]], "overview_blocks": [o.GetBlockSize() for o in levels[1:]]}
    return ds, info, ds.GetMetadata("IMAGE_STRUCTURE"), [o.ReadRaster() for o in levels]


def identify(path):
    s = gdal.Open(path).GetSpatialRef()
    c = QgsRasterLayer(path, "x").crs()
    return {"name": s.GetName(), "projected": bool(s.IsProjected()),
            "matches": [[m.GetAuthorityName(None), m.GetAuthorityCode(None), n] for m, n in s.FindMatches()][:2],
            "qgis_authid": c.authid(), "qgis_description": c.description()}


for f in sorted(x for x in os.listdir(NEW) if x.endswith(".tif")):
    a, b = os.path.join(PREV, f), os.path.join(NEW, f)
    ads, ainfo, astruct, apix = describe(a)
    bds, binfo, bstruct, bpix = describe(b)
    warnings, errors, _ = vcog.validate(b, full_check=True)
    print(json.dumps({
        "file": f, "bytes": [os.path.getsize(a), os.path.getsize(b)],
        "base_pixels_equal": apix[0] == bpix[0], "overview_pixels_equal": [x == y for x, y in zip(apix[1:], bpix[1:])],
        "levels": len(bpix), "other_properties_differ": {k: [ainfo[k], binfo[k]] for k in ainfo if ainfo[k] != binfo[k]},
        "structure_lost": {k: v for k, v in astruct.items() if bstruct.get(k) != v},
        "structure_added": {k: v for k, v in bstruct.items() if astruct.get(k) != v},
        "layout": bstruct.get("LAYOUT"), "crs_is_same": bool(ads.GetSpatialRef().IsSame(bds.GetSpatialRef())),
        "cog_errors": errors, "cog_warnings": warnings,
        "esri_pe": b"ESRI PE String" in open(b, "rb").read(65536),
        "identify_previous": identify(a), "identify_new": identify(b)}), flush=True)
