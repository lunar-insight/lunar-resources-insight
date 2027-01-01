import * as Cesium from 'cesium';

/** The way in pixels from a point to the nearest one of a segment on screen. */
export const wayToSegment = (point: Cesium.Cartesian2, start: Cesium.Cartesian2, end: Cesium.Cartesian2): Cesium.Cartesian2 => {
  const [x, y] = [end.x - start.x, end.y - start.y];
  const lengthSquared = x * x + y * y;
  const along = lengthSquared === 0 ? 0 : ((point.x - start.x) * x + (point.y - start.y) * y) / lengthSquared;
  const fraction = Cesium.Math.clamp(along, 0, 1);
  return new Cesium.Cartesian2(start.x + fraction * x - point.x, start.y + fraction * y - point.y);
};

/**
 * Where a position shows on screen when it is put at the height of the ground under
 * the cursor, or null behind the globe. A shape is drawn on the terrain, so this is
 * the place on screen of its vertices, edges and rim near the cursor.
 */
export const toScreen = ({ camera, scene }: Cesium.CesiumWidget, position: Cesium.Cartesian3, ground: Cesium.Cartesian3): Cesium.Cartesian2 | null => {
  const { dot, magnitude, multiplyByScalar, normalize } = Cesium.Cartesian3;
  const direction = normalize(position, new Cesium.Cartesian3());
  const radius = magnitude(ground);
  // Past the horizon of a camera above this height. A camera below it, as on a crater floor, has none.
  if (magnitude(camera.positionWC) > radius && dot(direction, camera.positionWC) <= radius) return null;
  return scene.cartesianToCanvasCoordinates(multiplyByScalar(direction, radius, direction)) ?? null;
};

/**
 * From the inside of a shape, the cursor catches its edge when the opposite one is
 * more than this number of times further. The middle stays free for the drag that
 * moves the shape, however small or thin it is on screen.
 */
export const OPPOSITE_EDGE_RATIO = 3;

/**
 * Length of the edge looked at on each side of its nearest point, as a multiple of
 * the distance to the cursor. In a tilted view, the point nearest on the ground is
 * not the one nearest on screen.
 */
export const EDGE_REACH = 5;

/** Distance in pixels at which the cursor catches an edge. */
export const EDGE_THRESHOLD_PX = 10;
