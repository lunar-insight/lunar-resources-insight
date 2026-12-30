// Point service: values of the polar and large rasters at one position, for the scanner.
//
//   GET /points/{lon},{lat}?assets=a&assets=b
//     {"values": {"a": 12.5, "b": null}, "unavailable": ["c"]}
//     degrees; null is no data, `unavailable` names the rasters that could not be read
//   GET /health   the state of each raster; the proxy does not pass it
//
//   DATA_PATH       raster directory, /data by default
//   PARALLEL_READS  blocks read from the disk at once: 1 (default) for a hard drive, more for an SSD
//   PORT            8080 by default

import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { Rasters } from './rasters.mjs';

const NUMBER = String.raw`(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)`;
const POINT_PATH = new RegExp(`^/points/${NUMBER},${NUMBER}$`);

async function answer(rasters, method, target) {
  if (method !== 'GET') return [405, { error: 'only GET' }];
  // The path is matched as received. URL() would turn /points/..\health, which the proxy
  // passes, into /health.
  const [, path, query] = /^([^?]*)\??(.*)$/s.exec(target);
  if (path === '/health') return [200, rasters.health()];

  const point = POINT_PATH.exec(path);
  if (!point) return [404, { error: 'unknown path' }];
  const [lon, lat] = [Number(point[1]), Number(point[2])];
  const keys = new URLSearchParams(query).getAll('assets');
  if (Math.abs(lon) > 180 || Math.abs(lat) > 90 || keys.length === 0) return [400, { error: 'bad position or no assets' }];
  if (rasters.isBusy) return [503, { error: 'too many readings' }];
  return [200, await rasters.valuesAt(keys, lon, lat)];
}

export function createServer(rasters) {
  const server = http.createServer(async (request, response) => {
    const [status, body] = await answer(rasters, request.method, request.url).catch(() => [500, { error: 'failed' }]);
    const text = JSON.stringify(body);
    response.writeHead(status, {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(text),
      'Cache-Control': 'no-store',
    });
    response.end(text);
  });
  // Above the 60 s nginx keeps a connection, so nginx never reuses one this side has closed.
  server.keepAliveTimeout = 65000;
  return server;
}

/** Opens the rasters, then listens. Resolves to the server. */
export async function start({ DATA_PATH = '/data', PARALLEL_READS = '1', PORT = '8080' }) {
  const parallelReads = Number(PARALLEL_READS);
  if (!Number.isInteger(parallelReads) || parallelReads < 1) throw new Error(`PARALLEL_READS is "${PARALLEL_READS}"`);

  const rasters = new Rasters({ dataPath: DATA_PATH, parallelReads });
  await rasters.start();
  const server = createServer(rasters);
  server.on('close', () => rasters.close());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(Number(PORT), '0.0.0.0', resolve);
  });
  console.log(`listening on port ${server.address().port}, ${parallelReads} blocks read at once`);
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // The first process of a container ignores a signal it does not handle.
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
  await start(process.env);
}
