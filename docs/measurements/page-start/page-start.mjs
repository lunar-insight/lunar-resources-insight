// Times the start of the page on proxies started by serve.sh, which take turns. Each
// run is a first visit: headless Firefox with a new profile. Times come from the
// proxy's log and count from the request for the page.
//
//   node docs/measurements/page-start/page-start.mjs <folder> <runs> <port> [<port> ...]
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [folder, runs, ...ports] = process.argv.slice(2);
const driver = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/firefox-bidi/drive.mjs');
const plan = path.join(folder, 'page-start.json');
// From the first buttons to the end of the first view's tiles.
const SETTLE_MS = 6000;

function visit(port) {
  writeFileSync(plan, JSON.stringify({
    pages: [{
      url: `http://localhost:${port}/`,
      waitFor: "[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'shapesFeatures')",
      delay: SETTLE_MS,
    }],
  }));
  const { status, stdout, stderr } = spawnSync(process.execPath, [driver, plan], { encoding: 'utf8' });
  if (status !== 0) throw new Error(stdout + stderr);

  const lines = execFileSync('docker', ['logs', '--since', '60s', `page-start-${port}`], {
    encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'],
  }).split('\n').filter(line => line.startsWith('TIMING '));
  const requests = lines.map(line => {
    const [, end, seconds, code, , uri] = line.split(' ');
    return { end: end * 1000, begin: (end - seconds) * 1000, code: Number(code), uri };
  });
  const start = requests.filter(({ uri }) => uri === '/').at(-1).begin;
  const visited = requests.filter(({ begin }) => begin >= start);
  const under = prefix => visited.filter(({ uri }) => uri.startsWith(prefix));
  const ends = list => list.map(({ end }) => Math.round(end - start));
  const statistics = [...under('/cog/statistics'), ...under('/point-index/statistics.json')];
  const tiles = under('/cog/tiles/');
  const tiler = [...under('/cog/'), ...under('/colorMaps/')];
  return {
    statisticsMs: Math.max(...ends(statistics)),
    firstTileMs: Math.min(...ends(tiles)),
    lastTileMs: Math.max(...ends(tiles)),
    tiles: tiles.length,
    tilerRequests: tiler.length,
    tilerSeconds: Number((tiler.reduce((sum, { begin, end }) => sum + end - begin, 0) / 1000).toFixed(1)),
    failed: visited.filter(({ code }) => code >= 400).length,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
}

const results = new Map(ports.map(port => [port, []]));
for (let run = 1; run <= Number(runs); run++) {
  for (const port of ports) {
    const row = visit(port);
    results.get(port).push(row);
    console.log(port, JSON.stringify(row));
  }
}
for (const [port, rows] of results) {
  const medians = Object.keys(rows[0]).map(key => [key, median(rows.map(row => row[key]))]);
  console.log(`${port} median`, JSON.stringify(Object.fromEntries(medians)));
}
