---
name: check-app
description: Check a change in the running app, or a component with real or fixed data, with the headless Firefox driver scripts/firefox-bidi/drive.mjs (page JavaScript, clicks on the Cesium globe, screenshots). Use when a change must be verified in the browser.
---

# Checking the app

Use `scripts/firefox-bidi/drive.mjs`. It controls a headless Firefox from a JSON plan: wait until the page is ready, run JavaScript, click (on the Cesium globe too) and take screenshots. Its `README.md` describes the plan, and the page helpers of `app-helpers.js` (camera, features at exact coordinates, Inspector results), which `add-helpers.py` adds to a plan.

```
node scripts/firefox-bidi/drive.mjs <scratchpad>/plan.json
```

The development server at `https://localhost:5173/` comes from `docker compose up` (the driver accepts its certificate) and serves `src`, `public` and `index.html` from read-only mounts, so the app shows saved changes at once. To check a component with fixed data, add a temporary page in `src/scratch/` (git-ignored), open it at `https://localhost:5173/src/scratch/<name>.html`, and delete it after the check. The driver's Firefox cannot reach any address other than localhost. Keep plans and screenshots in the scratchpad. For a static HTML file, the `html-screenshot` skill is enough.
