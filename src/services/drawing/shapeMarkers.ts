import * as Cesium from 'cesium';

const MARKER_SIZE_PX = 8;
const MARKER_OUTLINE_PX = 2;
export const MARKER_RADIUS_PX = MARKER_SIZE_PX / 2 + MARKER_OUTLINE_PX;

/** The dot that shows a place where the edited shape can be dragged. */
export const markerPoint = (outlineColor: Cesium.Color, color: Cesium.Color = Cesium.Color.WHITE): Cesium.PointGraphics.ConstructorOptions => ({
  pixelSize: MARKER_SIZE_PX,
  color,
  outlineColor,
  outlineWidth: MARKER_OUTLINE_PX,
  disableDepthTestDistance: Number.POSITIVE_INFINITY,
  heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
});
