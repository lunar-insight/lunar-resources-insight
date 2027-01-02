import * as Cesium from 'cesium';
import { DrawingServiceBase } from './DrawingServiceBase';
import { CLICK_TOLERANCE_PX } from './DrawingUtils';
import { toScreen } from './screenPlaces';
import { MARKER_RADIUS_PX } from './shapeMarkers';

/**
 * Distance in pixels between the points of a double click. The mouse can slip by the
 * tolerance during each click, and by a few pixels between them.
 */
const DOUBLE_CLICK_REACH_PX = 3 * CLICK_TOLERANCE_PX;

/** How a request to finish a drawing ends. A refused one saves nothing, and the drawing goes on. */
export type DrawingEnd = 'saved' | 'cancelled' | 'refused';

/** A press of the button. */
interface Press {
  /** Where it clicked on the globe, null without a click there. */
  place: Cesium.Cartesian3 | null;
  /** What the click did: added a point, nothing at the same place as the last point, or was refused. */
  result: 'added' | 'repeated' | 'refused' | null;
}

const NO_CLICK: Press = { place: null, result: null };

/** Base of the services that draw a shape from points clicked one after another: lines and polygons. */
export abstract class PathDrawingService extends DrawingServiceBase {
  protected positions: Cesium.Cartesian3[] = [];
  // Whether the click being handled added a point beside the click before it.
  private isLastPointRepeated = false;
  // The current press of the button, and the one before it.
  private press = NO_CLICK;
  private previousPress = NO_CLICK;

  /**
   * Starts a press of the button. Cesium reports no click for a press that slips or
   * turns the globe, while the browser still counts it in a double click.
   */
  handlePress(): void {
    this.previousPress = this.press;
    this.press = NO_CLICK;
  }

  /** Whether a click at this position can add a point to the shape. */
  protected canAdd(_position: Cesium.Cartesian3): boolean {
    return true;
  }

  /** Adds the point under a click. Returns whether the click added one. */
  protected addClickedPoint(screenPosition: Cesium.Cartesian2): boolean {
    this.isLastPointRepeated = false;
    const position = this.pickGlobePosition(screenPosition);
    if (!position) {
      console.warn('Could not pick position on globe');
      return false;
    }

    const place = Cesium.Cartesian3.clone(position);
    const last = this.positions[this.positions.length - 1];
    const isRepeated = Cesium.Cartesian3.equals(last, place);
    this.press = { place, result: isRepeated ? 'repeated' : this.canAdd(place) ? 'added' : 'refused' };
    if (this.press.result !== 'added') return false;

    const previous = this.previousPress.place;
    const lastPlace = previous && this.viewer.scene.cartesianToCanvasCoordinates(previous);
    this.isLastPointRepeated = !!lastPlace
      && Cesium.Cartesian2.distance(lastPlace, screenPosition) < DOUBLE_CLICK_REACH_PX;
    // With a mouse, the browser sends a double click in the same task as its second click, before any timer.
    setTimeout(() => { this.isLastPointRepeated = false; });
    this.positions.push(place);
    return true;
  }

  /**
   * Takes back the point of the second click of a double click, where the mouse moved
   * slightly after the first. Two points placed close together with separate clicks
   * both stay. Returns whether a point was removed.
   */
  protected removeRepeatedPoint(): boolean {
    if (!this.isLastPointRepeated) return false;
    this.positions.pop();
    this.isLastPointRepeated = false;
    return true;
  }

  /** The press of a double click that places its point: the first, or the second when the first slipped. */
  private get doubleClick(): Press {
    return this.previousPress.place ? this.previousPress : this.press;
  }

  /** Whether a double click is on a point, as close as the radius of its marker. */
  private isDoubleClickOn(point: Cesium.Cartesian3): boolean {
    const { place } = this.doubleClick;
    const [click, pointPlace] = [place, point].map(position => toScreen(this.viewer, position, place));
    return !!click && !!pointPlace && Cesium.Cartesian2.distance(click, pointPlace) < MARKER_RADIUS_PX;
  }

  /** Whether a double click was refused away from the first and the last point, where it adds none. */
  protected isDoubleClickRefused(): boolean {
    return this.doubleClick.result === 'refused'
      && !this.isDoubleClickOn(this.positions[0]) && !this.isDoubleClickOn(this.positions[this.positions.length - 1]);
  }

  /** Takes back the point a double click added beside the one before it. Returns whether a point was removed. */
  protected removePointBesidePrevious(): boolean {
    const { place, result } = this.doubleClick;
    const [previous, last] = this.positions.slice(-2);
    if (result !== 'added' || place !== last || !this.isDoubleClickOn(previous)) return false;
    this.positions.pop();
    return true;
  }

  /**
   * Removes the last point of the drawing. Without any left, the next click starts again.
   * Returns how many are left, or null when there was none to remove.
   */
  removeLastPoint(): number | null {
    if (this.positions.length === 0) return null;
    this.positions.pop();
    // The next click is not the second of a double click on the removed point.
    this.press = NO_CLICK;
    if (this.positions.length > 0) this.showPoints();
    else this.cancel();
    return this.positions.length;
  }

  /** Draws the shape through the points clicked, until the cursor moves. */
  protected abstract showPoints(): void;

  /** Removes the drawing in progress. */
  abstract cancel(): void;

  protected clearPoints(): void {
    this.positions = [];
    this.isLastPointRepeated = false;
    this.press = NO_CLICK;
  }
}
