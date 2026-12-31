import * as Cesium from 'cesium';

/** The path on the globe between two vertices. Its points are given by their angle from the first one. */
export interface GreatCircleArc {
  /** The angle between the two vertices. */
  length: number;
  /** The direction of a point of the arc from the globe's center. */
  directionAt: (angle: number) => Cesium.Cartesian3;
  /** The angle of the point of the arc nearest a position. */
  nearestTo: (position: Cesium.Cartesian3) => number;
}

/** The shortest arc between two positions that are not opposite. Two equal positions give an arc of length 0. */
export function greatCircleArc(start: Cesium.Cartesian3, end: Cesium.Cartesian3): GreatCircleArc {
  const { add, cross, dot, magnitude, multiplyByScalar, normalize } = Cesium.Cartesian3;
  const from = normalize(start, new Cesium.Cartesian3());
  const to = normalize(end, new Cesium.Cartesian3());
  const normal = cross(from, to, new Cesium.Cartesian3());
  const sine = magnitude(normal);
  // A quarter turn from the start, toward the end.
  const forward = cross(normal, from, new Cesium.Cartesian3());
  if (sine > 0) multiplyByScalar(forward, 1 / sine, forward);
  const length = Math.atan2(sine, dot(from, to));

  return {
    length,
    directionAt: angle => add(
      multiplyByScalar(from, Math.cos(angle), new Cesium.Cartesian3()),
      multiplyByScalar(forward, Math.sin(angle), new Cesium.Cartesian3()),
      new Cesium.Cartesian3(),
    ),
    nearestTo: position => Cesium.Math.clamp(Math.atan2(dot(position, forward), dot(position, from)), 0, length),
  };
}
