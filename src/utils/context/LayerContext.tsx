import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { layersConfig, getLayersByCompound } from 'geoConfigExporter';
import { GlobeLayers } from 'services/GlobeLayers';
import { layerStatsService } from 'services/LayerStatsService';
import { pointValueService } from 'services/PointValueService';
import { useMouseTracking } from 'utils/MouseTrackingProvider';
import { entryOfLayer, mapsOfEntry, mapsTickedAtOpening } from 'utils/layerEntries';
import * as layerState from 'utils/layerState';
import type { LayerState, LayerStyle, MapDisplay } from 'utils/layerState';
import { useViewer } from './ViewerContext';

export type { LayerStyle, MapDisplay } from 'utils/layerState';

interface DynamicLayerMetadata {
  displayName: string;
  category: string;
  element?: string;
}

export interface AddLayerOptions {
  /** First colors of an entry that is not in the list yet. */
  colormap?: string;
  /** Added by the Inspector, which removes it on a second press until it is adjusted. */
  fromInspector?: boolean;
}

/**
 * The layers of Layer Management. An entry is one element, compound or mineral, and
 * its maps are the layers sharing it: they are added, removed, shown and colored
 * together, and ticked one by one. A layer that shares nothing is an entry of its own.
 */
interface LayerContextType {
  /** Every map of the listed entries, ticked or not, the top one first. */
  selectedLayers: readonly string[];
  selectedEntries: string[];
  tickedLayers: ReadonlySet<string>;
  visibleEntries: ReadonlySet<string>;
  /** Layers drawn on the globe: ticked, in a visible entry. */
  visibleLayers: ReadonlySet<string>;
  dynamicLayerMetadata: Map<string, DynamicLayerMetadata>;

  /** Adds an entry with the maps it opens on. */
  addEntry: (entryId: string) => void;
  /** Ticks a layer, or the layers of a compound. An entry not in the list is added with these alone ticked. */
  addLayer: (layer: string, metadata?: DynamicLayerMetadata, options?: AddLayerOptions) => void;
  /** Removes the whole entry of a layer or compound. */
  removeLayer: (layer: string) => void;
  /** Sets the order of the list. The maps of an entry stay together. */
  reorderLayers: (layers: string[]) => void;
  /** Puts the maps of one entry in this order. */
  orderMaps: (maps: readonly string[]) => void;
  /** Moves a map one place up (-1) or down (1) among the maps of its entry. */
  moveMap: (layer: string, step: -1 | 1) => void;

  /** Ticking a map makes its entry visible. */
  setLayerTicked: (layer: string, ticked: boolean) => void;
  /** Ticks a layer and unticks the other maps of its entry. */
  tickOnlyLayer: (layer: string) => void;
  /** Unticks a drawn layer, or draws it. */
  toggleLayerVisibility: (layer: string) => void;
  /** Shows or hides an entry. Its ticks do not change. */
  toggleEntryVisibility: (entryId: string) => void;
  /** Shows these entries and hides the others. Ticks do not change. */
  setVisibleEntries: (entryIds: Set<string>) => void;

  /** The colors below belong to the layer's entry. The range is the one of the layer's unit. */
  updateColormap: (layer: string, colormap: string) => void;
  updateRampValues: (layer: string, min: number, max: number) => void;
  /** The range of the layer's unit follows the shared range again. */
  resetRampValues: (layer: string) => void;
  /** Range of the ticked maps of the entry with the layer's unit, undefined while none has statistics. */
  getTickedRange: (layer: string) => [number, number] | undefined;
  updateLayerRangeFilter: (layer: string, enabled: boolean) => void;
  updateLayerGradientLock: (layer: string, locked: boolean) => void;
  getLayerStyle: (layer: string) => LayerStyle | undefined;

  /** The opacity belongs to the layer alone. `useLayerOpacity` follows it: a change does not render this context's readers. */
  updateLayerOpacity: (layer: string, opacity: number) => void;
  getLayerOpacity: (layer: string) => number;
  subscribeToOpacity: (listener: () => void) => () => void;

  activeVariants: Map<string, number>;
  swappingLayers: Set<string>;
  swapLayerVariant: (layerId: string, variantIndex: number) => Promise<void>;
  /** Undefined for a layer that is not loaded on the globe. */
  getMapDisplay: (layer: string) => MapDisplay | undefined;
  isInspectorLayer: (layer: string) => boolean;
}

const LayerContext = createContext<LayerContextType | undefined>(undefined);

/** Layers of an id, which is a layer, a compound, or a resource without a layer. */
function layersOf(id: string): string[] {
  if (layersConfig.layers[id]) return [id];
  const layers = getLayersByCompound(id);
  return layers.length > 0 ? layers : [id];
}

function without<V>(map: Map<string, V>, keys: string[]): Map<string, V> {
  return new Map([...map].filter(([key]) => !keys.includes(key)));
}

export const LayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<LayerState>(layerState.EMPTY_LAYER_STATE);
  // The current state, for the globe and for several changes made before a render.
  const stateRef = useRef(state);
  const opacityListenersRef = useRef(new Set<() => void>());
  const [dynamicLayerMetadata, setDynamicLayerMetadata] = useState<Map<string, DynamicLayerMetadata>>(new Map());
  const [activeVariants, setActiveVariants] = useState<Map<string, number>>(new Map());
  const [swappingLayers, setSwappingLayers] = useState<Set<string>>(new Set());
  const swappingRef = useRef<Set<string>>(new Set());
  // Entries added by the Inspector and not adjusted since.
  const inspectorEntriesRef = useRef<Set<string>>(new Set());
  // Raised when a layer gets new tiles, which changes what `getMapDisplay` returns.
  const [tilesVersion, setTilesVersion] = useState(0);
  const { viewer } = useViewer();
  const { hasDisableRequests } = useMouseTracking();
  const globeRef = useRef<GlobeLayers | null>(null);

  if (viewer && !globeRef.current) {
    globeRef.current = new GlobeLayers({
      viewer,
      drawingOf: layer => ({
        ...layerState.mapDisplay(stateRef.current, layer),
        show: layerState.isDrawn(stateRef.current, layer),
        opacity: stateRef.current.opacities.get(layer) ?? 1,
      }),
      order: () => stateRef.current.layers,
      onNewTiles: () => setTilesVersion(v => v + 1),
      isTrackingDisabled: hasDisableRequests,
    });
  }

  const apply = useCallback((next: LayerState) => {
    stateRef.current = next;
    globeRef.current?.update();
    opacityListenersRef.current.forEach(listener => listener());
  }, []);

  const change = useCallback((next: LayerState) => {
    apply(next);
    setState(next);
  }, [apply]);

  /** A change of the user to an entry, which the Inspector no longer removes. */
  const adjust = useCallback((layer: string, next: LayerState) => {
    if (next === stateRef.current) return;
    inspectorEntriesRef.current.delete(entryOfLayer(layer));
    change(next);
  }, [change]);

  // A range is wrong until the statistics of its files are loaded.
  useEffect(() => layerStatsService.subscribe(() => globeRef.current?.update()), []);

  const loadEntry = useCallback((entryId: string) => {
    mapsOfEntry(entryId).forEach(layer => globeRef.current?.add(layer));
  }, []);


  const addEntry = useCallback((entryId: string) => {
    change(layerState.addEntry(stateRef.current, entryId, mapsTickedAtOpening(entryId)));
    loadEntry(entryId);
  }, [change, loadEntry]);

  const addLayer = useCallback((id: string, metadata?: DynamicLayerMetadata, options?: AddLayerOptions) => {
    layersOf(id).forEach(layer => {
      const entryId = entryOfLayer(layer);
      if (metadata) setDynamicLayerMetadata(prev => new Map(prev).set(layer, metadata));

      if (stateRef.current.styles.has(entryId)) {
        adjust(layer, layerState.tickLayer(stateRef.current, layer, true));
      } else {
        if (options?.fromInspector) inspectorEntriesRef.current.add(entryId);
        change(layerState.addEntry(stateRef.current, entryId, [layer], options?.colormap));
      }
      loadEntry(entryId);
    });
  }, [adjust, change, loadEntry]);

  const removeLayer = useCallback((id: string) => {
    new Set(layersOf(id).map(layer => entryOfLayer(layer))).forEach(entryId => {
      const layers = stateRef.current.layers.filter(layer => entryOfLayer(layer) === entryId);
      layers.forEach(layer => {
        globeRef.current?.remove(layer);
        layerStatsService.clearActiveFile(layer);
        pointValueService.clearActiveFilename(layer);
        swappingRef.current.delete(layer);
      });
      inspectorEntriesRef.current.delete(entryId);
      setDynamicLayerMetadata(prev => without(prev, layers));
      setActiveVariants(prev => without(prev, layers));
      setSwappingLayers(new Set(swappingRef.current));
      change(layerState.removeEntry(stateRef.current, entryId));
    });
  }, [change]);

  const reorderLayers = useCallback((layers: string[]) => {
    change(layerState.orderLayers(stateRef.current, layers));
    globeRef.current?.reorder();
  }, [change]);

  /** A new order of the maps of an entry. */
  const reorderMaps = useCallback((layer: string, next: LayerState) => {
    if (next === stateRef.current) return;
    adjust(layer, next);
    globeRef.current?.reorder();
  }, [adjust]);

  const orderMaps = useCallback((maps: readonly string[]) => {
    reorderMaps(maps[0], layerState.orderMaps(stateRef.current, maps));
  }, [reorderMaps]);

  const moveMap = useCallback((layer: string, step: -1 | 1) => {
    reorderMaps(layer, layerState.moveMap(stateRef.current, layer, step));
  }, [reorderMaps]);


  const setLayerTicked = useCallback((layer: string, ticked: boolean) => {
    adjust(layer, layerState.tickLayer(stateRef.current, layer, ticked));
  }, [adjust]);

  const tickOnlyLayer = useCallback((layer: string) => {
    adjust(layer, layerState.tickOnlyLayer(stateRef.current, layer));
  }, [adjust]);

  const toggleLayerVisibility = useCallback((layer: string) => {
    setLayerTicked(layer, !layerState.isDrawn(stateRef.current, layer));
  }, [setLayerTicked]);

  const setVisibleEntries = useCallback((entryIds: Iterable<string>) => {
    change(layerState.showEntries(stateRef.current, entryIds));
  }, [change]);

  const toggleEntryVisibility = useCallback((entryId: string) => {
    const visible = new Set(stateRef.current.visibleEntries);
    if (!visible.delete(entryId)) visible.add(entryId);
    setVisibleEntries(visible);
  }, [setVisibleEntries]);


  const updateColormap = useCallback((layer: string, colormap: string) => {
    adjust(layer, layerState.changeStyle(stateRef.current, layer, { colormap }));
  }, [adjust]);

  const updateRampValues = useCallback((layer: string, min: number, max: number) => {
    adjust(layer, layerState.setRange(stateRef.current, layer, [min, max]));
  }, [adjust]);

  const resetRampValues = useCallback((layer: string) => {
    adjust(layer, layerState.clearRange(stateRef.current, layer));
  }, [adjust]);

  const updateLayerRangeFilter = useCallback((layer: string, filter: boolean) => {
    adjust(layer, layerState.changeStyle(stateRef.current, layer, { filter }));
  }, [adjust]);

  const updateLayerGradientLock = useCallback((layer: string, locked: boolean) => {
    adjust(layer, layerState.changeStyle(stateRef.current, layer, { locked }));
  }, [adjust]);

  const updateLayerOpacity = useCallback((layer: string, opacity: number) => {
    const next = layerState.setOpacity(stateRef.current, layer, opacity);
    // A slider sends one change per step, and rendering every reader of the context
    // takes longer than a step.
    if (inspectorEntriesRef.current.has(entryOfLayer(layer))) adjust(layer, next);
    else apply(next);
  }, [adjust, apply]);

  const getLayerOpacity = useCallback((layer: string) => stateRef.current.opacities.get(layer) ?? 1, []);

  const subscribeToOpacity = useCallback((listener: () => void) => {
    opacityListenersRef.current.add(listener);
    return () => { opacityListenersRef.current.delete(listener); };
  }, []);


  const swapLayerVariant = useCallback(async (layer: string, variantIndex: number) => {
    const variant = layersConfig.layers[layer]?.variants?.[variantIndex];
    const globe = globeRef.current;
    if (!variant || !globe?.has(layer) || swappingRef.current.has(layer)) return;

    swappingRef.current.add(layer);
    setSwappingLayers(new Set(swappingRef.current));

    const result = await globe.load(layer, variant.filename, variant.stac);
    // Removing the layer cleared its marks, and it can be back in the list by now.
    if (result === 'stopped') return;

    swappingRef.current.delete(layer);
    setSwappingLayers(new Set(swappingRef.current));
    if (result === 'failed') return;

    inspectorEntriesRef.current.delete(entryOfLayer(layer));
    setActiveVariants(prev => new Map(prev).set(layer, variantIndex));
  }, []);


  const contextValue = useMemo<LayerContextType>(() => ({
    selectedLayers: state.layers,
    selectedEntries: layerState.listedEntries(state),
    tickedLayers: state.ticked,
    visibleEntries: state.visibleEntries,
    visibleLayers: new Set(state.layers.filter(layer => layerState.isDrawn(state, layer))),
    dynamicLayerMetadata,
    addEntry,
    addLayer,
    removeLayer,
    reorderLayers,
    orderMaps,
    moveMap,
    setLayerTicked,
    tickOnlyLayer,
    toggleLayerVisibility,
    toggleEntryVisibility,
    setVisibleEntries,
    updateColormap,
    updateRampValues,
    resetRampValues,
    getTickedRange: layer => layerState.tickedRange(stateRef.current, layer),
    updateLayerRangeFilter,
    updateLayerGradientLock,
    getLayerStyle: layer => layerState.layerStyle(stateRef.current, layer),
    updateLayerOpacity,
    getLayerOpacity,
    subscribeToOpacity,
    activeVariants,
    swappingLayers,
    swapLayerVariant,
    getMapDisplay: layer => (globeRef.current?.has(layer) ? layerState.mapDisplay(stateRef.current, layer) : undefined),
    isInspectorLayer: layer => inspectorEntriesRef.current.has(entryOfLayer(layer)),
  }), [
    state,
    tilesVersion,
    dynamicLayerMetadata,
    addEntry,
    addLayer,
    removeLayer,
    reorderLayers,
    orderMaps,
    moveMap,
    setLayerTicked,
    tickOnlyLayer,
    toggleLayerVisibility,
    toggleEntryVisibility,
    setVisibleEntries,
    updateColormap,
    updateRampValues,
    resetRampValues,
    updateLayerRangeFilter,
    updateLayerGradientLock,
    updateLayerOpacity,
    getLayerOpacity,
    subscribeToOpacity,
    activeVariants,
    swappingLayers,
    swapLayerVariant,
  ]);

  return (
    <LayerContext.Provider value={contextValue}>
      {children}
    </LayerContext.Provider>
  );
};

export const useLayerContext = () => {
  const context = useContext(LayerContext);
  if (!context) {
    throw new Error('useLayerContext must be used within a LayerProvider');
  }
  return context;
};

/** Opacity of a layer, from 0 to 1. Renders on each step of a slider. */
export function useLayerOpacity(layer: string): number {
  const { subscribeToOpacity, getLayerOpacity } = useLayerContext();
  return useSyncExternalStore(subscribeToOpacity, () => getLayerOpacity(layer));
}
