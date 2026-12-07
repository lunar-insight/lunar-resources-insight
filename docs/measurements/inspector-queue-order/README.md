# Inspector queue order between features

When each feature's statistics are done when several shapes read at once, under
two orders of the shared area queue (`RequestQueue(4)`): arrival order with each
feature's requests in list order, and a fair share of slot time between
features with single reads ahead of strip reads inside a feature. Also the
main thread cost of a shape's window listing its lines while they compute.

## Findings

**A fair share of slot time lets a small shape finish next to a large one.**
A 20 km circle drawn 20 s after a 500 km circle is done in 15 s instead of
5:03, and a 200 km circle drawn 40 s after it in 2:17 instead of 6:00. The
500 km circle ends 41 s later, 6:00 against 5:19, as it shares the slots with
the others; the total work is the same.

**Single reads first give every feature its 36 single-read layers within
seconds.** 7 to 12 s from drawing for each of the three circles, against 3:05
to 5:59 in arrival order. The 11 strip layers follow.

**The values do not change.** The FeO means of the three circles are equal to
the last digit under both orders.

**The disk cache barely matters here.** Cold and warm runs of arrival order
differ by under 10 s per feature: the strip reads are bound by the tiler's CPU.

**A shape's window listing its lines costs main thread time while it reads.**
Each row renders only when its own line changes: over a 200 km read, the 47
done rows rendered once each and the pending rows 200 times over 204 store
updates. The list's render takes 5 ms per update (median, React development
build), and the window's layout, now 47 rows high, adds a few more. Over the
200 km read the main thread lag was 6.5 to 7.0 s against 3.6 s with the
single "Computing" block, and 3.3 s with the window closed. The reading time
does not change.

## Environment

- Windows 10, headless Firefox driven by `scripts/firefox-bidi/drive.mjs`,
  window 1400 × 900, each feature's Inspector window open.
- Development server (Vite, React development build) on port 5173; tiler
  (planetcantile, 4 workers) and terrain in Docker on the same machine.
- 47 Inspector lines: 36 read in one request each, 11 in strips (Shi 2026 and
  Lemelin 2016).

## Reproducing

```
python -I queue_order.py <scratch>\plan.json
python -I ..\..\..\scripts\firefox-bidi\add-helpers.py <scratch>\plan.json <scratch>\plan_helpers.json
node ..\..\..\scripts\firefox-bidi\drive.mjs <scratch>\plan_helpers.json
```

`queue_order.py` draws a 500 km circle at 2°N 40°E, a 20 km circle at 45°N
40°E 20 s later and a 200 km circle at 45°N 70°E 40 s after the first, on one
page. For each feature it prints the time from its drawing until its last
layer is done (`completeS`), until its single-read layers are done
(`singlesDoneS`) and until its strip layers are done (`stripsDoneS`), with its
FeO mean. It saves `reading.png` 60 s in and `done.png` at the end.

`rows_check.py` reads one 200 km circle at 30°S 40°E with its window open and
prints the main thread's lag; `closed` keeps the window closed, `no-motion`
turns CSS animations and transitions off. `update_check.py` reads the same
circle and prints the time from each store update to the next timer task,
split into updates adding a value and progress updates, and the renders of
the window's rows; `no-rows` runs it on code without `PendingLine.tsx`.
`windows_check.py` is the open windows check of `read-cap-accuracy`, copied
here: a small polygon read on an empty page, then with 8 finished windows open.

React's profiler figures come from a temporary `<Profiler>` around the window
and around `LayerList` in `InspectorWindow.tsx`, its `onRender` durations
collected in the page during the `update_check.py` read.

## 2026-12-07

### Queue order

`queue_order.py`. Arrival order is the code at `f1a7f912`: the queue runs
requests in the order they were queued, and a feature's lines queue in list
order. Fair share is the new queue: a free slot goes to the feature that has
used the slots for the least time, a feature starts level with the least served
one still reading, and strip requests wait behind the feature's other requests.
Times in minutes from the feature's drawing.

| Feature | Arrival, cold: complete | Arrival, cold: single reads | Arrival, warm: complete | Arrival, warm: single reads | Fair share, warm: complete | Fair share, warm: single reads |
|---|---|---|---|---|---|---|
| 500 km, 0:00 | 5:23 | 3:13 | 5:19 | 3:05 | 6:00 | 0:12 |
| 20 km, 0:20 | 5:07 | 5:05 | 5:03 | 5:01 | 0:15 | 0:07 |
| 200 km, 0:40 | 6:02 | 5:54 | 6:00 | 5:59 | 2:17 | 0:10 |

FeO means, every run: 13.9489 (500 km), 10.6897 (20 km), 5.9540 (200 km). No
failed line. Cold: the first run after Docker started. Warm: the same areas
read again.

### Main thread

`rows_check.py`, a 200 km circle at 30°S 40°E, warm. Lag is the time the page's
main thread held back a 50 ms timer, summed over the read.

`closed` and `no-motion` as listed.

| Code | Window | Read | Lag (worst) | Store updates |
|---|---|---|---|---|
| Arrival order, "Computing" block | Open | 75.2 s, 67.4 s | 3.6 s (0.69 s), 3.6 s (0.70 s) | 150 |
| Fair share, rows as they arrive | Open | 77.1 s, 71.2 s | 7.0 s (0.75 s), 6.5 s (0.83 s) | 204 |
| Fair share, rows as they arrive | Open, CSS animations off | 69.0 s | 5.9 s (0.74 s) | 204 |
| Fair share | Closed | 74.9 s | 3.3 s (0.57 s) | 204 |

The new code has more updates: a line also updates when its first request for
pixels starts.

`update_check.py`, the same circle: per store update, the time from the update
to the next timer task (median, ms). Arrival order with `no-rows`.

| Code | Window | Update adding a value | Progress update |
|---|---|---|---|
| Arrival order | Open | 19 | 18 |
| Fair share | Open | 50 to 54 | 32 to 35 |
| Fair share | Closed | 16 | 18 |

With the window open, the 47 done rows rendered 47 times in all and the pending
rows 200 times, over 204 updates. React's profiler on the fair share code,
window open: the window rendered 242 times, 11 ms median, of which the list
5 ms median.

`windows_check.py`, warm:

| Code | Read | Time | Lag (worst) | Requests, summed duration |
|---|---|---|---|---|
| Arrival order | Empty page | 12.9 s | 1.5 s (0.76 s) | 159, 70.0 s |
| Arrival order | 8 windows open | 5.5 s | 2.7 s (1.58 s) | 65, 11.2 s |
| Fair share | Empty page | 12.8 s | 2.6 s (0.46 s) | 159, 62.8 s |
| Fair share | 8 windows open | 5.1 s | 2.9 s (0.64 s) | 65, 11.5 s |
