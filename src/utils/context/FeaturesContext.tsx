import React, { createContext, useContext, useState, useCallback, useEffect, ReactNode } from 'react';
import * as Cesium from 'cesium';
import { Feature } from 'components/navigation/FeaturesSection/types';
import { useViewer } from './ViewerContext';
import { hexaToCesiumColor } from 'utils/colorUtils';
import { LineMaterial } from 'services/drawing/LineMaterial';
import { formatCoordinateFeatureName, COORDINATE_FEATURE_NAME_PATTERN } from 'utils/featurePointNaming';

interface FeaturesContextType {
  features: Feature[];
  activeDrawingTool: string | null;
  /** The feature in edit mode, the only one the mouse can change on the globe. */
  editedFeatureId: string | null;
  addFeature: (feature: Feature) => void;
  removeFeature: (id: string) => void;
  renameFeature: (id: string, newName: string) => void;
  updateFeaturePosition: (id: string, newPosition: Cesium.Cartographic) => void;
  updateLinePositions: (id: string, newPositions: Cesium.Cartographic[]) => void;
  updatePolygonPositions: (id: string, newPositions: Cesium.Cartographic[]) => void;
  updateCircleCenter: (id: string, newCenter: Cesium.Cartographic) => void;
  updateFeatureColor: (id: string, newColor: string) => void;
  setActiveDrawingTool: (tool: string | null) => void;
  toggleFeatureEditing: (id: string) => void;
  stopFeatureEditing: () => void;
  toggleFeatureInspector: (id: string) => void;
  openFeatureInspector: (id: string) => void;
  toggleFeatureVisible: (id: string) => void;
  showFeatures: boolean;
  showLabels: boolean;
  toggleFeatureVisibility: () => void;
  toggleLabelVisibility: () => void;
}

const FeaturesContext = createContext<FeaturesContextType | undefined>(undefined);

let pointCounter = 1;

export const generateFeatureName = (
  type: 'point' | 'line' | 'polygon' | 'circle' | 'two-point-circle' | 'three-point-circle'
): string => {
  switch (type) {
    case 'point':
      return `Point ${pointCounter++}`;
    case 'line':
      return `Line ${pointCounter++}`;
    case 'polygon':
      return `Polygon ${pointCounter++}`;
    case 'circle':
    case 'two-point-circle':
    case 'three-point-circle':
      return `Circle ${pointCounter++}`;
    default:
      // Exhaustive check: if we reach here, TypeScript will error if a new type is added
      const _exhaustiveCheck: never = type;
      return _exhaustiveCheck;
  }
};

/**
 * Assigns a property only when its value changes. At each assignment, Cesium
 * takes the shape out of its batch and builds the batch again.
 */
const assign = <T, K extends keyof T>(graphics: T, name: K, property: T[K] & Cesium.Property) => {
  if (!property.equals(graphics[name] as Cesium.Property)) graphics[name] = property;
};

export const FeaturesProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [features, setFeatures] = useState<Feature[]>([]);
  const [activeDrawingTool, setDrawingTool] = useState<string | null>(null);
  const [editedFeatureId, setEditedFeatureId] = useState<string | null>(null);
  const [showFeatures, setShowFeatures] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const { viewer } = useViewer();

  // A feature whose id is already in the list is ignored, so a repeated add
  // cannot list one shape twice.
  const addFeature = useCallback((feature: Feature) => {
    setFeatures(prev => prev.some(f => f.id === feature.id) ? prev : [...prev, feature]);
  }, []);

  const setActiveDrawingTool = useCallback((tool: string | null) => {
    setDrawingTool(tool);
    if (tool) setEditedFeatureId(null);
  }, []);

  const toggleFeatureEditing = useCallback((id: string) => {
    setEditedFeatureId(prev => prev === id ? null : id);
  }, []);

  const stopFeatureEditing = useCallback(() => setEditedFeatureId(null), []);

  // A feature that leaves the globe leaves edit mode.
  const leaveEditing = useCallback((id: string) => {
    setEditedFeatureId(prev => prev === id ? null : prev);
  }, []);

  const removeFeature = useCallback((id: string) => {
    leaveEditing(id);
    setFeatures(prev => {
      const feature = prev.find(f => f.id === id);
      if (feature && viewer) {
        viewer.entities.remove(feature.entity);
      }
      return prev.filter(f => f.id !== id);
    });
  }, [viewer, leaveEditing]);

  const renameFeature = useCallback((id: string, newName: string) => {
    const trimmedName = newName.trim();

    if (!trimmedName) {
      return;
    }

    setFeatures(prev =>
      prev.map(f =>
        f.id === id ? { ...f, name: trimmedName } : f
      )
    );
  }, []);

  const updateFeaturePosition = useCallback((id: string, newPosition: Cesium.Cartographic) => {
    setFeatures(prev =>
      prev.map(f => {
        if (f.id !== id) return f;

        // Dragging a point away from where it was saved severs its link to the
        // search result it came from, it's no longer "at" that coordinate,
        // so that search result should be save-able again.

        const name = f.metadata.autoNamedFromCoordinate && COORDINATE_FEATURE_NAME_PATTERN.test(f.name)
          ? formatCoordinateFeatureName(Cesium.Math.toDegrees(newPosition.longitude), Cesium.Math.toDegrees(newPosition.latitude))
          : f.name;

        return { ...f, name, metadata: { ...f.metadata, position: newPosition, sourceId: undefined } };
      })
    );
  }, []);

  const updateLinePositions = useCallback((id: string, newPositions: Cesium.Cartographic[]) => {
    setFeatures(prev =>
      prev.map(f =>
        f.id === id ? { ...f, metadata: { ...f.metadata, positions: newPositions } } : f
      )
    );
  }, []);

  const updatePolygonPositions = useCallback((id: string, newPositions: Cesium.Cartographic[]) => {
    setFeatures(prev =>
      prev.map(f =>
        f.id === id ? { ...f, metadata: { ...f.metadata, positions: newPositions } } : f
      )
    );
  }, []);

  const updateCircleCenter = useCallback((id: string, newCenter: Cesium.Cartographic) => {
    setFeatures(prev =>
      prev.map(f => {
        if (f.id !== id) return f;

        // Calculate delta for shifting related metadata points
        const oldCenter = f.metadata.centerPosition || f.metadata.center;
        if (!oldCenter) return { ...f, metadata: { ...f.metadata, center: newCenter, centerPosition: newCenter } };

        const deltaLon = newCenter.longitude - oldCenter.longitude;
        const deltaLat = newCenter.latitude - oldCenter.latitude;

        const updatedMetadata = { ...f.metadata };

        // Update center/centerPosition
        if (f.type === 'circle') {
          updatedMetadata.center = newCenter;
        } else {
          updatedMetadata.centerPosition = newCenter;
        }

        // Shift related points based on circle type
        if (f.type === 'two-point-circle' && f.metadata.diameterEndpoints) {
          updatedMetadata.diameterEndpoints = f.metadata.diameterEndpoints.map(ep =>
            new Cesium.Cartographic(ep.longitude + deltaLon, ep.latitude + deltaLat, ep.height)
          );
        } else if (f.type === 'three-point-circle' && f.metadata.circumferencePoints) {
          updatedMetadata.circumferencePoints = f.metadata.circumferencePoints.map(cp =>
            new Cesium.Cartographic(cp.longitude + deltaLon, cp.latitude + deltaLat, cp.height)
          );
        }

        return { ...f, metadata: updatedMetadata };
      })
    );
  }, []);

  const updateFeatureColor = useCallback((id: string, newColor: string) => {
    setFeatures(prev =>
      prev.map(f =>
        f.id === id ? { ...f, color: newColor } : f
      )
    );
  }, []);

  const toggleFeatureInspector = useCallback((id: string) => {
    setFeatures(prev =>
      prev.map(f =>
        f.id === id ? { ...f, inspectorOpen: !f.inspectorOpen } : f
      )
    );
  }, []);

  const openFeatureInspector = useCallback((id: string) => {
    setFeatures(prev =>
      prev.map(f =>
        f.id === id && !f.inspectorOpen ? { ...f, inspectorOpen: true } : f
      )
    );
  }, []);

  const toggleFeatureVisible = useCallback((id: string) => {
    leaveEditing(id);
    setFeatures(prev =>
      prev.map(f =>
        f.id === id ? { ...f, visible: !f.visible } : f
      )
    );
  }, [leaveEditing]);

  const toggleFeatureVisibility = useCallback(() => {
    setShowFeatures(prev => !prev);
    setEditedFeatureId(null);
  }, []);

  const toggleLabelVisibility = useCallback(() => {
    setShowLabels(prev => !prev);
  }, []);

  // Cleanup all entities on unmount
  useEffect(() => {
    return () => {
      if (viewer) {
        features.forEach(feature => {
          viewer.entities.remove(feature.entity);
        });
      }
    };
  }, []);

  // Synchronize visibility state with Cesium entities
  useEffect(() => {
    if (viewer && features.length > 0) {
      features.forEach(feature => {
        const entity = feature.entity;
        const shouldShowFeature = showFeatures && feature.visible;

        // Control shape visibility
        if (entity.point) {
          assign(entity.point, 'show', new Cesium.ConstantProperty(shouldShowFeature));
        }
        if (entity.polyline) {
          assign(entity.polyline, 'show', new Cesium.ConstantProperty(shouldShowFeature));
        }
        if (entity.polygon) {
          assign(entity.polygon, 'show', new Cesium.ConstantProperty(shouldShowFeature));
        }
        if (entity.ellipse) {
          assign(entity.ellipse, 'show', new Cesium.ConstantProperty(shouldShowFeature));
        }

        // Control label visibility (depends on features being visible)
        if (entity.label) {
          assign(entity.label, 'show', new Cesium.ConstantProperty(shouldShowFeature && showLabels));
          assign(entity.label, 'text', new Cesium.ConstantProperty(feature.name));
        }
      });
    }
  }, [viewer, features, showFeatures, showLabels]);

  // Synchronize color changes with Cesium entities
  useEffect(() => {
    if (viewer && features.length > 0) {
      features.forEach(feature => {
        const entity = feature.entity;
        const cesiumColor = hexaToCesiumColor(feature.color);

        // Apply color based on feature type
        if (entity.point) {
          assign(entity.point, 'color', new Cesium.ConstantProperty(cesiumColor));
          // Keep white outline for better visibility/contrast
        }

        if (entity.polyline) {
          const material = entity.polyline.material as LineMaterial;
          if (!Cesium.Color.equals(material.lineColor, cesiumColor)) {
            material.lineColor = cesiumColor;
            viewer.scene.requestRender();
          }
        }

        if (entity.polygon) {
          // Use semi-transparent fill (50% alpha) for better map readability
          const fillColor = cesiumColor.withAlpha(cesiumColor.alpha * 0.5);
          assign(entity.polygon, 'material', new Cesium.ColorMaterialProperty(fillColor));
        }

        if (entity.ellipse) {
          // Use semi-transparent fill (50% alpha) for better map readability
          const fillColor = cesiumColor.withAlpha(cesiumColor.alpha * 0.5);
          assign(entity.ellipse, 'material', new Cesium.ColorMaterialProperty(fillColor));
          assign(entity.ellipse, 'outlineColor', new Cesium.ConstantProperty(cesiumColor));
        }
      });
    }
  }, [viewer, features]);

  const value: FeaturesContextType = {
    features,
    activeDrawingTool,
    editedFeatureId,
    addFeature,
    removeFeature,
    renameFeature,
    updateFeaturePosition,
    updateLinePositions,
    updatePolygonPositions,
    updateCircleCenter,
    updateFeatureColor,
    setActiveDrawingTool,
    toggleFeatureEditing,
    stopFeatureEditing,
    toggleFeatureInspector,
    openFeatureInspector,
    toggleFeatureVisible,
    showFeatures,
    showLabels,
    toggleFeatureVisibility,
    toggleLabelVisibility,
  };

  return (
    <FeaturesContext.Provider value={value}>
      {children}
    </FeaturesContext.Provider>
  );
};

export const useFeaturesContext = (): FeaturesContextType => {
  const context = useContext(FeaturesContext);
  if (!context) {
    throw new Error('useFeaturesContext must be used within a FeaturesProvider');
  }
  return context;
};
