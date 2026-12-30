import React from 'react';
import { Button, Dialog, Popover } from 'react-aria-components';
import { layersConfig } from 'geoConfigExporter';
import { useLayerOpacity } from 'utils/context/LayerContext';
import { LayerOpacitySlider } from '../Slider/LayerOpacitySlider/LayerOpacitySlider';
import { VariantButtons } from 'components/ui/VariantSelector/VariantSelector';
import styles from './EntryMaps.module.scss';

interface MapOpacityButtonProps {
  layerId: string;
  name: string;
  /** The line of the map: the panel opens under it. */
  lineRef: React.RefObject<HTMLDivElement | null>;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

/**
 * Opacity of a map, filled up to its value when the map is faded. It opens a panel
 * with the opacity slider and, for a map with several versions, its resolutions.
 */
export const MapOpacityButton: React.FC<MapOpacityButtonProps> = ({ layerId, name, lineRef, isOpen, onOpenChange }) => {
  const percent = Math.round(useLayerOpacity(layerId) * 100);
  const hasVersions = (layersConfig.layers[layerId]?.variants?.length ?? 0) > 1;
  const label = `Opacity${hasVersions ? ' and resolution' : ''} of ${name}`;

  return (
    <>
      <Button
        className={`${styles.percent} ${percent < 100 ? styles.faded : ''}`}
        style={{ '--fill': `${percent}%` } as React.CSSProperties}
        aria-label={label}
        aria-expanded={isOpen}
        onPress={() => onOpenChange(!isOpen)}
      >
        {percent}%
      </Button>
      <Popover
        triggerRef={lineRef}
        isOpen={isOpen}
        onOpenChange={onOpenChange}
        placement="bottom end"
        offset={2}
        className={styles.panel}
      >
        <Dialog aria-label={label} className={styles.panelDialog}>
          <LayerOpacitySlider layerId={layerId} label="Opacity" />
          {hasVersions && <VariantButtons layerId={layerId} />}
        </Dialog>
      </Popover>
    </>
  );
};
