import * as Cesium from 'cesium';
import { GroundLine } from './drawing/GroundLine';
import { DrawingUtils } from './drawing/DrawingUtils';
import { pathThrough, setVertices, showShape, verticesOf } from './drawing/shapeVertices';
import { greatCircleArc } from 'utils/greatCircleArc';
import { isBehindGlobe } from 'utils/globeHorizon';
import { pickGround } from 'utils/pickGround';

interface VertexDrag {
  /** Where the button went down, on screen. */
  pressedAt: Cesium.Cartesian2;
  vertexIndex: number;
  /** Whether the drag adds the vertex to the shape, or moves one it has. */
  isNew: boolean;
  /** The shape's vertices where the drag has taken them, null until the vertex moves. */
  movedPositions: Cesium.Cartesian3[] | null;
  outline: GroundLine | null;
}

const now = () => Cesium.JulianDate.now();

/** The way in pixels from a point to the nearest one of a segment on screen. */
const wayToSegment = (point: Cesium.Cartesian2, start: Cesium.Cartesian2, end: Cesium.Cartesian2): Cesium.Cartesian2 => {
  const [x, y] = [end.x - start.x, end.y - start.y];
  const lengthSquared = x * x + y * y;
  const along = lengthSquared === 0 ? 0 : ((point.x - start.x) * x + (point.y - start.y) * y) / lengthSquared;
  const fraction = Cesium.Math.clamp(along, 0, 1);
  return new Cesium.Cartesian2(start.x + fraction * x - point.x, start.y + fraction * y - point.y);
};

/** The extent in pixels of a set of points across the direction in which they spread the most. */
const widthAcross = (points: Cesium.Cartesian2[]): number => {
  const meanX = points.reduce((sum, { x }) => sum + x, 0) / points.length;
  const meanY = points.reduce((sum, { y }) => sum + y, 0) / points.length;
  let [xx, yy, xy] = [0, 0, 0];
  for (const { x, y } of points) {
    xx += (x - meanX) ** 2;
    yy += (y - meanY) ** 2;
    xy += (x - meanX) * (y - meanY);
  }
  const longest = Math.atan2(2 * xy, xx - yy) / 2;
  const across = points.map(({ x, y }) => y * Math.cos(longest) - x * Math.sin(longest));
  return across.reduce((a, b) => Math.max(a, b)) - across.reduce((a, b) => Math.min(a, b));
};

/**
 * Where a position shows on screen when it is put at the height of the ground under
 * the cursor, or null behind the globe. A vertex or an edge is drawn on the terrain,
 * so this is its place on screen when it is near the cursor.
 */
const toScreen = ({ camera, scene }: Cesium.CesiumWidget, position: Cesium.Cartesian3, ground: Cesium.Cartesian3): Cesium.Cartesian2 | null => {
  const { dot, magnitude, multiplyByScalar, normalize } = Cesium.Cartesian3;
  const direction = normalize(position, new Cesium.Cartesian3());
  const radius = magnitude(ground);
  // Past the horizon of a camera above this height. A camera below it, as on a crater floor, has none.
  if (magnitude(camera.positionWC) > radius && dot(direction, camera.positionWC) <= radius) return null;
  return scene.cartesianToCanvasCoordinates(multiplyByScalar(direction, radius, direction)) ?? null;
};

/** The index of the place nearest the cursor within a distance in pixels, or -1. */
const findNearestPlace = (cursor: Cesium.Cartesian2, places: (Cesium.Cartesian2 | null)[], threshold: number): number => {
  let closestDistance = threshold;
  let closestIndex = -1;
  places.forEach((place, index) => {
    if (!place) return;
    const distance = Cesium.Cartesian2.distance(cursor, place);
    if (distance < closestDistance) {
      closestDistance = distance;
      closestIndex = index;
    }
  });
  return closestIndex;
};

const MARKER_SIZE_PX = 8;
const MARKER_OUTLINE_PX = 2;
const MARKER_RADIUS_PX = MARKER_SIZE_PX / 2 + MARKER_OUTLINE_PX;

const isMarker = (entity: unknown): entity is Cesium.Entity =>
  entity instanceof Cesium.Entity && !!entity.properties?.hasProperty('_isVertexMarker');

/** An edge of the shape on screen. */
interface ScreenEdge {
  /** The index of its first vertex. */
  index: number;
  /** The direction of its point nearest the cursor, from the globe's center. */
  nearest: Cesium.Cartesian3;
  /** The way from the cursor to the edge, in pixels, and its length. */
  way: Cesium.Cartesian2;
  distance: number;
}

/**
 * From the inside of a polygon, the cursor catches an edge when the opposite one is
 * more than this number of times further. The middle stays free for the drag that
 * moves the polygon, however small or thin it is on screen.
 */
const OPPOSITE_EDGE_RATIO = 3;

/**
 * Length of the edge looked at on each side of its nearest point, as a multiple of
 * the distance to the cursor. In a tilted view, the point nearest on the ground is
 * not the one nearest on screen.
 */
const EDGE_REACH = 5;

/**
 * Edits the vertices of one line or polygon: a drag moves a vertex, a drag from an
 * edge adds one, and a right click deletes one. Markers show the vertices of the
 * edited shape only.
 */
export class VertexEditingService {
  // Distances in pixels at which the cursor catches a vertex or an edge. The
  // vertex distance is at most the edge distance.
  private readonly VERTEX_SNAP_THRESHOLD = MARKER_RADIUS_PX;
  private readonly EDGE_THRESHOLD = 10;

  private viewer: Cesium.CesiumWidget | null = null;
  private shape: Cesium.Entity | null = null;
  private color: Cesium.Color = Cesium.Color.CYAN;
  private markers: Cesium.Entity[] = [];
  private hoverPreviewVertex: Cesium.Entity | null = null;
  private drag: VertexDrag | null = null;

  constructor(private readonly onShapeUpdated: (shape: Cesium.Entity, positions: Cesium.Cartographic[]) => void) {}

  setViewer(viewer: Cesium.CesiumWidget | null): void {
    this.viewer = viewer;
    this.shape = null;
    this.markers = [];
    this.hoverPreviewVertex = null;
    this.drag = null;
  }

  /**
   * The line or polygon that can be edited, or null for none, and the color of its
   * markers. A drag in progress on another shape is undone.
   */
  editShape(shape: Cesium.Entity | null, color: Cesium.Color = Cesium.Color.CYAN): void {
    this.color = color;
    if (shape === this.shape) {
      this.markers.forEach(marker => {
        marker.point.outlineColor = new Cesium.ConstantProperty(color);
      });
      return;
    }
    if (this.shape) {
      this.endDrag();
      this.removeHoverPreviewVertex();
      this.showMarkers([]);
    }
    this.shape = shape;
    if (shape) this.showMarkers(verticesOf(shape));
  }

  /** Puts the markers on the vertices of the edited shape while it is moved as a whole. */
  moveMarkers(positions: Cesium.Cartesian3[]): void {
    this.markers.forEach((marker, index) => {
      marker.position = new Cesium.ConstantPositionProperty(positions[index]);
    });
  }

  private showMarkers(positions: Cesium.Cartesian3[]): void {
    this.markers.forEach(marker => this.viewer.entities.remove(marker));
    this.markers = positions.map(position => this.viewer.entities.add({
      position,
      point: {
        pixelSize: MARKER_SIZE_PX,
        color: Cesium.Color.WHITE,
        outlineColor: this.color,
        outlineWidth: MARKER_OUTLINE_PX,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      },
      properties: new Cesium.PropertyBag({ _isVertexMarker: true }),
    }));
  }

  private save(positions: Cesium.Cartesian3[]): void {
    const { ellipsoid } = this.viewer.scene.globe;
    setVertices(this.shape, positions);
    this.onShapeUpdated(this.shape, positions.map(position => ellipsoid.cartesianToCartographic(position)));
  }

  /** Whether Cesium can draw the shape with these vertices. */
  private canDraw(positions: Cesium.Cartesian3[]): boolean {
    return !this.shape.polygon || DrawingUtils.hasArea(positions, this.viewer.scene.globe.ellipsoid);
  }

  /** Whether the ground under the cursor is inside the shape, a polygon. */
  private isInside(ground: Cesium.Cartesian3): boolean {
    return !!this.shape.polygon && DrawingUtils.isInside(ground, verticesOf(this.shape), this.viewer.scene.globe.ellipsoid);
  }

  /** Where the vertices show on screen, null for one behind the globe. */
  private vertexPlaces(ground: Cesium.Cartesian3): (Cesium.Cartesian2 | null)[] {
    return verticesOf(this.shape).map(vertex => toScreen(this.viewer, vertex, ground));
  }

  /**
   * The distance in pixels at which the cursor catches a vertex. It shrinks inside a
   * polygon that is tiny or thin on screen, whose vertices would leave no place to move it from.
   */
  private vertexThreshold(ground: Cesium.Cartesian3, places: (Cesium.Cartesian2 | null)[]): number {
    if (places.includes(null) || !this.isInside(ground)) return this.VERTEX_SNAP_THRESHOLD;
    return Math.min(this.VERTEX_SNAP_THRESHOLD, widthAcross(places) / 4);
  }

  /** The vertex nearest the cursor within reach, or -1, and that reach in pixels. */
  private findNearestVertex(cursor: Cesium.Cartesian2, ground: Cesium.Cartesian3): { index: number; threshold: number } {
    const places = this.vertexPlaces(ground);
    const threshold = this.vertexThreshold(ground, places);
    return { index: findNearestPlace(cursor, places, threshold), threshold };
  }

  /** The vertex whose marker is under the cursor, or -1. */
  private pickVertex(cursor: Cesium.Cartesian2): number {
    return this.markers.indexOf(VertexEditingService.pickMarker(this.viewer, cursor));
  }

  /** The edges in front of the globe, with their distance to the cursor. */
  private screenEdges(cursor: Cesium.Cartesian2, ground: Cesium.Cartesian3): ScreenEdge[] {
    const path = pathThrough(this.shape, verticesOf(this.shape));
    const edges: ScreenEdge[] = [];
    for (let index = 0; index < path.length - 1; index++) {
      const arc = greatCircleArc(path[index], path[index + 1]);
      const angle = arc.nearestTo(ground);
      const nearest = arc.directionAt(angle);
      const place = toScreen(this.viewer, nearest, ground);
      if (!place) continue;

      const reach = EDGE_REACH * Cesium.Cartesian3.angleBetween(nearest, ground);
      const [before, after] = [Math.max(angle - reach, 0), Math.min(angle + reach, arc.length)]
        .map(end => wayToSegment(cursor, place, toScreen(this.viewer, arc.directionAt(end), ground) ?? place));
      const way = Cesium.Cartesian2.magnitude(before) < Cesium.Cartesian2.magnitude(after) ? before : after;
      edges.push({ index, nearest, way, distance: Cesium.Cartesian2.magnitude(way) });
    }
    return edges;
  }

  /** The edge nearest the cursor within reach, or null. */
  private findNearestEdge(cursor: Cesium.Cartesian2, ground: Cesium.Cartesian3): ScreenEdge | null {
    const edges = this.screenEdges(cursor, ground);
    const closest = edges.reduce<ScreenEdge | null>((best, edge) => (best && best.distance <= edge.distance ? best : edge), null);
    if (!closest || closest.distance >= this.EDGE_THRESHOLD) return null;
    if (!this.isInside(ground)) return closest;

    const isBesideOpposite = edges.some(edge =>
      Cesium.Cartesian2.dot(edge.way, closest.way) < 0 && edge.distance <= OPPOSITE_EDGE_RATIO * closest.distance);
    return isBesideOpposite ? null : closest;
  }

  /** Shows where a drag from the edge under the cursor adds a vertex. */
  private showHoverPreviewVertex(position: Cesium.Cartesian3): void {
    if (this.hoverPreviewVertex) {
      this.hoverPreviewVertex.position = new Cesium.ConstantPositionProperty(position);
      return;
    }
    this.hoverPreviewVertex = this.viewer.entities.add({
      position,
      point: {
        pixelSize: MARKER_SIZE_PX,
        color: Cesium.Color.WHITE.withAlpha(0.5),
        outlineColor: Cesium.Color.CYAN.withAlpha(0.7),
        outlineWidth: MARKER_OUTLINE_PX,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      },
    });
  }

  private removeHoverPreviewVertex(): void {
    if (!this.hoverPreviewVertex) return;
    this.viewer.entities.remove(this.hoverPreviewVertex);
    this.hoverPreviewVertex = null;
  }

  /** What a press takes at this place, which the cursor shows: a vertex (-1 for none) or an edge. */
  private findTarget(cursor: Cesium.Cartesian2): { vertexIndex: number; edge: ScreenEdge | null } {
    const ground = pickGround(this.viewer, cursor);
    const vertex = ground ? this.findNearestVertex(cursor, ground) : { index: -1, threshold: this.VERTEX_SNAP_THRESHOLD };
    if (vertex.index >= 0) return { vertexIndex: vertex.index, edge: null };
    const edge = ground ? this.findNearestEdge(cursor, ground) : null;
    // A marker shows through the terrain in front of it, where the ground under the cursor is not
    // the vertex's. The markers of a tiny or thin polygon cover its inside, which stays free.
    const isMarkerIgnored = edge !== null || vertex.threshold < this.VERTEX_SNAP_THRESHOLD;
    return { vertexIndex: isMarkerIgnored ? -1 : this.pickVertex(cursor), edge };
  }

  // ===== Public Handler Methods (called from FeatureDrawingService) =====

  /** Starts a drag from a vertex or an edge. Returns whether the press is on one. */
  handleLeftDown(position: Cesium.Cartesian2): boolean {
    if (!this.shape) return false;

    const target = this.findTarget(position);
    const isNew = target.edge !== null;
    const vertexIndex = isNew ? target.edge.index + 1 : target.vertexIndex;
    if (vertexIndex < 0) return false;

    this.drag = { pressedAt: Cesium.Cartesian2.clone(position), vertexIndex, isNew, movedPositions: null, outline: null };
    this.viewer.scene.screenSpaceCameraController.enableInputs = false;
    return true;
  }

  handleMouseMove(position: Cesium.Cartesian2): void {
    const { drag } = this;
    if (!drag || (!drag.outline && !DrawingUtils.isDrag(drag.pressedAt, position))) return;
    const picked = DrawingUtils.pickGlobePosition(this.viewer, position);
    if (!picked) return;

    const cursor = Cesium.Cartesian3.clone(picked);
    const { vertexIndex } = drag;
    drag.movedPositions = [...verticesOf(this.shape)];
    drag.movedPositions.splice(vertexIndex, drag.isNew ? 0 : 1, cursor);

    if (!drag.outline) {
      drag.outline = new GroundLine(this.viewer.scene);
      showShape(this.shape, false);
      if (drag.isNew) this.showMarkers(drag.movedPositions);
    }
    drag.outline.moveTo(pathThrough(this.shape, drag.movedPositions));
    this.markers[vertexIndex].position = new Cesium.ConstantPositionProperty(cursor);
  }

  /** The cursor over a vertex or an edge of the edited shape, or null away from them. */
  handleHover(position: Cesium.Cartesian2): string | null {
    if (!this.shape) return null;

    if (this.drag) {
      this.removeHoverPreviewVertex();
      return 'grabbing';
    }

    const { vertexIndex, edge } = this.findTarget(position);
    if (edge) {
      const { maximumRadius } = this.viewer.scene.globe.ellipsoid;
      this.showHoverPreviewVertex(Cesium.Cartesian3.multiplyByScalar(edge.nearest, maximumRadius, new Cesium.Cartesian3()));
      return 'crosshair';
    }

    this.removeHoverPreviewVertex();
    return vertexIndex >= 0 ? 'grab' : null;
  }

  /**
   * Saves the shape with the dropped vertex. A press that did not move saves nothing,
   * and a drop that leaves a polygon without an area is undone.
   */
  handleLeftUp(): void {
    const movedPositions = this.drag?.movedPositions;
    if (movedPositions && this.canDraw(movedPositions)) this.save(movedPositions);
    this.endDrag();
  }

  /** Takes the drag's preview away. The markers go back to the vertices of the shape. */
  private endDrag(): void {
    if (!this.drag) return;
    if (this.drag.outline) {
      this.drag.outline.remove();
      showShape(this.shape, true);
      this.showMarkers(verticesOf(this.shape));
    }
    this.drag = null;
    this.viewer.scene.screenSpaceCameraController.enableInputs = true;
  }

  /**
   * The marker under the cursor, if any, on a vertex that a right click deletes. Found
   * from its position, as a press finds a vertex. Cesium's pick finds a marker that shows
   * through the terrain in front of it. The markers behind the globe show through it too,
   * and are left out.
   */
  static pickMarker(viewer: Cesium.CesiumWidget, cursor: Cesium.Cartesian2): Cesium.Entity | null {
    const { camera, entities, scene } = viewer;
    const positionOf = (marker: Cesium.Entity) => marker.position.getValue(now());
    const ground = pickGround(viewer, cursor);
    if (ground) {
      const markers = entities.values.filter(isMarker);
      const places = markers.map(marker => toScreen(viewer, positionOf(marker), ground));
      const index = findNearestPlace(cursor, places, MARKER_RADIUS_PX);
      if (index >= 0) return markers[index];
    }
    const entity: unknown = scene.pick(cursor)?.id;
    return isMarker(entity) && !isBehindGlobe(positionOf(entity), camera.positionWC, scene.globe.ellipsoid) ? entity : null;
  }

  /** Deletes the vertex under the cursor. A line keeps at least 2, and a polygon 3 and an area. */
  handleRightClick(position: Cesium.Cartesian2): void {
    if (!this.shape || this.drag || this.markers.length <= (this.shape.polygon ? 3 : 2)) return;
    const vertexIndex = this.pickVertex(position);
    if (vertexIndex < 0) return;

    const positions = verticesOf(this.shape).filter((_, index) => index !== vertexIndex);
    if (!this.canDraw(positions)) return;
    this.save(positions);
    this.showMarkers(positions);
  }
}
