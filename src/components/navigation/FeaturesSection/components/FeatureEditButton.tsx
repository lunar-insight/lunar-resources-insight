import React from 'react';
import { ToggleButton, TooltipTrigger } from 'react-aria-components';
import { ButtonTooltip } from 'components/layout/Tooltip/ButtonTooltip';
import styles from './FeatureActionButton.module.scss';

interface FeatureEditButtonProps {
  isSelected: boolean;
  isDisabled: boolean;
  onChange: (selected: boolean) => void;
}

export const FeatureEditButton: React.FC<FeatureEditButtonProps> = ({ isSelected, isDisabled, onChange }) => (
  <TooltipTrigger>
    <ToggleButton
      isSelected={isSelected}
      isDisabled={isDisabled}
      onChange={onChange}
      aria-label="Edit shape"
      className={styles.actionButton}
    >
      <span className="material-symbols-outlined">edit</span>
    </ToggleButton>
    <ButtonTooltip placement="bottom">
      {isSelected ? 'Stop editing (Escape)' : 'Edit shape'}
    </ButtonTooltip>
  </TooltipTrigger>
);
