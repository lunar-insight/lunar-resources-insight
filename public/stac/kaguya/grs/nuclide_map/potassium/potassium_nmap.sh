#!/bin/bash
# ============================================================
# Kaguya (SELENE) - GRS Nuclide Map, Potassium
# Source    : GRS_NMAP_K_071214_081216.img/.lbl (PDS3, JAXA DARTS, SLN-L-GRS-5-NUCLIDE-MAP-V1.0)
# Output    : potassium_nmap_COG.tif
# CRS       : IAU:30100 (Moon 2015 / Ocentric)
# Units     : K ppm (per label COMMENT_TEXT: raw UInt16 x scaling_factor - offset)
# GDAL      : 3.12.2
# PROJ      : 9.8.0 (bundled with GDAL 3.12.2)
# Requires  : GDAL >= 3.4 with PDS driver (reads .lbl/.img detached pair directly, no VRT needed)
# ============================================================

# Step 1 - Apply label scaling formula (raw x scaling_factor - offset) -> Float32 K ppm
gdal_calc.py \
  -A GRS_NMAP_K_071214_081216.lbl \
  --outfile=potassium_scaled.tif \
  --calc="A*0.1 - 0" \
  --type=Float32 \
  --NoDataValue=-9999 \
  --overwrite

# Step 2 - Reassign CRS to IAU:30100 (degrees; same sphere and grid as the source projected CRS) and write COG
gdal_translate \
  -of COG \
  -a_srs IAU:30100 \
  -a_ullr -180 90 180 -90 \
  -co "COMPRESS=DEFLATE" \
  -co "PREDICTOR=3" \
  -co "BLOCKSIZE=256" \
  -co "OVERVIEW_RESAMPLING=AVERAGE" \
  -co "OVERVIEWS=AUTO" \
  potassium_scaled.tif \
  potassium_nmap_COG.tif

# GDAL writes CRS names that are slow to open: rename them in place.
python3 "$(dirname "$0")/../../../../../../scripts/patch-crs-names.py" potassium_nmap_COG.tif

# Step 3 - Remove intermediate file
rm potassium_scaled.tif

echo "Done -> potassium_nmap_COG.tif"
