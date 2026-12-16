import { layersConfig } from '../layersConfig';
import { layerStatsService } from 'services/LayerStatsService';
import { entryOfLayer, hasFixedOrder, mapsOfEntry, mapUnit } from './layerEntries';

/*
 * State of the layers in Layer Management. Each function returns a new state, or
 * the same object when nothing changes. "Ticked" is the choice of a map inside its
 * entry; "drawn" is a ticked map whose entry is visible.
 */

/** Colors of an entry, shared by all its maps. */
export interface EntryStyle {
  colormap: string;
  /** Ranges set by the user, by unit. A unit absent here shows the shared range. */
  ranges: Readonly<Record<string, [number, number]>>;
  /** Values outside the range are transparent. */
  filter: boolean;
  /** The colors span the shared range, whatever range is set. */
  locked: boolean;
}

export interface LayerState {
  /** Every map of the listed entries, ticked or not, the top one first. The maps of an entry are side by side. */
  layers: readonly string[];
  ticked: ReadonlySet<string>;
  visibleEntries: ReadonlySet<string>;
  /** By layer, from 0 to 1. A layer absent here is opaque. */
  opacities: ReadonlyMap<string, number>;
  /** By entry. Every listed entry has one. */
  styles: ReadonlyMap<string, EntryStyle>;
}

/** What the map draws for a layer: its colors, their range, and the values kept. */
export interface MapDisplay {
  colormap: string;
  rescale: [number, number];
  filter: [number, number] | null;
}

/** Colors of a layer's entry, with the range of the layer's unit. */
export interface LayerStyle {
  colormap: string;
  min: number;
  max: number;
  /** The range was set by the user, instead of following the shared range. */
  rangeSet: boolean;
  filter: boolean;
  locked: boolean;
}

export const EMPTY_LAYER_STATE: LayerState = {
  layers: [],
  ticked: new Set(),
  visibleEntries: new Set(),
  opacities: new Map(),
  styles: new Map(),
};

const DEFAULT_RANGE: [number, number] = [0, 100];

/** Key of a layer's unit in `EntryStyle.ranges`, such as "ppm". Maps with the same one share a range. */
export const unitKey = (layerId: string): string => {
  const config = layersConfig.layers[layerId];
  return (config && mapUnit(config)) ?? '';
};

const mapsInList = (state: LayerState, entryId: string) =>
  state.layers.filter(layerId => entryOfLayer(layerId) === entryId);

/** Entries in the list, the top one first. */
export const listedEntries = (state: LayerState): string[] =>
  [...new Set(state.layers.map(layerId => entryOfLayer(layerId)))];

export const isDrawn = (state: LayerState, layerId: string): boolean =>
  state.ticked.has(layerId) && state.visibleEntries.has(entryOfLayer(layerId));

/** Adds an entry on top of the list with all its maps, the given ones ticked. */
export function addEntry(state: LayerState, entryId: string, ticked: string[], colormap = 'gray'): LayerState {
  if (mapsInList(state, entryId).length > 0) return state;
  const maps = mapsOfEntry(entryId);
  return {
    ...state,
    // A rock has no layer: it is listed by its id alone.
    layers: [...(maps.length > 0 ? maps : [entryId]), ...state.layers],
    ticked: new Set([...state.ticked, ...ticked]),
    visibleEntries: new Set([...state.visibleEntries, entryId]),
    styles: new Map(state.styles).set(entryId, { colormap, ranges: {}, filter: false, locked: false }),
  };
}

/** Removes an entry with its ticks, opacities and colors. */
export function removeEntry(state: LayerState, entryId: string): LayerState {
  const maps = new Set(mapsInList(state, entryId));
  if (maps.size === 0) return state;
  return {
    layers: state.layers.filter(id => !maps.has(id)),
    ticked: new Set([...state.ticked].filter(id => !maps.has(id))),
    visibleEntries: new Set([...state.visibleEntries].filter(id => id !== entryId)),
    opacities: new Map([...state.opacities].filter(([id]) => !maps.has(id))),
    styles: new Map([...state.styles].filter(([id]) => id !== entryId)),
  };
}

/** Ticks or unticks a map. Ticking one makes its entry visible. */
export function tickLayer(state: LayerState, layerId: string, on: boolean): LayerState {
  if (!state.layers.includes(layerId)) return state;
  if (on ? isDrawn(state, layerId) : !state.ticked.has(layerId)) return state;

  const ticked = new Set(state.ticked);
  if (!on) {
    ticked.delete(layerId);
    return { ...state, ticked };
  }
  return {
    ...state,
    ticked: ticked.add(layerId),
    visibleEntries: new Set([...state.visibleEntries, entryOfLayer(layerId)]),
  };
}

/** Ticks a map and unticks the others of its entry. */
export function tickOnlyLayer(state: LayerState, layerId: string): LayerState {
  return mapsInList(state, entryOfLayer(layerId))
    .reduce((next, id) => tickLayer(next, id, id === layerId), state);
}

/** Shows the given entries and hides the others. Ticks do not change. */
export function showEntries(state: LayerState, entryIds: Iterable<string>): LayerState {
  const wanted = new Set(entryIds);
  return { ...state, visibleEntries: new Set(listedEntries(state).filter(id => wanted.has(id))) };
}

/**
 * Orders the list. The maps of an entry stay together, at the place of the first
 * one given, and those of a mineral keep their default order. Listed layers left
 * out of `layerIds` go last.
 */
export function orderLayers(state: LayerState, layerIds: readonly string[]): LayerState {
  const wanted = [...new Set([...layerIds.filter(id => state.layers.includes(id)), ...state.layers])];
  const entries = [...new Set(wanted.map(id => entryOfLayer(id)))];
  const mapsOf = (entryId: string) => (hasFixedOrder(entryId) ? mapsOfEntry(entryId) : wanted)
    .filter(id => wanted.includes(id) && entryOfLayer(id) === entryId);
  return { ...state, layers: entries.flatMap(mapsOf) };
}

/**
 * Puts the given maps of one entry in this order, in the places they hold. Maps
 * of several entries, or maps that are not all listed, change nothing.
 */
export function orderMaps(state: LayerState, maps: readonly string[]): LayerState {
  const entryId = entryOfLayer(maps[0] ?? '');
  const listed = mapsInList(state, entryId);
  if (maps.length !== listed.length || !listed.every(id => maps.includes(id))) return state;
  if (maps.every((id, index) => id === listed[index])) return state;
  let next = 0;
  return { ...state, layers: state.layers.map(id => (entryOfLayer(id) === entryId ? maps[next++] : id)) };
}

/** Moves a map one place up (-1) or down (1) among the maps of its entry. */
export function moveMap(state: LayerState, layerId: string, step: -1 | 1): LayerState {
  const maps = mapsInList(state, entryOfLayer(layerId));
  const from = maps.indexOf(layerId);
  const to = from + step;
  if (from < 0 || to < 0 || to >= maps.length) return state;
  [maps[from], maps[to]] = [maps[to], maps[from]];
  return orderMaps(state, maps);
}

export function setOpacity(state: LayerState, layerId: string, opacity: number): LayerState {
  if (!state.layers.includes(layerId)) return state;
  return { ...state, opacities: new Map(state.opacities).set(layerId, opacity) };
}

/** Changes the colors of a layer's entry. */
export function changeStyle(
  state: LayerState, layerId: string, change: Partial<Pick<EntryStyle, 'colormap' | 'filter' | 'locked'>>,
): LayerState {
  const entryId = entryOfLayer(layerId);
  const style = state.styles.get(entryId);
  if (!style) return state;
  return { ...state, styles: new Map(state.styles).set(entryId, { ...style, ...change }) };
}

/** Sets the range of a layer's entry, for the unit of that layer. */
export function setRange(state: LayerState, layerId: string, range: [number, number]): LayerState {
  const entryId = entryOfLayer(layerId);
  const style = state.styles.get(entryId);
  if (!style) return state;
  const ranges = { ...style.ranges, [unitKey(layerId)]: range };
  return { ...state, styles: new Map(state.styles).set(entryId, { ...style, ranges }) };
}

/** The range of a layer's unit follows the shared range again. */
export function clearRange(state: LayerState, layerId: string): LayerState {
  const entryId = entryOfLayer(layerId);
  const style = state.styles.get(entryId);
  const unit = unitKey(layerId);
  if (!style || !(unit in style.ranges)) return state;
  const ranges = Object.fromEntries(Object.entries(style.ranges).filter(([key]) => key !== unit));
  return { ...state, styles: new Map(state.styles).set(entryId, { ...style, ranges }) };
}

const rangeOf = (layerIds: string[]): [number, number] | undefined => {
  const stats = layerIds.map(id => layerStatsService.getLayerStats(id)).filter(({ loaded }) => loaded);
  if (stats.length === 0) return undefined;
  return [Math.min(...stats.map(({ min }) => min)), Math.max(...stats.map(({ max }) => max))];
};

/**
 * The lowest and highest value of the entry's maps that have the layer's unit,
 * ticked or not, read from the file each map shows.
 */
export function sharedRange(layerId: string): [number, number] {
  return loadedSharedRange(layerId) ?? DEFAULT_RANGE;
}

/** `sharedRange`, or undefined while no map of that unit has its statistics. */
export function loadedSharedRange(layerId: string): [number, number] | undefined {
  const unit = unitKey(layerId);
  return rangeOf(mapsOfEntry(entryOfLayer(layerId)).filter(id => unitKey(id) === unit));
}

/** Range of the ticked maps of a layer's entry with the layer's unit, or undefined while none has statistics. */
export function tickedRange(state: LayerState, layerId: string): [number, number] | undefined {
  const unit = unitKey(layerId);
  return rangeOf(mapsInList(state, entryOfLayer(layerId)).filter(id => state.ticked.has(id) && unitKey(id) === unit));
}

/** Undefined for a layer that is not in the list. */
export function layerStyle(state: LayerState, layerId: string): LayerStyle | undefined {
  const style = state.styles.get(entryOfLayer(layerId));
  if (!style) return undefined;
  const set = style.ranges[unitKey(layerId)];
  const [min, max] = set ?? sharedRange(layerId);
  return { colormap: style.colormap, min, max, rangeSet: !!set, filter: style.filter, locked: style.locked };
}

/** Undefined for a layer that is not in the list. */
export function mapDisplay(state: LayerState, layerId: string): MapDisplay | undefined {
  const style = layerStyle(state, layerId);
  if (!style) return undefined;
  const range: [number, number] = [style.min, style.max];
  return {
    colormap: style.colormap,
    rescale: style.locked ? sharedRange(layerId) : range,
    filter: style.filter ? range : null,
  };
}
