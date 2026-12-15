import React from 'react';
import { Checkbox } from 'components/layout/Checkbox/Checkbox/Checkbox';
import './RangeFilterCheckbox.scss';
import { useLayerContext } from 'utils/context/LayerContext';

interface RangeFilterCheckboxProps {
  layerId?: string;
}

export const RangeFilterCheckbox: React.FC<RangeFilterCheckboxProps> = ({ layerId }) => {
  const { updateLayerRangeFilter, getLayerStyle } = useLayerContext();
  const isChecked = !!layerId && !!getLayerStyle(layerId)?.filter;

  return (
    <div className="range-filter-checkbox-container">
      <Checkbox
        label="Filter values outside range"
        isSelected={isChecked}
        onChange={layerId ? isSelected => updateLayerRangeFilter(layerId, isSelected) : undefined}
        isDisabled={!layerId}
        className="range-filter-checkbox"
      />
    </div>
  );
};
