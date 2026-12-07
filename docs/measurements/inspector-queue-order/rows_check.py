# Main thread lag while one 200 km circle reads with its window open, the window updating on every store update.
# `closed` reads with the window closed; `no-motion` turns CSS animations and transitions off.
# Prints the read's time, the main thread's lag (setInterval at 50 ms), the store updates and the tiler requests.
#   python -I rows_check.py <plan.json> [closed] [no-motion]
#   python -I scripts/firefox-bidi/add-helpers.py <plan.json> <plan-helpers.json>
#   node scripts/firefox-bidi/drive.mjs <plan-helpers.json>
import json
import sys

timed = r"""
(async () => {
  const id = 'rows200';
  let lag = 0, worst = 0, last = performance.now(), updates = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    const late = now - last - 50;
    if (late > 0) { lag += late; worst = Math.max(worst, late); }
    last = now;
  }, 50);
  const unsubscribe = inspectorStore().subscribe(() => { updates++; });
  const t0 = performance.now();
  addCircle(id, [40, -30], 200000, %s);
  while (results(id)?.status !== 'ready') await sleep(200);
  clearInterval(timer);
  unsubscribe();
  const entries = performance.getEntriesByType('resource').filter(e => e.startTime >= t0 && new URL(e.name).pathname.startsWith('/cog/'));
  return JSON.stringify({
    id, seconds: +((performance.now() - t0) / 1000).toFixed(1), lagS: +(lag / 1000).toFixed(1), worstMs: Math.round(worst),
    updates, requests: entries.length,
  });
})()"""

options = sys.argv[2:]
steps = [{'js': timed % ('false' if 'closed' in options else 'true'), 'wait': 100}]
if 'no-motion' in options:
    steps.insert(0, {'js': "(() => { const s = document.createElement('style'); "
                           "s.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }'; "
                           "document.head.append(s); return 'no motion' })()", 'wait': 100})

page = {
    'url': 'http://localhost:5173/', 'width': 1400, 'height': 900,
    'waitFor': "[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'shapesFeatures')",
    'waitForTimeout': 90000, 'delay': 9000,
    'steps': steps,
}
with open(sys.argv[1], 'w', encoding='utf-8') as f:
    json.dump({'pages': [page]}, f)
print('written', sys.argv[1])
