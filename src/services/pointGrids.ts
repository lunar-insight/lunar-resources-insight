import { pointIndexValuesUrl } from '../geoConfigExporter';

/** The grid of a raster that has a value file, in degrees from its north-west corner. */
export interface PointGrid {
  width: number;
  height: number;
  west: number;
  north: number;
  cellWidth: number;
  cellHeight: number;
  nodata: number | null;
}

/**
 * The small rasters whose values the app holds. scripts/generate-point-index.mjs
 * writes their grids in assets.json and their values in one file per raster.
 */
export class PointGrids {
  private grids: Map<string, PointGrid> = new Map();
  private values: Map<string, Float32Array> = new Map();
  private loads: Map<string, Promise<void>> = new Map();

  setGrids(grids: Record<string, PointGrid>) {
    this.grids = new Map(Object.entries(grids));
  }

  /**
   * Loads a raster's values, once per page. Does nothing for a raster without
   * a value file. A failed load is forgotten, so the next call tries again.
   */
  load(assetKey: string): Promise<void> {
    const grid = this.grids.get(assetKey);
    if (!grid) return Promise.resolve();

    let load = this.loads.get(assetKey);
    if (!load) {
      load = this.fetchValues(assetKey, grid)
        .then(values => { this.values.set(assetKey, values); })
        .catch(error => {
          console.warn(`Failed to load the values of ${assetKey}:`, error);
          this.loads.delete(assetKey);
        });
      this.loads.set(assetKey, load);
    }
    return load;
  }

  private async fetchValues(assetKey: string, grid: PointGrid): Promise<Float32Array> {
    const response = await fetch(pointIndexValuesUrl(assetKey));
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);

    const buffer = await response.arrayBuffer();
    const expected = grid.width * grid.height * Float32Array.BYTES_PER_ELEMENT;
    if (buffer.byteLength !== expected) {
      throw new Error(`${buffer.byteLength} bytes, ${expected} expected`);
    }
    return new Float32Array(buffer);
  }

  /**
   * The value of the cell holding a position in degrees, or null outside the
   * grid and where the cell holds no data. Undefined while the raster's values
   * are not loaded. Like the tiler, it counts the grid's edges as outside.
   */
  valueAt(assetKey: string, lon: number, lat: number): number | null | undefined {
    const grid = this.grids.get(assetKey);
    const values = this.values.get(assetKey);
    if (!grid || !values) return undefined;

    const x = (lon - grid.west) / grid.cellWidth;
    const y = (grid.north - lat) / grid.cellHeight;
    if (!(x > 0 && x < grid.width && y > 0 && y < grid.height)) return null;

    const value = values[Math.floor(y) * grid.width + Math.floor(x)];
    return Number.isNaN(value) || value === grid.nodata ? null : value;
  }
}
