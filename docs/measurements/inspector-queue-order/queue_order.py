# Three circles drawn 20 s apart on one page, windows open: when each layer of each feature is done.
# Writes a drive.mjs plan; run it with the app helpers added:
#   python -I queue_order.py <plan.json>
#   python -I scripts/firefox-bidi/add-helpers.py <plan.json> <plan-helpers.json>
#   node scripts/firefox-bidi/drive.mjs <plan-helpers.json>
# Prints, per feature, the time from its drawing until its last layer is done, and until its
# single-read layers (those not read in strips) are done. Screenshot reading.png is taken 60 s in,
# with the three windows reading, and done.png at the end.
import json
import sys

FEATURES = [
    # id, center, radius in m, drawn at s
    ('c500', [40, 2], 500000, 0),
    ('c20', [40, 45], 20000, 20),
    ('c200', [70, 45], 200000, 40),
]

scenario = r"""
window.scenario = (async () => {
  const features = %s;
  const store = inspectorStore();
  const t0 = performance.now();
  const drawn = {}, doneAt = {}, readyAt = {};
  features.forEach(([id]) => { doneAt[id] = {}; });
  const unsubscribe = store.subscribe(() => {
    const now = performance.now();
    features.forEach(([id]) => {
      const r = store.get(id);
      if (!r || drawn[id] === undefined) return;
      Object.keys(r.lines).forEach(line => { doneAt[id][line] ??= now; });
      if (r.status === 'ready') readyAt[id] ??= now;
    });
  });
  for (const [id, center, radius, at] of features) {
    await sleep(Math.max(0, t0 + at * 1000 - performance.now()));
    drawn[id] = performance.now();
    addCircle(id, center, radius);
  }
  await until(() => features.every(([id]) => readyAt[id] !== undefined), 3600000);
  unsubscribe();
  const s = ms => +(ms / 1000).toFixed(1);
  return JSON.stringify(features.map(([id]) => {
    const r = store.get(id);
    const lines = Object.entries(r.lines);
    const strip = lines.filter(([, l]) => l.stats?.fullResolution);
    const single = lines.filter(([, l]) => !l.stats?.fullResolution);
    const last = list => s(Math.max(...list.map(([line]) => doneAt[id][line])) - drawn[id]);
    return {
      id, drawnS: s(drawn[id] - t0), completeS: s(readyAt[id] - drawn[id]),
      singleReads: single.length, singlesDoneS: last(single), stripReads: strip.length, stripsDoneS: last(strip),
      failed: lines.filter(([, l]) => l.failed).length,
      feo: r.lines.feo_kaguya_mi_shi2026?.stats?.mean,
    };
  }));
})(); 'started'"""

steps = [
    {'js': scenario % json.dumps(FEATURES), 'wait': 60000, 'shot': 'reading.png'},
    {'js': 'window.scenario', 'wait': 100},
]

page = {
    'url': 'http://localhost:5173/', 'width': 1400, 'height': 900,
    'waitFor': "[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'shapesFeatures')",
    'waitForTimeout': 90000, 'delay': 9000,
    'steps': steps,
    'shot': 'done.png',
}
with open(sys.argv[1], 'w', encoding='utf-8') as f:
    json.dump({'pages': [page]}, f)
print('written', sys.argv[1])
