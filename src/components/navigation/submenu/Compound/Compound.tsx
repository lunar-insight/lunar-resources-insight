import React, { useMemo, useCallback } from "react";
import { ListBox, ListBoxItem, Text, Selection, Key } from 'react-aria-components';
import { useLayerContext } from 'utils/context/LayerContext';
import { entryOfLayer } from 'utils/layerEntries';
import { getLayersByCompound } from 'geoConfigExporter';
import { DataSourceBadge } from 'components/ui/DataSourceBadge/DataSourceBadge';
import { DataSourceLegend } from 'components/ui/DataSourceLegend/DataSourceLegend';
import InfoButton from 'components/layout/Button/InfoButton/InfoButton';
import { COMPOUNDS, COMPOUND_LAYER_MAP, CATEGORY_INFO, Compound } from './data';
import styles from './Compound.module.scss';

export interface CompoundProps {
  // Placeholder (onCompoundSelect callback for map integration)
}

const DISABLED_COMPOUND_KEYS = new Set(
  COMPOUNDS
    .filter(c => {
      const layerInfo = COMPOUND_LAYER_MAP[c.id];
      return !layerInfo || getLayersByCompound(layerInfo.id).length === 0;
    })
    .map(c => c.id)
);

const MAPPED_COMPOUNDS = COMPOUNDS.filter(c => !DISABLED_COMPOUND_KEYS.has(c.id));

// Entry of a compound in Layer Management, such as "compound:feo"
const ENTRY_OF_COMPOUND = new Map(
  MAPPED_COMPOUNDS.map(c => [c.id, entryOfLayer(getLayersByCompound(COMPOUND_LAYER_MAP[c.id].id)[0])])
);

const CompoundComponent: React.FC<CompoundProps> = () => {
  const { selectedEntries, addEntry, removeEntry } = useLayerContext();

  // Group compounds by category
  const iceCompounds = useMemo(
    () => COMPOUNDS.filter(c => c.category === 'ice'),
    []
  );
  const lunarSoilOxides = useMemo(
    () => COMPOUNDS.filter(c => c.category === 'lunar-soil-oxides'),
    []
  );
  const gasesVolatiles = useMemo(
    () => COMPOUNDS.filter(c => c.category === 'gases-volatiles'),
    []
  );

  // Derive selected state from context so it persists across modal open/close
  const selectedCompounds = useMemo(() => new Set<Key>(
    MAPPED_COMPOUNDS.filter(c => selectedEntries.includes(ENTRY_OF_COMPOUND.get(c.id))).map(c => c.id)
  ), [selectedEntries]);

  // Select all gives 'all' for one list of several, which names no entries, so it changes nothing
  const handleCompoundSelection = useCallback((keys: Selection) => {
    if (keys === 'all') return;
    MAPPED_COMPOUNDS.forEach(({ id }) => {
      const entryId = ENTRY_OF_COMPOUND.get(id);
      if (keys.has(id) && !selectedCompounds.has(id)) {
        addEntry(entryId);
      } else if (!keys.has(id) && selectedCompounds.has(id)) {
        removeEntry(entryId);
      }
    });
  }, [selectedCompounds, addEntry, removeEntry]);

  // Compound item renderer
  const renderCompoundItem = useCallback((compound: Compound) => {
    return (
      <ListBoxItem
        key={compound.id}
        id={compound.id}
        textValue={`${compound.name} ${compound.formula}`}
        className={styles.compoundItem}
      >
        <div className={styles.compoundItemContent}>
          <DataSourceBadge dataType={compound.dataType} />
          <Text slot="description" className={styles.name}>
            {compound.name}
          </Text>
          <Text slot="description" className={styles.formula}>
            {compound.formula}
          </Text>
        </div>
      </ListBoxItem>
    );
  }, []);

  // Category section renderer
  const renderCategorySection = (
    categoryKey: keyof typeof CATEGORY_INFO,
    compounds: Compound[],
    ariaLabel: string
  ) => {
    const categoryInfo = CATEGORY_INFO[categoryKey];

    return (
      <div className={styles.categorySection}>
        <div className={styles.categoryTitleContainer}>
          <h3 className={styles.categoryTitle}>{categoryInfo.title}</h3>
          <InfoButton
            tooltipText="More information"
            popoverTitle={categoryInfo.title}
            popoverBody={categoryInfo.description}
            placement="top"
            className={styles.categoryInfoButton}
          />
        </div>
        <ListBox
          aria-label={ariaLabel}
          className={styles.compoundGrid}
          layout="grid"
          selectionMode="multiple"
          // Escape closes the menu and keeps the selection, which is the list of layers.
          escapeKeyBehavior="none"
          selectedKeys={selectedCompounds}
          onSelectionChange={handleCompoundSelection}
          disabledKeys={DISABLED_COMPOUND_KEYS}
        >
          {compounds.map(renderCompoundItem)}
        </ListBox>
      </div>
    );
  };

  return (
    <div className={styles.compound}>

      {/* Legend */}
      <div className={styles.stateInfo}>
        <span className={styles.stateInfoItem}>
          <span className={`${styles.stateInfoRectangle} ${styles.stateInfoRectangleSelected}`}></span>
          Selected
        </span>

        {/* Separator */}
        <div className={styles.legendSeparator}></div>

        {/* Data Source Legend */}
        <DataSourceLegend />
      </div>

      {/* Category sections */}
      <div className={styles.compoundGridContainer}>
        {renderCategorySection('ice', iceCompounds, 'Ice Compounds')}
        {renderCategorySection('lunar-soil-oxides', lunarSoilOxides, 'Lunar Soil Oxides')}
        {renderCategorySection('gases-volatiles', gasesVolatiles, 'Gases and Volatiles')}
      </div>
    </div>
  );
};

export default CompoundComponent;
