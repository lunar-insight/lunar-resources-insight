import * as Cesium from 'cesium';

/**
 * Length in meters of the pieces a ground line is built from. A long piece keeps to
 * the same path on the ground, and the build time grows with their number: at Cesium's
 * default of 10 km, a line across the globe takes half a second.
 */
export const GROUND_LINE_GRANULARITY = 100_000;

export const createGroundLine = (positions: Cesium.Cartesian3[], color: Cesium.Color) => new Cesium.GroundPolylinePrimitive({
  geometryInstances: new Cesium.GeometryInstance({
    geometry: new Cesium.GroundPolylineGeometry({ positions, width: 3, granularity: GROUND_LINE_GRANULARITY }),
    attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) },
  }),
  appearance: new Cesium.PolylineColorAppearance(),
  // Built on its first frame, so the line does not blink at each move.
  asynchronous: false,
  allowPicking: false,
});

// Cesium builds the ground line of a new entity in one render, and draws it in the next.
const RENDERS_TO_DRAW_AN_ENTITY = 2;

/**
 * A line draped on the terrain that can follow the cursor: the preview of a shape
 * being drawn, or the outline of a shape being dragged. Left out of picking.
 */
export class GroundLine {
  private primitive: Cesium.GroundPolylinePrimitive | null = null;

  constructor(private readonly scene: Cesium.Scene, private readonly color: Cesium.Color = Cesium.Color.CYAN) {}

  /** Draws the line through these positions, or nothing below two, in its own color unless one is given. */
  moveTo(positions: Cesium.Cartesian3[], color: Cesium.Color = this.color): void {
    const previous = this.primitive;
    this.primitive = positions.length < 2 ? null : this.scene.groundPrimitives.add(createGroundLine(positions, color));
    if (previous) this.scene.groundPrimitives.remove(previous);
    // Cesium requests no render for a primitive added or removed.
    this.scene.requestRender();
  }

  remove(): void {
    this.moveTo([]);
  }

  /** Takes the line away once the line of an entity just added is drawn in its place. */
  removeOnceReplaced(): void {
    let renders = 0;
    const removeListener = this.scene.postRender.addEventListener(() => {
      renders += 1;
      if (renders < RENDERS_TO_DRAW_AN_ENTITY) return;
      removeListener();
      this.remove();
    });
  }
}
