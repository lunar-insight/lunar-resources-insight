#!/usr/bin/env bash
# Set the fill of the four Kaguya MI mineral COGs (Lemelin et al. 2016) to NoData.
#
# Input  : the four COGs each mineral's process.sh writes, in wt%
# Output : the same four file names in OUTPUT_DIR (wt%, NoData = -9999, IAU:30100),
#          to be moved where the tiler reads them
# GDAL   : 3.12.2
#
# Pixels with no Multiband Imager data hold plagioclase 0, clinopyroxene 70,
# orthopyroxene 20 and olivine 10 wt% in these COGs (0, 0.7, 0.2 and 0.1 in the
# source): the inversion assigns every pixel its best-matching composition, and
# these four values are the match for no data. A pixel is fill when all four
# maps hold these values at once. Values are in 0.1 wt% steps, so each is
# compared after rounding to tenths.
#
# gdal_calc.py does not start from Git Bash on Windows; set GDAL_CALC there,
# for example GDAL_CALC="python -m osgeo_utils.gdal_calc".

set -euo pipefail

USAGE="usage: mask_fill.sh <plagioclase COG> <clinopyroxene COG> <orthopyroxene COG> <olivine COG> <output dir>"
PLAGIOCLASE="${1:?$USAGE}"
CLINOPYROXENE="${2:?$USAGE}"
ORTHOPYROXENE="${3:?$USAGE}"
OLIVINE="${4:?$USAGE}"
OUTPUT_DIR="${5:?$USAGE}"
GDAL_CALC="${GDAL_CALC:-gdal_calc.py}"

MASK="$OUTPUT_DIR/kaguya_mi_lemelin2016_fill_mask_tmp.tif"
TMP=""
trap 'rm -f "$MASK" ${TMP:+"$TMP"}' EXIT
mkdir -p "$OUTPUT_DIR"

echo "Step 1/2: Fill mask from the four maps..."
# shellcheck disable=SC2086
$GDAL_CALC \
  -P "$PLAGIOCLASE" \
  -C "$CLINOPYROXENE" \
  -O "$ORTHOPYROXENE" \
  -L "$OLIVINE" \
  --outfile="$MASK" \
  --calc="(numpy.rint(P * 10) == 0) & (numpy.rint(C * 10) == 700) & (numpy.rint(O * 10) == 200) & (numpy.rint(L * 10) == 100)" \
  --type=Byte \
  --NoDataValue=255 \
  --co TILED=YES \
  --co COMPRESS=DEFLATE \
  --overwrite

for INPUT in "$PLAGIOCLASE" "$CLINOPYROXENE" "$ORTHOPYROXENE" "$OLIVINE"; do
  NAME="$(basename "$INPUT" .tif)"
  OUT="$OUTPUT_DIR/$NAME.tif"
  TMP="$OUTPUT_DIR/${NAME}_masked_tmp.tif"
  echo "Step 2/2 ($NAME): Fill to NoData, then COG..."
  # shellcheck disable=SC2086
  $GDAL_CALC \
    -A "$INPUT" \
    -M "$MASK" \
    --outfile="$TMP" \
    --calc="numpy.where(M == 1, -9999, A)" \
    --type=Float32 \
    --NoDataValue=-9999 \
    --co BIGTIFF=YES \
    --co TILED=YES \
    --co COMPRESS=DEFLATE \
    --co PREDICTOR=3 \
    --co NUM_THREADS=ALL_CPUS \
    --overwrite
  gdal_translate \
    -of COG \
    -a_srs IAU:30100 \
    -co COMPRESS=DEFLATE \
    -co PREDICTOR=3 \
    -co BLOCKSIZE=512 \
    -co OVERVIEW_RESAMPLING=AVERAGE \
    -co BIGTIFF=YES \
    -co NUM_THREADS=ALL_CPUS \
    "$TMP" "$OUT"
  # GDAL writes CRS names that are slow to open: rename them in place.
  python3 "$(dirname "$0")/../../../../../scripts/patch-crs-names.py" "$OUT"
  rm "$TMP"
  gdalinfo "$OUT" | grep -E "Size is|NoData|LAYOUT|COMPRESSION"
done

echo "Done: $OUTPUT_DIR"
