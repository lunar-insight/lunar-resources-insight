import React, { useState } from 'react';
import { Button, GridList, GridListItem } from 'react-aria-components';
import { useFeaturesContext } from 'utils/context/FeaturesContext';
import { useViewer } from 'utils/context/ViewerContext';
import { useMeasurementContext } from 'utils/context/MeasurementContext';
import { useFeatureResults, useInspectorContext } from 'utils/context/InspectorContext';
import { usePointDrop } from 'utils/context/PointDropContext';
import { OutdatedMark } from 'components/inspector/OutdatedMark/OutdatedMark';
import RemoveItemButton from 'components/layout/Button/RemoveItemButton/RemoveItemButton';
import { Checkbox } from 'components/layout/Checkbox/Checkbox/Checkbox';
import { CircleDiameterField } from './CircleDiameterField';
import { FeatureColorButton } from './FeatureColorButton';
import { FeatureVisibilityButton } from './FeatureVisibilityButton';
import { FeatureEditButton } from './FeatureEditButton';
import { FeatureInspectButton } from './FeatureInspectButton';
import { FeatureJumpButton } from './FeatureJumpButton';
import { FeatureNameEditor } from './FeatureNameEditor';
import { flyToFeature } from 'utils/featureUtils';
import { shapeWord } from 'services/inspector/featureGeometry';
import { inspectorLines } from 'services/inspector/inspectorLayers';
import type { Feature } from '../types';
import styles from './FeaturesList.module.scss';

const SHAPE_ICONS: Record<string, string> = {
  point: 'location_on',
  line: 'timeline',
  polygon: 'hexagon',
  circle: 'circle',
};

/** Shape type, then the computation progress or the ready state, counted in dataset lines, or that an edit made them out of date. */
const FeatureStatus: React.FC<{ feature: Feature }> = ({ feature }) => {
  const results = useFeatureResults(feature.id);
  const computing = !results || results.status === 'computing';
  const total = results?.total ?? inspectorLines.length;

  return (
    <span className={styles.featureStatus}>
      <span className={styles.shapeLabel}>{shapeWord(feature.type)}</span>
      <span aria-hidden="true">·</span>
      {/* Reserves the width of the widest form, so the row and the Features
          window keep their width while the computation progresses. */}
      <span className={styles.statusValue} data-reserve={`${total} of ${total} layers`}>
        <span className={styles.statusCurrent}>
          {results?.outdated ? (
            <OutdatedMark />
          ) : computing ? (
            <>
              <span className={styles.miniProgress} aria-hidden="true">
                <span style={{ width: `${results ? (results.done / results.total) * 100 : 0}%` }} />
              </span>
              <span>{results ? `${results.done} of ${results.total} layers` : 'Computing'}</span>
            </>
          ) : (
            <span>{results.total} layers ready</span>
          )}
        </span>
      </span>
    </span>
  );
};

export const FeaturesList: React.FC = () => {
  const {
    features, removeFeature, toggleFeatureInspector, toggleFeatureVisible, renameFeature,
    editedFeatureId, toggleFeatureEditing, updateCircleRadius, showFeatures,
  } = useFeaturesContext();
  const { comparedIds, toggleCompared, setComparisonOpen } = useInspectorContext();
  const { viewer } = useViewer();
  const { isActive: isMeasuring, toggleMeasurement } = useMeasurementContext();
  const { rowArrivals } = usePointDrop();
  const [editingFeatureId, setEditingFeatureId] = useState<string | null>(null);

  const handleToggleEditing = (featureId: string) => {
    // The measurement and the edit mode need the same clicks.
    if (isMeasuring) toggleMeasurement();
    toggleFeatureEditing(featureId);
  };

  const handleStartEdit = (featureId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setEditingFeatureId(featureId);
  };

  const handleSaveEdit = (featureId: string, newName: string) => {
    renameFeature(featureId, newName);
    setEditingFeatureId(null);
  };

  const handleCancelEdit = () => {
    setEditingFeatureId(null);
  };

  if (features.length === 0) {
    return (
      <div className={styles.selectionFrame}>
        <span className={styles.placeholder}>No features selected</span>
      </div>
    );
  }

  const ticked = features.filter(feature => comparedIds.has(feature.id)).length;

  return (
    <div className={styles.selectionFrame}>
      <GridList
        items={features}
        selectionMode="none"
        className={styles.featuresList}
        aria-label="Features list"
        dependencies={[editingFeatureId, editedFeatureId, showFeatures, isMeasuring, comparedIds, rowArrivals]}
      >
        {(feature) => {
          const isEditing = editingFeatureId === feature.id;
          const word = shapeWord(feature.type);

          return (
          <GridListItem
            key={feature.id}
            textValue={feature.name}
            className={styles.featureItem}
            data-feature-row={feature.id}
            data-arrival={rowArrivals[feature.id]}
          >
            <div className={styles.featureItemHeader}>
              {isEditing ? (
                <FeatureNameEditor
                  initialName={feature.name}
                  onSave={(newName) => handleSaveEdit(feature.id, newName)}
                  onCancel={handleCancelEdit}
                />
              ) : (
                <>
                  <Checkbox
                    size="md"
                    aria-label="Add to comparison"
                    isSelected={comparedIds.has(feature.id)}
                    onChange={() => toggleCompared(feature.id)}
                  />

                  <FeatureColorButton
                    featureId={feature.id}
                    currentColor={feature.color}
                  />

                  <span className={`material-symbols-outlined ${styles.shapeIcon}`} title={word} aria-hidden="true" data-fly-target>
                    {SHAPE_ICONS[word]}
                  </span>

                  <span className={styles.featureMain}>
                    <span
                      className={styles.featureName}
                      onClick={(e) => handleStartEdit(feature.id, e)}
                      title="Click to rename"
                    >
                      {feature.name}
                    </span>
                    <FeatureStatus feature={feature} />
                  </span>

                  <div className={styles.featureActions}>
                    {/* A point moves with a drag at any time. */}
                    {feature.type !== 'point' && (
                      <FeatureEditButton
                        isSelected={editedFeatureId === feature.id}
                        isDisabled={!showFeatures || !feature.visible}
                        onChange={() => handleToggleEditing(feature.id)}
                      />
                    )}

                    <FeatureJumpButton
                      onPress={() => flyToFeature(viewer, feature)}
                    />

                    <FeatureVisibilityButton
                      isVisible={feature.visible}
                      onChange={() => toggleFeatureVisible(feature.id)}
                    />

                    <FeatureInspectButton
                      isSelected={feature.inspectorOpen}
                      onChange={() => toggleFeatureInspector(feature.id)}
                    />

                    <RemoveItemButton
                      onPress={() => removeFeature(feature.id)}
                      icon='delete'
                      label='Remove shape'
                      ariaLabel='remove shape'
                      variant='danger'
                    />
                  </div>
                </>
              )}
            </div>
            {editedFeatureId === feature.id && word === 'circle' && (
              <CircleDiameterField
                radius={feature.metadata.radius}
                onRadiusChange={(radius) => updateCircleRadius(feature.id, radius)}
              />
            )}
          </GridListItem>
          );
        }}
      </GridList>

      <div className={styles.compareFooter}>
        <span>{ticked} ticked</span>
        <Button
          className={styles.compareButton}
          isDisabled={ticked === 0}
          onPress={() => setComparisonOpen(true)}
        >
          <span className="material-symbols-outlined" aria-hidden="true">compare_arrows</span>
          Compare ({ticked})
        </Button>
      </div>
    </div>
  );
};
