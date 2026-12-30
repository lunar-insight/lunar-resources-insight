import * as Cesium from 'cesium';
import { DrawingServiceBase } from './DrawingServiceBase';
import { DrawingUtils } from './DrawingUtils';
import { GROUND_LINE_GRANULARITY, GroundLine } from './GroundLine';
import { LineMaterial } from './LineMaterial';
import { showUntilBuilt } from './showUntilBuilt';
import { Feature } from 'components/navigation/FeaturesSection/types';
import { generateFeatureName } from 'utils/context/FeaturesContext';

/**
 * Service responsible for creating polygon features through sequential point placement.
 * Handles multi-point polygon drawing with geodesic edges, closing line preview,
 * and completion via right-click or double-click.
 */
export class PolygonDrawingService extends DrawingServiceBase {
  private positions: Cesium.Cartesian3[] = [];
  // The edges between the points clicked, and the ones that close the polygon
  // through the cursor.
  private drawnEdges: GroundLine | null = null;
  private closingEdges: GroundLine | null = null;

  /**
   * Handles a click event to add a point to the polygon.
   * @param screenPosition - The screen coordinates where the user clicked
   */
  handleClick(screenPosition: Cesium.Cartesian2): void {
    this.addPoint(screenPosition);
  }

  /**
   * Handles mouse movement to update preview and closing lines.
   * @param screenPosition - The current mouse screen coordinates
   */
  handleMouseMove(screenPosition: Cesium.Cartesian2): void {
    if (!this.closingEdges) return;
    const cursor = this.pickGlobePosition(screenPosition);
    if (cursor) this.closeThrough([cursor]);
  }

  /**
   * Handles right-click to finish the polygon.
   * @returns Whether a polygon was saved
   */
  handleRightClick(): boolean {
    return this.finishPolygon();
  }

  /**
   * Handles double-click to finish the polygon.
   * @returns Whether a polygon was saved
   */
  handleDoubleClick(): boolean {
    return this.finishPolygon();
  }

  /**
   * Cancels polygon drawing and cleans up state.
   */
  cancel(): void {
    if (!this.viewer) return;
    this.drawnEdges?.remove();
    this.closingEdges?.remove();
    this.drawnEdges = null;
    this.closingEdges = null;
    this.positions = [];
  }

  /**
   * Cleans up resources used by polygon drawing.
   */
  destroy(): void {
    this.cancel();
  }

  /**
   * Adds a point to the polygon being drawn.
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

    this.drawnEdges ??= new GroundLine(this.viewer.scene);
    this.closingEdges ??= new GroundLine(this.viewer.scene, Cesium.Color.CYAN.withAlpha(0.5));
    this.drawnEdges.moveTo(this.positions);
    this.closeThrough([]);
  }

  /** Draws the edges from the last point back to the first, through the cursor when it has moved. */
  private closeThrough(cursor: Cesium.Cartesian3[]): void {
    const first = this.positions.length > 1 ? [this.positions[0]] : [];
    this.closingEdges.moveTo([this.positions[this.positions.length - 1], ...cursor, ...first]);
  }

  /**
   * Finishes the polygon drawing and creates the final polygon feature.
   * Cancels it when the points clicked enclose no area.
   */
  private finishPolygon(): boolean {
    const ellipsoid = this.viewer?.scene.globe.ellipsoid;
    if (!ellipsoid || this.positions.length < 3 || !DrawingUtils.hasArea(this.positions, ellipsoid)) {
      console.warn('Need at least 3 points that are not on one line to create a polygon');
      this.cancel();
      return false;
    }

    // Convert positions to cartographic for metadata
    const cartographicPositions = this.positions.map((pos) =>
      ellipsoid.cartesianToCartographic(pos)
    );

    // Generate feature name
    const name = generateFeatureName('polygon');

    // Create final entity with the confirmed positions
    const entity = this.viewer.entities.add({
      polygon: {
        hierarchy: new Cesium.PolygonHierarchy(this.positions),
        material: Cesium.Color.CYAN.withAlpha(0.5),
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        show: this.showFeatures,
      },
      // The outline: Cesium draws none on a polygon clamped to the ground.
      polyline: {
        positions: [...this.positions, this.positions[0]],
        width: 3,
        material: new LineMaterial(Cesium.Color.CYAN),
        arcType: Cesium.ArcType.GEODESIC,
        clampToGround: true,
        granularity: GROUND_LINE_GRANULARITY,
        zIndex: 1,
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

    if (this.showFeatures) showUntilBuilt(this.viewer, entity);

    // Create feature object
    const feature: Feature = {
      id: entity.id,
      type: 'polygon',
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

    this.drawnEdges.moveTo([...this.positions, this.positions[0]]);
    this.drawnEdges.removeOnceReplaced();
    this.drawnEdges = null;
    this.cancel();
    return true;
  }
}
