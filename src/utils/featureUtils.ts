import * as Cesium from 'cesium';
import type { Feature } from 'components/navigation/FeaturesSection/types';
import { circleCenter, featureCenter } from 'services/inspector/featureGeometry';

const { MOON } = Cesium.Ellipsoid;

/** Lowest camera height above a feature, in meters. */
const MIN_CAMERA_DISTANCE = 1000;
/** Keeps the feature away from the edges of the view. */
const PADDING_FACTOR = 2;
const DEFAULT_FOV = Cesium.Math.toRadians(60);

/** The saved positions of a feature: its point, its vertices or its circle's center. */
const featurePositions = (feature: Feature): Cesium.Cartographic[] => {
  const { position, positions } = feature.metadata;
  if (feature.type === 'point') return [position!];
  if (feature.type === 'line' || feature.type === 'polygon') return positions!;
  return [circleCenter(feature)!];
};

/** Distance in meters from the center of a feature to its farthest vertex, or to a corner of the square around its circle. */
const featureExtent = (feature: Feature, center: Cesium.Cartesian3, positions: Cesium.Cartographic[]): number => {
  const { radius } = feature.metadata;
  if (radius) return radius * Math.SQRT2;
  return Math.max(...positions.map(position =>
    Cesium.Cartesian3.distance(center, MOON.cartographicToCartesian(position))));
};

/** Flies the camera above a feature, at a height that shows all of it, looking straight down with north up. */
export const flyToFeature = (
  viewer: Cesium.CesiumWidget | null,
  feature: Feature,
  duration: number = 1.0
): void => {
  const middle = featureCenter(feature);
  if (!viewer || !middle) return;

  const positions = featurePositions(feature);
  const height = positions.reduce((sum, position) => sum + position.height, 0) / positions.length;
  const center = Cesium.Cartesian3.fromDegrees(middle.lon, middle.lat, height, MOON);

  const { camera } = viewer;
  const fov = (camera.frustum instanceof Cesium.PerspectiveFrustum && camera.frustum.fov) || DEFAULT_FOV;
  const distance = (featureExtent(feature, center, positions) / Math.tan(fov / 2)) * PADDING_FACTOR;

  camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(
      middle.lon, middle.lat, height + Math.max(distance, MIN_CAMERA_DISTANCE), MOON),
    orientation: {
      heading: 0,
      pitch: -Cesium.Math.PI_OVER_TWO,
      roll: 0,
    },
    duration,
    easingFunction: Cesium.EasingFunction.CUBIC_OUT,
  });
};
