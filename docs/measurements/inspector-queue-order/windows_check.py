# Open Inspector windows against reading time: one polygon read on an empty page, then again with 8 finished features open.
# The read polygon's window is open while it reads; the 8 others are ready.
# Prints, for each read, its time, the main thread's lag (setInterval at 50 ms) and the tiler requests it made.
#   python -I windows_check.py <plan.json>
#   python -I scripts/firefox-bidi/add-helpers.py <plan.json> <plan-helpers.json>
#   node scripts/firefox-bidi/drive.mjs <plan-helpers.json>
import json
import sys

timed = r"""
(async () => {
  const id = '%s';
  let lag = 0, worst = 0, last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const late = now - last - 50;
    if (late > 0) { lag += late; worst = Math.max(worst, late); }
    last = now;
  }, 50);
  const t0 = performance.now();
  addPolygon(id, [[20.3, 10], [20.7, 10], [20.7, 10.3], [20.3, 10.3]]);
  while (results(id)?.status !== 'ready') await sleep(200);
  clearInterval(timer);
  const entries = performance.getEntriesByType('resource').filter(e => e.startTime >= t0 && new URL(e.name).pathname.startsWith('/cog/'));
  return JSON.stringify({
    id, seconds: +((performance.now() - t0) / 1000).toFixed(1), lagS: +(lag / 1000).toFixed(1), worstMs: Math.round(worst),
    requests: entries.length, slowestRequestS: +(Math.max(...entries.map(e => e.duration)) / 1000).toFixed(2),
    sumRequestS: +(entries.reduce((s, e) => s + e.duration, 0) / 1000).toFixed(1),
  });
})()"""

# 5 km circles at 20°N, 3° apart
small = [[30 + 3 * i, 20] for i in range(8)]
steps = [{'js': timed % 'alone', 'wait': 100}]
steps += [{'js': f"(async () => {{ addCircle('s{i}', {json.dumps(c)}, 5000); "
                 f"while (results('s{i}')?.status !== 'ready') await sleep(200); return 's{i}' }})()", 'wait': 100}
          for i, c in enumerate(small)]
steps += [{'js': timed % 'with8', 'wait': 100, 'shot': 'with8.png'}]

page = {
    'url': 'http://localhost:5173/', 'width': 1400, 'height': 900,
    'waitFor': "[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'shapesFeatures')",
    'waitForTimeout': 90000, 'delay': 9000,
    'steps': steps,
}
with open(sys.argv[1], 'w', encoding='utf-8') as f:
    json.dump({'pages': [page]}, f)
print('written', sys.argv[1])
