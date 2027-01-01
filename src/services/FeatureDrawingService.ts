import * as Cesium from 'cesium';
import { pointValueService } from './PointValueService';
import { Feature } from 'components/navigation/FeaturesSection/types';
import { VertexEditingService } from './VertexEditingService';
import { PointDrawingService } from './drawing/PointDrawingService';
import { LineDrawingService } from './drawing/LineDrawingService';
import { PolygonDrawingService } from './drawing/PolygonDrawingService';
import { CircleDrawingService } from './drawing/CircleDrawingService';
import { ShapeMoveService } from './ShapeMoveService';
import { hexaToCesiumColor } from 'utils/colorUtils';

// Cesium reports an input with one of these keys held as an action of its own.
const { SHIFT, CTRL, ALT } = Cesium.KeyboardEventModifier;
const ANY_MODIFIER = [undefined, SHIFT, CTRL, ALT];

export class FeatureDrawingService {
  private viewer: Cesium.CesiumWidget | null = null;
  private handler: Cesium.ScreenSpaceEventHandler | null = null;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;
  private currentTool: string | null = null;
  private onPointCreatedCallback: ((feature: Feature) => void) | null = null;
  private onDrawingCancelledCallback: (() => void) | null = null;
  private onLineUpdatedCallback: ((id: string, positions: Cesium.Cartographic[]) => void) | null = null;
  private onPolygonUpdatedCallback: ((id: string, positions: Cesium.Cartographic[]) => void) | null = null;
  private onCircleUpdatedCallback: ((id: string, center: Cesium.Cartographic) => void) | null = null;
  private showFeatures: boolean = true;
  private showLabels: boolean = true;

  // Throttles the pick of the hover cursor, which costs a hidden render pass.
  private lastHoverPickTime = 0;
  private isOverDrawnShape = false;
  private static readonly HOVER_PICK_THROTTLE_MS = 100;

  // Drawing services
  private pointDrawingService: PointDrawingService;
  private lineDrawingService: LineDrawingService;
  private polygonDrawingService: PolygonDrawingService;
  private circleDrawingService: CircleDrawingService;

  // Editing of the feature in edit mode. Without one, presses go to the camera.
  private editedFeature: Feature | null = null;
  private vertexEditingService: VertexEditingService;
  private shapeMoveService: ShapeMoveService;

  constructor() {
    this.pointDrawingService = new PointDrawingService();
    this.lineDrawingService = new LineDrawingService();
    this.polygonDrawingService = new PolygonDrawingService();
    this.circleDrawingService = new CircleDrawingService();
    this.vertexEditingService = new VertexEditingService((shape, positions) =>
      (shape.polygon ? this.onPolygonUpdatedCallback : this.onLineUpdatedCallback)?.(shape.id, positions));
    this.shapeMoveService = new ShapeMoveService(
      (id, positions) => this.onPolygonUpdatedCallback?.(id, positions),
      (id, center) => this.onCircleUpdatedCallback?.(id, center),
      points => this.vertexEditingService.moveMarkers(points),
    );
  }

  setViewer(viewer: Cesium.CesiumWidget | null) {
    const viewerChanged = this.viewer !== viewer;
    this.viewer = viewer;

    // Set viewer for drawing services
    this.pointDrawingService.setViewer(viewer);
    this.lineDrawingService.setViewer(viewer);
    this.polygonDrawingService.setViewer(viewer);
    this.circleDrawingService.setViewer(viewer);

    if (viewerChanged) {
      this.vertexEditingService.setViewer(viewer);
      this.shapeMoveService.setViewer(viewer);
      this.editedFeature = null;
      this.setupInteractionHandler();
    }
  }

  setCallbacks(
    onPointCreated: (feature: Feature) => void,
    onDrawingCancelled: () => void,
    onLineUpdated?: (id: string, positions: Cesium.Cartographic[]) => void,
    onPolygonUpdated?: (id: string, positions: Cesium.Cartographic[]) => void,
    onCircleUpdated?: (id: string, center: Cesium.Cartographic) => void
  ) {
    this.onPointCreatedCallback = onPointCreated;
    this.onDrawingCancelledCallback = onDrawingCancelled;

    // Set callbacks for drawing services
    this.pointDrawingService.setCallback(onPointCreated);
    this.lineDrawingService.setCallback(onPointCreated);
    this.polygonDrawingService.setCallback(onPointCreated);
    this.circleDrawingService.setCallback(onPointCreated);
    this.circleDrawingService.setDrawingFinishedCallback(() => this.stopDrawing());

    if (onLineUpdated) {
      this.onLineUpdatedCallback = onLineUpdated;
    }
    if (onPolygonUpdated) {
      this.onPolygonUpdatedCallback = onPolygonUpdated;
    }
    if (onCircleUpdated) {
      this.onCircleUpdatedCallback = onCircleUpdated;
    }
  }

  setVisibility(showFeatures: boolean, showLabels: boolean) {
    this.showFeatures = showFeatures;
    this.showLabels = showLabels;

    // Set visibility for drawing services
    this.pointDrawingService.setVisibility(showFeatures, showLabels);
    this.lineDrawingService.setVisibility(showFeatures, showLabels);
    this.polygonDrawingService.setVisibility(showFeatures, showLabels);
    this.circleDrawingService.setVisibility(showFeatures, showLabels);
  }

  /**
   * The feature in edit mode, or null for none. Only this feature reacts to a
   * press: a line and a polygon have their vertices edited, and a drag elsewhere on
   * a polygon or on a circle moves it. Editing cancels a drawing in progress.
   */
  editFeature(feature: Feature | null) {
    if (!this.viewer) return;
    if (feature && this.currentTool) this.cancelDrawing();

    const hasVertices = feature?.type === 'line' || feature?.type === 'polygon';
    this.vertexEditingService.editShape(hasVertices ? feature.entity : null, feature ? hexaToCesiumColor(feature.color) : undefined);
    this.shapeMoveService.editShape(feature && feature.type !== 'line' ? feature.entity : null);
    this.editedFeature = feature;
    this.isOverDrawnShape = false;
  }

  /** Starts a drawing tool. The drawing in progress, if any, is removed. */
  startDrawing(tool: string) {
    if (!this.viewer) {
      console.error('Viewer not available');
      return;
    }

    if (this.currentTool) this.discardDrawing();

    this.currentTool = tool;

    // Start circle drawing modes
    if (tool === 'circle') {
      this.circleDrawingService.startMode('center-radius');
    } else if (tool === 'two-point-circle') {
      this.circleDrawingService.startMode('two-point');
    } else if (tool === 'three-point-circle') {
      this.circleDrawingService.startMode('three-point');
    }

    // Disable mouse tracking from PointValueService
    pointValueService.disableMouseTracking();

    // Setup click handler
    this.setupClickHandler();

    // Setup ESC key handler
    this.keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        this.cancelDrawing();
      }
    };
    window.addEventListener('keydown', this.keyHandler);
  }

  private setupClickHandler() {
    if (!this.viewer) return;

    if (this.handler) {
      this.handler.destroy();
    }

    this.handler = new Cesium.ScreenSpaceEventHandler(this.viewer.canvas);

    for (const modifier of ANY_MODIFIER) {
      this.handler.setInputAction(() => {
        this.lineDrawingService.handlePress();
        this.polygonDrawingService.handlePress();
      }, Cesium.ScreenSpaceEventType.LEFT_DOWN, modifier);
    }

    this.handler.setInputAction(
      (click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
        this.handleClick(click.position);
        this.renderPreview();
      },
      Cesium.ScreenSpaceEventType.LEFT_CLICK
    );

    // Setup mouse move handler for line, polygon, and circle drawing
    if (this.currentTool === 'line' || this.currentTool === 'polygon' ||
        this.currentTool === 'circle' || this.currentTool === 'two-point-circle' ||
        this.currentTool === 'three-point-circle') {
      this.handler.setInputAction(
        (movement: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
          if (this.currentTool === 'line') {
            this.lineDrawingService.handleMouseMove(movement.endPosition);
          } else if (this.currentTool === 'polygon') {
            this.polygonDrawingService.handleMouseMove(movement.endPosition);
          } else if (this.currentTool === 'circle' || this.currentTool === 'two-point-circle' ||
                     this.currentTool === 'three-point-circle') {
            this.circleDrawingService.handleMouseMove(movement.endPosition);
          }
          this.renderPreview();
        },
        Cesium.ScreenSpaceEventType.MOUSE_MOVE
      );

      // A right click finishes a line or a polygon, and cancels a circle, which its last click finishes
      this.handler.setInputAction(
        () => {
          if (this.currentTool === 'line') {
            this.endDrawing(this.lineDrawingService.handleRightClick());
          } else if (this.currentTool === 'polygon') {
            this.endDrawing(this.polygonDrawingService.handleRightClick());
          } else {
            this.cancelDrawing();
          }
        },
        Cesium.ScreenSpaceEventType.RIGHT_CLICK
      );

      // Setup double-click to finish
      this.handler.setInputAction(
        () => {
          if (this.currentTool === 'line') {
            this.endDrawing(this.lineDrawingService.handleDoubleClick());
          } else if (this.currentTool === 'polygon') {
            this.endDrawing(this.polygonDrawingService.handleDoubleClick());
          }
        },
        Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK
      );
    }
  }

  // The previews change in place, and Cesium requests no render for that.
  private renderPreview() {
    this.viewer?.scene.requestRender();
  }

  private handleClick(screenPosition: Cesium.Cartesian2) {
    if (!this.viewer || !this.currentTool) return;

    if (this.currentTool === 'point') {
      // A click off the globe saves no point, and the tool stays on.
      if (this.pointDrawingService.handleClick(screenPosition)) this.stopDrawing();
    } else if (this.currentTool === 'line') {
      this.lineDrawingService.handleClick(screenPosition);
    } else if (this.currentTool === 'polygon') {
      this.polygonDrawingService.handleClick(screenPosition);
    } else if (this.currentTool === 'circle' || this.currentTool === 'two-point-circle' ||
               this.currentTool === 'three-point-circle') {
      this.circleDrawingService.handleClick(screenPosition);
    }
  }

  // Interaction Handling
  private setupInteractionHandler() {
    if (!this.viewer) return;
    if (this.currentTool) return; // Don't setup if drawing

    if (this.handler) {
      this.handler.destroy();
    }

    this.handler = new Cesium.ScreenSpaceEventHandler(this.viewer.canvas);

    this.handler.setInputAction((click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      if (!this.vertexEditingService.handleLeftDown(click.position)) this.shapeMoveService.handleLeftDown(click.position);
    }, Cesium.ScreenSpaceEventType.LEFT_DOWN);

    this.handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
      this.vertexEditingService.handleMouseMove(movement.endPosition);
      this.shapeMoveService.handleMouseMove(movement.endPosition);
      this.handleHover(movement.endPosition);
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    for (const modifier of ANY_MODIFIER) {
      this.handler.setInputAction(() => {
        this.vertexEditingService.handleLeftUp();
        this.shapeMoveService.handleLeftUp();
      }, Cesium.ScreenSpaceEventType.LEFT_UP, modifier);
    }

    // Right-click handler
    this.handler.setInputAction((click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      this.vertexEditingService.handleRightClick(click.position);
    }, Cesium.ScreenSpaceEventType.RIGHT_CLICK);
  }

  /** Sets the cursor over the feature in edit mode. Out of this mode, the globe keeps its own. */
  private handleHover(position: Cesium.Cartesian2) {
    if (!this.editedFeature) return;
    this.viewer.canvas.style.cursor = this.cursorOver(position);
  }

  private cursorOver(position: Cesium.Cartesian2): string {
    if (this.shapeMoveService.isDragging) return 'grabbing';
    const vertexCursor = this.vertexEditingService.handleHover(position);
    if (vertexCursor) return vertexCursor;
    if (this.shapeMoveService.isOver(position)) return 'grab';

    const now = Date.now();
    if (now - this.lastHoverPickTime >= FeatureDrawingService.HOVER_PICK_THROTTLE_MS) {
      this.lastHoverPickTime = now;
      this.isOverDrawnShape = this.shapeMoveService.isDrawnAt(position);
    }
    return this.isOverDrawnShape ? 'grab' : 'default';
  }

  /** Ends a line or a polygon. One that could not be saved is cancelled, which releases its tool button. */
  private endDrawing(isSaved: boolean) {
    if (isSaved) this.stopDrawing();
    else this.cancelDrawing();
  }

  stopDrawing() {
    // Remove click handler
    if (this.handler) {
      this.handler.destroy();
      this.handler = null;
    }

    // Remove ESC key handler
    if (this.keyHandler) {
      window.removeEventListener('keydown', this.keyHandler);
      this.keyHandler = null;
    }

    // Re-enable mouse tracking
    pointValueService.enableMouseTracking();

    this.currentTool = null;
    this.renderPreview();

    this.setupInteractionHandler();
  }

  private discardDrawing() {
    this.lineDrawingService.cancel();
    this.polygonDrawingService.cancel();
    this.circleDrawingService.cancel();

    this.stopDrawing();
  }

  cancelDrawing() {
    this.discardDrawing();

    // Notify cancellation
    if (this.onDrawingCancelledCallback) {
      this.onDrawingCancelledCallback();
    }
  }

  destroy() {
    this.cancelDrawing();
    this.editFeature(null);

    // Clean up drawing services
    this.pointDrawingService.destroy();
    this.lineDrawingService.destroy();
    this.polygonDrawingService.destroy();
    this.circleDrawingService.destroy();

    if (this.handler) {
      this.handler.destroy();
      this.handler = null;
    }

    this.onPointCreatedCallback = null;
    this.onDrawingCancelledCallback = null;
  }
}
