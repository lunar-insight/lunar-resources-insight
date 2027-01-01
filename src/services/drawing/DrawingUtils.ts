import * as Cesium from 'cesium';

/**
 * Movement in pixels between press and release under which a press is a click,
 * the tolerance Cesium uses for its own clicks. A drag starts past it.
 */
export const CLICK_TOLERANCE_PX = 5;

/**
 * Width in meters under which a shape has no area: its points were clicked at one
 * place or on one line. Cesium stops rendering the globe on a shape of area 0.
 */
export const MIN_SHAPE_WIDTH_M = 0.001;

/**
 * Radius in meters of the largest circle. Cesium fills a circle with triangles that run
 * under the ground when they are wide: over the highlands, the fill has holes from 1,400 km.
 */
export const MAX_CIRCLE_RADIUS_M = 1_000_000;

/** The nearest radius at which Cesium draws a circle. It stops rendering the globe on a radius of 0. */
export const clampCircleRadius = (radius: number): number => Cesium.Math.clamp(radius, MIN_SHAPE_WIDTH_M, MAX_CIRCLE_RADIUS_M);

/** Where the outline of a polygon drawn on a plane crosses the horizontal line at `y`, from west to east. The inside is between each pair. */
export const crossingsAt = (corners: Cesium.Cartesian2[], y: number): number[] =>
  corners.flatMap((corner, i) => {
    const next = corners[(i + 1) % corners.length];
    if (corner.y > y === next.y > y) return [];
    return [corner.x + ((y - corner.y) / (next.y - corner.y)) * (next.x - corner.x)];
  }).sort((a, b) => a - b);

/**
 * Shared utility functions for drawing services.
 * Contains common operations used across multiple drawing services.
 */
export class DrawingUtils {
  /**
   * Picks a position on the globe from screen coordinates.
   * Uses scene.pickPosition() first (which picks actual rendered terrain),
   * then falls back to camera.pickEllipsoid() if terrain picking fails.
   *
   * @param viewer - The Cesium viewer instance
   * @param screenPosition - The screen coordinates to pick from
   * @returns The picked 3D position, or null if picking failed
   */
  static pickGlobePosition(
    viewer: Cesium.CesiumWidget,
    screenPosition: Cesium.Cartesian2
  ): Cesium.Cartesian3 | null {
    // Try to pick the actual rendered surface first (includes terrain)
    const pickedPosition = viewer.scene.pickPosition(screenPosition);
    if (pickedPosition) {
      return pickedPosition;
    }

    // Fall back to ellipsoid surface if terrain picking fails
    const ellipsoid = viewer.scene.globe.ellipsoid;
    return viewer.camera.pickEllipsoid(screenPosition, ellipsoid) || null;
  }

  /** Whether a polygon has an area for Cesium to fill: none with all its corners on one great circle. */
  static hasArea(corners: Cesium.Cartesian3[], ellipsoid: Cesium.Ellipsoid): boolean {
    // The plane on which Cesium looks for the center of a polygon. Great circles are straight lines on it.
    const flatCorners = Cesium.EllipsoidTangentPlane.fromPoints(corners, ellipsoid).projectPointsOntoPlane(corners);
    let area = 0;
    let perimeter = 0;
    flatCorners.forEach((corner, i) => {
      const next = flatCorners[(i + 1) % flatCorners.length];
      area += Cesium.Cartesian2.cross(corner, next) / 2;
      perimeter += Cesium.Cartesian2.distance(corner, next);
    });
    return Math.abs(area) > perimeter * MIN_SHAPE_WIDTH_M;
  }

  /** Whether a position on the globe is inside a polygon, on the plane Cesium fills it on. */
  static isInside(position: Cesium.Cartesian3, corners: Cesium.Cartesian3[], ellipsoid: Cesium.Ellipsoid): boolean {
    const tangentPlane = Cesium.EllipsoidTangentPlane.fromPoints(corners, ellipsoid);
    // The other side of the globe projects on the same plane.
    if (Cesium.Cartesian3.dot(position, tangentPlane.plane.normal) <= 0) return false;
    const { x, y } = tangentPlane.projectPointOntoPlane(position);
    return crossingsAt(tangentPlane.projectPointsOntoPlane(corners), y).filter(crossing => crossing > x).length % 2 === 1;
  }

  /** Whether the cursor has moved far enough from the press to drag. */
  static isDrag(pressedAt: Cesium.Cartesian2, position: Cesium.Cartesian2): boolean {
    return Cesium.Cartesian2.distance(pressedAt, position) >= CLICK_TOLERANCE_PX;
  }
}
