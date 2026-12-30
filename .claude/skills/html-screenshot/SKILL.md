---
name: html-screenshot
description: Take a screenshot of a static local HTML file with headless Firefox. Use when a standalone HTML page needs to be checked visually and the running app is not involved.
---

# HTML screenshots

Take the screenshot with headless Firefox, without Chrome, Edge, or Playwright. The Firefox and repository paths of the machine are in `CLAUDE.local.md` when present. On Windows, from PowerShell:

```powershell
Start-Process -FilePath "<firefox.exe>" -ArgumentList @("--headless", "--no-remote", "--profile", "<scratchpad>\ff-profile", "--window-size=1500,2400", "--screenshot", "<scratchpad>\out.png", "file:///<repo with forward slashes>/<path>.html") -Wait
```

From Git Bash on Windows, Firefox called directly returns at once and writes no file; use the PowerShell command.

On Linux, call Firefox directly (not yet tested):

```bash
firefox --headless --no-remote --profile "<scratchpad>/ff-profile" --window-size=1500,2400 --screenshot "<scratchpad>/out.png" "file://<repo>/<path>.html"
```

A separate profile keeps it from clashing with a running Firefox; if a run writes nothing, a leftover `parent.lock` in the profile is the usual cause, and a new profile folder fixes it. The screenshot covers the window size only: raise the height to see a section further down. Each screenshot read stays in the conversation and costs tokens on every later turn, so crop it to the section being checked (`System.Drawing` in PowerShell, Pillow in Python) before reading it, and do not reread earlier ones.

To check the running app instead, use the `check-app` skill.
