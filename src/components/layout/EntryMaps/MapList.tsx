import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button, GridList, GridListItem, useDragAndDrop } from 'react-aria-components';
import type { DroppableCollectionReorderEvent } from 'react-aria-components';
import type { LayerRole, StacItem } from 'services/StacService';
import { layerStatsService } from 'services/LayerStatsService';
import { useLayerContext } from 'utils/context/LayerContext';
import { entryName, hasFixedOrder, mapName, mapsOfEntry } from 'utils/layerEntries';
import { hiddenUnder, mapDetails, stacOf } from 'utils/mapLines';
import { useStacItems } from 'hooks/useStacItems';
import { Checkbox } from '../Checkbox/Checkbox/Checkbox';
import { MapOpacityButton } from './MapOpacityButton';
import { MapInfoButton } from './MapInfoButton';
import styles from './EntryMaps.module.scss';

/** Icon of each role a STAC record gives a layer. */
const ROLE_ICON: Record<LayerRole, { icon: string; color: string; tooltip: string }> = {
  Measured: { icon: 'straighten', color: 'hsl(120, 45%, 62%)', tooltip: 'Measured (direct instrument reading)' },
  Modeled: { icon: 'model_training', color: 'hsl(250, 62%, 75%)', tooltip: 'Modeled (derived by a model from an indirect signal)' },
  Estimated: { icon: 'functions', color: 'hsl(330, 45%, 72%)', tooltip: 'Estimated (computed from other layers)' },
  Indicator: { icon: 'sensors', color: 'hsl(173, 60%, 50%)', tooltip: 'Indicator (proxy signal, not a real quantity)' },
};

const subscribeToStats = (listener: () => void) => layerStatsService.subscribe(listener);

interface MapLineProps {
  layerId: string;
  ticked: boolean;
  item: StacItem | null | undefined;
  stacPath?: string;
  /** The map this one is hidden under. */
  hiddenBy?: string;
  isPanelOpen: boolean;
  onPanelChange: (isOpen: boolean) => void;
  /** The line has a handle to move it. */
  movable: boolean;
  /** The only map of its entry: the eye of the row shows and hides it. */
  single: boolean;
}

/** A map of an entry. Its height does not change when it is ticked, unticked or faded. */
function MapLine({ layerId, ticked, item, stacPath, hiddenBy, isPanelOpen, onPanelChange, movable, single }: MapLineProps) {
  const { setLayerTicked, tickOnlyLayer } = useLayerContext();
  const lineRef = useRef<HTMLDivElement>(null);
  const name = mapName(layerId);
  const details = mapDetails(layerId, item);
  const role = item?.properties['lri:role'];

  return (
    <GridListItem
      id={layerId}
      ref={lineRef}
      textValue={name}
      className={`${styles.line} ${single ? styles.single : ''}`}
      data-map={layerId}
      data-ticked={ticked || undefined}
    >
      {movable && (
        <Button slot="drag" className={styles.handle} aria-label={`Move ${name}. Use the up and down arrow keys.`} data-map-handle>
          <span className="material-symbols-outlined">reorder</span>
        </Button>
      )}
      {!single && (
        <Checkbox aria-label={`Show ${name}`} isSelected={ticked} onChange={on => setLayerTicked(layerId, on)} />
      )}
      <div className={styles.text}>
        <span className={styles.name}>
          <span className={styles.nameText}>{name}</span>
          {hiddenBy && <em className={styles.hiddenTag} title={`Hidden under ${mapName(hiddenBy)}`}>Hidden</em>}
        </span>
        <span className={styles.second}>
          <span className={styles.details} title={details || undefined}>
            {role && (
              <span
                className={`material-symbols-outlined ${styles.role}`}
                style={{ '--role-color': ROLE_ICON[role].color } as React.CSSProperties}
                title={ROLE_ICON[role].tooltip}
              >
                {ROLE_ICON[role].icon}
              </span>
            )}
            {details}
          </span>
          {ticked && (
            <MapOpacityButton layerId={layerId} name={name} lineRef={lineRef} isOpen={isPanelOpen} onOpenChange={onPanelChange} />
          )}
        </span>
      </div>
      {!single && (
        <Button className={styles.only} aria-label={`Show only ${name}`} onPress={() => tickOnlyLayer(layerId)}>Only</Button>
      )}
      <MapInfoButton layerId={layerId} name={name} item={item} stacPath={stacPath} />
    </GridListItem>
  );
}

interface MapListProps {
  entryId: string;
  /** The maps of the entry, the top one first. */
  maps: readonly string[];
}

/** Order of the maps after a drop: the moved ones go before or after the target. */
export function droppedOrder(maps: readonly string[], e: DroppableCollectionReorderEvent): string[] {
  const moved = maps.filter(id => e.keys.has(id));
  const rest = maps.filter(id => !e.keys.has(id));
  const target = rest.indexOf(String(e.target.key));
  if (target < 0) return [...maps];
  const at = target + (e.target.dropPosition === 'after' ? 1 : 0);
  return [...rest.slice(0, at), ...moved, ...rest.slice(at)];
}

/**
 * Every map of an entry, ticked or not, the top one first. A map is moved with
 * its handle, inside the list only, unless its entry has a fixed order. The only
 * map of an entry has no header, checkbox, handle or "Only".
 */
export const MapList: React.FC<MapListProps> = ({ entryId, maps }) => {
  const {
    tickedLayers, visibleLayers, activeVariants, getLayerStyle, subscribeToOpacity, getLayerOpacity, orderMaps,
  } = useLayerContext();
  const single = maps.length === 1;
  const movable = !single && !hasFixedOrder(entryId);
  const defaultOrder = mapsOfEntry(entryId);
  const orderChanged = maps.some((id, index) => id !== defaultOrder[index]);
  const { dragAndDropHooks } = useDragAndDrop({
    getItems: keys => [...keys].map(key => ({ 'text/plain': mapName(String(key)) })),
    onReorder: e => orderMaps(droppedOrder(maps, e)),
  });
  const [panelOf, setPanelOf] = useState<string | null>(null);
  const paths = maps.map(id => stacOf(id, activeVariants.get(id)));
  const items = useStacItems(paths.filter((path): path is string => !!path));
  // "Hidden" changes when a map reaches or leaves full opacity, and when statistics load.
  const opaque = useSyncExternalStore(subscribeToOpacity, () => maps.map(id => (getLayerOpacity(id) >= 1 ? '1' : '0')).join(''));
  useSyncExternalStore(subscribeToStats, () => maps.map(id => layerStatsService.getLayerStats(id).validPercent).join());

  const hidden = hiddenUnder(maps, id => {
    const index = maps.indexOf(id);
    return {
      drawn: visibleLayers.has(id),
      opaque: opaque[index] === '1',
      validPercent: layerStatsService.getLayerStats(id).validPercent,
      bbox: items.get(paths[index] ?? '')?.bbox as number[] | undefined,
    };
  }, !!getLayerStyle(maps[0])?.filter);

  // The panel of a map closes when the map is unticked.
  const openPanel = panelOf && tickedLayers.has(panelOf) ? panelOf : null;
  useEffect(() => {
    if (panelOf !== openPanel) setPanelOf(null);
  }, [panelOf, openPanel]);

  return (
    <div className={styles.maps} data-map-list>
      {!single && (
        <div className={styles.mapsHead}>
          <span>Maps, top one first</span>
          {orderChanged && (
            <Button className={styles.mini} onPress={() => orderMaps(defaultOrder)}>Reset order</Button>
          )}
        </div>
      )}
      {/* React Aria cannot add or remove drag and drop on a list already mounted. */}
      <GridList
        key={String(movable)}
        aria-label={`Maps of ${entryName(entryId)}`}
        className={styles.mapList}
        dragAndDropHooks={movable ? dragAndDropHooks : undefined}
      >
        {maps.map((id, index) => (
          <MapLine
            key={id}
            layerId={id}
            ticked={tickedLayers.has(id)}
            item={items.get(paths[index] ?? '')}
            stacPath={paths[index]}
            hiddenBy={hidden.get(id)}
            isPanelOpen={openPanel === id}
            onPanelChange={isOpen => setPanelOf(isOpen ? id : null)}
            movable={movable}
            single={single}
          />
        ))}
      </GridList>
    </div>
  );
};
