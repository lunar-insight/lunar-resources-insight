---
name: tiler-scripts
description: Run a Python script against the planetcantile tiler container (docker exec), or clean up files it leaves in /tmp. Use when inspecting tiler behavior, tiles or point values from inside the container.
---

# Running scripts against the tiler

Pipe the script so nothing is written to the container:

```powershell
docker exec -i planetcantile-planetcantile-1 python - < script.py
```

Its root and `/data` are read-only and only `/tmp` is writable. Remove a file left in `/tmp` from PowerShell with a plain `docker exec planetcantile-planetcantile-1 rm -f /tmp/<file>`, which `.claude/settings.json` allows. An `rm` inside `sh -c` is blocked, since its script cannot be checked.
