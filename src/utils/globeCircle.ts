import * as Cesium from 'cesium';

/** Places around a center, given by a distance in meters along the surface and a bearing. */
export interface GlobeCircle {
  center: Cesium.Cartesian3;
  distanceTo: (position: Cesium.Cartesian3) => number;
  /** In radians, counterclockwise from the local east. */
  bearingOf: (position: Cesium.Cartesian3) => number;
  pointAt: (bearing: number, distance: number) => Cesium.Cartesian3;
}

/** The circles around a position, which is put on the ellipsoid as Cesium does for the fill of a circle. */
export function circlesAround(position: Cesium.Cartesian3, ellipsoid: Cesium.Ellipsoid): GlobeCircle {
  const globeRadius = ellipsoid.maximumRadius;
  const center = ellipsoid.scaleToGeodeticSurface(position);
  // Local axes at the center: a step in longitude has no fixed length near a pole.
  const toGlobe = Cesium.Transforms.eastNorthUpToFixedFrame(center, ellipsoid);
  const toLocal = Cesium.Matrix4.inverseTransformation(toGlobe, new Cesium.Matrix4());

  return {
    center,
    distanceTo: place => Cesium.Cartesian3.angleBetween(place, center) * globeRadius,
    bearingOf: place => {
      const { x, y } = Cesium.Matrix4.multiplyByPoint(toLocal, place, new Cesium.Cartesian3());
      return Math.atan2(y, x);
    },
    pointAt: (bearing, distance) => {
      const angle = distance / globeRadius;
      const fromAxis = globeRadius * Math.sin(angle);
      const local = new Cesium.Cartesian3(Math.cos(bearing) * fromAxis, Math.sin(bearing) * fromAxis, globeRadius * (Math.cos(angle) - 1));
      return Cesium.Matrix4.multiplyByPoint(toGlobe, local, local);
    },
  };
}

const OUTLINE_POINTS = 64;

/** The rim of a circle as a closed line. */
export const circleOutline = ({ pointAt }: GlobeCircle, radius: number): Cesium.Cartesian3[] =>
  Array.from({ length: OUTLINE_POINTS + 1 }, (_, i) => pointAt((i / OUTLINE_POINTS) * 2 * Math.PI, radius));
