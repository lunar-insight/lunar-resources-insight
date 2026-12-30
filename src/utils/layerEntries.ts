import type { LayerConfig, LayersConfig } from 'types/layers';
import { layersConfig } from '../layersConfig';
import { displayUnit } from 'services/inspector/inspectorLayers';
import { COMPOUNDS, COMPOUND_LAYER_MAP } from 'components/navigation/submenu/Compound/data';

/*
 * An entry is one element, compound or mineral, and its maps are the layers
 * sharing it. Any other layer is an entry of its own, with its own id.
 */

function resourceOf(config: LayerConfig): string | undefined {
  if (config.category === 'chemical') return config.element;
  if (config.category === 'compound') return config.compound;
  if (config.category === 'mineral') return config.mineral;
  return undefined;
}

/** Id of the entry a layer belongs to, such as "chemical:thorium". */
export function entryOfLayer(layerId: string, config: LayersConfig = layersConfig): string {
  const layer = config.layers[layerId];
  const resource = layer && resourceOf(layer);
  return resource ? `${layer.category}:${resource}` : layerId;
}

/** Maps of an entry in their default order, the top one on the globe first. */
export function mapsOfEntry(entryId: string, config: LayersConfig = layersConfig): string[] {
  // The config lists the map under the others first.
  return Object.keys(config.layers)
    .filter(layerId => entryOfLayer(layerId, config) === entryId)
    .reverse();
}

/** Each map of a mineral covers its own region, so the maps of a mineral keep their default order. */
export function hasFixedOrder(entryId: string): boolean {
  return entryId.startsWith('mineral:');
}

/** Maps ticked when an entry opens: the marked ones, or the first of the config. Top one first. */
export function mapsTickedAtOpening(entryId: string, config: LayersConfig = layersConfig): string[] {
  const maps = mapsOfEntry(entryId, config);
  const marked = maps.filter(layerId => config.layers[layerId].tickedAtOpening);
  return marked.length > 0 ? marked : maps.slice(-1);
}

/**
 * Name of an entry in its row, such as "Thorium" or "Iron(II) oxide". An element
 * is the first word of its display name, without the isotope: "Radon-222 Count
 * Rate" is "Radon".
 */
export function entryName(entryId: string, config: LayersConfig = layersConfig): string {
  const layer = config.layers[mapsOfEntry(entryId, config).at(-1) ?? entryId];
  if (!layer) return entryId;
  const compound = COMPOUNDS.find(({ id }) => COMPOUND_LAYER_MAP[id]?.id === layer.compound);
  if (compound) return compound.name;
  const name = (layer.displayName ?? entryId).split(' · ')[0].replace(/ Abundance$/, '');
  return layer.category === 'chemical' ? name.split(/[ -]/)[0] : name;
}

/** Label of a map, without its region. */
export function mapLabelOf(layerId: string, config: LayersConfig = layersConfig): string {
  const layer = config.layers[layerId];
  return layer?.mapLabel ?? layer?.datasetLabel ?? layer?.displayName ?? layerId;
}

/** Name of a map in the list of its entry. Both polar maps of a mineral share a label, so minerals add the region. */
export function mapName(layerId: string, config: LayersConfig = layersConfig): string {
  const layer = config.layers[layerId];
  const label = mapLabelOf(layerId, config);
  return layer?.category === 'mineral' && layer.region ? `${label}, ${layer.region}` : label;
}

/** Unit the maps of an entry are grouped by: maps with the same one share a color range. */
export function mapUnit(config: LayerConfig): string | undefined {
  return config.units === 'count_rate' ? 'count rate' : displayUnit(config);
}
