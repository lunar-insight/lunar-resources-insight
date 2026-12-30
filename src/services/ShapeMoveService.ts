import * as Cesium from 'cesium';
import { GroundLine } from './drawing/GroundLine';
import { DrawingUtils } from './drawing/DrawingUtils';
import { globeRotation } from 'utils/globeRotation';

const CIRCLE_OUTLINE_POINTS = 64;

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

const circleOutline = (center: Cesium.Cartesian3, radius: number, ellipsoid: Cesium.Ellipsoid): Cesium.Cartesian3[] => {
  const globeRadius = ellipsoid.maximumRadius;
  const angularRadius = radius / globeRadius;
  const fromCenter = globeRadius * Math.sin(angularRadius);
  const belowCenter = globeRadius * (Math.cos(angularRadius) - 1);
  // Local axes at the center: a step in longitude has no fixed length near a pole.
  const localFrame = Cesium.Transforms.eastNorthUpToFixedFrame(center, ellipsoid);
  const positions: Cesium.Cartesian3[] = [];
  for (let i = 0; i <= CIRCLE_OUTLINE_POINTS; i++) {
    const angle = (i / CIRCLE_OUTLINE_POINTS) * 2 * Math.PI;
    const position = new Cesium.Cartesian3(Math.cos(angle) * fromCenter, Math.sin(angle) * fromCenter, belowCenter);
    positions.push(Cesium.Matrix4.multiplyByPoint(localFrame, position, position));
  }
  return positions;
};

/** Moves the polygon or the circle being edited with a drag. */
export class ShapeMoveService {
  private viewer: Cesium.CesiumWidget | null = null;
  private shape: Cesium.Entity | null = null;
  private drag: ShapeDrag | null = null;

  constructor(
    private readonly onPolygonMoved: (id: string, positions: Cesium.Cartographic[]) => void,
    private readonly onCircleMoved: (id: string, center: Cesium.Cartographic) => void,
  ) {}

  setViewer(viewer: Cesium.CesiumWidget | null): void {
    this.viewer = viewer;
    this.shape = null;
    this.drag = null;
  }

  /** The shape that can be moved, or null for none. A drag in progress on another shape is undone. */
  editShape(shape: Cesium.Entity | null): void {
    if (shape === this.shape) return;
    this.cancelDrag();
    this.shape = shape;
  }

  get isDragging(): boolean {
    return this.drag !== null;
  }

  /** Whether the edited shape is under the cursor, also when another shape covers it. */
  isOver(position: Cesium.Cartesian2): boolean {
    return this.shape !== null && this.viewer.scene.drillPick(position).some(picked => picked.id === this.shape);
  }

  handleLeftDown(position: Cesium.Cartesian2): void {
    if (!this.isOver(position)) return;
    const grabbedAt = DrawingUtils.pickGlobePosition(this.viewer, position);
    if (!grabbedAt) return;

    const entity = this.shape;
    this.drag = {
      entity,
      pressedAt: Cesium.Cartesian2.clone(position),
      grabbedAt: Cesium.Cartesian3.clone(grabbedAt),
      points: entity.polygon ? entity.polygon.hierarchy.getValue(now()).positions : [entity.position.getValue(now())],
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
      this.showShape(drag, false);
    }
    drag.outline.moveTo(this.outlineCorners(drag));
    // The label follows the drag.
    drag.entity.position = new Cesium.ConstantPositionProperty(drag.movedPoints[0]);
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
      drag.entity.polygon.hierarchy = new Cesium.ConstantProperty(new Cesium.PolygonHierarchy(drag.movedPoints));
      drag.entity.polyline.positions = new Cesium.ConstantProperty(this.outlineCorners(drag));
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
      this.showShape(this.drag, true);
    }
    this.drag = null;
    this.viewer.scene.screenSpaceCameraController.enableInputs = true;
  }

  private outlineCorners({ entity, movedPoints }: ShapeDrag): Cesium.Cartesian3[] {
    if (entity.polygon) return [...movedPoints, movedPoints[0]];
    const radius: number = entity.ellipse.semiMajorAxis.getValue(now());
    return circleOutline(movedPoints[0], radius, this.viewer.scene.globe.ellipsoid);
  }

  private showShape({ entity }: ShapeDrag, show: boolean): void {
    for (const part of entity.polygon ? [entity.polygon, entity.polyline] : [entity.ellipse]) {
      part.show = new Cesium.ConstantProperty(show);
    }
  }
}
