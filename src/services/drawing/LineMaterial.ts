import * as Cesium from 'cesium';

/**
 * The color of a line draped on the terrain. Cesium reads it at each update, so a
 * new color shows on the line in place. A new material would have the line built
 * again, and missing from a render when no other line is on the globe. Cesium
 * requests no render for a new color.
 */
export class LineMaterial extends Cesium.ColorMaterialProperty {
  constructor(public lineColor: Cesium.Color) {
    super();
    this.color = new Cesium.CallbackProperty(() => this.lineColor, false);
  }
}
