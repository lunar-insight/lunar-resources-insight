import React from 'react';
import { ToggleButton } from 'react-aria-components';
import { useLayerContext } from 'utils/context/LayerContext';
import { layersConfig } from 'geoConfigExporter';
import styles from './VariantSelector.module.scss';

/** One button per version of a layer. The pressed one is shown on the map. */
export const VariantButtons: React.FC<{ layerId: string }> = ({ layerId }) => {
  const { activeVariants, swappingLayers, swapLayerVariant } = useLayerContext();
  const variants = layersConfig.layers[layerId]?.variants ?? [];
  const activeIndex = activeVariants.get(layerId) ?? 0;

  return (
    <div className={styles.pillGroup} role="group" aria-label="Resolution">
      {variants.map((v, i) => (
        <ToggleButton
          key={v.label}
          className={({ isSelected }) => `${styles.pill}${isSelected ? ` ${styles.active}` : ''}`}
          isSelected={i === activeIndex}
          isDisabled={swappingLayers.has(layerId)}
          onChange={() => { if (i !== activeIndex) swapLayerVariant(layerId, i); }}
          aria-label={v.label}
        >
          {v.label}
        </ToggleButton>
      ))}
    </div>
  );
};
