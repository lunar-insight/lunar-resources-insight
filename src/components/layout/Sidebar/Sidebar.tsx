import React, { useCallback } from 'react';
import { useSidebarContext } from 'utils/context/SidebarContext';
import { useLayerContext } from 'utils/context/LayerContext';
import { layersConfig } from 'geoConfigExporter';
import { GridListLayer, GridListLayerItem } from '../GridListLayerComponent/GridListLayerComponent';
import { Button, TooltipTrigger } from 'react-aria-components';
import { ButtonTooltip } from 'components/layout/Tooltip/ButtonTooltip';
import CloseButton from '../Button/CloseButton/CloseButton';
import { useLayerBulkVisibility } from './useLayerBulkVisibility';
import { EntryMaps } from '../EntryMaps/EntryMaps';
import { entryName, entryOfLayer, mapLabelOf } from 'utils/layerEntries';
import styles from './Sidebar.module.scss';

interface SidebarProps {
  width?: number;
}

export const Sidebar: React.FC<SidebarProps> = ({ width = 400 }) => {
  const { isSidebarOpen, closeSidebar } = useSidebarContext();
  const {
    selectedLayers,
    selectedEntries,
    tickedLayers,
    visibleEntries,
    dynamicLayerMetadata,
    removeEntry,
    reorderLayers,
    setVisibleEntries,
  } = useLayerContext();

  const { showAll, hideAll } = useLayerBulkVisibility(
    selectedEntries,
    visibleEntries,
    setVisibleEntries,
  );

  // One row per entry, named after the entry. Its maps are named in its panel.
  const entryItems = selectedEntries.map((entryId, index) => {
    const maps = selectedLayers.filter(layerId => entryOfLayer(layerId) === entryId);
    const layerId = maps[0];
    const config = layersConfig.layers[layerId];
    const dynamicMeta = dynamicLayerMetadata.get(layerId);
    const category = config?.category || dynamicMeta?.category;

    const prevLayerId = index > 0 ? selectedLayers.find(id => entryOfLayer(id) === selectedEntries[index - 1]) : undefined;
    const prevCategory = prevLayerId && (layersConfig.layers[prevLayerId]?.category || dynamicLayerMetadata.get(prevLayerId)?.category);
    const isFirstOfNewCategory = !!prevLayerId && prevCategory !== category;

    let displayName = config ? entryName(entryId) : dynamicMeta?.displayName || layerId;
    if (maps.length > 1) {
      const ticked = maps.filter(id => tickedLayers.has(id));
      const labels = [...new Set(ticked.map(id => mapLabelOf(id)))].join(', ');
      displayName = `${displayName} · ${ticked.length} of ${maps.length} maps${labels ? ` · ${labels}` : ''}`;
    }

    return {
      id: entryId,
      layerId,
      maps,
      displayName,
      category,
      element: config?.element || dynamicMeta?.element,
      compound: config?.compound,
      isFirstOfNewCategory
    };
  });

  const handleReorder = (newItems: typeof entryItems) => {
    reorderLayers(newItems.flatMap(item => item.maps));
  };

  const handleRemoveAll = useCallback(() => {
    selectedEntries.forEach(entryId => removeEntry(entryId));
  }, [selectedEntries, removeEntry]);

  return (
    <div
      className={`${styles.sidebar} ${isSidebarOpen ? styles.open : styles.closed}`}
      style={{ width: `${width}px` }}
    >
      <div className={styles.header}>
        <h3 className={styles.title}>Layer Management</h3>
        <CloseButton
          onPress={closeSidebar}
          className={styles.closeButton}
        />
      </div>

      <div className={styles.bulkControls}>
        <Button
          className={styles.bulkButton}
          isDisabled={selectedLayers.length === 0}
          onPress={showAll}
        >
          <span className={`material-symbols-outlined ${styles.icon} ${styles.iconVisible}`}>visibility</span>
          <span className={styles.label}>Show All</span>
        </Button>
        <Button
          className={styles.bulkButton}
          isDisabled={selectedLayers.length === 0}
          onPress={hideAll}
        >
          <span className={`material-symbols-outlined ${styles.icon} ${styles.iconHidden}`}>visibility_off</span>
          <span className={styles.label}>Hide All</span>
        </Button>
        <div className={styles.separator} />
        <TooltipTrigger>
          <Button
            className={styles.deleteButton}
            isDisabled={selectedLayers.length === 0}
            onPress={handleRemoveAll}
            aria-label="Remove all layers"
          >
            <span className={`material-symbols-outlined ${styles.icon} ${styles.iconDelete}`}>delete_sweep</span>
          </Button>
          <ButtonTooltip placement="right">Remove all layers</ButtonTooltip>
        </TooltipTrigger>
      </div>

      <div className={styles.content}>
        <GridListLayer
          items={entryItems}
          aria-label='Layer Selection'
          selectionMode="none"
          onReorder={handleReorder}
          centerText={
            <>
              No geographic layer selected.
              <br /><br />
              Select via Base Maps, Chemistry or Geology.
            </>
          }
        >
          {(item) => (
            <GridListLayerItem
              key={item.id}
              textValue={item.displayName}
              onRemove={() => removeEntry(item.id)}
              layerId={item.layerId}
              entryId={item.maps.length > 1 ? item.id : undefined}
              category={item.category}
              element={item.element}
              compound={item.compound}
              isFirstOfNewCategory={item.isFirstOfNewCategory}
              accordionContent={<EntryMaps entryId={item.id} maps={item.maps} />}
            >
              {item.displayName}
            </GridListLayerItem>
          )}
        </GridListLayer>
      </div>
    </div>
  );
};

export default Sidebar;