"""Writes a plan for scripts/firefox-bidi/drive.mjs that times the scanner in the app,
the polar and large layers read by the tiler and by the point service in turn.

The page calls the app's own scanner service, pointValueService. The two variants differ
only by its list of the point service's rasters, emptied for the tiler. Held readings go
to positions drawn from the seed, half of them for each variant: time from holdAt() to
the values, at a position not read before, then at the same position again. Then the
mouse moves over the globe for 3 seconds and the readings are counted, each variant over
its own area, twice.

Run from the repository root, with the development stack running and the disk of the
rasters idle. A seed already used finds its blocks in the disk cache:

  python docs/measurements/scanner-latency/point-service-readings.py plan.json <seed>
  python scripts/firefox-bidi/add-helpers.py plan.json run.json
  node scripts/firefox-bidi/drive.mjs run.json
"""

import json
import random
import sys

COARSE = [
    "hydrogen_abundance_lawrence", "thorium_grs_wilson", "thorium5d",
    "uranium_2d_prettyman2006", "titanium5d", "silicon_ch2_class",
]
LARGE = [f"{oxide}_kaguya_mi_shi2026" for oxide in ("sio2", "mgo", "tio2")]
# These two names stand for every file whose name contains them.
SEVEN_LARGE, POLAR = "shi2026", "north_pole"
SETS = [
    ("1 large", LARGE[:1]), ("2 large", LARGE[:2]), ("3 large", LARGE), ("7 large", [SEVEN_LARGE]),
    ("6 coarse + 7 large", [*COARSE, SEVEN_LARGE]), ("4 polar", [POLAR]),
]
MOVES = [("1 large", LARGE[:1]), ("7 large", [SEVEN_LARGE])]
POSITIONS = 22

SETUP = """(async () => {
  const { pointValueService: service } = await import('/src/services/PointValueService.ts');
  const { layersConfig, pointIndexAssetKey } = await import('/src/geoConfigExporter.ts');
  window.svc = service;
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
      for (const [id, file] of several ? matches : matches.slice(0, 1)) used.set(id, file);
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
      done([performance.now() - start, data.unavailableLayerIds.length]);
    });
    service.holdAt(surface(position));
  });
  window.median = times => Math.round([...times].sort((a, b) => a - b)[times.length >> 1]);
  service.start();
  await lookAt(10, 5, 1500000);
  await until(() => service.indexAssetKeys, 10000);
  const rasters = service.pointServiceKeys;
  window.readWith = variant => { service.pointServiceKeys = variant === 'service' ? rasters : new Set(); };
  return 'rasters of the point service: ' + rasters.size;
})()"""

# The first reading of each variant is not counted. The order tiler, service, service,
# tiler gives both the same share of any drift.
HELD = """(async () => {
  const layers = layerIds(NAMES);
  svc.setSelectedLayers(layers);
  await sleep(700);
  const positions = POSITIONS;
  for (const variant of ['tiler', 'service']) { readWith(variant); await reading(positions.pop()); }
  const times = {};
  let unavailable = 0;
  for (const pass of ['new', 'again']) {
    for (const [i, position] of positions.entries()) {
      const variant = ['tiler', 'service', 'service', 'tiler'][i % 4];
      readWith(variant);
      const [ms, failed] = await reading(position);
      (times[`${pass}, ${variant}`] ??= []).push(ms);
      unavailable += failed;
      await sleep(30);
    }
  }
  const medians = Object.fromEntries(Object.entries(times).map(([name, list]) => [name, median(list)]));
  return JSON.stringify({ set: SET, layers: layers.length, ...medians, unavailable });
})()"""

WATCH = """svc.releaseHold(svc.holdToken); window.updates = []; window.failed = 0;
svc.onValuesUpdate(data => {
  if (data.isPaused) return;
  updates.push(performance.now());
  failed += data.unavailableLayerIds.length > 0;
}); 'watching'"""

VIEW = """(async () => {
  readWith(VARIANT);
  svc.setSelectedLayers(layerIds(NAMES));
  await lookAt(AREA);
  await until(() => viewer().scene.globe.tilesLoaded, 15000);
  await sleep(700);
  return 'ready';
})()"""

COUNT = """JSON.stringify({ move: SET, variant: VARIANT, pass: PASS, readings: updates.length, failed,
  per_second: +(1000 * (updates.length - 1) / (updates.at(-1) - updates[0])).toFixed(1),
  request_ms: median(performance.getEntriesByType('resource')
    .filter(e => /\\/(points|stac\\/point)\\//.test(e.name)).map(e => e.duration)) })"""


def fill(script, **values):
    for name, value in values.items():
        script = script.replace(name, json.dumps(value))
    return script


def main(plan, seed):
    rng = random.Random(seed)
    steps = [{"js": SETUP, "wait": 1500}]
    for name, names in SETS:
        south, north = (66, 85) if POLAR in names else (-48, 48)
        positions = [[round(rng.uniform(-177, 179), 4), round(rng.uniform(south, north), 4)] for _ in range(POSITIONS)]
        steps.append({"js": fill(HELD, NAMES=names, POSITIONS=positions, SET=name), "wait": 50})

    steps.append({"js": WATCH, "wait": 50})
    for number, (name, names) in enumerate(MOVES):
        for variant in ("tiler", "service") if number % 2 == 0 else ("service", "tiler"):
            area = f"{rng.uniform(-170, 170):.2f}, {rng.uniform(-35, 35):.2f}, 1500000"
            steps.append({"js": fill(VIEW, VARIANT=variant, NAMES=names).replace("AREA", area), "wait": 300})
            for turn in ("new", "again"):
                steps += [
                    {"move": [650, 400, 100], "wait": 500},
                    {"js": "svc.enableMouseTracking(); updates.length = 0; failed = 0; performance.clearResourceTimings(); 'start'", "wait": 20},
                    {"move": [850, 500, 3000], "wait": 400},
                    {"js": fill(COUNT, SET=name, VARIANT=variant, PASS=turn), "wait": 20},
                ]
    steps.append({"js": "svc.stop(); 'end'", "wait": 50})
    page = {
        "url": "http://localhost:5173/", "width": 1400, "height": 900, "delay": 6000,
        "waitFor": "[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'shapesFeatures')",
        "waitForTimeout": 90000, "steps": steps,
    }
    with open(plan, "w", encoding="utf-8") as file:
        json.dump({"pages": [page]}, file, indent=1)


if __name__ == "__main__":
    main(*sys.argv[1:3])
