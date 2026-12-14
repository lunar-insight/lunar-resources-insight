import './LayerGradientSelect.scss'
import React, { memo, useCallback, useState, useEffect, useRef } from 'react'
import { Select, Button, Label, ListBox, ListBoxItem, Popover, SelectValue, ListBoxSection, Header } from "react-aria-components";
import { useLayerContext } from 'utils/context/LayerContext';
import { getFormattedColormaps } from 'geoConfigExporter';
import { colormapService } from 'services/ColormapService';

interface Gradient {
  category: string;
  label: string;
  value: string;
}

interface LayerGradientSelectProps {
  layerId: string;
}

interface GradientSelectProps {
  colormap: string;
  onChange: (colormap: string) => void;
}

// Renders apart from the layer context: the list holds every colormap, and is built even while closed.
const GradientSelect = memo(({ colormap, onChange }: GradientSelectProps) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [buttonWidth, setButtonWidth] = useState<number>(0);

  useEffect(() => {
    const updateButtonWidth = () => {
      if (buttonRef.current) {
        setButtonWidth(buttonRef.current.offsetWidth);
      }
    };

    // Initial measurement
    updateButtonWidth();

    const resizeObserver = new ResizeObserver(updateButtonWidth);
    if (buttonRef.current) {
      resizeObserver.observe(buttonRef.current);
    }

    return () => {
      resizeObserver.disconnect();
    };
  }, []);

  const gradients = getFormattedColormaps();

  if (gradients.length === 0) {
    console.error('No gradients available')
  }

  const groupedGradients = gradients.reduce<Record<string, Gradient[]>>((acc, gradient) => {
    if (!acc[gradient.category]) {
      acc[gradient.category] = [];
    }
    acc[gradient.category].push(gradient);
    return acc;
  }, {});

  const getGradientUrl  = (colormapName: string) => {
    return colormapService.getGradientUrl(colormapName);
  };

  return (
    <Select
      className="layer-gradient-select"
      onSelectionChange={(value) => onChange(value.toString())}
      selectedKey={colormap}
    >
      <Label>Select a gradient</Label>
      <Button 
        ref={buttonRef}
        className="layer-gradient-select__button"
        style={{
          '--selected-layer-gradient': `url('${getGradientUrl(colormap)}')`,
        } as React.CSSProperties}
      >
        <div className="layer-gradient-select__selected-value-wrapper">
          <SelectValue />  
        </div>
        <span className="layer-gradient-select__button-icon" aria-hidden="true">▼</span>
      </Button>
      <Popover 
        className="layer-gradient-select__popover"
        style={{ '--button-width': `${buttonWidth}px` } as React.CSSProperties}
      >
        <ListBox className="layer-gradient-select__list">
          {Object.entries(groupedGradients).map(([category, categoryGradients]) => (
            <ListBoxSection key={category}>
              <Header className="layer-gradient-select__section-header">
                {category}
              </Header>
              {categoryGradients.map((gradient) => (
                <ListBoxItem
                  key={gradient.value}
                  id={gradient.value}
                  textValue={gradient.label}
                  className="layer-gradient-select__list-box-item"
                  style={{
                    backgroundImage: `url('${getGradientUrl(gradient.value)}')`
                  }}
                >
                  {gradient.label}
                </ListBoxItem>
              ))}
            </ListBoxSection>
          ))}
        </ListBox>
      </Popover>
    </Select>
  );
});

const LayerGradientSelect: React.FC<LayerGradientSelectProps> = ({ layerId }) => {
  const { updateColormap, getLayerStyle } = useLayerContext();
  const handleChange = useCallback((colormap: string) => updateColormap(layerId, colormap), [layerId, updateColormap]);

  return <GradientSelect colormap={getLayerStyle(layerId)?.colormap ?? 'gray'} onChange={handleChange} />;
};

export default LayerGradientSelect;