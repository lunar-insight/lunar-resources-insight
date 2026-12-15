import React, { useCallback, useEffect, useState } from 'react';
import { useSidebarContext } from 'utils/context/SidebarContext';
import { useLayerContext } from 'utils/context/LayerContext';
import { layersConfig } from 'geoConfigExporter';
import { GridListLayer, GridListLayerItem } from '../GridListLayerComponent/GridListLayerComponent';
import { stacService, getStacRole, LayerRole } from 'services/StacService';
import LayerGradientSelect from 'components/ui/LayerGradientSelect/LayerGradientSelect';
import { LayerRangeSlider } from '../Slider/LayerRangeSlider/LayerRangeSlider';
import { LayerOpacitySlider } from '../Slider/LayerOpacitySlider/LayerOpacitySlider';
import { RangeFilterCheckbox } from '../Checkbox/RangeFilterCheckbox/RangeFilterCheckbox';
import { GradientLockCheckbox } from '../Checkbox/GradientLockCheckbox/GradientLockCheckbox';
import { Button, TooltipTrigger } from 'react-aria-components';
import { ButtonTooltip } from 'components/layout/Tooltip/ButtonTooltip';
import CloseButton from '../Button/CloseButton/CloseButton';
import { VariantSelector } from 'components/ui/VariantSelector/VariantSelector';
import { useLayerBulkVisibility } from './useLayerBulkVisibility';
import { DERIVED_INDEX_BY_LAYER_ID } from 'components/navigation/submenu/DerivedIndices/data';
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

  const [layerRoles, setLayerRoles] = useState<Map<string, LayerRole | undefined>>(new Map());

  useEffect(() => {
    let cancelled = false;

    const layersWithStac = selectedLayers
      .map((layerId) => ({ layerId, stac: layersConfig.layers[layerId]?.stac }))
      .filter((entry): entry is { layerId: string; stac: string } => !!entry.stac);

    Promise.all(
      layersWithStac.map(({ layerId, stac }) =>
        stacService.fetchStacItem(stac).then((item) => [layerId, item] as const)
      )
    ).then((entries) => {
      if (cancelled) return;

      setLayerRoles((prev) => {
        const next = new Map(prev);
        entries.forEach(([layerId, item]) => {
          next.set(layerId, item ? getStacRole(item.properties) : undefined);
        });
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [selectedLayers]);

  // One row per entry. An entry with one map shows that map.
  const entryItems = selectedEntries.map((entryId, index) => {
    const maps = selectedLayers.filter(layerId => entryOfLayer(layerId) === entryId);
    const layerId = maps[0];
    const config = layersConfig.layers[layerId];
    const dynamicMeta = dynamicLayerMetadata.get(layerId);
    const category = config?.category || dynamicMeta?.category;

    const prevLayerId = index > 0 ? selectedLayers.find(id => entryOfLayer(id) === selectedEntries[index - 1]) : undefined;
    const prevCategory = prevLayerId && (layersConfig.layers[prevLayerId]?.category || dynamicLayerMetadata.get(prevLayerId)?.category);
    const isFirstOfNewCategory = !!prevLayerId && prevCategory !== category;

    let displayName = config?.displayName || dynamicMeta?.displayName || layerId;
    if (maps.length > 1) {
      const ticked = maps.filter(id => tickedLayers.has(id));
      const labels = [...new Set(ticked.map(id => mapLabelOf(id)))].join(', ');
      displayName = `${entryName(entryId)} · ${ticked.length} of ${maps.length} maps${labels ? ` · ${labels}` : ''}`;
    }

    return {
      id: entryId,
      layerId,
      maps,
      displayName,
      category,
      element: config?.element || dynamicMeta?.element,
      compound: config?.compound,
      role: maps.length > 1 ? undefined : layerRoles.get(layerId),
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
          {(item) => {
            const { layerId } = item;

            return (
              <GridListLayerItem
                key={item.id}
                textValue={item.displayName}
                onRemove={() => removeEntry(item.id)}
                layerId={layerId}
                entryId={item.maps.length > 1 ? item.id : undefined}
                category={item.category}
                element={item.element}
                compound={item.compound}
                role={item.role}
                isFirstOfNewCategory={item.isFirstOfNewCategory}
                accordionContent={item.maps.length > 1 ? (
                  <EntryMaps entryId={item.id} maps={item.maps} />
                ) : (
                  <div className={styles.accordionContent}>
                    <VariantSelector layerId={layerId} />
                    <LayerGradientSelect layerId={layerId}/>

                    {(() => {
                      const labels = layersConfig.layers[layerId]?.isDerivedIndex
                        ? DERIVED_INDEX_BY_LAYER_ID[layerId]
                        : undefined;
                      if (!labels) return null;
                      return (
                        <div className={styles.interpretationBar}>
                          <span className={styles.interpretationLabel}>{labels.lowLabel}</span>
                          <span className={styles.interpretationArrow}>{'◄' + '─'.repeat(20) + '►'}</span>
                          <span className={styles.interpretationLabel}>{labels.highLabel}</span>
                        </div>
                      );
                    })()}

                    <div className={styles.rampContainer}>
                      <LayerRangeSlider layerId={layerId} />
                      <RangeFilterCheckbox layerId={layerId} />
                      <GradientLockCheckbox layerId={layerId} />
                    </div>

                    <LayerOpacitySlider layerId={layerId} />
                  </div>
                )}
              >
                {item.displayName}
              </GridListLayerItem>
            );
          }}
        </GridListLayer>
      </div>
    </div>
  );
};

export default Sidebar;