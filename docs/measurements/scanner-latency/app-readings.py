"""Writes a plan for scripts/firefox-bidi/drive.mjs that times the scanner in the app.

The page calls the app's own scanner service, pointValueService. Held readings go
to 20 fixed positions per set of layers, each read once before it is timed: time
from holdAt() to the values, and the /stac/point requests sent. Then the mouse
moves over the globe for 3 seconds and the readings are counted. The last line
holds every value read, to compare two runs.

Run from the repository root, with the development stack running:

  python docs/measurements/scanner-latency/app-readings.py plan.json [large]
  python scripts/firefox-bidi/add-helpers.py plan.json run.json
  node scripts/firefox-bidi/drive.mjs run.json

`large` times the sets that hold the Shi 2026 Kaguya MI files, and the moves with
polar and large files.
"""

import json
import random
import sys

COARSE = [
    "hydrogen_abundance_lawrence", "thorium_grs_wilson", "thorium5d",
    "uranium_2d_prettyman2006", "titanium5d", "silicon_ch2_class",
]
MIXED = COARSE + [
    "iron5d", "samarium2d", "magnesium_ch2_class", "ironhd",
    "plagioclase_kaguya_mi_lemelin2016", "sio2_kaguya_mi_shi2026",
]
ONE_LARGE = COARSE + ["sio2_kaguya_mi_shi2026"]
# These two names stand for every file whose name contains them.
POLAR = COARSE + ["north_pole"]
SEVEN_LARGE = COARSE + ["shi2026"]

rng = random.Random(69)


def positions(south, north):
    return [[round(rng.uniform(-177, 179), 4), round(rng.uniform(south, north), 4)] for _ in range(20)]


SETUP = """(async () => {
  const { pointValueService: service } = await import('/src/services/PointValueService.ts');
  const { layersConfig, pointIndexAssetKey } = await import('/src/geoConfigExporter.ts');
  window.svc = service;
  window.values = {};
  const files = Object.entries(layersConfig.layers).flatMap(([id, config]) =>
    [[id, config.filename], ...(config.variants ?? []).map(variant => [id, variant.filename])]);
  // Layer ids of the named files. A file that is only a variant becomes its layer's active file.
  window.layerIds = names => {
    const used = new Map();
    for (const name of names) {
      const several = ['north_pole', 'shi2026'].includes(name);
      const matches = files.filter(([, file]) => several
        ? pointIndexAssetKey(file).includes(name) : pointIndexAssetKey(file) === name);
      if (matches.length === 0) throw new Error('no layer for ' + name);
      for (const [id, file] of several ? matches : matches.slice(0, 1)) {
        if (used.has(id)) throw new Error('two files for ' + id);
        used.set(id, file);
      }
    }
    used.forEach((file, id) => service.updateActiveFilename(id, file));
    return [...used.keys()];
  };
  const surface = ([lon, lat]) => {
    const [a, b, r] = [lon * Math.PI / 180, lat * Math.PI / 180, 1737400];
    return { x: r * Math.cos(b) * Math.cos(a), y: r * Math.cos(b) * Math.sin(a), z: r * Math.sin(b) };
  };
  window.reading = position => new Promise(done => {
    const start = performance.now();
    const unsubscribe = service.onValuesUpdate(data => {
      if (data.isPaused) return;
      unsubscribe();
      done([performance.now() - start, data]);
    });
    service.holdAt(surface(position));
  });
  window.sent = () => performance.getEntriesByType('resource').filter(e => e.name.includes('/stac/point/')).length;
  service.start();
  return 'viewer ' + Boolean(service.viewer);
})()"""

HELD = """(async () => {
  const out = [];
  for (const [name, names, positions] of SETS) {
    svc.setSelectedLayers(layerIds(names));
    await sleep(800);
    for (const position of positions) await reading(position);
    const times = [];
    const unavailable = new Set();
    let requests = 0;
    values[name] = [];
    for (const position of positions) {
      const before = sent();
      const [ms, data] = await reading(position);
      await sleep(20);
      requests += sent() - before;
      times.push(ms);
      data.unavailableLayerIds.forEach(id => unavailable.add(id));
      values[name].push(data.values);
    }
    times.sort((a, b) => a - b);
    out.push({ set: name, layers: svc.selectedLayers.length, median_ms: +times[10].toFixed(1),
      p90_ms: +times[17].toFixed(1), requests, unavailable: [...unavailable] });
  }
  svc.releaseHold(svc.holdToken);
  return JSON.stringify(out);
})()"""

WATCH = """(async () => {
  await lookAt(VIEW);
  svc.setSelectedLayers(layerIds(NAMES));
  await sleep(1000);
  window.updates = [];
  window.failed = 0;
  window.stopWatching?.();
  window.stopWatching = svc.onValuesUpdate(data => {
    if (data.isPaused) return;
    updates.push(performance.now());
    failed += data.unavailableLayerIds.length > 0;
  });
  return 'watching';
})()"""

COUNT = """JSON.stringify({ move: NAME, layers: svc.selectedLayers.length, updates: updates.length, failed,
  per_second: +(1000 * (updates.length - 1) / (updates.at(-1) - updates[0])).toFixed(1) })"""


def move(name, names, view, passes):
    """The path is run once untimed, so that the timed passes find the large files in the disk cache."""
    path = [{"move": [650, 400, 200], "wait": 700}, {"js": "updates = []; failed = 0; 'start'", "wait": 50},
            {"move": [850, 500, 3000], "wait": 600}]
    steps = [{"js": WATCH.replace("VIEW", view).replace("NAMES", json.dumps(names)), "wait": 100}, *path]
    for number in range(1, passes + 1):
        count = COUNT.replace("NAME", json.dumps(f"{name}, pass {number}"))
        steps += [*path, {"js": count, "wait": 50}]
    return steps


def main(plan, large):
    equator, pole = "10, 5, 1500000", "10, 78, 400000"
    # Every set is drawn on each run, so both variants keep their positions.
    held = [["6 coarse", COARSE, positions(-85, 85)], ["12 mixed", MIXED, positions(-48, 48)],
            ["6 coarse + 4 polar", POLAR, positions(62, 85)]]
    held_large = [["6 coarse + 1 large", ONE_LARGE, positions(-48, 48)],
                  ["6 coarse + 7 large", SEVEN_LARGE, positions(-48, 48)]]
    if large:
        sets = held_large
        moves = [("6 coarse + 4 polar", POLAR, pole), ("6 coarse + 1 large", ONE_LARGE, equator),
                 ("6 coarse + 7 large", SEVEN_LARGE, equator)]
    else:
        sets = held
        moves = [("6 coarse", COARSE, equator), ("12 mixed", MIXED, equator)]

    steps = [{"js": SETUP, "wait": 500}, {"js": HELD.replace("SETS", json.dumps(sets)), "wait": 200}]
    for name, names, view in moves:
        steps += move(name, names, view, 2)
    steps.append({"js": "svc.stop(); 'VALUES ' + JSON.stringify(values)", "wait": 100})
    page = {
        "url": "http://localhost:5173/", "width": 1400, "height": 900, "delay": 8000,
        "waitFor": "[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'shapesFeatures')",
        "waitForTimeout": 90000, "steps": steps,
    }
    with open(plan, "w", encoding="utf-8") as file:
        json.dump({"pages": [page]}, file, indent=1)


if __name__ == "__main__":
    main(sys.argv[1], "large" in sys.argv[2:])
