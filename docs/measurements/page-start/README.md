# Page start

Time from opening the page to the first view of the Moon, on a first visit and in the
production setup.

## Findings

- With the whole file statistics read from `statistics.json`, the first tile arrives
  about 2 s sooner and the whole first view about 1.6 s sooner than with one tiler
  request per layer.
- The basemap needs no statistics. Its tiles came late because the browser opens 6
  connections to the proxy, and the 56 statistics requests took them first.
- The tiler receives 74 requests at start in place of 130.
- The values are the tiler's: no difference in any field of the 79 rasters.

## Method

`serve.sh` makes a production build and serves it with `nginx.conf`, which caches no
tiler answer. `page-start.mjs` opens the page in headless Firefox with a new profile
and reads the times in the proxy's log. The versions compared take turns. The browser,
the proxy and the tiler share one machine, so the network adds nothing; the development
server is stopped, since its file polling slows the tiler.

```
git archive <commit> src nginx.conf | tar -x -C <old source>
sh docs/measurements/page-start/serve.sh build <old folder> <old source>
sh docs/measurements/page-start/serve.sh build <new folder>
sh docs/measurements/page-start/serve.sh start <old folder> 5174 <old source>
sh docs/measurements/page-start/serve.sh start <new folder> 5176
node docs/measurements/page-start/page-start.mjs <new folder> 4 5174 5176
sh docs/measurements/page-start/serve.sh stop
```

`node --env-file=.env scripts/generate-statistics.mjs --check` compares every
statistic with the tiler's answer.

## 2026-12-22: statistics from a file

Windows 10, Docker Desktop, rasters on a hard drive, titiler 2.5.0, rio-tiler 9.6.1.
"Before" is commit `88375420`. Milliseconds from the request for the page, medians of 4
visits, two series.

| | Before | With `statistics.json` |
|---|---|---|
| Statistics received | 4235 / 4106 | 967 / 982 |
| First tile | 4534 / 4305 | 2286 / 2329 |
| Last of the 26 tiles | 7928 / 7855 | 6240 / 6300 |
| Tiler requests | 130 | 74 |
| Their durations, summed | 24.3 s / 23.4 s | 8.8 s / 8.8 s |

One of the 8 visits with the file was slow from the start, before the app's first
request (2.4 s in place of 1 s), with a first tile at 7.6 s. The second series shows no
such visit.
