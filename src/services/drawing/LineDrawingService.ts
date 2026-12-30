import * as Cesium from 'cesium';
import { DrawingServiceBase } from './DrawingServiceBase';
import { GROUND_LINE_GRANULARITY, GroundLine } from './GroundLine';
import { LineMaterial } from './LineMaterial';
import { Feature } from 'components/navigation/FeaturesSection/types';
import { generateFeatureName } from 'utils/context/FeaturesContext';

/**
 * Service responsible for creating line features through sequential point placement.
 * Handles multi-point line drawing with geodesic arcs, mouse movement preview,
 * and completion via right-click or double-click.
 */
export class LineDrawingService extends DrawingServiceBase {
  private positions: Cesium.Cartesian3[] = [];
  // The segments between the points clicked, and the one that follows the cursor.
  private drawnLine: GroundLine | null = null;
  private cursorLine: GroundLine | null = null;

  /**
   * Handles a click event to add a point to the line.
   * @param screenPosition - The screen coordinates where the user clicked
   */
  handleClick(screenPosition: Cesium.Cartesian2): void {
    this.addPoint(screenPosition);
  }

  /**
   * Handles mouse movement to update the preview line.
   * @param screenPosition - The current mouse screen coordinates
   */
  handleMouseMove(screenPosition: Cesium.Cartesian2): void {
    if (!this.cursorLine) return;
    const cursor = this.pickGlobePosition(screenPosition);
    if (cursor) this.cursorLine.moveTo([this.positions[this.positions.length - 1], cursor]);
  }

  /**
   * Handles right-click to finish the line.
   * @returns Whether a line was saved
   */
  handleRightClick(): boolean {
    return this.finishLine();
  }

  /**
   * Handles double-click to finish the line.
   * @returns Whether a line was saved
   */
  handleDoubleClick(): boolean {
    return this.finishLine();
  }

  /**
   * Cancels line drawing and cleans up state.
   */
  cancel(): void {
    if (!this.viewer) return;
    this.drawnLine?.remove();
    this.cursorLine?.remove();
    this.drawnLine = null;
    this.cursorLine = null;
    this.positions = [];
  }

  /**
   * Cleans up resources used by line drawing.
   */
  destroy(): void {
    this.cancel();
  }

  /**
   * Adds a point to the line being drawn.
   * @param screenPosition - The screen coordinates for the new point
   */
  private addPoint(screenPosition: Cesium.Cartesian2): void {
    if (!this.viewer) return;

    const cartesian = this.pickGlobePosition(screenPosition);

    if (!cartesian) {
      console.warn('Could not pick position on globe');
      return;
    }

    // Check for duplicate position
    const lastPosition = this.positions[this.positions.length - 1];
    if (lastPosition && Cesium.Cartesian3.equals(lastPosition, cartesian)) {
      return;
    }

    this.positions.push(Cesium.Cartesian3.clone(cartesian));

    this.drawnLine ??= new GroundLine(this.viewer.scene);
    this.cursorLine ??= new GroundLine(this.viewer.scene, Cesium.Color.CYAN.withAlpha(0.5));
    this.drawnLine.moveTo(this.positions);
    this.cursorLine.moveTo([]);
  }

  /**
   * Finishes the line drawing and creates the final line feature.
   */
  private finishLine(): boolean {
    if (!this.viewer || this.positions.length < 2) {
      console.warn('Need at least 2 points to create a line');
      this.cancel();
      return false;
    }

    const ellipsoid = this.viewer.scene.globe.ellipsoid;

    // Convert positions to cartographic for metadata
    const cartographicPositions = this.positions.map((pos) =>
      ellipsoid.cartesianToCartographic(pos)
    );

    // Generate feature name
    const name = generateFeatureName('line');

    // Create final entity with the confirmed positions
    const entity = this.viewer.entities.add({
      polyline: {
        positions: this.positions,
        width: 3,
        material: new LineMaterial(Cesium.Color.CYAN),
        arcType: Cesium.ArcType.GEODESIC,
        clampToGround: true,
        granularity: GROUND_LINE_GRANULARITY,
        show: this.showFeatures,
      },
      label: {
        text: name,
        font: '14px sans-serif',
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 2,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -15),
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        show: this.showFeatures && this.showLabels,
      },
      position: this.positions[0], // Position label at first point
    });

    // Create feature object
    const feature: Feature = {
      id: entity.id,
      type: 'line',
      name,
      entity,
      color: '#00FFFFFF',
      metadata: {
        positions: cartographicPositions,
        createdAt: new Date(),
      },
      inspectorOpen: false,
      visible: true,
    };

    // Notify callback
    if (this.onFeatureCreated) {
      this.onFeatureCreated(feature);
    }

    this.drawnLine.removeOnceReplaced();
    this.drawnLine = null;
    this.cancel();
    return true;
  }
}
