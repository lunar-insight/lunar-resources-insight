---
name: python-packages
description: Procedure for installing any Python package (pip, pip3, python -m pip, py -m pip, uv pip). Use before the first install command, and to decide whether an install is needed at all.
---

# Installing Python packages

Install a package only when no installed tool does the job. The `gdal-python` skill lists what the QGIS environment already covers. When a package is needed:

1. Installs require the user's approval. Ask rules in `.claude/settings.json` cover
   `pip`, `pip3`, `python -m pip`, `python3 -m pip`, `py -m pip`, and `uv pip` installs in
   Bash and PowerShell. They match the start of a command, so run an install as a plain
   command of that form, with no environment-variable prefix and not inside a script.
2. Check the exact package name. Look-alike names are a common attack: `fitz` on PyPI
   is an unrelated package; PyMuPDF is `pymupdf`.
3. List what would be installed first: `pip install --dry-run --report report.json <name>`.
   Question any dependency the task does not need.
4. Install wheels only (`--only-binary :all:`). Source distributions run build code at
   install time.
5. Pin the exact version with its hashes in a requirements file and install with
   `pip install --require-hashes -r requirements.txt`. The SHA-256 of each file is in
   `https://pypi.org/pypi/<name>/<version>/json`.
6. Choose a version released at least two weeks ago (upload dates are in the same JSON).
7. Install into a venv or a scratchpad folder, never the system or QGIS Python, and
   delete it after use. Run code that reads downloaded files with `python -I`.
8. Check for known vulnerabilities: the `vulnerabilities` field of the same JSON lists
   them for that version.

The installers available on the machine are in `CLAUDE.local.md` when present.
