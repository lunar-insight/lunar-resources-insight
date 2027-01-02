import * as Cesium from 'cesium';
import { DrawingUtils } from './DrawingUtils';
import { GROUND_LINE_GRANULARITY, GroundLine } from './GroundLine';
import { LineMaterial } from './LineMaterial';
import { polygonLabelPosition } from './labelPosition';
import { PathDrawingService, type DrawingEnd } from './PathDrawingService';
import { showUntilBuilt } from './showUntilBuilt';
import { Feature } from 'components/navigation/FeaturesSection/types';
import { generateFeatureName } from 'utils/context/FeaturesContext';
import { edgeCrossesPath, ringCrosses } from 'utils/edgeCrossing';

const PREVIEW_COLOR = Cesium.Color.CYAN.withAlpha(0.5);

/**
 * Service responsible for creating polygon features through sequential point placement.
 * Handles multi-point polygon drawing with geodesic edges, closing line preview,
 * and completion via right-click or double-click.
 */
export class PolygonDrawingService extends PathDrawingService {
  // The edges between the points clicked, the one that follows the cursor, and the one
  // back to the first point.
  private drawnEdges: GroundLine | null = null;
  private cursorEdge: GroundLine | null = null;
  private closingEdge: GroundLine | null = null;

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
    if (!this.cursorEdge) return;
    const cursor = this.pickGlobePosition(screenPosition);
    if (!cursor) return;
    this.cursorEdge.moveTo([this.positions[this.positions.length - 1], cursor],
      this.canAdd(cursor) ? PREVIEW_COLOR : Cesium.Color.RED);
    this.closeFrom(cursor);
  }

  /**
   * Handles right-click to finish the polygon.
   */
  handleRightClick(): DrawingEnd {
    return this.finishPolygon();
  }

  /**
   * Handles double-click to finish the polygon. It adds the last corner, or closes the
   * polygon when it is on the first or the last one. Refuses when its corner is refused.
   */
  handleDoubleClick(): DrawingEnd {
    if (this.removeRepeatedPoint()) this.showPoints();
    if (this.isDoubleClickRefused()) return 'refused';
    const end = this.finishPolygon();
    // A corner added a few pixels beside the last one can be what makes the closing edge cross.
    if (end !== 'refused' || !this.removePointBesidePrevious()) return end;
    this.showPoints();
    return this.finishPolygon();
  }

  /**
   * Cancels polygon drawing and cleans up state.
   */
  cancel(): void {
    if (!this.viewer) return;
    this.drawnEdges?.remove();
    this.cursorEdge?.remove();
    this.closingEdge?.remove();
    this.drawnEdges = null;
    this.cursorEdge = null;
    this.closingEdge = null;
    this.clearPoints();
  }

  /**
   * Cleans up resources used by polygon drawing.
   */
  destroy(): void {
    this.cancel();
  }

  /** The edge to a new point cannot cross the ones drawn. */
  protected canAdd(position: Cesium.Cartesian3): boolean {
    return !edgeCrossesPath(this.positions, position);
  }

  /**
   * Adds a point to the polygon being drawn.
   * @param screenPosition - The screen coordinates for the new point
   */
  private addPoint(screenPosition: Cesium.Cartesian2): void {
    if (!this.viewer || !this.addClickedPoint(screenPosition)) return;

    this.drawnEdges ??= new GroundLine(this.viewer.scene);
    this.cursorEdge ??= new GroundLine(this.viewer.scene, PREVIEW_COLOR);
    this.closingEdge ??= new GroundLine(this.viewer.scene, PREVIEW_COLOR);
    this.showPoints();
  }

  /** Draws the polygon through the points clicked, until the cursor moves. */
  private showPoints(): void {
    this.drawnEdges.moveTo(this.positions);
    this.cursorEdge.moveTo([]);
    this.closeFrom(this.positions[this.positions.length - 1]);
  }

  /** Draws the edge from a position back to the first point, once there are two points. */
  private closeFrom(position: Cesium.Cartesian3): void {
    this.closingEdge.moveTo(this.positions.length > 1 ? [position, this.positions[0]] : []);
  }

  /**
   * Finishes the polygon drawing and creates the final polygon feature.
   * Refuses when its edges cross, and cancels it when the points clicked enclose no area.
   */
  private finishPolygon(): DrawingEnd {
    // Before the area: the two halves of a figure eight cancel out.
    if (ringCrosses(this.positions)) return 'refused';

    const ellipsoid = this.viewer?.scene.globe.ellipsoid;
    if (!ellipsoid || this.positions.length < 3 || !DrawingUtils.hasArea(this.positions, ellipsoid)) {
      console.warn('Need at least 3 points that are not on one line to create a polygon');
      this.cancel();
      return 'cancelled';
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
      position: polygonLabelPosition(this.positions),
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
    return 'saved';
  }
}
