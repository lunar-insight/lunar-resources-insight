import * as Cesium from 'cesium';

/** Depth in meters under which the Moon has no ground. The lowest place is about 9 km deep. */
const DEEPEST_GROUND_M = 10_000;

/**
 * Makes Cesium hide only what is behind the globe under its deepest ground, as
 * `isBehindGlobe` does. By default, a pick resets this depth to height 0, and the camera
 * controls pick at each move of a zoom. With the camera under height 0, as close to a
 * mare, the next render then draws no shape and no label.
 */
export function hideOnlyBehindGlobe(scene: Cesium.Scene): void {
  const { frameState } = scene as unknown as { frameState: object };
  // Cesium writes to this property on each render and pick.
  Object.defineProperty(frameState, 'minimumTerrainHeight', { get: () => -DEEPEST_GROUND_M, set: () => {} });
}

/**
 * Whether the globe hides a position from the camera. Only the globe under its deepest
 * ground counts, so a place on a crater rim above the camera is not hidden, and one just
 * past the horizon is not either.
 */
export function isBehindGlobe(position: Cesium.Cartesian3, camera: Cesium.Cartesian3, ellipsoid: Cesium.Ellipsoid): boolean {
  const radius = ellipsoid.minimumRadius - DEEPEST_GROUND_M;
  // The angle at the globe's center from a place to the horizon it sees.
  const toHorizon = (place: Cesium.Cartesian3) => Math.acos(Math.min(radius / Cesium.Cartesian3.magnitude(place), 1));
  return Cesium.Cartesian3.angleBetween(position, camera) > toHorizon(position) + toHorizon(camera);
}
