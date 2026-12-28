import * as Cesium from 'cesium';

// The Moon's highest terrain is about 10.8 km over the reference sphere. The margin
// covers the 0.7 km that the top of a 100 km piece of a ground line dips at its middle.
export const LUNAR_MAX_TERRAIN_HEIGHT = 12_000;

interface ApproximateTerrainHeightsTable {
  _initPromise?: Promise<void>;
  _terrainHeights?: Record<string, [number, number]>;
  _defaultMaxTerrainHeight: number;
  _defaultMinTerrainHeight: number;
}

interface GroundLinePrototype {
  _primitiveOptions: { asynchronous: boolean };
  _primitive: unknown;
  geometryInstances: unknown;
  update: (frameState: unknown) => void;
}

const groundLine = Cesium.GroundPolylinePrimitive.prototype as unknown as GroundLinePrototype;
const updateGroundLine = groundLine.update;

/**
 * Ground primitives (CLAMP_TO_GROUND ellipses and polygons, lines clamped to
 * the ground) draw inside a volume bounded by Cesium's
 * ApproximateTerrainHeights, a table of Earth's terrain by tile. The Moon's
 * terrain at the same latitude and longitude often falls outside that range,
 * and the shape is then not drawn. An empty table makes every tile take the
 * default bounds, set here to cover the whole Moon. Must run before the first
 * viewer is created, since the table loads once.
 *
 * Cesium builds the lines in a worker, which loads its own copy of Earth's
 * table. Every ground line is therefore built on the main thread, during a
 * render. An error there would stop the globe, so a line Cesium cannot build,
 * such as one between opposite points of the Moon, is left out.
 */
export function applyLunarTerrainBounds(): void {
  const table = (Cesium as unknown as { ApproximateTerrainHeights: ApproximateTerrainHeightsTable })
    .ApproximateTerrainHeights;
  table._terrainHeights = {};
  table._initPromise = Promise.resolve();
  table._defaultMaxTerrainHeight = LUNAR_MAX_TERRAIN_HEIGHT;

  groundLine.update = function (this: GroundLinePrototype, frameState) {
    this._primitiveOptions.asynchronous = false;
    try {
      updateGroundLine.call(this, frameState);
    } catch (error) {
      console.warn('Could not draw a line on the ground', error);
      this._primitive = undefined;
      this.geometryInstances = undefined;
    }
  };
}
