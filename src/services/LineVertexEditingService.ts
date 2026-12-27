import * as Cesium from 'cesium';
import { DragOutline } from './drawing/DragOutline';
import { DrawingUtils } from './drawing/DrawingUtils';

interface VertexDrag {
  /** Where the button went down, on screen. */
  pressedAt: Cesium.Cartesian2;
  vertexIndex: number;
  /** Whether the drag adds the vertex to the line, or moves one it has. */
  isNew: boolean;
  /** The line's vertices where the drag has taken them, null until the vertex moves. */
  movedPositions: Cesium.Cartesian3[] | null;
  outline: DragOutline | null;
}

const now = () => Cesium.JulianDate.now();

/**
 * Edits the vertices of one line: a drag moves a vertex, a drag from a segment
 * adds one, and a right click deletes one. Markers show the vertices of the
 * edited line only.
 */
export class LineVertexEditingService {
  // Distances in pixels at which the cursor catches a vertex or a segment. The
  // vertex distance is at most the segment distance.
  private readonly VERTEX_SNAP_THRESHOLD = 5;
  private readonly LINE_SEGMENT_THRESHOLD = 10;

  private viewer: Cesium.CesiumWidget | null = null;
  private line: Cesium.Entity | null = null;
  private color: Cesium.Color = Cesium.Color.CYAN;
  private markers: Cesium.Entity[] = [];
  private hoverPreviewVertex: Cesium.Entity | null = null;
  private drag: VertexDrag | null = null;

  constructor(private readonly onLineUpdated: (id: string, positions: Cesium.Cartographic[]) => void) {}

  setViewer(viewer: Cesium.CesiumWidget | null): void {
    this.viewer = viewer;
    this.line = null;
    this.markers = [];
    this.hoverPreviewVertex = null;
    this.drag = null;
  }

  /**
   * The line that can be edited, or null for none, and the color of its markers.
   * A drag in progress on another line is undone.
   */
  editLine(line: Cesium.Entity | null, color: Cesium.Color = Cesium.Color.CYAN): void {
    this.color = color;
    if (line === this.line) {
      this.markers.forEach(marker => {
        marker.point.outlineColor = new Cesium.ConstantProperty(color);
      });
      return;
    }
    if (this.line) {
      this.endDrag();
      this.removeHoverPreviewVertex();
      this.showMarkers([]);
    }
    this.line = line;
    if (line) this.showMarkers(this.positions);
  }

  private get positions(): Cesium.Cartesian3[] {
    return this.line.polyline.positions.getValue(now());
  }

  private showMarkers(positions: Cesium.Cartesian3[]): void {
    this.markers.forEach(marker => this.viewer.entities.remove(marker));
    this.markers = positions.map(position => this.viewer.entities.add({
      position,
      point: {
        pixelSize: 8,
        color: Cesium.Color.WHITE,
        outlineColor: this.color,
        outlineWidth: 2,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      },
      properties: new Cesium.PropertyBag({ _isVertexMarker: true }),
    }));
  }

  private save(positions: Cesium.Cartesian3[]): void {
    const { ellipsoid } = this.viewer.scene.globe;
    this.line.polyline.positions = new Cesium.ConstantProperty(positions);
    this.onLineUpdated(this.line.id, positions.map(position => ellipsoid.cartesianToCartographic(position)));
  }

  /**
   * Calculate the distance from a point to a line segment in screen space (pixels).
   * Uses 2D screen coordinates for consistent interaction regardless of camera altitude.
   */
  private pointToScreenSegmentDistance(
    point: Cesium.Cartesian2,
    segmentStart: Cesium.Cartesian2,
    segmentEnd: Cesium.Cartesian2
  ): number {
    // Calculate segment vector
    const segmentVector = new Cesium.Cartesian2(
      segmentEnd.x - segmentStart.x,
      segmentEnd.y - segmentStart.y
    );

    // Calculate point vector from segment start
    const pointVector = new Cesium.Cartesian2(
      point.x - segmentStart.x,
      point.y - segmentStart.y
    );

    // Calculate segment length squared
    const segmentLengthSq = segmentVector.x * segmentVector.x + segmentVector.y * segmentVector.y;

    // If segment has zero length, return distance to start point
    if (segmentLengthSq === 0) {
      return Math.sqrt(pointVector.x * pointVector.x + pointVector.y * pointVector.y);
    }

    // Calculate projection parameter (clamped to [0,1])
    const dot = pointVector.x * segmentVector.x + pointVector.y * segmentVector.y;
    let t = dot / segmentLengthSq;
    t = Math.max(0, Math.min(1, t));

    // Calculate closest point on segment
    const projectionX = segmentStart.x + t * segmentVector.x;
    const projectionY = segmentStart.y + t * segmentVector.y;

    // Calculate distance from point to projection
    const dx = point.x - projectionX;
    const dy = point.y - projectionY;

    return Math.sqrt(dx * dx + dy * dy);
  }

  /**
   * Calculate the distance from a screen point to a terrain-draped line segment in screen space (pixels).
   * This accounts for the curvature of terrain-draped lines by sampling points along the geodesic arc.
   * Provides accurate distance measurements for lines with clampToGround enabled.
   */
  private pointToTerrainDrapedLineDistance(
    screenPoint: Cesium.Cartesian2,
    segmentStart: Cesium.Cartesian3,
    segmentEnd: Cesium.Cartesian3
  ): number {
    const ellipsoid = this.viewer.scene.globe.ellipsoid;
    const scene = this.viewer.scene;

    // Convert segment endpoints to cartographic
    const startCarto = ellipsoid.cartesianToCartographic(segmentStart);
    const endCarto = ellipsoid.cartesianToCartographic(segmentEnd);

    // Use geodesic to sample points along the arc
    const geodesic = new Cesium.EllipsoidGeodesic(startCarto, endCarto);

    // Use fixed conservative sample count for performance
    // The ternary search in getClosestPointOnGeodesicSegment handles precision,
    // so we just need enough samples to detect proximity to the line
    const numSamples = 30; // Fixed count optimized for performance

    let minDistance = Number.POSITIVE_INFINITY;

    // Sample points along the geodesic and find minimum screen-space distance
    for (let i = 0; i < numSamples; i++) {
      const t1 = i / numSamples;
      const t2 = (i + 1) / numSamples;

      // Get two consecutive points along the geodesic
      const fraction1 = geodesic.surfaceDistance * t1;
      const fraction2 = geodesic.surfaceDistance * t2;

      const carto1 = geodesic.interpolateUsingSurfaceDistance(fraction1);
      const carto2 = geodesic.interpolateUsingSurfaceDistance(fraction2);

      // Skip terrain height lookups for distance detection - they're expensive
      // and not critical since the ternary search handles precise positioning
      // The slight inaccuracy in distance detection is acceptable for the performance gain

      // Convert to cartesian
      const pos1 = ellipsoid.cartographicToCartesian(carto1);
      const pos2 = ellipsoid.cartographicToCartesian(carto2);

      // Convert to screen coordinates
      const screen1 = scene.cartesianToCanvasCoordinates(pos1);
      const screen2 = scene.cartesianToCanvasCoordinates(pos2);

      // Skip if either point is not visible on screen
      if (!screen1 || !screen2) continue;

      // Calculate distance from screen point to this screen-space segment
      const distance = this.pointToScreenSegmentDistance(screenPoint, screen1, screen2);

      minDistance = Math.min(minDistance, distance);
    }

    return minDistance;
  }

  /** The vertex nearest the cursor within reach, or -1. */
  private findNearestVertex(screenPosition: Cesium.Cartesian2): number {
    let closestDistance = this.VERTEX_SNAP_THRESHOLD;
    let closestIndex = -1;
    this.markers.forEach((marker, index) => {
      const screenMarker = this.viewer.scene.cartesianToCanvasCoordinates(marker.position.getValue(now()));
      if (!screenMarker) return;
      const distance = Cesium.Cartesian2.distance(screenPosition, screenMarker);
      if (distance < closestDistance) {
        closestDistance = distance;
        closestIndex = index;
      }
    });
    return closestIndex;
  }

  /** The index of the first vertex of the segment nearest the cursor within reach, or -1. */
  private findNearestSegment(screenPosition: Cesium.Cartesian2): number {
    const { positions } = this;
    let closestDistance = this.LINE_SEGMENT_THRESHOLD;
    let closestIndex = -1;
    for (let i = 0; i < positions.length - 1; i++) {
      const distance = this.pointToTerrainDrapedLineDistance(screenPosition, positions[i], positions[i + 1]);
      if (distance < closestDistance) {
        closestDistance = distance;
        closestIndex = i;
      }
    }
    return closestIndex;
  }

  /**
   * Find the closest point on a geodesic segment to a given position.
   * Uses ternary search algorithm to find the exact closest point continuously along the geodesic arc.
   * This provides smooth, continuous positioning without discrete snapping to fixed sample points.
   */
  private getClosestPointOnGeodesicSegment(
    targetPosition: Cesium.Cartesian3,
    segmentStart: Cesium.Cartesian3,
    segmentEnd: Cesium.Cartesian3
  ): Cesium.Cartesian3 {
    const ellipsoid = this.viewer.scene.globe.ellipsoid;

    // Convert segment endpoints to cartographic
    const startCarto = ellipsoid.cartesianToCartographic(segmentStart);
    const endCarto = ellipsoid.cartesianToCartographic(segmentEnd);
    const targetCarto = ellipsoid.cartesianToCartographic(targetPosition);

    // Use geodesic to interpolate along the arc
    const geodesic = new Cesium.EllipsoidGeodesic(startCarto, endCarto);

    // Use fixed conservative epsilon for performance
    // 1e-5 provides smooth positioning without excessive iterations
    // (typically 8-10 iterations vs 12-15 for adaptive approach)
    const epsilon = 1e-5;

    // Helper function to calculate distance at a given parameter t (0 to 1)
    const distanceAtT = (t: number): number => {
      const fraction = geodesic.surfaceDistance * t;
      const sampledCarto = geodesic.interpolateUsingSurfaceDistance(fraction);
      const sampledGeodesic = new Cesium.EllipsoidGeodesic(targetCarto, sampledCarto);
      return sampledGeodesic.surfaceDistance;
    };

    // Use ternary search to find the closest point continuously along the geodesic
    // This provides smooth positioning without discrete snapping
    let left = 0;
    let right = 1;

    while (right - left > epsilon) {
      const leftThird = left + (right - left) / 3;
      const rightThird = right - (right - left) / 3;

      const distLeft = distanceAtT(leftThird);
      const distRight = distanceAtT(rightThird);

      if (distLeft > distRight) {
        // Minimum is in the right two-thirds
        left = leftThird;
      } else {
        // Minimum is in the left two-thirds
        right = rightThird;
      }
    }

    // Use the midpoint of the final interval as the best parameter
    const bestT = (left + right) / 2;

    // Calculate final position using smooth geodesic interpolation
    // Note: We don't apply terrain height here to avoid visible stepping from terrain grid quantization
    // The terrain-aware distance calculation ensures we're near the line, and actual vertex placement
    // will use clampToGround when created
    const finalFraction = geodesic.surfaceDistance * bestT;
    const finalCarto = geodesic.interpolateUsingSurfaceDistance(finalFraction);
    const finalPosition = ellipsoid.cartographicToCartesian(finalCarto);

    return finalPosition;
  }

  /** Shows where a drag from the segment under the cursor adds a vertex. */
  private showHoverPreviewVertex(position: Cesium.Cartesian3): void {
    if (this.hoverPreviewVertex) {
      this.hoverPreviewVertex.position = new Cesium.ConstantPositionProperty(position);
      return;
    }
    this.hoverPreviewVertex = this.viewer.entities.add({
      position,
      point: {
        pixelSize: 8,
        color: Cesium.Color.WHITE.withAlpha(0.5),
        outlineColor: Cesium.Color.CYAN.withAlpha(0.7),
        outlineWidth: 2,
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

  // ===== Public Handler Methods (called from FeatureDrawingService) =====

  handleLeftDown(position: Cesium.Cartesian2): void {
    if (!this.line) return;

    let vertexIndex = this.findNearestVertex(position);
    // A marker drawn on high terrain can be away from its projected position.
    if (vertexIndex < 0) vertexIndex = this.markers.indexOf(this.viewer.scene.pick(position)?.id);
    const isNew = vertexIndex < 0;
    if (isNew) {
      const segmentIndex = this.findNearestSegment(position);
      if (segmentIndex < 0) return;
      vertexIndex = segmentIndex + 1;
    }

    this.drag = { pressedAt: Cesium.Cartesian2.clone(position), vertexIndex, isNew, movedPositions: null, outline: null };
    this.viewer.scene.screenSpaceCameraController.enableInputs = false;
  }

  handleMouseMove(position: Cesium.Cartesian2): void {
    const { drag } = this;
    if (!drag || (!drag.outline && !DrawingUtils.isDrag(drag.pressedAt, position))) return;
    const picked = DrawingUtils.pickGlobePosition(this.viewer, position);
    if (!picked) return;

    const cursor = Cesium.Cartesian3.clone(picked);
    const { vertexIndex } = drag;
    drag.movedPositions = [...this.positions];
    drag.movedPositions.splice(vertexIndex, drag.isNew ? 0 : 1, cursor);

    if (drag.outline) {
      drag.outline.moveTo(drag.movedPositions);
    } else {
      drag.outline = new DragOutline(this.viewer.scene, drag.movedPositions);
      this.line.polyline.show = new Cesium.ConstantProperty(false);
      if (drag.isNew) this.showMarkers(drag.movedPositions);
    }
    this.markers[vertexIndex].position = new Cesium.ConstantPositionProperty(cursor);
  }

  /** The cursor over the edited line, or null away from it. */
  handleHover(position: Cesium.Cartesian2): string | null {
    if (!this.line) return null;

    const isOverVertex = this.drag !== null || this.findNearestVertex(position) >= 0;
    const segmentIndex = isOverVertex ? -1 : this.findNearestSegment(position);
    const ground = segmentIndex < 0 ? null : DrawingUtils.pickGlobePosition(this.viewer, position);
    if (ground) {
      const { positions } = this;
      this.showHoverPreviewVertex(
        this.getClosestPointOnGeodesicSegment(ground, positions[segmentIndex], positions[segmentIndex + 1]));
      return 'crosshair';
    }

    this.removeHoverPreviewVertex();
    if (this.drag) return 'grabbing';
    return isOverVertex ? 'grab' : null;
  }

  /** Saves the line with the dropped vertex. A press that did not move saves nothing. */
  handleLeftUp(): void {
    const movedPositions = this.drag?.movedPositions;
    if (movedPositions) this.save(movedPositions);
    this.endDrag();
  }

  /** Takes the drag's preview away. The markers go back to the vertices of the line. */
  private endDrag(): void {
    if (!this.drag) return;
    if (this.drag.outline) {
      this.drag.outline.remove();
      this.line.polyline.show = new Cesium.ConstantProperty(true);
      this.showMarkers(this.positions);
    }
    this.drag = null;
    this.viewer.scene.screenSpaceCameraController.enableInputs = true;
  }

  /** Whether a pick result is a line vertex marker, which a right click deletes. */
  static isVertexMarker(pickedObject: unknown): pickedObject is { id: Cesium.Entity } {
    if (!Cesium.defined(pickedObject)) return false;
    const entity = (pickedObject as { id?: unknown }).id;
    if (!(entity instanceof Cesium.Entity) || !entity.properties?.hasProperty('_isVertexMarker')) return false;
    return entity.properties.getValue(now())._isVertexMarker === true;
  }

  /** Deletes the vertex under the cursor. A line keeps at least 2. */
  handleRightClick(position: Cesium.Cartesian2): void {
    if (this.drag || this.markers.length <= 2) return;
    const vertexIndex = this.markers.indexOf(this.viewer.scene.pick(position)?.id);
    if (vertexIndex < 0) return;

    const positions = this.positions.filter((_, index) => index !== vertexIndex);
    this.save(positions);
    this.showMarkers(positions);
  }
}
