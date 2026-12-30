import React, { useCallback, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore } from 'react';
import { useLayerContext } from 'utils/context/LayerContext';
import { loadedSharedRange } from 'utils/layerState';
import { layerStatsService } from 'services/LayerStatsService';
import { ColorRampSlider } from '../ColorRampSlider/ColorRampSlider';

/** Each change of the range reloads the tiles. */
const SEND_DELAY_MS = 300;

const subscribeToStats = (listener: () => void) => layerStatsService.subscribe(listener);

export interface LayerRangeSliderHandle {
  /** Drops a change still waiting, so that it does not replace a range set elsewhere. */
  discard: () => void;
}

interface LayerRangeSliderProps {
  layerId: string;
  ref?: React.Ref<LayerRangeSliderHandle>;
}

/**
 * Color range of a layer's entry, for the unit of the layer. The track spans the
 * shared range. The values follow the pointer, and are sent once it rests.
 */
export const LayerRangeSlider: React.FC<LayerRangeSliderProps> = ({ layerId, ref }) => {
  const { getLayerStyle, updateRampValues } = useLayerContext();
  // The statistics arrive apart from the layer state.
  useSyncExternalStore(subscribeToStats, () => String(loadedSharedRange(layerId)));
  const [moving, setMoving] = useState<[number, number] | null>(null);
  const pendingRef = useRef<[number, number] | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const send = useCallback(() => {
    clearTimeout(timerRef.current);
    if (pendingRef.current) updateRampValues(layerId, ...pendingRef.current);
    pendingRef.current = null;
    setMoving(null);
  }, [layerId, updateRampValues]);

  // A change still waiting is sent when the slider goes away.
  useEffect(() => send, [send]);

  useImperativeHandle(ref, () => ({
    discard: () => {
      clearTimeout(timerRef.current);
      pendingRef.current = null;
      setMoving(null);
    },
  }), []);

  const handleChange = (values: number[]) => {
    pendingRef.current = [values[0], values[1]];
    setMoving(pendingRef.current);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(send, SEND_DELAY_MS);
  };

  const span = loadedSharedRange(layerId);
  const style = getLayerStyle(layerId);
  if (!span || !style) return <div>Statistics of this map are not loaded.</div>;

  const value = moving ?? [style.min, style.max];
  // A range set on another version of a map can lie outside the span.
  const minValue = Math.min(span[0], value[0]);
  const maxValue = Math.max(span[1], value[1]);

  return (
    <ColorRampSlider
      label="Color Ramp Values"
      value={value}
      minValue={minValue}
      maxValue={maxValue}
      absoluteMin={span[0]}
      absoluteMax={span[1]}
      step={Math.max((maxValue - minValue) / 1000, 0.001)}
      thumbLabels={['Min', 'Max']}
      onChange={handleChange}
    />
  );
};
