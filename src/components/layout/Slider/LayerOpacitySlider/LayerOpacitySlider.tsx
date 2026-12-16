import React from 'react';
import { useLayerContext, useLayerOpacity } from 'utils/context/LayerContext';
import OpacitySlider from '../OpacitySlider/OpacitySlider';

interface LayerOpacitySliderProps {
  layerId: string;
  label?: string;
}

/** Opacity of one layer. A step renders this slider alone. */
export const LayerOpacitySlider: React.FC<LayerOpacitySliderProps> = ({ layerId, label = 'Layer Opacity' }) => {
  const { updateLayerOpacity } = useLayerContext();
  const opacity = useLayerOpacity(layerId);

  return (
    <OpacitySlider
      label={label}
      value={Math.round(opacity * 100)}
      minValue={0}
      maxValue={100}
      step={1}
      onChange={value => updateLayerOpacity(layerId, value / 100)}
    />
  );
};
