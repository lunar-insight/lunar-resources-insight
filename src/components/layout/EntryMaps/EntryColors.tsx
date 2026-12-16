import React, { useRef, useState, useSyncExternalStore } from 'react';
import { Button, ToggleButton, ToggleButtonGroup, TooltipTrigger } from 'react-aria-components';
import { layerStatsService } from 'services/LayerStatsService';
import { useLayerContext } from 'utils/context/LayerContext';
import { entryName } from 'utils/layerEntries';
import { unitKey } from 'utils/layerState';
import LayerGradientSelect from 'components/ui/LayerGradientSelect/LayerGradientSelect';
import { LayerRangeSlider, type LayerRangeSliderHandle } from '../Slider/LayerRangeSlider/LayerRangeSlider';
import { RangeFilterCheckbox } from '../Checkbox/RangeFilterCheckbox/RangeFilterCheckbox';
import { GradientLockCheckbox } from '../Checkbox/GradientLockCheckbox/GradientLockCheckbox';
import { ButtonTooltip } from '../Tooltip/ButtonTooltip';
import styles from './EntryMaps.module.scss';

const subscribeToStats = (listener: () => void) => layerStatsService.subscribe(listener);

interface EntryColorsProps {
  entryId: string;
  /** The maps of the entry, the top one first. */
  maps: readonly string[];
}

/**
 * Colors shared by the maps of an entry, with one range per unit. The unit shown
 * first is the one of the top ticked map. Not usable while no map is ticked.
 * With one map, its range is the full range, so there is nothing to fit.
 */
export const EntryColors: React.FC<EntryColorsProps> = ({ entryId, maps }) => {
  const { tickedLayers, getLayerStyle, getTickedRange, updateRampValues, resetRampValues } = useLayerContext();
  const [chosenUnit, setChosenUnit] = useState<string>();
  const sliderRef = useRef<LayerRangeSliderHandle>(null);

  // One map stands for each unit.
  const units = new Map<string, string>();
  maps.forEach(id => { if (!units.has(unitKey(id))) units.set(unitKey(id), id); });
  const topTicked = maps.find(id => tickedLayers.has(id));
  const unit = chosenUnit !== undefined && units.has(chosenUnit) ? chosenUnit : unitKey(topTicked ?? maps[0]);
  const layer = units.get(unit)!;

  // The range of the ticked maps follows their statistics.
  useSyncExternalStore(subscribeToStats, () => String(getTickedRange(layer)));
  const fit = getTickedRange(layer);
  const asleep = !topTicked;
  // A move of the slider still waiting would replace the exact range sent here.
  const fitRange = () => {
    if (!fit) return;
    sliderRef.current!.discard();
    updateRampValues(layer, ...fit!);
  };
  const inUnit = units.size > 1 ? ` in ${unit}` : '';
  const unavailable = !maps.some(id => tickedLayers.has(id) && unitKey(id) === unit)
    ? ` No map${inUnit} is ticked.`
    : ' The statistics of the ticked maps are not loaded yet.';
  const fullRange = () => {
    sliderRef.current!.discard();
    resetRampValues(layer);
  };

  return (
    <div className={styles.colors}>
      <div className={styles.colorsHead}>
        <span>Colors of <b>{entryName(entryId)}</b></span>
        {units.size > 1 && (
          <ToggleButtonGroup
            aria-label="Unit of the range"
            className={styles.units}
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[unit]}
            onSelectionChange={keys => setChosenUnit(String([...keys][0]))}
          >
            {[...units.keys()].map(key => (
              <ToggleButton key={key} id={key} className={styles.unit}>{key}</ToggleButton>
            ))}
          </ToggleButtonGroup>
        )}
      </div>
      <div className={`${styles.colorControls} ${asleep ? styles.asleep : ''}`} inert={asleep}>
        <LayerGradientSelect layerId={layer} />
        <div className={styles.range}>
          <LayerRangeSlider key={layer} ref={sliderRef} layerId={layer} />
          <div className={styles.rangeButtons}>
            {maps.length > 1 && (
              // Not disabled while unavailable, so that its tooltip still shows.
              <TooltipTrigger delay={400}>
                <Button className={styles.mini} aria-disabled={!fit || undefined} onPress={fitRange}>
                  Fit to visible maps
                </Button>
                <ButtonTooltip placement="top" style={{ maxWidth: '16rem' }}>
                  Sets the range to the values of the ticked maps{inUnit}, so their colors use the
                  whole gradient.{!fit && unavailable}
                </ButtonTooltip>
              </TooltipTrigger>
            )}
            {getLayerStyle(layer)?.rangeSet && (
              <Button className={styles.mini} onPress={fullRange}>Full range</Button>
            )}
          </div>
          <RangeFilterCheckbox layerId={layer} />
          <GradientLockCheckbox layerId={layer} />
        </div>
      </div>
    </div>
  );
};
