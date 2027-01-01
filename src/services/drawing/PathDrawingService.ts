import * as Cesium from 'cesium';
import { DrawingServiceBase } from './DrawingServiceBase';
import { CLICK_TOLERANCE_PX } from './DrawingUtils';

/**
 * Distance in pixels between the points of a double click. The mouse can slip by the
 * tolerance during each click, and by a few pixels between them.
 */
const DOUBLE_CLICK_REACH_PX = 3 * CLICK_TOLERANCE_PX;

/** Base of the services that draw a shape from points clicked one after another: lines and polygons. */
export abstract class PathDrawingService extends DrawingServiceBase {
  protected positions: Cesium.Cartesian3[] = [];
  // Whether the click being handled added a point beside the one before it.
  private isLastPointRepeated = false;
  // Whether the current press of the button, and the one before it, gave a click on the globe.
  private hasPressClicked = false;
  private hasPreviousPressClicked = false;

  /**
   * Starts a press of the button. Cesium reports no click for a press that slips or
   * turns the globe, while the browser still counts it in a double click.
   */
  handlePress(): void {
    this.hasPreviousPressClicked = this.hasPressClicked;
    this.hasPressClicked = false;
  }

  /** Adds the point under a click. Returns whether the click added one. */
  protected addClickedPoint(screenPosition: Cesium.Cartesian2): boolean {
    this.isLastPointRepeated = false;
    const position = this.pickGlobePosition(screenPosition);
    if (!position) {
      console.warn('Could not pick position on globe');
      return false;
    }
    this.hasPressClicked = true;

    const last = this.positions[this.positions.length - 1];
    if (Cesium.Cartesian3.equals(last, position)) return false;

    const lastPlace = last && this.viewer.scene.cartesianToCanvasCoordinates(last);
    this.isLastPointRepeated = this.hasPreviousPressClicked && !!lastPlace
      && Cesium.Cartesian2.distance(lastPlace, screenPosition) < DOUBLE_CLICK_REACH_PX;
    // With a mouse, the browser sends a double click in the same task as its second click, before any timer.
    setTimeout(() => { this.isLastPointRepeated = false; });
    this.positions.push(Cesium.Cartesian3.clone(position));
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

  protected clearPoints(): void {
    this.positions = [];
    this.isLastPointRepeated = false;
    this.hasPressClicked = false;
  }
}
