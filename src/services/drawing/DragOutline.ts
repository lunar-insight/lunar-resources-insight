import * as Cesium from 'cesium';

const arcThrough = (corners: Cesium.Cartesian3[]): Cesium.Cartesian3[] =>
  (Cesium as any).PolylinePipeline.generateCartesianArc({ positions: corners });

/**
 * The outline shown in place of a shape while it is dragged. A primitive follows
 * the cursor, where a ground shape takes seconds to build at each change.
 */
export class DragOutline {
  private readonly collection = new Cesium.PolylineCollection();
  private readonly line: Cesium.Polyline;

  constructor(private readonly scene: Cesium.Scene, corners: Cesium.Cartesian3[]) {
    this.line = this.collection.add({
      positions: arcThrough(corners),
      width: 3,
      material: Cesium.Material.fromType(Cesium.Material.ColorType, { color: Cesium.Color.CYAN }),
    });
    scene.primitives.add(this.collection);
    scene.requestRender();
  }

  moveTo(corners: Cesium.Cartesian3[]): void {
    this.line.positions = arcThrough(corners);
    // Cesium requests no render for a primitive changed in place.
    this.scene.requestRender();
  }

  remove(): void {
    this.scene.primitives.remove(this.collection);
    this.scene.requestRender();
  }
}
