import * as Cesium from 'cesium';
import { crossingsAt } from './DrawingUtils';
import { greatCircleArc } from 'utils/greatCircleArc';

const { MOON } = Cesium.Ellipsoid;

/** The center of the area of a polygon drawn on a plane. */
function areaCenter(corners: Cesium.Cartesian2[]): Cesium.Cartesian2 {
  let doubledArea = 0;
  let x = 0;
  let y = 0;
  corners.forEach((corner, i) => {
    const next = corners[(i + 1) % corners.length];
    const cross = Cesium.Cartesian2.cross(corner, next);
    doubledArea += cross;
    x += (corner.x + next.x) * cross;
    y += (corner.y + next.y) * cross;
  });
  return new Cesium.Cartesian2(x / (3 * doubledArea), y / (3 * doubledArea));
}

/** The middle of the widest stretch inside a polygon, on the line at the mean height of its corners. */
function widestStretchCenter(corners: Cesium.Cartesian2[]): Cesium.Cartesian2 {
  const y = corners.reduce((sum, corner) => sum + corner.y, 0) / corners.length;
  const crossings = crossingsAt(corners, y);
  let [west, east] = crossings;
  for (let i = 2; i < crossings.length; i += 2) {
    if (crossings[i + 1] - crossings[i] > east - west) [west, east] = [crossings[i], crossings[i + 1]];
  }
  return new Cesium.Cartesian2((west + east) / 2, y);
}

/**
 * Where the label of a polygon goes: the center of its area, or a point inside the
 * polygon when that center is outside, as on a crescent. The polygon must have an area.
 */
export function polygonLabelPosition(corners: Cesium.Cartesian3[]): Cesium.Cartesian3 {
  // Edges are straight lines on this plane.
  const plane = Cesium.EllipsoidTangentPlane.fromPoints(corners, MOON);
  const flatCorners = plane.projectPointsOntoPlane(corners);
  const center = areaCenter(flatCorners);
  const isInside = crossingsAt(flatCorners, center.y).filter(x => x > center.x).length % 2 === 1;
  return plane.projectPointOntoEllipsoid(isInside ? center : widestStretchCenter(flatCorners));
}

/** Where the label of a line goes: halfway along its length. */
export function lineLabelPosition(vertices: Cesium.Cartesian3[]): Cesium.Cartesian3 {
  const arcs = vertices.slice(1).map((vertex, i) => greatCircleArc(vertices[i], vertex));
  let angle = arcs.reduce((sum, arc) => sum + arc.length, 0) / 2;
  let index = 0;
  while (angle > arcs[index].length) angle -= arcs[index++].length;
  return Cesium.Cartesian3.multiplyByScalar(arcs[index].directionAt(angle), MOON.maximumRadius, new Cesium.Cartesian3());
}
