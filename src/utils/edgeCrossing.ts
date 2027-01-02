import * as Cesium from 'cesium';
import { greatCircleArc, type GreatCircleArc } from './greatCircleArc';

const { cross, distance, dot, normalize, subtract } = Cesium.Cartesian3;

/** The angle under which a vertex counts as being on an edge: 2 mm on the Moon. */
const TOUCH_ANGLE = 1e-9;

/** An edge that follows a great circle. Its ends are directions from the globe's center. */
interface Edge {
  start: Cesium.Cartesian3;
  end: Cesium.Cartesian3;
  arc: GreatCircleArc;
}

const edgeBetween = (start: Cesium.Cartesian3, end: Cesium.Cartesian3): Edge => ({
  start: normalize(start, new Cesium.Cartesian3()),
  end: normalize(end, new Cesium.Cartesian3()),
  arc: greatCircleArc(start, end),
});

/** Positive with `point` on the left of the great circle from `start` to `end`, negative on its right. */
const sideOf = ({ start, end }: Edge, point: Cesium.Cartesian3): number => {
  // The differences keep the precision of edges a few meters long.
  const along = subtract(end, start, new Cesium.Cartesian3());
  const toPoint = subtract(point, start, new Cesium.Cartesian3());
  return dot(start, cross(along, toPoint, new Cesium.Cartesian3()));
};

const isOnEdge = (point: Cesium.Cartesian3, { arc }: Edge): boolean =>
  distance(point, arc.directionAt(arc.nearestTo(point))) <= TOUCH_ANGLE;

/** Whether two edges without a common vertex cross or touch. */
const edgesMeet = (a: Edge, b: Edge): boolean => {
  if (isOnEdge(a.start, b) || isOnEdge(a.end, b) || isOnEdge(b.start, a) || isOnEdge(b.end, a)) return true;
  const sideOfEnd = sideOf(a, b.end);
  return sideOf(a, b.start) * sideOfEnd < 0
    && sideOf(b, a.start) * sideOf(b, a.end) < 0
    // Two great circles cross at two opposite points, and the edges can each go through a different one.
    && sideOfEnd * sideOf(b, a.start) > 0;
};

/**
 * Whether the edge from the last vertex of a path to `next` crosses or touches the path,
 * goes back along its last edge, or ends where it starts.
 */
export function edgeCrossesPath(path: Cesium.Cartesian3[], next: Cesium.Cartesian3): boolean {
  if (path.length === 0) return false;
  const added = edgeBetween(path[path.length - 1], next);
  const edges = path.slice(1).map((vertex, i) => edgeBetween(path[i], vertex));
  const last = edges.pop();
  if (!last) return distance(added.start, added.end) <= TOUCH_ANGLE;
  return isOnEdge(added.end, last) || isOnEdge(last.start, added) || edges.some(edge => edgesMeet(edge, added));
}

/**
 * Whether two edges of a closed ring cross or touch, apart from neighbors at their common
 * vertex. Always false with three vertices, which have no area when they are on one great circle.
 */
export function ringCrosses(ring: Cesium.Cartesian3[]): boolean {
  const edges = ring.map((vertex, i) => edgeBetween(vertex, ring[(i + 1) % ring.length]));
  return edges.some((edge, i) => {
    const lastApart = i === 0 ? edges.length - 1 : edges.length;
    return edges.slice(i + 2, lastApart).some(other => edgesMeet(edge, other));
  });
}
