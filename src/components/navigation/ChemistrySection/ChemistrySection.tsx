import React, { useState, useEffect, useMemo } from 'react'
import styles from './ChemistrySection.module.scss';
import { Button } from 'react-aria-components';
import ModalOverlayContainer from 'components/layout/ModalOverlayContainer/ModalOverlayContainer';
import PeriodicTable, { ALL_ELEMENTS_FLAT } from '../submenu/PeriodicTable/PeriodicTable';
import { Element } from 'constants/periodicTableData';
import Compound from '../submenu/Compound/Compound';
import DerivedIndices from '../submenu/DerivedIndices/DerivedIndices';
import { useLayerContext } from 'utils/context/LayerContext';
import { entryOfLayer } from 'utils/layerEntries';
import { layersConfig } from 'geoConfigExporter';
import { pointValueService } from 'services/PointValueService';
import { useScannerContext } from 'utils/context/ScannerContext';
import { useViewer } from 'utils/context/ViewerContext';
import { DraggableBoxContentContainer } from 'components/layout/DraggableBoxContentContainer/DraggableBoxContentContainer';
import { Portal } from 'components/ui/Portal/Portal';
import './MapHoverValuesBox.scss';
import { ResourceBarsVisualizer } from 'components/viewer/ResourceBarsVisualizer/ResourceBarsVisualizer';
import { DerivedIndexVisualizer } from 'components/viewer/DerivedIndexVisualizer/DerivedIndexVisualizer';
import { useBoundaryRef } from 'components/reference/BoundaryRefProvider';
import { useZIndex } from 'utils/ZIndexProvider';

type ScannerKind = 'chemical' | 'compound' | 'derivedIndex' | 'mineral';

// The last reading. It stays while the scan is paused.
interface ScannerReading {
  // The layers read for each window that was open and still is
  layerIds: Partial<Record<ScannerKind, string[]>>;
  values: { [layerId: string]: number };
  unavailableLayerIds: string[];
}

// Ticked maps of a window, by the state of their last reading
interface ScannedLayers {
  // All of them, in the order of Layer Management, which the bars follow
  layerIds: string[];
  values: { [layerId: string]: number };
  nodataLayerIds: string[];
  unavailableLayerIds: string[];
  unreadLayerIds: string[];
}

const ChemistrySection: React.FC = () => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCompoundModalOpen, setIsCompoundModalOpen] = useState(false);
  const [isDerivedIndicesModalOpen, setIsDerivedIndicesModalOpen] = useState(false);
  const [reading, setReading] = useState<ScannerReading>({ layerIds: {}, values: {}, unavailableLayerIds: [] });
  const [isPaused, setIsPaused] = useState(false);

  // Which layer feeds the bar for a given symbol, when more than one selected
  // layer resolves to the same element, compound or mineral. State lives at this
  // level so the choice survives the box unmounting on every scan pause/resume.
  const [activeChemicalDataset, setActiveChemicalDataset] = useState<Map<string, string>>(new Map());
  const [activeCompoundDataset, setActiveCompoundDataset] = useState<Map<string, string>>(new Map());
  const [activeMineralDataset, setActiveMineralDataset] = useState<Map<string, string>>(new Map());

  const selectChemicalDataset = (symbol: string, layerName: string) => {
    setActiveChemicalDataset(prev => new Map(prev).set(symbol, layerName));
  };

  const selectCompoundDataset = (symbol: string, layerName: string) => {
    setActiveCompoundDataset(prev => new Map(prev).set(symbol, layerName));
  };

  const selectMineralDataset = (symbol: string, layerName: string) => {
    setActiveMineralDataset(prev => new Map(prev).set(symbol, layerName));
  };

  const boundaryRef = useBoundaryRef();
  const { addEntry, removeEntry, selectedLayers, tickedLayers } = useLayerContext();
  const { registerModal, unregisterModal } = useZIndex();
  const { viewer } = useViewer();
  const {
    showElementScanner, toggleElementScanner,
    showCompoundScanner, toggleCompoundScanner,
    showDerivedIndexScanner, toggleDerivedIndexScanner,
    showMineralScanner, toggleMineralScanner,
  } = useScannerContext();

  const selectedChemicalLayerIds = useMemo(
    () => selectedLayers.filter(id => layersConfig.layers[id]?.category === 'chemical'),
    [selectedLayers]
  );

  const selectedCompoundLayerIds = useMemo(
    () => selectedLayers.filter(id => layersConfig.layers[id]?.category === 'compound'),
    [selectedLayers]
  );

  const selectedDerivedIndexLayerIds = useMemo(
    () => selectedLayers.filter(id => layersConfig.layers[id]?.category === 'derived-index'),
    [selectedLayers]
  );

  // Ground-data-only minerals are selected under their own id with no layer config, so they are excluded
  const selectedMineralLayerIds = useMemo(
    () => selectedLayers.filter(id => layersConfig.layers[id]?.category === 'mineral'),
    [selectedLayers]
  );

  // The scanners read the ticked maps.
  const scannedLayerIds = useMemo(() => {
    const ticked = (ids: string[]) => ids.filter(id => tickedLayers.has(id));
    return {
      chemical: ticked(selectedChemicalLayerIds),
      compound: ticked(selectedCompoundLayerIds),
      derivedIndex: ticked(selectedDerivedIndexLayerIds),
      mineral: ticked(selectedMineralLayerIds),
    };
  }, [tickedLayers, selectedChemicalLayerIds, selectedCompoundLayerIds, selectedDerivedIndexLayerIds, selectedMineralLayerIds]);

  const selectedElements = useMemo(() => {
    const atomicNumbers = new Set<number>();
    selectedChemicalLayerIds.forEach(layerId => {
      const config = layersConfig.layers[layerId];
      if (config?.element) {
        const element = ALL_ELEMENTS_FLAT.find(el => el.name.toLowerCase() === config.element);
        if (element) atomicNumbers.add(element.atomicNumber);
      }
    });
    return atomicNumbers;
  }, [selectedChemicalLayerIds]);

  // Initialize the service with the viewer and selected layers
  useEffect(() => {
    pointValueService.setViewer(viewer);
  }, [viewer]);

  const openScanners = useMemo((): ScannerKind[] => [
    ...(showElementScanner ? ['chemical' as const] : []),
    ...(showCompoundScanner ? ['compound' as const] : []),
    ...(showDerivedIndexScanner ? ['derivedIndex' as const] : []),
    ...(showMineralScanner ? ['mineral' as const] : []),
  ], [showElementScanner, showCompoundScanner, showDerivedIndexScanner, showMineralScanner]);

  // A closed window is hidden, where a chart has no size to be drawn at, so it
  // forgets its reading.
  useEffect(() => {
    setReading(current => ({
      ...current,
      layerIds: Object.fromEntries(Object.entries(current.layerIds).filter(([kind]) => openScanners.includes(kind as ScannerKind))),
    }));
  }, [openScanners]);

  useEffect(() => {
    if (openScanners.length === 0) {
      pointValueService.stop();
      setIsPaused(false);
      return;
    }

    pointValueService.start();
    const unsubscribe = pointValueService.onValuesUpdate((data) => {
      setIsPaused(data.isPaused || false);
      if (data.isPaused) return;
      setReading({
        layerIds: Object.fromEntries(openScanners.map(kind => [kind, scannedLayerIds[kind]])),
        values: data.values,
        unavailableLayerIds: data.unavailableLayerIds,
      });
    });
    return unsubscribe;
  }, [openScanners, scannedLayerIds]);

  // A scan costs per layer, and a closed window displays nothing, so only the
  // open windows contribute layers. The service can answer during this call, so
  // it follows the subscription.
  useEffect(() => {
    pointValueService.setSelectedLayers(openScanners.flatMap(kind => scannedLayerIds[kind]));
  }, [openScanners, scannedLayerIds]);

  // Auto close element scanner when all elements are deselected while scanner is open
  useEffect(() => {
    if (selectedElements.size === 0 && showElementScanner) {
      toggleElementScanner(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedElements.size]);

  // Auto close compound scanner when all compounds are deselected while scanner is open
  useEffect(() => {
    if (selectedCompoundLayerIds.length === 0 && showCompoundScanner) {
      toggleCompoundScanner(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompoundLayerIds.length]);

  // Auto close derived index scanner when all derived index layers are deselected while scanner is open
  useEffect(() => {
    if (selectedDerivedIndexLayerIds.length === 0 && showDerivedIndexScanner) {
      toggleDerivedIndexScanner(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDerivedIndexLayerIds.length]);

  // Auto close mineral scanner when all mineral layers are deselected while scanner is open
  useEffect(() => {
    if (selectedMineralLayerIds.length === 0 && showMineralScanner) {
      toggleMineralScanner(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMineralLayerIds.length]);

  const handleOpenPeriodicTable = () => {
    setIsModalOpen(true);
    registerModal('periodic-table-modal');
  };

  const handleClosePeriodicTable = () => {
    setIsModalOpen(false);
    unregisterModal('periodic-table-modal');
  };

  const handleOpenCompound = () => {
    setIsCompoundModalOpen(true);
    registerModal('compound-modal');
  };

  const handleCloseCompound = () => {
    setIsCompoundModalOpen(false);
    unregisterModal('compound-modal');
  }

  const handleOpenDerivedIndices = () => {
    setIsDerivedIndicesModalOpen(true);
    registerModal('derived-indices-modal');
  };

  const handleCloseDerivedIndices = () => {
    setIsDerivedIndicesModalOpen(false);
    unregisterModal('derived-indices-modal');
  };

  const handleElementSelection = (element: Element) => {
    const elementName = element.name.toLowerCase();
    const layerId = Object.keys(layersConfig.layers).find(id => {
      const config = layersConfig.layers[id];
      return config.category === 'chemical' && config.element === elementName;
    });

    if (!layerId) {
      console.warn(`No layers found for element ${element.name}`);
      return;
    }

    if (selectedElements.has(element.atomicNumber)) removeEntry(entryOfLayer(layerId));
    else addEntry(entryOfLayer(layerId));
  };

  // Content of a scanner window: its ticked maps by the state of their last
  // reading, or a message when it has none to show.
  const renderScanner = (
    kind: ScannerKind,
    listedLayerIds: string[],
    renderLayers: (layers: ScannedLayers) => React.ReactNode
  ) => {
    const layerIds = scannedLayerIds[kind];
    if (listedLayerIds.length > 0 && layerIds.length === 0) {
      return (
        <div>
          <p>No map ticked</p>
          <small>Tick a map in Layer Management to scan it</small>
        </div>
      );
    }

    if (kind === 'derivedIndex' && isPaused) {
      return (
        <div>
          <p>⏸️ Scan paused</p>
          <small>Move the mouse on the globe to resume</small>
        </div>
      );
    }

    const readLayerIds = reading.layerIds[kind];
    if (!readLayerIds) return <p>Hover over the map to scan resources</p>;

    const { values, unavailableLayerIds } = reading;
    const layers: ScannedLayers = { layerIds, values: {}, nodataLayerIds: [], unavailableLayerIds: [], unreadLayerIds: [] };
    layerIds.forEach(id => {
      if (!readLayerIds.includes(id)) layers.unreadLayerIds.push(id);
      else if (id in values) layers.values[id] = values[id];
      else if (unavailableLayerIds.includes(id)) layers.unavailableLayerIds.push(id);
      else layers.nodataLayerIds.push(id);
    });
    return renderLayers(layers);
  };

  // selectedElements to table for PeriodicTable
  const selectedElementsArray = Array.from(selectedElements)
    .map(atomicNumber => {
      return ALL_ELEMENTS_FLAT.find(el => el.atomicNumber === atomicNumber);
    })
    .filter((el): el is Element => el !== undefined);

  return (
    <>
      <div className={styles.buttonsContainer}>
        <div className={styles.buttonGroup}>
          <Button
            className={`${styles.sectionButton} ${styles.periodicTableButton}`}
            onPress={handleOpenPeriodicTable}
          >
            Periodic Table
          </Button>
          <p className={styles.buttonDescription}>
            Select chemical elements to overlay their surface abundance maps on the Moon.
          </p>
        </div>

        <div className={styles.buttonGroup}>
          <Button
            className={`${styles.sectionButton} ${styles.compoundButton}`}
            onPress={handleOpenCompound}
          >
            Compound
          </Button>
          <p className={styles.buttonDescription}>
            A compound is a substance formed when two or more elements chemically bond. Explore how they appear as minerals in the lunar regolith.
          </p>
        </div>

        <div className={styles.buttonGroup}>
          <Button
            className={`${styles.sectionButton} ${styles.derivedIndicesButton}`}
            onPress={handleOpenDerivedIndices}
          >
            Derived Indices
          </Button>
          <p className={styles.buttonDescription}>
            Ratios computed from oxide maps that highlight terrain types. Each index condenses multiple element layers into one.
          </p>
        </div>
      </div>

      <Portal>
        <DraggableBoxContentContainer
          className='map-hover-values-box'
          width={400}
          title="Element Scanner"
          isOpen={showElementScanner}
          onClose={() => toggleElementScanner(false)}
          boundaryRef={boundaryRef}
          id="element-concentration-box"
        >
          <div className='map-hover-values-box__content'>
            {renderScanner('chemical', selectedChemicalLayerIds, layers => (
              <ResourceBarsVisualizer
                {...layers}
                width={270}
                height={250}
                activeDatasetBySymbol={activeChemicalDataset}
                onSelectDataset={selectChemicalDataset}
                isPaused={isPaused}
              />
            ))}
          </div>
        </DraggableBoxContentContainer>
      </Portal>

      <Portal>
        <DraggableBoxContentContainer
          width={400}
          title="Compound Scanner"
          isOpen={showCompoundScanner}
          onClose={() => toggleCompoundScanner(false)}
          boundaryRef={boundaryRef}
          id="compound-scanner-box"
          cascadeIndex={1}
        >
          <div className='map-hover-values-box__content'>
            {renderScanner('compound', selectedCompoundLayerIds, layers => (
              <ResourceBarsVisualizer
                {...layers}
                width={270}
                activeDatasetBySymbol={activeCompoundDataset}
                onSelectDataset={selectCompoundDataset}
                isPaused={isPaused}
              />
            ))}
          </div>
        </DraggableBoxContentContainer>
      </Portal>

      <Portal>
        <DraggableBoxContentContainer
          width={400}
          title="Derived Index Scanner"
          isOpen={showDerivedIndexScanner}
          onClose={() => toggleDerivedIndexScanner(false)}
          boundaryRef={boundaryRef}
          id="derived-index-scanner-box"
          cascadeIndex={2}
        >
          <div className='map-hover-values-box__content'>
            {renderScanner('derivedIndex', selectedDerivedIndexLayerIds, layers => (
              <DerivedIndexVisualizer {...layers} width={270} />
            ))}
          </div>
        </DraggableBoxContentContainer>
      </Portal>

      <Portal>
        <DraggableBoxContentContainer
          width={400}
          title="Mineral Scanner"
          isOpen={showMineralScanner}
          onClose={() => toggleMineralScanner(false)}
          boundaryRef={boundaryRef}
          id="mineral-scanner-box"
          cascadeIndex={3}
        >
          <div className='map-hover-values-box__content'>
            {renderScanner('mineral', selectedMineralLayerIds, layers => (
              <ResourceBarsVisualizer
                {...layers}
                width={270}
                activeDatasetBySymbol={activeMineralDataset}
                onSelectDataset={selectMineralDataset}
                isPaused={isPaused}
              />
            ))}
          </div>
        </DraggableBoxContentContainer>
      </Portal>

      <ModalOverlayContainer
        isOpen={isModalOpen}
        onOpenChange={handleClosePeriodicTable}
        title="Periodic Table of Elements"
        modalId='periodic-table-modal'
      >
        <PeriodicTable 
          onElementSelect={handleElementSelection} 
          selectedElements={selectedElementsArray}  
        />
      </ModalOverlayContainer>

      <ModalOverlayContainer
        isOpen={isCompoundModalOpen}
        onOpenChange={handleCloseCompound}
        title='Chemical Compounds'
        modalId='compound-modal'
      >
        <Compound />
      </ModalOverlayContainer>

      <ModalOverlayContainer
        isOpen={isDerivedIndicesModalOpen}
        onOpenChange={handleCloseDerivedIndices}
        title='Derived Indices'
        modalId='derived-indices-modal'
      >
        <DerivedIndices />
      </ModalOverlayContainer>
    </>
  );
};

export default ChemistrySection;