import * as Cesium from 'cesium';
import { GroundLine } from './drawing/GroundLine';
import { DrawingUtils } from './drawing/DrawingUtils';
import { polygonLabelPosition } from './drawing/labelPosition';
import { toScreen } from './drawing/screenPlaces';
import { MARKER_RADIUS_PX, markerPoint } from './drawing/shapeMarkers';
import { pathThrough, radiusOf, setVertices, showShape, verticesOf } from './drawing/shapeVertices';
import { circleOutline, circlesAround } from 'utils/globeCircle';
import { isBehindGlobe } from 'utils/globeHorizon';
import { globeRotation } from 'utils/globeRotation';
import { pickGround } from 'utils/pickGround';

interface ShapeDrag {
  entity: Cesium.Entity;
  /** Where the button went down, on screen and on the ground. */
  pressedAt: Cesium.Cartesian2;
  grabbedAt: Cesium.Cartesian3;
  /** The polygon's vertices, or the circle's center. */
  points: Cesium.Cartesian3[];
  /** The same points where the drag has taken them, null until the shape moves. */
  movedPoints: Cesium.Cartesian3[] | null;
  outline: GroundLine | null;
  labelPosition: Cesium.PositionProperty;
}

const now = () => Cesium.JulianDate.now();

/** Moves the polygon or the circle being edited with a drag. A marker shows the center of a circle. */
export class ShapeMoveService {
  private viewer: Cesium.CesiumWidget | null = null;
  private shape: Cesium.Entity | null = null;
  private centerMarker: Cesium.Entity | null = null;
  private drag: ShapeDrag | null = null;

  constructor(
    private readonly onPolygonMoved: (id: string, positions: Cesium.Cartographic[]) => void,
    private readonly onCircleMoved: (id: string, center: Cesium.Cartographic) => void,
    /** Called at each step of a drag, with the polygon's vertices or the circle's center. */
    private readonly onDrag: (points: Cesium.Cartesian3[]) => void,
  ) {}

  setViewer(viewer: Cesium.CesiumWidget | null): void {
    this.viewer = viewer;
    this.shape = null;
    this.centerMarker = null;
    this.drag = null;
  }

  /**
   * The shape that can be moved, or null for none, and the color of its center marker.
   * A drag in progress on another shape is undone.
   */
  editShape(shape: Cesium.Entity | null, color: Cesium.Color = Cesium.Color.CYAN): void {
    if (shape === this.shape) {
      if (this.centerMarker) this.centerMarker.point.outlineColor = new Cesium.ConstantProperty(color);
      return;
    }
    this.cancelDrag();
    if (this.centerMarker) this.viewer.entities.remove(this.centerMarker);
    this.shape = shape;
    this.centerMarker = shape?.ellipse
      ? this.viewer.entities.add({ position: shape.position.getValue(now()), point: markerPoint(color) })
      : null;
  }

  get isDragging(): boolean {
    return this.drag !== null;
  }

  /**
   * Whether the cursor is inside the edited shape or on the center of a circle, also when another shape covers it.
   * Found from its geometry, since Cesium picks no fill that it is still building.
   */
  isOver(position: Cesium.Cartesian2): boolean {
    if (!this.shape) return false;
    const ground = pickGround(this.viewer, position);
    if (!ground) return false;
    const { ellipsoid } = this.viewer.scene.globe;
    if (this.shape.polygon) return DrawingUtils.isInside(ground, verticesOf(this.shape), ellipsoid);
    const { center, distanceTo } = circlesAround(this.shape.position.getValue(now()), ellipsoid);
    if (distanceTo(ground) <= radiusOf(this.shape)) return true;
    const marker = toScreen(this.viewer, center, ground);
    return marker !== null && Cesium.Cartesian2.distance(position, marker) < MARKER_RADIUS_PX;
  }

  /**
   * Whether the edited shape is drawn under the cursor, its label and its center marker
   * included. It finds a shape too small on screen to have the cursor inside it, and a
   * marker that shows through the terrain in front of it. Costs a hidden render.
   */
  isDrawnAt(position: Cesium.Cartesian2): boolean {
    if (!this.shape) return false;
    const picked = this.viewer.scene.drillPick(position).map(({ id }) => id);
    return picked.includes(this.shape) || (picked.includes(this.centerMarker) && this.isCenterInFront());
  }

  /** The center marker shows through the globe, and takes no press from behind it. */
  private isCenterInFront(): boolean {
    const { camera, scene } = this.viewer;
    return !isBehindGlobe(this.shape.position.getValue(now()), camera.positionWC, scene.globe.ellipsoid);
  }

  handleLeftDown(position: Cesium.Cartesian2): void {
    if (!this.isOver(position) && !this.isDrawnAt(position)) return;
    const grabbedAt = DrawingUtils.pickGlobePosition(this.viewer, position);
    if (!grabbedAt) return;

    const entity = this.shape;
    this.drag = {
      entity,
      pressedAt: Cesium.Cartesian2.clone(position),
      grabbedAt: Cesium.Cartesian3.clone(grabbedAt),
      points: entity.polygon ? verticesOf(entity) : [entity.position.getValue(now())],
      movedPoints: null,
      outline: null,
      labelPosition: entity.position,
    };
    this.viewer.scene.screenSpaceCameraController.enableInputs = false;
  }

  handleMouseMove(position: Cesium.Cartesian2): void {
    const { drag } = this;
    if (!drag || (!drag.outline && !DrawingUtils.isDrag(drag.pressedAt, position))) return;
    const cursor = DrawingUtils.pickGlobePosition(this.viewer, position);
    if (!cursor) return;

    const { ellipsoid } = this.viewer.scene.globe;
    const rotate = globeRotation(drag.grabbedAt, cursor);
    drag.movedPoints = drag.points.map(point => ellipsoid.scaleToGeodeticSurface(rotate(point)));

    if (!drag.outline) {
      drag.outline = new GroundLine(this.viewer.scene);
      showShape(drag.entity, false);
    }
    drag.outline.moveTo(this.outlineCorners(drag));
    // The label follows the drag.
    drag.entity.position = new Cesium.ConstantPositionProperty(
      drag.entity.polygon ? polygonLabelPosition(drag.movedPoints) : drag.movedPoints[0]);
    if (this.centerMarker) this.centerMarker.position = drag.entity.position;
    this.onDrag(drag.movedPoints);
  }

  /** Saves the shape where it was dropped. A press that did not move it saves nothing. */
  handleLeftUp(): void {
    const { drag } = this;
    if (!drag) return;
    this.endDrag();
    if (!drag.movedPoints) return;

    const { ellipsoid } = this.viewer.scene.globe;
    const saved = drag.movedPoints.map(point => ellipsoid.cartesianToCartographic(point));
    if (drag.entity.polygon) {
      setVertices(drag.entity, drag.movedPoints);
      this.onPolygonMoved(drag.entity.id, saved);
    } else {
      this.onCircleMoved(drag.entity.id, saved[0]);
    }
  }

  private cancelDrag(): void {
    if (!this.drag) return;
    this.drag.entity.position = this.drag.labelPosition;
    this.endDrag();
  }

  private endDrag(): void {
    if (this.drag.outline) {
      this.drag.outline.remove();
      showShape(this.drag.entity, true);
    }
    this.drag = null;
    this.viewer.scene.screenSpaceCameraController.enableInputs = true;
  }

  private outlineCorners({ entity, movedPoints }: ShapeDrag): Cesium.Cartesian3[] {
    if (entity.polygon) return pathThrough(entity, movedPoints);
    return circleOutline(circlesAround(movedPoints[0], this.viewer.scene.globe.ellipsoid), radiusOf(entity));
  }
}
