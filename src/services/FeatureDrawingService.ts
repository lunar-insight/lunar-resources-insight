import * as Cesium from 'cesium';
import { pointValueService } from './PointValueService';
import { Feature } from 'components/navigation/FeaturesSection/types';
import { VertexEditingService } from './VertexEditingService';
import { PointDrawingService } from './drawing/PointDrawingService';
import type { DrawingEnd } from './drawing/PathDrawingService';
import { LineDrawingService } from './drawing/LineDrawingService';
import { PolygonDrawingService } from './drawing/PolygonDrawingService';
import { CircleDrawingService } from './drawing/CircleDrawingService';
import { CircleRadiusService } from './CircleRadiusService';
import { ShapeMoveService } from './ShapeMoveService';
import { hexaToCesiumColor } from 'utils/colorUtils';

// Cesium reports an input with one of these keys held as an action of its own.
const { SHIFT, CTRL, ALT } = Cesium.KeyboardEventModifier;
const ANY_MODIFIER = [undefined, SHIFT, CTRL, ALT];

// Backspace in one of these deletes text.
const TEXT_FIELD = 'input, textarea';

export class FeatureDrawingService {
  private viewer: Cesium.CesiumWidget | null = null;
  private handler: Cesium.ScreenSpaceEventHandler | null = null;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;
  private currentTool: string | null = null;
  // Where the cursor was last seen on the globe during the drawing, in screen coordinates.
  private cursorPosition: Cesium.Cartesian2 | null = null;
  private onPointCreatedCallback: ((feature: Feature) => void) | null = null;
  private onDrawingCancelledCallback: (() => void) | null = null;
  private onLineUpdatedCallback: ((id: string, positions: Cesium.Cartographic[]) => void) | null = null;
  private onPolygonUpdatedCallback: ((id: string, positions: Cesium.Cartographic[]) => void) | null = null;
  private onCircleUpdatedCallback: ((id: string, center: Cesium.Cartographic) => void) | null = null;
  private onCircleResizedCallback: ((id: string, radius: number) => void) | null = null;
  private onEdgesCrossCallback: ((isDrawing: boolean) => void) | null = null;
  private onPointRemovedCallback: ((pointsLeft: number) => void) | null = null;
  private showFeatures: boolean = true;
  private showLabels: boolean = true;

  // Drawing services
  private pointDrawingService: PointDrawingService;
  private lineDrawingService: LineDrawingService;
  private polygonDrawingService: PolygonDrawingService;
  private circleDrawingService: CircleDrawingService;

  // Editing of the feature in edit mode. Without one, presses go to the camera.
  private editedFeature: Feature | null = null;
  private vertexEditingService: VertexEditingService;
  private circleRadiusService: CircleRadiusService;
  private shapeMoveService: ShapeMoveService;

  constructor() {
    this.pointDrawingService = new PointDrawingService();
    this.lineDrawingService = new LineDrawingService();
    this.polygonDrawingService = new PolygonDrawingService();
    this.circleDrawingService = new CircleDrawingService();
    this.vertexEditingService = new VertexEditingService(
      (shape, positions) => (shape.polygon ? this.onPolygonUpdatedCallback : this.onLineUpdatedCallback)?.(shape.id, positions),
      () => this.onEdgesCrossCallback?.(false),
    );
    this.circleRadiusService = new CircleRadiusService((id, radius) => this.onCircleResizedCallback?.(id, radius));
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
      this.circleRadiusService.setViewer(viewer);
      this.shapeMoveService.setViewer(viewer);
      this.editedFeature = null;
      this.setupInteractionHandler();
    }
  }

  /**
   * `onEdgesCross` is called when a drawing or an edit is not saved because the edges of the polygon cross.
   * `onPointRemoved` is called when Backspace removes the last point of a drawing.
   */
  setCallbacks(
    onPointCreated: (feature: Feature) => void,
    onDrawingCancelled: () => void,
    onLineUpdated?: (id: string, positions: Cesium.Cartographic[]) => void,
    onPolygonUpdated?: (id: string, positions: Cesium.Cartographic[]) => void,
    onCircleUpdated?: (id: string, center: Cesium.Cartographic) => void,
    onCircleResized?: (id: string, radius: number) => void,
    onEdgesCross?: (isDrawing: boolean) => void,
    onPointRemoved?: (pointsLeft: number) => void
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
    if (onCircleResized) {
      this.onCircleResizedCallback = onCircleResized;
    }
    if (onEdgesCross) {
      this.onEdgesCrossCallback = onEdgesCross;
    }
    if (onPointRemoved) {
      this.onPointRemovedCallback = onPointRemoved;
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
   * press: a line and a polygon have their vertices edited, a circle its radius, and a
   * drag elsewhere on a polygon or a circle moves it. Editing cancels a drawing in progress.
   */
  editFeature(feature: Feature | null) {
    if (!this.viewer) return;
    if (feature && this.currentTool) this.cancelDrawing();

    const hasVertices = feature?.type === 'line' || feature?.type === 'polygon';
    const color = feature ? hexaToCesiumColor(feature.color) : undefined;
    this.vertexEditingService.editShape(hasVertices ? feature.entity : null, color);
    this.circleRadiusService.editCircle(feature?.entity.ellipse ? feature.entity : null, color);
    this.shapeMoveService.editShape(feature && feature.type !== 'line' ? feature.entity : null, color);
    this.editedFeature = feature;
  }

  /** Starts a drawing tool. The drawing in progress, if any, is removed. */
  startDrawing(tool: string) {
    if (!this.viewer) {
      console.error('Viewer not available');
      return;
    }

    if (this.currentTool) this.discardDrawing();

    this.currentTool = tool;
    this.cursorPosition = null;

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

    // Setup ESC and Backspace key handler
    this.keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        this.cancelDrawing();
      } else if (e.key === 'Backspace' && !e.repeat && !(e.target instanceof Element && e.target.closest(TEXT_FIELD))) {
        this.removeLastPoint();
      }
    };
    window.addEventListener('keydown', this.keyHandler);
  }

  /** Removes the last point of the line or the polygon being drawn. The tool stays on. */
  private removeLastPoint() {
    if (this.currentTool !== 'line' && this.currentTool !== 'polygon') return;
    const service = this.currentTool === 'line' ? this.lineDrawingService : this.polygonDrawingService;
    const pointsLeft = service.removeLastPoint();
    if (pointsLeft === null) return;
    if (this.cursorPosition) service.handleMouseMove(this.cursorPosition);
    this.onPointRemovedCallback?.(pointsLeft);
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
          // Cesium reuses the event for the next move.
          this.cursorPosition = Cesium.Cartesian2.clone(movement.endPosition);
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
      if (this.vertexEditingService.handleLeftDown(click.position)) return;
      if (this.circleRadiusService.handleLeftDown(click.position)) return;
      this.shapeMoveService.handleLeftDown(click.position);
    }, Cesium.ScreenSpaceEventType.LEFT_DOWN);

    this.handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
      this.vertexEditingService.handleMouseMove(movement.endPosition);
      this.circleRadiusService.handleMouseMove(movement.endPosition);
      this.shapeMoveService.handleMouseMove(movement.endPosition);
      this.handleHover(movement.endPosition);
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    for (const modifier of ANY_MODIFIER) {
      this.handler.setInputAction(() => {
        this.vertexEditingService.handleLeftUp();
        this.circleRadiusService.handleLeftUp();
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
    const editCursor = this.vertexEditingService.handleHover(position) ?? this.circleRadiusService.handleHover(position);
    if (editCursor) return editCursor;
    // Checked at every move: the cursor has to be right where the mouse stops.
    return this.shapeMoveService.isOver(position) || this.shapeMoveService.isDrawnAt(position) ? 'grab' : 'default';
  }

  /** Ends a line or a polygon, unless it is refused. A cancelled one releases its tool button. */
  private endDrawing(end: DrawingEnd) {
    if (end === 'saved') this.stopDrawing();
    else if (end === 'cancelled') this.cancelDrawing();
    else this.onEdgesCrossCallback?.(true);
  }

  stopDrawing() {
    // Remove click handler
    if (this.handler) {
      this.handler.destroy();
      this.handler = null;
    }

    // Remove key handler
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
