# Shape statistics in the running app: circles and a concave polygon on Shi FeO, read in strips.
# Writes a drive.mjs plan; run it with the app helpers added:
#   python -I app_check.py <plan.json> [feature id, to read that one only]
#   python -I scripts/firefox-bidi/add-helpers.py <plan.json> <plan-helpers.json>
#   node scripts/firefox-bidi/drive.mjs <plan-helpers.json>
# Each feature reads every Inspector layer; the time is until all its lines are done.
import json
import sys

helpers = r"""
(() => {
  window.statLog = [];
  const realFetch = window.fetch;
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/cog/statistics') && init?.body) {
      const body = JSON.parse(init.body);
      const entry = { url, features: body.type === 'FeatureCollection' ? body.features.length : 1, bytes: init.body.length };
      window.statLog.push(entry);
      const response = await realFetch(input, init);
      entry.status = response.status;
      return response;
    }
    return realFetch(input, init);
  };
  const summary = (id, started) => {
    const r = results(id);
    const lines = Object.values(r.lines);
    const stats = id => {
      const s = r.lines[id]?.stats;
      return s && {
        mean: +s.mean.toFixed(4), coverage: +s.coverage.toFixed(2), p15: +s.p15.toFixed(3),
        median: +s.median.toFixed(3), p85: +s.p85.toFixed(3), full: s.fullResolution === true,
      };
    };
    const feo = window.statLog.filter(e => e.url.includes('feo_kaguya_mi_shi2026'));
    window.statLog = [];
    return JSON.stringify({
      id, status: r.status, seconds: +((performance.now() - started) / 1000).toFixed(1),
      lines: lines.length, failedLines: lines.filter(l => l.failed).length,
      fullResolution: lines.filter(l => l.stats?.fullResolution).length,
      feo: stats('feo_kaguya_mi_shi2026'), tio2: stats('tio2_kaguya_mi_shi2026'),
      feoGroundKm2: r.lines.feo_kaguya_mi_shi2026?.stats && r.lines.feo_kaguya_mi_shi2026.stats.coverage * r.areaKm2 / 100,
      feoRequests: feo.length, feoStrips: feo.reduce((s, e) => s + e.features, 0),
      largestBodyKB: +(Math.max(0, ...feo.map(e => e.bytes)) / 1024).toFixed(1),
      statuses: [...new Set(feo.map(e => e.status))],
    });
  };
  window.circleLine = async (id, center, radius, timeout = 900000) => {
    const started = performance.now();
    addCircle(id, center, radius);
    await waitReady(id, timeout);
    return summary(id, started);
  };
  window.polygonLine = async (id, vertices, timeout = 900000) => {
    const started = performance.now();
    addPolygon(id, vertices);
    await waitReady(id, timeout);
    return summary(id, started);
  };
  return 'helpers';
})()"""

# A cup open to the north, and its three boxes read alone: their means merged by ground must match the cup
cup = [[20, 10], [21, 10], [21, 11], [20.7, 11], [20.7, 10.3], [20.3, 10.3], [20.3, 11], [20, 11]]
boxes = {
    'west': [[20, 10], [20.3, 10], [20.3, 11], [20, 11]],
    'east': [[20.7, 10], [21, 10], [21, 11], [20.7, 11]],
    'base': [[20.3, 10], [20.7, 10], [20.7, 10.3], [20.3, 10.3]],
}

only = sys.argv[2] if len(sys.argv) > 2 else None
steps = [
    {'js': helpers, 'wait': 100},
    {'js': "circleLine('c20_45N', [40, 45], 20000)", 'wait': 200},
    {'js': "circleLine('c100_30S', [40, -30], 100000)", 'wait': 200},
    {'js': "circleLine('c200_60S', [40, -60], 200000)", 'wait': 200},
    {'js': "circleLine('c200_45N', [40, 45], 200000)", 'wait': 200},
    {'js': f"polygonLine('cup', {json.dumps(cup)})", 'wait': 200},
    *[{'js': f"polygonLine('cup_{name}', {json.dumps(v)})", 'wait': 200} for name, v in boxes.items()],
    {'js': "circleLine('c150_180', [180, 30], 150000)", 'wait': 200},
    # The progress bar while a large circle reads
    {'js': "addCircle('c500_2N', [40, 2], 500000); 'added'", 'wait': 8000, 'shot': 'progress.png'},
    {'js': "(async () => { const t = performance.now(); await waitReady('c500_2N', 900000); "
           "return JSON.stringify({ id: 'c500_2N', secondsAfterShot: +((performance.now() - t) / 1000).toFixed(1), "
           "feo: results('c500_2N').lines.feo_kaguya_mi_shi2026.stats.mean }) })()", 'wait': 200},
    {'js': "requests('/cog/statistics')", 'wait': 100},
]
if only:
    # One feature only, by its id: the helpers, that step and the request count
    steps = [steps[0], *[step for step in steps if f"'{only}'" in step['js']], steps[-1]]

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
