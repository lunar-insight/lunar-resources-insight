import React, { useState, useCallback, useRef, useEffect } from 'react'
import {
  getBatchedPointValueUrl,
  getPointServiceUrl,
  layersConfig,
  MOON_GEOGRAPHIC_CRS,
  pointIndexAssetKey,
  pointIndexAssetsUrl,
} from '../geoConfigExporter';
import * as Cesium from 'cesium';
import { ScanIndicator } from '../components/viewer/ScanIndicator/ScanIndicator';
import { pickGround } from '../utils/pickGround';
import { PointGrids } from './pointGrids';

// A 404 names an asset the index does not hold. A retry returns the same.
class UnknownAssetError extends Error {}

// Null is no data. An asset that could not be read is absent.
type AssetValues = Map<string, number | null>;
type AnswerReader = (data: any) => AssetValues;

const numberOrNull = (value: unknown) => (typeof value === 'number' ? value : null);

const readPointServiceAnswer: AnswerReader = data =>
  new Map(Object.entries(data.values).map(([assetKey, value]) => [assetKey, numberOrNull(value)]));

// The tiler returns the asset name in `band_descriptions`, and b1, b2 and so on
// in `band_names`. The fallback covers rio-tiler versions that put the asset
// name in `band_names`.
const readTilerAnswer: AnswerReader = data => {
  const bandNames: string[] = data.band_descriptions ?? data.band_names;
  return new Map(bandNames.map((name, index) => [name, numberOrNull(data.values[index])]));
};

export interface PointValueCallbackData {
  values: {[layerId: string]: number};
  // Layers whose request failed. A layer absent from both this list and
  // `values` has no data at this point, which the server reported successfully.
  unavailableLayerIds: string[];
  isPaused?: boolean;
}

export class PointValueService {
  private viewer: Cesium.CesiumWidget | null = null;
  private isActive: boolean = false;
  private selectedLayers: string[] = [];
  private currentMousePosition: Cesium.Cartesian2 | null = null;
  private mouseMoveHandler: Cesium.ScreenSpaceEventHandler | null = null;
  private isMouseTrackingEnabled: boolean = true;
  private isLeftButtonDown: boolean = false;
  private lastFetchTime: number = 0;
  // Least time between two readings sent for the cursor.
  private readonly minSendIntervalMs: number = 100;
  private pendingFetch: NodeJS.Timeout | null = null;
  // Set while a reading runs. At most one runs at a time: the tiler goes on
  // computing an aborted request, so aborting on every move would queue them.
  private inFlightAbort: AbortController | null = null;
  // The cursor moved while a reading ran, so another follows its answer.
  private readingQueued: boolean = false;
  // Ends the wait of each request about to be sent again.
  private retryWaits: Set<() => void> = new Set();
  // Coordinates of the last batch that resolved with every layer answering.
  // Picking is deterministic for a given screen pixel, camera and terrain, so
  // exact equality skips repeat requests for a point already sampled.
  private lastResolvedPosition: { lon: number; lat: number } | null = null;
  private readonly maxFetchAttempts: number = 2;
  private readonly retryDelayMs: number = 150;
  // Past this, a request counts as failed. It leaves room for a slow but valid
  // reading queued behind tile requests on the browser's connections: twelve
  // layers take close to 3 s while tiles load.
  private readonly requestTimeoutMs: number = 5000;
  private scanIndicator: ScanIndicator = new ScanIndicator();
  private callbacks: Array<(data: PointValueCallbackData) => void> = [];
  private layerBounds: Map<string, Cesium.Rectangle> = new Map();
  private activeFilenames: Map<string, string> = new Map();
  // Asset keys the index holds, fetched once. While null, no key is known to
  // be absent and every selected layer is requested.
  private indexAssetKeys: Set<string> | null = null;
  private indexAssetKeysRequest: Promise<void> | null = null;
  // The polar and large rasters, read by the point service. The tiler reads the
  // others, and every raster while the list is not loaded.
  private pointServiceKeys: Set<string> = new Set();
  // Values of the small rasters, read without the tiler once loaded.
  private pointGrids: PointGrids = new PointGrids();
  // While set, the scanner reads this spot, not the cursor's, whether or
  // not mouse tracking is enabled.
  private heldPosition: { lon: number; lat: number } | null = null;
  private holdToken: number = 0;

  constructor() {}

  setViewer(viewer: Cesium.CesiumWidget | null) {
    this.viewer = viewer;
    this.scanIndicator.setViewer(viewer);
    this.setupMouseTracking();
  }

  setSelectedLayers(layers: string[]) {
    this.selectedLayers = layers;
    this.loadPointGrids(layers);
    // The new selection has no values yet, so the current point needs sampling
    // again even though it was already resolved for the previous selection.
    this.lastResolvedPosition = null;
    // A running reading answers for the previous selection.
    this.abortInFlight();
    this.clearPendingFetch();

    // Opening a window changes the selection while the cursor is stationary.
    // Nothing else dispatches until the next mouse event.
    const hasPosition = this.heldPosition !== null || (this.isMouseTrackingEnabled && this.currentMousePosition !== null);
    if (layers.length > 0 && this.isActive && hasPosition) {
      this.executeFetch();
    }
  }

  private canSample(): boolean {
    return this.isMouseTrackingEnabled || this.heldPosition !== null;
  }

  /**
   * Stops following the cursor and reads the given spot until releaseHold is
   * called with the returned token. The values stay on display while mouse
   * tracking is disabled, which happens when the cursor moves onto a menu.
   */
  holdAt(position: Cesium.Cartesian3): number {
    this.holdToken += 1;
    if (!this.viewer) return this.holdToken;

    const cartographic = this.viewer.scene.globe.ellipsoid.cartesianToCartographic(position);
    this.heldPosition = {
      lon: Cesium.Math.toDegrees(cartographic.longitude),
      lat: Cesium.Math.toDegrees(cartographic.latitude),
    };
    this.lastResolvedPosition = null;
    this.abortInFlight();
    this.clearPendingFetch();

    if (this.isActive) {
      this.scanIndicator.showAt(position);
      this.executeFetch();
    }
    return this.holdToken;
  }

  /** Resumes following the cursor. A token from an earlier hold does nothing. */
  releaseHold(token: number) {
    if (token !== this.holdToken || !this.heldPosition) return;

    this.heldPosition = null;
    this.lastResolvedPosition = null;
    this.abortInFlight();
    this.clearPendingFetch();
    if (!this.isActive) return;

    if (!this.isMouseTrackingEnabled) {
      this.scanIndicator.hide();
      this.notifyValuesUpdate({}, true);
    } else if (this.currentMousePosition) {
      this.scanIndicator.updatePosition(this.currentMousePosition);
      this.executeFetch();
    } else {
      this.scanIndicator.hide();
    }
  }

  private clearPendingFetch() {
    if (this.pendingFetch) {
      clearTimeout(this.pendingFetch);
      this.pendingFetch = null;
    }
  }

  onValuesUpdate(callback: (data: PointValueCallbackData) => void): () => void {
    this.callbacks.push(callback);
    return () => {
      const index = this.callbacks.indexOf(callback);
      if (index > -1) {
        this.callbacks.splice(index, 1);
      }
    };
  }

  private notifyValuesUpdate(
    values: {[layerId: string]: number},
    isPaused: boolean = false,
    unavailableLayerIds: string[] = []
  ) {
    const callbackData: PointValueCallbackData = {
      values: isPaused ? {} : values,
      unavailableLayerIds: isPaused ? [] : unavailableLayerIds,
      isPaused
    };

    this.callbacks.forEach(callback => {
      try {
        callback(callbackData);
      } catch (error) {
        console.error('Error in values update callback:', error);
      }
    });
  }

  private setupMouseTracking() {
    if (!this.viewer) return;

    if (this.mouseMoveHandler) {
      this.mouseMoveHandler.destroy();
    }

    this.mouseMoveHandler = new Cesium.ScreenSpaceEventHandler(this.viewer.canvas);

    this.mouseMoveHandler.setInputAction(() => {
      this.isLeftButtonDown = true;
      this.scanIndicator.hide();
    }, Cesium.ScreenSpaceEventType.LEFT_DOWN);

    this.mouseMoveHandler.setInputAction(() => {
      this.isLeftButtonDown = false;
    }, Cesium.ScreenSpaceEventType.LEFT_UP);

    this.mouseMoveHandler.setInputAction((event: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
      if (this.isMouseTrackingEnabled && this.isActive && !this.isLeftButtonDown) {
        this.currentMousePosition = event.endPosition;
        if (this.heldPosition) return;
        this.scanIndicator.updatePosition(event.endPosition);

        this.requestReading();
      }
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
  }

  // Reads at the cursor once the running reading has answered and the send
  // interval has passed. The position is taken when the reading is sent, so
  // moves made while waiting collapse into one reading.
  private requestReading() {
    if (this.inFlightAbort) {
      this.readingQueued = true;
      this.retryWaits.forEach(end => end());
      return;
    }
    if (this.pendingFetch) return;

    const delay = this.lastFetchTime + this.minSendIntervalMs - Date.now();
    if (delay <= 0) {
      this.executeFetch();
      return;
    }
    // Every action that stops sampling clears this timer.
    this.pendingFetch = setTimeout(() => {
      this.pendingFetch = null;
      this.executeFetch();
    }, delay);
  }

  private executeFetch() {
    this.lastFetchTime = Date.now();
    this.fetchPointValues();
  }

  private abortInFlight() {
    this.inFlightAbort?.abort();
    this.inFlightAbort = null;
    this.readingQueued = false;
  }

  disableMouseTracking() {
    if (this.isMouseTrackingEnabled) {
      this.isMouseTrackingEnabled = false;
      // A hold keeps the values of its spot.
      if (this.heldPosition) return;
      this.scanIndicator.hide();
      this.notifyValuesUpdate({}, true);
      this.abortInFlight();
      this.clearPendingFetch();
    }
  }

  enableMouseTracking() {
    if (!this.isMouseTrackingEnabled) {
      this.isMouseTrackingEnabled = true;
      this.resume();
    }
  }

  resume() {
    this.isMouseTrackingEnabled = true;
    if (this.heldPosition) return;
    // Pausing cleared the displayed values, so the current point is resampled
    // even when the cursor never left it.
    this.lastResolvedPosition = null;
    if (this.currentMousePosition && this.isActive) {
      this.scanIndicator.updatePosition(this.currentMousePosition);
      this.requestReading();
    }
  }
      
  // A request naming a key the index does not hold fails the whole batch, so
  // the keys are read before the first scan. A layer whose key is absent is
  // reported unavailable on its own.
  private loadIndexAssetKeys(): Promise<void> {
    this.indexAssetKeysRequest ??= fetch(pointIndexAssetsUrl)
      .then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        return response.json();
      })
      .then(data => {
        this.indexAssetKeys = new Set<string>(data?.assets ?? []);
        this.pointServiceKeys = new Set<string>(data?.pointService ?? []);
        this.pointGrids.setGrids(data?.grids ?? {});
        this.loadPointGrids(this.selectedLayers);
      })
      .catch(error => {
        console.warn('Failed to load the point index asset list:', error);
        this.indexAssetKeysRequest = null;
      });

    return this.indexAssetKeysRequest;
  }

  // Until a layer's values are loaded, and when they fail to, its readings come
  // from the tiler.
  private loadPointGrids(layerIds: string[]) {
    layerIds.forEach(layerId => {
      const assetKey = this.assetKeyForLayer(layerId);
      if (assetKey) void this.pointGrids.load(assetKey);
    });
  }

  start() {
    if (this.isActive || !this.viewer) return;

    void this.loadIndexAssetKeys();
    this.isActive = true;

    // Continous render for animation
    this.viewer.scene.requestRenderMode = false;
  }

  stop() {
    if (!this.isActive) return;

    this.isActive = false;

    if (this.viewer) {
      this.viewer.scene.requestRenderMode = true;
    }

    this.scanIndicator.hide();
    this.abortInFlight();
    this.lastResolvedPosition = null;
    this.clearPendingFetch();
  }

  private getCurrentPosition(): { lon: number; lat: number } | null {
    if (this.heldPosition) return this.heldPosition;
    if (!this.viewer || !this.currentMousePosition || !this.isMouseTrackingEnabled) return null;

    const ellipsoid = this.viewer.scene.globe.ellipsoid;
    // The ground under the cursor, where the indicator is drawn.
    const cartesian = pickGround(this.viewer, this.currentMousePosition);

    if (!cartesian) return null;

    // Selenographic coordinate conversion
    const cartographic = ellipsoid.cartesianToCartographic(cartesian);
    const lon = Cesium.Math.toDegrees(cartographic.longitude);
    const lat = Cesium.Math.toDegrees(cartographic.latitude);

    return { lon, lat };
  }

  // Set layer bounds for bounds checking
  async setLayerBounds(layerId: string, bounds: number[]): Promise<void> {
    try {
      // bounds format: [west, south, east, north] in degrees
      const rectangle = Cesium.Rectangle.fromDegrees(
        bounds[0], // west
        bounds[1], // south  
        bounds[2], // east
        bounds[3]  // north
      );
      this.layerBounds.set(layerId, rectangle);
    } catch (error) {
      console.warn(`Failed to set bounds for layer ${layerId}:`, error);
    }
  }

  // Check if a position is within the bounds of a specific layer
  private isPositionWithinLayerBounds(layerId: string, lon: number, lat: number): boolean {
    const bounds = this.layerBounds.get(layerId);
    if (!bounds) {
      // Allow the request fallback if not bound are set
      return true;
    }

    try {
      const cartographic = Cesium.Cartographic.fromDegrees(lon, lat);
      return Cesium.Rectangle.contains(bounds, cartographic);
    } catch (error) {
      console.warn(`Error checking bounds for layer ${layerId}:`, error);
      return true; // Falback to allow request on error
    }
  }

  // The position to read and the selected layers covering it. Where there is
  // nothing to read, applies the display rules of that case and returns null.
  private locateReading(): { position: { lon: number; lat: number }; layers: string[] } | null {
    if (!this.canSample()) {
      this.scanIndicator.hide();
      this.notifyValuesUpdate({}, true);
      return null;
    }

    const position = this.getCurrentPosition();
    if (!position) {
      this.scanIndicator.hide();
      return null;
    }

    if (this.selectedLayers.length === 0) {
      this.notifyValuesUpdate({}, true);
      return null;
    }

    // The tiler fails the whole request when one asset does not cover the
    // point, so a layer outside its raster is omitted.
    const layers = this.selectedLayers.filter(layerId =>
      this.isPositionWithinLayerBounds(layerId, position.lon, position.lat)
    );

    if (layers.length === 0) {
      // No layer have data at this position
      this.lastResolvedPosition = position;
      this.notifyValuesUpdate({}, false);
      return null;
    }

    return { position, layers };
  }

  private async fetchPointValues(): Promise<void> {
    const target = this.locateReading();
    if (!target) return;
    const { position, layers: layersWithinBounds } = target;

    if (
      this.lastResolvedPosition !== null &&
      this.lastResolvedPosition.lon === position.lon &&
      this.lastResolvedPosition.lat === position.lat
    ) {
      return;
    }

    // Layers reading the same file share one asset key, so each key carries
    // the layers it answers for.
    const layersByAsset = new Map<string, string[]>();
    const unavailableLayerIds: string[] = [];
    const values: {[layerId: string]: number} = {};
    let isReadInApp = false;

    layersWithinBounds.forEach(layerId => {
      const assetKey = this.assetKeyForLayer(layerId);
      if (!assetKey || (this.indexAssetKeys !== null && !this.indexAssetKeys.has(assetKey))) {
        unavailableLayerIds.push(layerId);
        return;
      }
      const value = this.pointGrids.valueAt(assetKey, position.lon, position.lat);
      if (value !== undefined) {
        isReadInApp = true;
        if (value !== null) values[layerId] = value;
        return;
      }
      const layers = layersByAsset.get(assetKey);
      if (layers) layers.push(layerId);
      else layersByAsset.set(assetKey, [layerId]);
    });

    if (layersByAsset.size === 0 && !isReadInApp) {
      this.notifyValuesUpdate({}, false, unavailableLayerIds);
      return;
    }

    this.abortInFlight();
    const controller = new AbortController();
    this.inFlightAbort = controller;

    // Values read in the app wait for the requests, so that every value shown
    // belongs to one position. Without a request they still arrive after the
    // caller returns: a change of selection renews its subscription after it.
    const { lon, lat } = position;
    const assetKeys = [...layersByAsset.keys()];
    const serviceKeys = assetKeys.filter(key => this.pointServiceKeys.has(key));
    const tilerKeys = assetKeys.filter(key => !this.pointServiceKeys.has(key));
    const [serviceValues, tilerValues] = await Promise.all([
      this.fetchAssetValues(
        serviceKeys, () => getPointServiceUrl(serviceKeys, lon, lat), readPointServiceAnswer, controller.signal
      ),
      this.fetchAssetValues(
        tilerKeys, () => getBatchedPointValueUrl(tilerKeys, lon, lat, { coord_crs: MOON_GEOGRAPHIC_CRS }),
        readTilerAnswer, controller.signal
      ),
    ]);

    // The action that aborted this reading sent its own, or stopped sampling.
    if (controller.signal.aborted) return;
    this.inFlightAbort = null;

    // Discards results for requests that outlive tracking being disabled,
    // so a stale response can't overwrite the paused notification.
    if (!this.canSample()) return;

    const assetValues = new Map([...serviceValues, ...tilerValues]);
    layersByAsset.forEach((layerIds, assetKey) => {
      const value = assetValues.get(assetKey);
      if (value === undefined) unavailableLayerIds.push(...layerIds);
      else if (value !== null) layerIds.forEach(layerId => { values[layerId] = value; });
    });

    // The cursor moved during the reading. Off the Moon or off every layer,
    // this answer is for a spot the cursor has left.
    if (this.readingQueued && !this.locateReading()) {
      this.readingQueued = false;
      return;
    }

    // Only a batch where every layer answered marks the point as sampled.
    // Leaving it unmarked after a failure lets the next mouse event retry it.
    // A change of selection aborts the running reading, so this batch read
    // the current selection.
    if (unavailableLayerIds.length === 0) {
      this.lastResolvedPosition = position;
    }

    this.notifyValuesUpdate(values, false, unavailableLayerIds);

    if (this.readingQueued) {
      this.readingQueued = false;
      this.requestReading();
    }
  }

  private assetKeyForLayer(layerId: string): string | null {
    const filename = this.activeFilenames.get(layerId) ?? layersConfig.layers[layerId]?.filename;
    return filename ? pointIndexAssetKey(filename) : null;
  }

  /**
   * Reads the named assets in one request. An asset with no data at that
   * coordinate returns null, one that could not be read is absent: every asset
   * when the request fails. No request is sent when no asset is named. An answer
   * without every asset is asked for again once, as a failed request is.
   */
  private async fetchAssetValues(
    assetKeys: string[], buildUrl: () => string, readAnswer: AnswerReader, signal: AbortSignal
  ): Promise<AssetValues> {
    if (assetKeys.length === 0) return new Map();
    const url = buildUrl();
    let values: AssetValues = new Map();

    for (let attempt = 1; ; attempt++) {
      let failure: unknown = null;
      try {
        // What an earlier attempt read stays valid: the position is the same.
        values = new Map([...values, ...await this.requestAssetValues(url, readAnswer, signal)]);
        if (assetKeys.every(key => values.has(key))) return values;
      } catch (error) {
        failure = error;
      }
      // An aborted reading gave way to a newer action, so it is not retried.
      if (signal.aborted) return values;
      const isLast = failure instanceof UnknownAssetError || attempt >= this.maxFetchAttempts;
      if (isLast || !(await this.waitToRetry(signal))) {
        if (failure && !signal.aborted) console.error('Error fetching lunar point values:', failure);
        return values;
      }
    }
  }

  // False once the cursor has moved: the next reading then replaces this one
  // sooner than a retry would answer. A hold ignores the cursor, so it retries.
  private async waitToRetry(signal: AbortSignal): Promise<boolean> {
    if (this.readingQueued) return false;
    await new Promise<void>(resolve => {
      const end = () => {
        clearTimeout(timer);
        this.retryWaits.delete(end);
        resolve();
      };
      const timer = setTimeout(end, this.retryDelayMs);
      this.retryWaits.add(end);
    });
    return !signal.aborted && !this.readingQueued;
  }

  // One request, aborted past the time limit. A timeout counts as a failure,
  // an abort of `signal` as a newer action.
  private async requestAssetValues(
    url: string, readAnswer: AnswerReader, signal: AbortSignal
  ): Promise<AssetValues> {
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener('abort', abort);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort();
    }, this.requestTimeoutMs);

    try {
      const response = await fetch(url, { signal: request.signal });

      if (response.status === 404) {
        throw new UnknownAssetError('the point index does not hold every requested asset');
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      return readAnswer(await response.json());
    } catch (error) {
      if (timedOut) throw new Error(`no answer within ${this.requestTimeoutMs} ms`);
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }

  updateActiveFilename(layerId: string, filename: string) {
    this.activeFilenames.set(layerId, filename);
    if (this.selectedLayers.includes(layerId)) this.loadPointGrids([layerId]);
  }

  clearActiveFilename(layerId: string) {
    this.activeFilenames.delete(layerId);
  }

  // Clean up
  destroy() {
    this.stop();
    this.callbacks = [];
    this.scanIndicator.destroy();
    this.layerBounds.clear();
    this.activeFilenames.clear();
    this.clearPendingFetch();

    if (this.mouseMoveHandler) {
      this.mouseMoveHandler.destroy();
      this.mouseMoveHandler = null;
    }
  }
}

export const pointValueService = new PointValueService();