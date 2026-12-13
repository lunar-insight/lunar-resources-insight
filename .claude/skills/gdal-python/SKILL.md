---
name: gdal-python
description: Run Python with GDAL (osgeo), gdalinfo, gdal_translate or other GDAL tools on Windows through the QGIS environment, render PDF pages to PNG, or read xlsx files. Use before running Python on rasters, PDFs or spreadsheets.
---

# GDAL and Python

The default Python on Windows has no GDAL (`osgeo`). GDAL and its Python come with
QGIS; load its environment first. The QGIS folder of the machine is in `CLAUDE.local.md`
when present. From PowerShell:

```powershell
cmd /c "call `"<QGIS folder>\bin\o4w_env.bat`" >nul && python -s -B <script>.py <args>"
```

`gdalinfo` and the other GDAL tools work the same way.

This environment covers common needs without installing packages:

- PDF pages render to PNG through the GDAL PDF driver, including pages without a text
  layer: `gdal_translate -q --config GDAL_PDF_DPI 130 -of PNG "PDF:<page>:<file>.pdf" <out>.png`.
- The QGIS Python includes `openpyxl` for xlsx files.

To install a package, use the `python-packages` skill.
