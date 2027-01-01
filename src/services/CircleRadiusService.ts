import * as Cesium from 'cesium';
import { GroundLine } from './drawing/GroundLine';
import { clampCircleRadius, DrawingUtils } from './drawing/DrawingUtils';
import { EDGE_REACH, EDGE_THRESHOLD_PX, OPPOSITE_EDGE_RATIO, toScreen, wayToSegment } from './drawing/screenPlaces';
import { MARKER_RADIUS_PX, markerPoint } from './drawing/shapeMarkers';
import { radiusOf, setRadius, showShape } from './drawing/shapeVertices';
import { formatDistance } from 'utils/formatDistance';
import { circleOutline, circlesAround, type GlobeCircle } from 'utils/globeCircle';
import { pickGround } from 'utils/pickGround';

interface RadiusDrag {
  /** Where the button went down, on screen. */
  pressedAt: Cesium.Cartesian2;
  /** The radius where the drag has taken it, null until the rim moves. */
  radius: number | null;
  outline: GroundLine | null;
}

/** The point of the rim nearest the cursor on screen. */
interface RimPlace {
  bearing: number;
  /** The way from the cursor to it, in pixels. */
  way: Cesium.Cartesian2;
  /** The angle of the rim there on screen, clockwise from the horizontal. */
  direction: number;
}

/** Pieces of the rim looked at around its point nearest the cursor. */
const RIM_PIECES = 32;
/** Least angle of the rim looked at on each side of that point, which gives the rim a direction under the cursor. */
const MIN_REACH = 0.01;

/** The cursors across a rim that runs at 0, 45, 90 and 135 degrees. */
const RESIZE_CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'];
const resizeCursor = ({ direction }: RimPlace): string => {
  const eighthTurns = Math.round(direction / (Math.PI / 4));
  return RESIZE_CURSORS[((eighthTurns % 4) + 4) % 4];
};

/**
 * Changes the radius of one circle with a drag from any point of its rim. A handle
 * shows on the rim under the cursor, with the diameter during the drag.
 */
export class CircleRadiusService {
  private viewer: Cesium.CesiumWidget | null = null;
  private circle: Cesium.Entity | null = null;
  private color: Cesium.Color = Cesium.Color.CYAN;
  private handle: Cesium.Entity | null = null;
  private drag: RadiusDrag | null = null;

  constructor(private readonly onRadiusChanged: (id: string, radius: number) => void) {}

  setViewer(viewer: Cesium.CesiumWidget | null): void {
    this.viewer = viewer;
    this.circle = null;
    this.handle = null;
    this.drag = null;
  }

  /** The circle that can be edited, or null for none, and the color of its handle. A drag in progress on another one is undone. */
  editCircle(circle: Cesium.Entity | null, color: Cesium.Color = Cesium.Color.CYAN): void {
    this.color = color;
    if (circle === this.circle) {
      // Its radius may have changed away from the globe, where no move of the mouse follows.
      if (!this.drag) this.removeHandle();
      return;
    }
    this.endDrag();
    this.removeHandle();
    this.circle = circle;
  }

  /** Starts a drag from the rim. Returns whether the press is on it. */
  handleLeftDown(position: Cesium.Cartesian2): boolean {
    if (!this.circle || !this.findRim(position)) return false;
    this.drag = { pressedAt: Cesium.Cartesian2.clone(position), radius: null, outline: null };
    this.viewer.scene.screenSpaceCameraController.enableInputs = false;
    return true;
  }

  handleMouseMove(position: Cesium.Cartesian2): void {
    const { drag } = this;
    if (!drag || (!drag.outline && !DrawingUtils.isDrag(drag.pressedAt, position))) return;
    const cursor = DrawingUtils.pickGlobePosition(this.viewer, position);
    if (!cursor) return;

    if (!drag.outline) {
      drag.outline = new GroundLine(this.viewer.scene);
      showShape(this.circle, false);
    }
    const around = this.circlesAroundCenter();
    drag.radius = clampCircleRadius(around.distanceTo(cursor));
    drag.outline.moveTo(circleOutline(around, drag.radius));
    this.showHandle(around.pointAt(around.bearingOf(cursor), drag.radius), `Diameter ${formatDistance(2 * drag.radius)}`);
  }

  /** The cursor over the rim of the edited circle, or null away from it. */
  handleHover(position: Cesium.Cartesian2): string | null {
    if (!this.circle) return null;
    if (this.drag) return 'grabbing';

    const rim = this.findRim(position);
    if (!rim) {
      this.removeHandle();
      return null;
    }
    this.showHandle(this.circlesAroundCenter().pointAt(rim.bearing, radiusOf(this.circle)));
    return resizeCursor(rim);
  }

  /** Saves the radius where the rim was dropped. A press that did not move saves nothing. */
  handleLeftUp(): void {
    const { circle, drag } = this;
    if (!drag) return;
    if (drag.radius !== null) setRadius(circle, drag.radius);
    this.endDrag();
    if (drag.radius !== null) this.onRadiusChanged(circle.id, drag.radius);
  }

  private endDrag(): void {
    if (!this.drag) return;
    if (this.drag.outline) {
      this.drag.outline.remove();
      showShape(this.circle, true);
      this.removeHandle();
    }
    this.drag = null;
    this.viewer.scene.screenSpaceCameraController.enableInputs = true;
  }

  private circlesAroundCenter(): GlobeCircle {
    return circlesAround(this.circle.position.getValue(Cesium.JulianDate.now()), this.viewer.scene.globe.ellipsoid);
  }

  /** The point of the rim that a press takes at this place, or null. */
  private findRim(cursor: Cesium.Cartesian2): RimPlace | null {
    const ground = pickGround(this.viewer, cursor);
    if (!ground) return null;
    const around = this.circlesAroundCenter();

    // The center marker covers the rim of a tiny circle.
    const center = toScreen(this.viewer, around.center, ground);
    if (center && Cesium.Cartesian2.distance(cursor, center) < MARKER_RADIUS_PX) return null;

    const rim = this.nearestOnRim(cursor, ground, around);
    if (!rim || Cesium.Cartesian2.magnitude(rim.way) >= EDGE_THRESHOLD_PX) return null;
    return this.isBesideOppositeRim(cursor, ground, rim, around) ? null : rim;
  }

  private nearestOnRim(cursor: Cesium.Cartesian2, ground: Cesium.Cartesian3, around: GlobeCircle): RimPlace | null {
    const radius = radiusOf(this.circle);
    const { maximumRadius } = this.viewer.scene.globe.ellipsoid;
    const bearing = around.bearingOf(ground);
    const turn = Math.abs(around.distanceTo(ground) - radius) / (maximumRadius * Math.sin(radius / maximumRadius));
    const reach = Cesium.Math.clamp(EDGE_REACH * turn, MIN_REACH, Math.PI);
    const bearings = Array.from({ length: RIM_PIECES + 1 }, (_, i) => bearing + reach * ((2 * i) / RIM_PIECES - 1));
    const places = bearings.map(angle => toScreen(this.viewer, around.pointAt(angle, radius), ground));

    let nearest: RimPlace | null = null;
    for (let i = 0; i < RIM_PIECES; i++) {
      const [start, end] = [places[i], places[i + 1]];
      if (!start || !end) continue;
      const way = wayToSegment(cursor, start, end);
      if (nearest && Cesium.Cartesian2.magnitude(way) >= Cesium.Cartesian2.magnitude(nearest.way)) continue;
      const along = Cesium.Cartesian2.distance(start, Cesium.Cartesian2.add(cursor, way, new Cesium.Cartesian2()));
      const length = Cesium.Cartesian2.distance(start, end);
      nearest = {
        bearing: Cesium.Math.lerp(bearings[i], bearings[i + 1], length === 0 ? 0 : along / length),
        way,
        direction: Math.atan2(end.y - start.y, end.x - start.x),
      };
    }
    return nearest;
  }

  /** Whether the cursor is in the middle of the circle, where a drag moves it: the opposite rim is not much further than this one. */
  private isBesideOppositeRim(cursor: Cesium.Cartesian2, ground: Cesium.Cartesian3, { way }: RimPlace, around: GlobeCircle): boolean {
    const radius = radiusOf(this.circle);
    if (around.distanceTo(ground) >= radius) return false;
    const across = pickGround(this.viewer, new Cesium.Cartesian2(cursor.x - OPPOSITE_EDGE_RATIO * way.x, cursor.y - OPPOSITE_EDGE_RATIO * way.y));
    return !across || around.distanceTo(across) >= radius;
  }

  /** Shows the handle at a point of the rim, with a text above it or without. */
  private showHandle(position: Cesium.Cartesian3, text = ''): void {
    this.handle ??= this.viewer.entities.add({
      point: markerPoint(this.color),
      label: {
        font: '14px sans-serif',
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 2,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -15),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      },
    });
    this.handle.position = new Cesium.ConstantPositionProperty(position);
    this.handle.label.text = new Cesium.ConstantProperty(text);
  }

  private removeHandle(): void {
    if (!this.handle) return;
    this.viewer.entities.remove(this.handle);
    this.handle = null;
  }
}
