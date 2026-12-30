import * as Cesium from 'cesium';
import { buildCogTileUrl, fetchLayerBounds, layersConfig } from 'geoConfigExporter';
import { colormapService } from 'services/ColormapService';
import { layerStatsService } from 'services/LayerStatsService';
import { pointValueService } from 'services/PointValueService';
import type { MapDisplay } from 'utils/layerState';

const FILTERED_VALUE = -9999;
// Time for Cesium to finish adding a layer.
const RESUME_TRACKING_DELAY_MS = 150;

export interface LayerDrawing extends MapDisplay {
  show: boolean;
  opacity: number;
}

/** "stopped" when the layer was removed, or another file asked for, before the end. */
export type LoadResult = 'loaded' | 'failed' | 'stopped';

interface GlobeLayersOptions {
  viewer: Cesium.CesiumWidget;
  /** What a layer looks like now. */
  drawingOf: (layerId: string) => LayerDrawing;
  /** Layers in the list, the top one first. */
  order: () => readonly string[];
  /** Called when a layer gets new tiles. */
  onNewTiles: () => void;
  isTrackingDisabled: () => boolean;
}

interface LayerOnGlobe {
  filename: string;
  rectangle: Cesium.Rectangle;
  url: string;
  imagery: Cesium.ImageryLayer;
}

function tileUrl(filename: string, { colormap, rescale, filter }: MapDisplay): string {
  return buildCogTileUrl(filename, {
    // Tiles without a colormap are gray.
    colormap: colormap === 'gray' ? undefined : colormap,
    rescale,
    ...(filter && {
      expression: `where((b1 >= ${filter[0]}) & (b1 <= ${filter[1]}), b1, ${FILTERED_VALUE})`,
      nodata: FILTERED_VALUE,
      return_mask: true,
      format: 'png',
    }),
  });
}

/**
 * Draws the layers of Layer Management on the globe. It keeps no visibility,
 * opacity or color of its own: every draw reads them through `drawingOf`, so a
 * change made while a layer loads shows when its loading ends.
 */
export class GlobeLayers {
  private readonly onGlobe = new Map<string, LayerOnGlobe>();
  private readonly loads = new Map<string, symbol>();

  constructor(private readonly options: GlobeLayersOptions) {}

  has(layerId: string): boolean {
    return this.onGlobe.has(layerId);
  }

  /** Puts a layer on the globe, or changes the file it shows. The file shown before stays until the new one is ready. */
  async load(layerId: string, filename: string, stac?: string): Promise<LoadResult> {
    const token = Symbol(layerId);
    this.loads.set(layerId, token);
    const isStopped = () => this.loads.get(layerId) !== token;

    try {
      const bounds = await fetchLayerBounds(filename, stac);
      if (isStopped()) return 'stopped';

      // The color range follows the file shown, so its statistics come first.
      if (this.has(layerId)) {
        await layerStatsService.setActiveFile(layerId, filename);
        if (isStopped()) return 'stopped';
      }

      await pointValueService.setLayerBounds(layerId, bounds);
      if (isStopped()) return 'stopped';
      pointValueService.updateActiveFilename(layerId, filename);

      const [west, south, east, north] = bounds;
      this.draw(layerId, filename, Cesium.Rectangle.fromDegrees(west, south, east, north));
      // Another file can change the range shared with the other maps of the entry.
      this.update();
      this.loads.delete(layerId);
      return 'loaded';
    } catch (error) {
      if (isStopped()) return 'stopped';
      this.loads.delete(layerId);
      console.error(`Failed to load layer ${layerId}:`, error);
      return 'failed';
    }
  }

  /** Loads a layer that is neither on the globe nor loading. */
  add(layerId: string): void {
    const config = layersConfig.layers[layerId];
    if (!config || this.has(layerId) || this.loads.has(layerId)) return;
    void this.load(layerId, config.filename, config.stac);
  }

  remove(layerId: string): void {
    this.loads.delete(layerId);
    const current = this.onGlobe.get(layerId);
    if (!current) return;
    this.options.viewer.imageryLayers.remove(current.imagery, true);
    this.onGlobe.delete(layerId);
  }

  /** Applies the state to every layer. Only a layer whose colors changed gets new tiles. */
  update(): void {
    [...this.onGlobe].forEach(([layerId, { filename, rectangle }]) => this.draw(layerId, filename, rectangle));
  }

  /** Puts the layers in the order of the list. */
  reorder(): void {
    const { imageryLayers } = this.options.viewer;
    const imageries = [...this.options.order()].reverse()
      .filter(id => this.has(id))
      .map(id => this.onGlobe.get(id).imagery);
    imageries.forEach(imagery => imageryLayers.remove(imagery, false));
    imageries.forEach(imagery => imageryLayers.add(imagery));
  }

  private draw(layerId: string, filename: string, rectangle: Cesium.Rectangle): void {
    const { show, opacity, ...display } = this.options.drawingOf(layerId);
    const url = tileUrl(filename, display);
    const current = this.onGlobe.get(layerId);

    if (current?.url === url) {
      current.imagery.show = show;
      current.imagery.alpha = opacity;
      // Cesium requests no render for a change of opacity.
      this.options.viewer.scene.requestRender();
      return;
    }

    const imagery = new Cesium.ImageryLayer(
      new Cesium.UrlTemplateImageryProvider({
        url,
        tilingScheme: new Cesium.GeographicTilingScheme(),
        minimumLevel: 0,
        maximumLevel: 20,
        rectangle,
        credit: layersConfig.layers[layerId].displayName ?? layerId,
      }),
      {
        show,
        alpha: opacity,
        ...(display.filter && {
          colorToAlpha: colormapService.getColormapFirstColor(display.colormap),
          colorToAlphaThreshold: 0.0001,
        }),
      },
    );

    const { imageryLayers } = this.options.viewer;
    const index = current ? imageryLayers.indexOf(current.imagery) : this.indexOfNew(layerId);
    if (current) imageryLayers.remove(current.imagery, true);
    imageryLayers.add(imagery, index);
    this.onGlobe.set(layerId, { filename, rectangle, url, imagery });

    this.resumeTracking();
    this.options.onNewTiles();
  }

  /** Just under the nearest layer above it in the list, or undefined to go on top. */
  private indexOfNew(layerId: string): number | undefined {
    const order = this.options.order();
    const above = order.slice(0, order.indexOf(layerId)).reverse().find(id => this.has(id));
    return above === undefined
      ? undefined
      : this.options.viewer.imageryLayers.indexOf(this.onGlobe.get(above).imagery);
  }

  private resumeTracking(): void {
    setTimeout(() => {
      if (!this.options.isTrackingDisabled()) pointValueService.enableMouseTracking();
    }, RESUME_TRACKING_DELAY_MS);
  }
}
