import React from 'react';
import { Checkbox } from 'components/layout/Checkbox/Checkbox/Checkbox';
import styles from './GradientLockCheckbox.module.scss';
import { useLayerContext } from 'utils/context/LayerContext';

interface GradientLockCheckboxProps {
  layerId?: string;
}

export const GradientLockCheckbox: React.FC<GradientLockCheckboxProps> = ({ layerId }) => {
  const { updateLayerGradientLock, getLayerStyle } = useLayerContext();
  const isChecked = !!layerId && !!getLayerStyle(layerId)?.locked;

  return (
    <div className={styles.container}>
      <Checkbox
        label="Lock gradient to data range"
        isSelected={isChecked}
        onChange={layerId ? isSelected => updateLayerGradientLock(layerId, isSelected) : undefined}
        isDisabled={!layerId}
        className={styles.checkbox}
      />
    </div>
  );
};
