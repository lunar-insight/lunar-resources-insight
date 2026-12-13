# Cost of each store update while one 200 km circle reads: the time from the update to the next timer task, split
# into updates adding a line's value and progress updates, and how often the window's rows render.
#   python -I update_check.py <plan.json> [closed] [no-rows]
#   python -I scripts/firefox-bidi/add-helpers.py <plan.json> <plan-helpers.json>
#   node scripts/firefox-bidi/drive.mjs <plan-helpers.json>
# `closed` reads with the window closed. `no-rows` skips counting row renders, for code without PendingLine.tsx.
# Row renders are counted by wrapping the render functions of the memoized DatasetLine and PendingLine, through
# the development server's modules; the URLs come from the served LayerList.tsx.
import json
import sys

count_rows = r"""
(async () => {
  const code = await (await fetch('/src/components/inspector/InspectorWindow/LayerList.tsx')).text();
  const url = name => code.match(new RegExp('from "([^"]*' + name + '[^"]*)"'))[1];
  const dataset = await import(url('/DatasetLine.tsx'));
  const pending = await import(url('/PendingLine.tsx'));
  window.renders = { dataset: 0, pending: 0 };
  const wrap = (memo, key) => {
    const inner = memo.type;
    memo.type = function (props) { window.renders[key]++; return inner(props); };
  };
  wrap(dataset.DatasetLine, 'dataset');
  wrap(pending.PendingLine, 'pending');
  return 'counting rows';
})()"""

timed = r"""
(async () => {
  const stat = { line: [], progress: [] };
  let lastCount = 0;
  const store = inspectorStore();
  const off = store.subscribe(() => {
    const r = store.get('m200');
    if (!r) return;
    const count = Object.keys(r.lines).length;
    const kind = count !== lastCount ? 'line' : 'progress';
    lastCount = count;
    const t = performance.now();
    setTimeout(() => stat[kind].push(performance.now() - t), 0);
  });
  addCircle('m200', [40, -30], 200000, %s);
  await waitReady('m200', 600000);
  await sleep(500);
  off();
  const sum = a => Math.round(a.reduce((s, x) => s + x, 0));
  const median = a => { const b = [...a].sort((x, y) => x - y); return Math.round(b[b.length >> 1]); };
  const summary = a => ({ n: a.length, sumMs: sum(a), medianMs: median(a) });
  return JSON.stringify({ line: summary(stat.line), progress: summary(stat.progress), renders: window.renders });
})()"""

options = sys.argv[2:]
steps = [{'js': timed % ('false' if 'closed' in options else 'true'), 'wait': 200}]
if 'no-rows' not in options:
    steps.insert(0, {'js': count_rows, 'wait': 200})

page = {
    'url': 'http://localhost:5173/', 'width': 1400, 'height': 900,
    'waitFor': "[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'shapesFeatures')",
    'waitForTimeout': 90000, 'delay': 9000,
    'steps': steps,
}
with open(sys.argv[1], 'w', encoding='utf-8') as f:
    json.dump({'pages': [page]}, f)
print('written', sys.argv[1])
