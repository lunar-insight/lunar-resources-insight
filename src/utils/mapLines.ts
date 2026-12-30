import type { LayersConfig } from 'types/layers';
import type { StacItem } from 'services/StacService';
import { layersConfig } from '../layersConfig';

/** A map with a value at this share of its pixels or more covers its whole bounds. */
const FULL_PERCENT = 99.9;

/** STAC record of the version of a layer shown on the map. */
export function stacOf(layerId: string, variantIndex = 0, config: LayersConfig = layersConfig): string | undefined {
  const layer = config.layers[layerId];
  return layer?.variants?.[variantIndex]?.stac ?? layer?.stac;
}

/** Size of one measurement, such as "130 km" or "59 m". */
export function resolutionText(item: StacItem | null | undefined): string | undefined {
  const km = item?.properties['lri:resolution_km'];
  if (km === undefined) return undefined;
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km} km`;
}

/**
 * Second line of a map in its entry: resolution, region and mission. A mineral has
 * its region in its name already.
 */
export function mapDetails(layerId: string, item: StacItem | null | undefined, config: LayersConfig = layersConfig): string {
  const layer = config.layers[layerId];
  const region = layer?.category === 'mineral' ? undefined : layer?.region;
  return [resolutionText(item), region, item?.properties.mission].filter(Boolean).join(' · ');
}

/** What decides whether a map hides the maps under it. */
export interface MapCover {
  drawn: boolean;
  /** At 100% opacity. */
  opaque: boolean;
  /** Share of the file's pixels holding a value, from 0 to 100. */
  validPercent?: number;
  /** West, south, east, north, in degrees. */
  bbox?: readonly number[];
}

const contains = (outer: readonly number[], inner: readonly number[]) =>
  outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];

/**
 * The map each drawn map is hidden under, by layer. A map hides the drawn maps under
 * it when it is drawn opaque, has a value nearly everywhere in its bounds, and its
 * bounds contain theirs. A range filter makes holes, so with one nothing is hidden.
 *
 * @param maps The maps of one entry, the top one first.
 */
export function hiddenUnder(maps: readonly string[], cover: (layerId: string) => MapCover, filtered: boolean): Map<string, string> {
  const hidden = new Map<string, string>();
  if (filtered) return hidden;
  const covers = maps.map(id => ({ id, ...cover(id) }));
  const hiding = covers.filter(({ drawn, opaque, validPercent, bbox }) =>
    drawn && opaque && bbox && (validPercent ?? 0) >= FULL_PERCENT);

  covers.forEach(({ id, drawn, bbox }, index) => {
    if (!drawn || !bbox) return;
    const above = hiding.find(map => covers.indexOf(map) < index && contains(map.bbox!, bbox));
    if (above) hidden.set(id, above.id);
  });
  return hidden;
}
