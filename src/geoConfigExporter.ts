export const mapServerUrl = import.meta.env.VITE_SERVER_URL;
export const workspacePath = import.meta.env.VITE_WORKSPACE_PATH;

export const tilerEndpoints = {
  tiles: `${mapServerUrl}/cog/tiles/MoonGeographicSphere/{z}/{x}/{y}`,
  tilejson: `${mapServerUrl}/cog/MoonGeographicSphere/tilejson.json`,
  stacPoint: `${mapServerUrl}/stac/point/{lon},{lat}`,
  points: `${mapServerUrl}/points/{lon},{lat}`,
  info: `${mapServerUrl}/cog/info`,
  statistics: `${mapServerUrl}/cog/statistics`,
  bbox: `${mapServerUrl}/cog/bbox`,
  preview: `${mapServerUrl}/cog/preview`,
  colorMap: `${mapServerUrl}/colorMaps/{colormap}`
};

// The relief tiles, served by the proxy on the app's own address.
export const terrainUrl = import.meta.env.VITE_TERRAIN_URL || '/terrain';

/**
 * The CRS of the global rasters, sent as `coord_crs`. The tiler parses a WKT
 * without a PROJ database lookup; a code such as IAU:30100 costs one on every
 * request (about 9 ms), and another on every move to a polar raster's CRS.
 * It compares equal to the global rasters' CRS, so their points and shapes
 * are read without a transform.
 */
export const MOON_GEOGRAPHIC_CRS =
  'GEOGCS["Moon (2015) - Sphere - Ocentric",' +
  'DATUM["Moon (2015) - Sphere",SPHEROID["Moon (2015) - Sphere",1737400,0]],' +
  'PRIMEM["Reference Meridian",0],' +
  'UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],' +
  'AXIS["Latitude",NORTH],AXIS["Longitude",EAST]]';

// The point index, a STAC item holding every raster as an asset, read by the
// tiler from its own mount. scripts/generate-point-index.mjs writes it.
export const pointIndexItemPath = `${workspacePath}/index/point-index.json`;

// The asset keys that item holds, served by the proxy from the same directory.
export const pointIndexAssetsUrl = `${mapServerUrl}/point-index/assets.json`;

/** The values of a small raster, a file the same script writes next to that list. */
export function pointIndexValuesUrl(assetKey: string): string {
  return `${mapServerUrl}/point-index/values/${encodeURIComponent(assetKey)}.f32.gz`;
}

// The whole file statistics of every raster, served from that directory too.
// scripts/generate-statistics.mjs writes it.
export const storedStatisticsUrl = `${mapServerUrl}/point-index/statistics.json`;

const STORED_STATISTICS_TIMEOUT_MS = 5000;

// Same request as scripts/read-raster-statistics.py, so both give the same statistics.
const STATISTICS_QUERY = 'bidx=1&p=2&p=15&p=85&p=95&p=98';

if (mapServerUrl === undefined) {
  throw new Error('VITE_SERVER_URL is not defined in environment variables.');
}

if (!workspacePath) {
  throw new Error('VITE_WORKSPACE_PATH is not defined in environment variables.');
}

export type { LayerVariant, LayerConfig, LayersConfig } from './types/layers';

export interface CogBandStatistics {
  min: number;
  max: number;
  mean: number;
  std: number;
  median: number;
  count: number;
  sum: number;
  histogram: [number[], number[]]; // [counts, bins]
  percentile_2: number;
  percentile_15: number;
  percentile_85: number;
  percentile_95: number;
  percentile_98: number;
  majority: number;
  minority: number;
  unique: number;
  valid_percent: number;
  masked_pixels: number;
  valid_pixels: number;
}

export interface CogStatistics {
  // Band support
  b1?: CogBandStatistics;
  b2?: CogBandStatistics;
  b3?: CogBandStatistics;
  
  // Fallback for compatibility)
  min?: number;
  max?: number;
  mean?: number;
  std?: number;
  median?: number;
  histogram?: [number[], number[]];
}

import { layersConfig } from './layersConfig';
import { stacService } from './services/StacService';
export { layersConfig };

export function getLayersByCompound(compoundId: string): string[] {
  return Object.entries(layersConfig.layers)
    .filter(([, config]) => config.compound === compoundId)
    .map(([id]) => id);
}

export function getLayersByMineral(mineral: string): string[] {
  return Object.entries(layersConfig.layers)
    .filter(([, config]) => config.mineral === mineral)
    .map(([id]) => id);
}

export function buildCogTileUrl(filename: string, options: {
  colormap?: string;
  rescale?: [number, number];
  bidx?: number[];
  expression?: string;
  nodata?: number;
  return_mask?: boolean;
  format?: string;
} = {}): string {
  const fileUrl = `${workspacePath}/${filename}`;
  const encodedFileUrl = safeEncodeURI(fileUrl);
  
  let url = `${tilerEndpoints.tiles}?url=${encodedFileUrl}`;

  if (options.colormap) {
    url += `&colormap_name=${options.colormap}`;
  }

  if (options.rescale && options.rescale.length === 2) {
    url += `&rescale=${options.rescale[0]},${options.rescale[1]}`;
  }

  if (options.bidx && options.bidx.length > 0) {
    url += `&bidx=${options.bidx.join(',')}`;
  }

  if (options.expression) {
    url += `&expression=${encodeURIComponent(options.expression)}`;
  }

  if (options.nodata !== undefined) {
    url += `&nodata=${options.nodata}`;
  }

  if (options.return_mask !== undefined) {
    url += `&return_mask=${options.return_mask}`;
  }

  if (options.format) {
    url += `&format=${options.format}`;
  }

  return url;
}


export interface CogInfo {
  bounds: number[];
  crs?: string;
  width: number;
  height: number;
}

const infoByFile = new Map<string, Promise<CogInfo>>();

/** A file's bounds, CRS and size, requested once per file. A failed request is forgotten. */
export function fetchCogInfo(filename: string): Promise<CogInfo> {
  let request = infoByFile.get(filename);
  if (!request) {
    request = requestCogInfo(filename).catch(error => {
      infoByFile.delete(filename);
      throw error;
    });
    infoByFile.set(filename, request);
  }
  return request;
}

/** Test hook: forgets the stored file information. */
export function resetCogInfoCache(): void {
  infoByFile.clear();
}

async function requestCogInfo(filename: string): Promise<CogInfo> {
  const fileUrl = `${workspacePath}/${filename}`;
  const encodedFileUrl = safeEncodeURI(fileUrl);
  const url = `${tilerEndpoints.info}?url=${encodedFileUrl}`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Error fetching COG info: ${response.statusText}`);
    }
    const data = await response.json();

    return {
      bounds: data.bounds || [-180.0, -90, 180.0, 90.0],
      crs: data.crs,
      width: data.width,
      height: data.height
    };
  } catch (error) {
    console.error("Failed to fetch COG info:", error);
    throw error;
  }
}

/** Whether the tiler's `crs` text names a projected system, whose bounds are in meters. */
export const isProjectedCrs = (crs?: string): boolean => !!crs && /^PROJ(CS|CRS)\[/.test(crs);

/**
 * Layer bounds in degrees, [west, south, east, north]. The tiler reports bounds
 * in the raster's own CRS, so a projected raster (such as a polar stereographic
 * map) takes the bbox of its catalog item.
 */
export async function fetchLayerBounds(filename: string, stacPath?: string): Promise<number[]> {
  const { bounds, crs } = await fetchCogInfo(filename);
  if (!isProjectedCrs(crs)) return bounds;

  const item = stacPath ? await stacService.fetchStacItem(stacPath) : null;
  const bbox = item?.bbox;
  if (Array.isArray(bbox) && bbox.length === 4) return bbox as number[];

  console.warn(`${filename} is projected and has no catalog bbox, using global bounds`);
  return [-180, -90, 180, 90];
}

/** The tiler's statistics stored for each raster, by filename. Rejects when the file is missing or slow to answer. */
export async function fetchStoredStatistics(): Promise<Record<string, CogStatistics>> {
  const response = await fetch(storedStatisticsUrl, { signal: AbortSignal.timeout(STORED_STATISTICS_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);

  const { files } = await response.json();
  if (!files) throw new Error(`No files in ${storedStatisticsUrl}`);
  return files;
}

export async function fetchCogStatistics(filename: string): Promise<CogStatistics> {
  const fileUrl = `${workspacePath}/${filename}`;
  const encodedFileUrl = safeEncodeURI(fileUrl);
  const url = `${tilerEndpoints.statistics}?url=${encodedFileUrl}&${STATISTICS_QUERY}`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Error fetching COG statistics: ${response.statusText}`);
    }

    const rawData  = await response.json();
    console.log(`Full API response for ${filename}:`, rawData);

    return rawData;

  } catch (error) {
    console.error("Failed to fetch COG statistics:", error);

    // Return error with valid structure
    return { 
      min: 0, 
      max: 100,
      mean: 50,
      std: 0,
      median: 50
    };
  }
}

export function getCogTileJsonUrl(filename: string, options: {
  colormap?: string;
  rescale?: [number, number];
  bidx?: number[];
  expression?: string;
} = {}): string {
  const fileUrl = `${workspacePath}/${filename}`;
  const encodedFileUrl = safeEncodeURI(fileUrl);

  let url = `${tilerEndpoints.tilejson}?url=${encodedFileUrl}`;

  if (options.colormap) {
    url += `&colormap_name=${options.colormap}`;
  }

  if (options.rescale && options.rescale.length === 2) {
    url += `&rescale=${options.rescale[0]},${options.rescale[1]}`;
  }

  if (options.bidx && options.bidx.length > 0) {
    options.bidx.forEach(band => {
      url += `&bidx=${band}`;
    });
  }

  if (options.expression) {
    url += `&expression=${encodeURIComponent(options.expression)}`;
  }

  return url;
}

/**
 * Asset key for a raster: the basename without its extension and without a
 * trailing _COG. scripts/generate-point-index.mjs applies the same rule.
 */
export function pointIndexAssetKey(filename: string): string {
  const base = filename.slice(filename.lastIndexOf('/') + 1);
  return base.replace(/\.[^.]*$/, '').replace(/_cog$/i, '');
}

/**
 * Builds the URL for reading several rasters at one coordinate in one request.
 * The tiler opens only the assets named here.
 */
export function getBatchedPointValueUrl(assetKeys: string[], lon: number, lat: number, options: {
  coord_crs?: string;
} = {}): string {
  let url = tilerEndpoints.stacPoint.replace('{lon}', lon.toString()).replace('{lat}', lat.toString());
  url += `?url=${safeEncodeURI(pointIndexItemPath)}`;

  assetKeys.forEach(key => {
    url += `&assets=${encodeURIComponent(key)}`;
  });

  // Names each band for its asset, so values map back by name and not by
  // position. An asset holding more than one band is rejected.
  url += '&asset_as_band=true';

  if (options.coord_crs) {
    url += `&coord_crs=${encodeURIComponent(options.coord_crs)}`;
  }

  return url;
}

/**
 * Builds the URL for reading several rasters at one coordinate from the point service
 * (point-service/), which holds the polar and large rasters. Always in the global
 * rasters' CRS.
 */
export function getPointServiceUrl(assetKeys: string[], lon: number, lat: number): string {
  const url = tilerEndpoints.points.replace('{lon}', lon.toString()).replace('{lat}', lat.toString());
  return `${url}?${assetKeys.map(key => `assets=${encodeURIComponent(key)}`).join('&')}`;
}

export function buildCustomColormapUrl(filename: string, colors: string[], values: number[]) {
  // Format expected by TiTiler: colormap=[(0, 0, 0), (255, 255, 255), etc]
  const rgbColors = colors.map(color => {
    const hex = color.replace('#', '');
    const r = parseInt(hex.substring(0, 2), 16);
    const g = parseInt(hex.substring(2, 4), 16);
    const b = parseInt(hex.substring(4, 6), 16);
    return `(${r}, ${g}, ${b})`;
  });

  const colormapParam = encodeURIComponent(`[${rgbColors.join(',')}]`);
  const fileUrl = `${workspacePath}/${filename}`;
  const encodedFileUrl = safeEncodeURI(fileUrl);

  return `${tilerEndpoints.tiles}?url=${encodedFileUrl}&colormap=${colormapParam}&rescale=${values[0]},${values[values.length-1]}`;
}

export const colormapCategories = {
  'Single Hue Gradients': ['gray', 'binary', 'blues', 'greens', 'oranges', 'purples', 'reds'],
  'Multi-Hue Gradients': ['bugn', 'bupu', 'gnbu', 'orrd', 'pubu', 'pubugn', 'purd', 'rdpu', 'ylgn', 'ylgnbu', 'ylorbr', 'ylorrd'],
  'Scientific Visualization': ['viridis', 'plasma', 'inferno', 'magma', 'cividis'],
};

export const getAllColormaps = (): string[] => {
  return Object.values(colormapCategories).flat();
}

export const getFormattedColormaps = () => {
  const allColormaps = getAllColormaps();

  return allColormaps.map(colormap => {
    let category = 'Other';
    for (const [cat, maps] of Object.entries(colormapCategories)) {
      if (maps.includes(colormap)) {
        category = cat;
        break;
      }
    }
    return {
      category,
      label: colormap,
      value: colormap
    };
  });
};


export async function fetchColormapData(colormapName: string): Promise<Record<string, number[]>> {
  const url = `${tilerEndpoints.colorMap.replace('{colormap}', colormapName)}`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Error fetching colormap data: ${response.statusText}`);
    }
    return await response.json();
  } catch (error) {
    console.error(`Failed to fetch colormap data for ${colormapName}:`, error);
    throw error;
  }
}

/**
 * Builds the URL to obtain a preview image of a color gradient
 * @param colormapName Name of the colormap (ex: 'viridis', 'plasma', 'gray')
 * @param width Image width in pixels
 * @param height Image height in pixels (optional, default: 30)
 * @returns Preview image URL
 */
export function buildGradientPreviewUrl(
  colormapName: string,
  width: number,
  height: number = 30
): string {
  return `${tilerEndpoints.colorMap.replace('{colormap}', colormapName)}?f=png&width=${width}&height=${height}`;
}

/**
 * Builds the URL to obtain a preview image of a layer
 * @param filename Layer filename
 * @param width Image width in pixels (optional, default: 512)
 * @param height Image height in pixels (optional, default: 256)
 * @param bbox Bounding box to crop the preview [minLon, minLat, maxLon, maxLat] (optional)
 * @returns Preview image URL from TiTiler
 */
export function buildLayerPreviewUrl(
  filename: string,
  width: number = 512,
  height: number = 256,
  bbox?: [number, number, number, number]
): string {
  const fileUrl = `${workspacePath}/${filename}`;
  const encodedFileUrl = safeEncodeURI(fileUrl);
  let url = `${tilerEndpoints.preview}?url=${encodedFileUrl}&max_size=${width}&height=${height}&format=png`;

  // Add bounding box if provided to limit latitude/longitude range
  if (bbox && bbox.length === 4) {
    url += `&bbox=${bbox.join(',')}`;
  }

  return url;
}

function safeEncodeURI(uri: string): string {
  if (uri.includes('%20') || uri.includes('%3A')) {
    return uri;
  }
  return encodeURIComponent(uri);
}