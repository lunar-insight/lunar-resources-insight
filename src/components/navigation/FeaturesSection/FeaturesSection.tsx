import React, { useRef, useEffect } from 'react';
import { Button, TooltipTrigger } from 'react-aria-components';
import { ButtonTooltip } from 'components/layout/Tooltip/ButtonTooltip';
import { TwoPointCircleIcon } from './icons/TwoPointCircleIcon';
import { ThreePointCircleIcon } from './icons/ThreePointCircleIcon';
import { DrawingToolToggleButton } from './components/DrawingToolToggleButton';
import { FeaturesList } from './components/FeaturesList';
import { VisibilityToggleButton } from './components/VisibilityToggleButton';
import { useFeaturesContext } from 'utils/context/FeaturesContext';
import { useViewer } from 'utils/context/ViewerContext';
import { useMeasurementContext } from 'utils/context/MeasurementContext';
import { useGlobePopup } from 'utils/context/GlobePopupContext';
import { useToast } from 'utils/context/ToastContext';
import { useDialogContext } from 'utils/DialogWindowManagement';
import { FEATURES_DIALOG_ID } from 'components/viewer/PointDrop/pointDropTimeline';
import { FeatureDrawingService } from 'services/FeatureDrawingService';
import { keepDrawingShadersCompiled } from 'services/drawing/keepDrawingShadersCompiled';
import styles from './FeaturesSection.module.scss';

// Escape in one of these closes it or cancels its input.
const OWN_ESCAPE = 'input, textarea, [role="menu"], [role="listbox"], [data-trigger]';

const EDGES_CROSS = 'Not saved: the edges of the polygon cross';
// Time to read the message with its hint, in milliseconds.
const HINT_DURATION = 3500;

const FeaturesSection: React.FC = () => {
  const {
    features,
    activeDrawingTool,
    editedFeatureId,
    setActiveDrawingTool,
    stopFeatureEditing,
    addFeature,
    updateLinePositions,
    updatePolygonPositions,
    updateCircleCenter,
    updateCircleRadius,
    showFeatures,
    showLabels,
    toggleFeatureVisibility,
    toggleLabelVisibility,
  } = useFeaturesContext();
  const { viewer } = useViewer();
  const { showToast } = useToast();
  const { isActive: isMeasuring, toggleMeasurement } = useMeasurementContext();
  const isPopupOpen = useGlobePopup().popup !== null;
  const isWindowOpen = useDialogContext().isDialogOpen(FEATURES_DIALOG_ID);
  const featureDrawingServiceRef = useRef<FeatureDrawingService | null>(null);

  // Initialize drawing service (once, destroy only on unmount)
  useEffect(() => {
    const service = new FeatureDrawingService();
    featureDrawingServiceRef.current = service;
    return () => service.destroy();
  }, []);

  // Update viewer and callbacks (without destroying the service)
  useEffect(() => {
    const service = featureDrawingServiceRef.current;
    if (viewer) {
      service.setViewer(viewer);
      service.setCallbacks(
        (feature) => {
          // Point created callback
          addFeature(feature);
          setActiveDrawingTool(null);
        },
        () => {
          // Drawing cancelled callback
          setActiveDrawingTool(null);
        },
        (id, positions) => {
          // Line positions updated callback
          updateLinePositions(id, positions);
        },
        (id, positions) => {
          // Polygon positions updated callback
          updatePolygonPositions(id, positions);
        },
        (id, center) => {
          // Circle center updated callback
          updateCircleCenter(id, center);
        },
        (id, radius) => {
          // Circle radius updated callback
          updateCircleRadius(id, radius);
        },
        (isDrawing) => {
          // Crossing edges callback
          showToast(isDrawing
            ? { icon: 'error', message: `${EDGES_CROSS}. Backspace removes the last point`, duration: HINT_DURATION }
            : { icon: 'error', message: EDGES_CROSS });
        },
        (pointsLeft) => {
          // Point removed callback
          showToast({ icon: 'undo', message: `Point removed, ${pointsLeft || 'none'} left` });
        }
      );
    }
  }, [viewer, addFeature, setActiveDrawingTool, updateLinePositions, updatePolygonPositions, updateCircleCenter, updateCircleRadius, showToast]);

  useEffect(() => {
    if (viewer && isWindowOpen) return keepDrawingShadersCompiled(viewer);
  }, [viewer, isWindowOpen]);

  // Update drawing service visibility state
  useEffect(() => {
    featureDrawingServiceRef.current.setVisibility(showFeatures, showLabels);
  }, [showFeatures, showLabels]);

  const editedFeature = features.find(feature => feature.id === editedFeatureId) ?? null;
  useEffect(() => {
    featureDrawingServiceRef.current.editFeature(editedFeature);
  }, [editedFeature, viewer]);

  // The measurement needs the same clicks, and only the window shows which shape is edited.
  useEffect(() => {
    if (isMeasuring || !isWindowOpen) stopFeatureEditing();
  }, [isMeasuring, isWindowOpen, stopFeatureEditing]);

  // The measurement needs the same clicks as a drawing tool.
  useEffect(() => {
    if (isMeasuring && activeDrawingTool) featureDrawingServiceRef.current.cancelDrawing();
  }, [isMeasuring, activeDrawingTool]);

  const isEditing = editedFeature !== null;
  useEffect(() => {
    if (!isEditing || isPopupOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.target instanceof Element && event.target.closest(OWN_ESCAPE)) return;
      stopFeatureEditing();
    };
    // Capture phase, since an open tooltip stops the event further down.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isEditing, isPopupOpen, stopFeatureEditing]);

  const handleToggleDrawingTool = (tool: string, selected: boolean) => {
    if (selected) {
      if (isMeasuring) toggleMeasurement();
      setActiveDrawingTool(tool);
      featureDrawingServiceRef.current.startDrawing(tool);
    } else {
      setActiveDrawingTool(null);
      featureDrawingServiceRef.current.cancelDrawing();
    }
  };

  return (
    <>
      {/* Drawing Tools Section */}
      <div className={styles.section}>
        <h3 className={styles.title}>Drawing Tools</h3>

        <div className={styles.toolsWrapper}>
          <div className={styles.toolsContainer}>
            <DrawingToolToggleButton
              value="point"
              icon="point_scan"
              tooltip="Draw points"
              isSelected={activeDrawingTool === 'point'}
              onChange={(selected) => handleToggleDrawingTool('point', selected)}
            />

            <DrawingToolToggleButton
              value="line"
              icon="diagonal_line"
              tooltip="Draw lines"
              isSelected={activeDrawingTool === 'line'}
              onChange={(selected) => handleToggleDrawingTool('line', selected)}
            />

            <DrawingToolToggleButton
              value="polygon"
              icon="hexagon"
              tooltip="Draw polygons"
              isSelected={activeDrawingTool === 'polygon'}
              onChange={(selected) => handleToggleDrawingTool('polygon', selected)}
            />

            <DrawingToolToggleButton
              value="circle"
              icon="circle"
              tooltip="Draw circles"
              isSelected={activeDrawingTool === 'circle'}
              onChange={(selected) => handleToggleDrawingTool('circle', selected)}
            />

            <DrawingToolToggleButton
              value="two-point-circle"
              customIcon={<TwoPointCircleIcon />}
              tooltip="Draw circle by two points"
              isSelected={activeDrawingTool === 'two-point-circle'}
              onChange={(selected) => handleToggleDrawingTool('two-point-circle', selected)}
            />

            <DrawingToolToggleButton
              value="three-point-circle"
              customIcon={<ThreePointCircleIcon />}
              tooltip="Draw circle by three points"
              isSelected={activeDrawingTool === 'three-point-circle'}
              onChange={(selected) => handleToggleDrawingTool('three-point-circle', selected)}
            />
          </div>

          <div className={styles.separator}></div>

          <TooltipTrigger>
            <Button
              onPress={() => {}}
              aria-label="Upload Shape Tool"
              className={styles.uploadButton}
            >
              <span className={`material-symbols-outlined ${styles.icon}`}>upload</span>
            </Button>
            <ButtonTooltip placement="right">
              Upload Shape
            </ButtonTooltip>
          </TooltipTrigger>
        </div>
      </div>

      {/* Features List Section */}
      <div className={styles.section}>
        <h3 className={styles.title}>Selected Features</h3>
        <div className={styles.visibilityControls}>
          <VisibilityToggleButton
            isSelected={showFeatures}
            onChange={toggleFeatureVisibility}
            label="Features"
            tooltip="Show/hide features on globe"
          />
          <VisibilityToggleButton
            isSelected={showLabels}
            onChange={toggleLabelVisibility}
            label="Labels"
            tooltip="Show/hide feature labels"
            isDisabled={!showFeatures}
          />
        </div>
        <FeaturesList />
      </div>
    </>
  );
};

export default FeaturesSection;
