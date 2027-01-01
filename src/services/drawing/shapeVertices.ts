import * as Cesium from 'cesium';
import { lineLabelPosition, polygonLabelPosition } from './labelPosition';

/** The vertices of a line or a polygon. */
export const verticesOf = (shape: Cesium.Entity): Cesium.Cartesian3[] => {
  const now = Cesium.JulianDate.now();
  return shape.polygon ? shape.polygon.hierarchy.getValue(now).positions : shape.polyline.positions.getValue(now);
};

/** The path drawn through these vertices of the shape: a polygon closes on its first one. */
export const pathThrough = (shape: Cesium.Entity, vertices: Cesium.Cartesian3[]): Cesium.Cartesian3[] =>
  shape.polygon ? [...vertices, vertices[0]] : vertices;

/** Gives a line or a polygon new vertices, and places its label on the new shape. */
export const setVertices = (shape: Cesium.Entity, vertices: Cesium.Cartesian3[]): void => {
  if (shape.polygon) shape.polygon.hierarchy = new Cesium.ConstantProperty(new Cesium.PolygonHierarchy(vertices));
  shape.polyline.positions = new Cesium.ConstantProperty(pathThrough(shape, vertices));
  shape.position = new Cesium.ConstantPositionProperty(shape.polygon ? polygonLabelPosition(vertices) : lineLabelPosition(vertices));
};

/** The radius of a circle in meters. */
export const radiusOf = (circle: Cesium.Entity): number => circle.ellipse.semiMajorAxis.getValue(Cesium.JulianDate.now());

export const setRadius = (circle: Cesium.Entity, radius: number): void => {
  circle.ellipse.semiMajorAxis = new Cesium.ConstantProperty(radius);
  circle.ellipse.semiMinorAxis = new Cesium.ConstantProperty(radius);
};

/** Shows or hides a shape, and leaves its label. */
export const showShape = (shape: Cesium.Entity, show: boolean): void => {
  for (const part of [shape.polygon, shape.polyline, shape.ellipse]) {
    if (part) part.show = new Cesium.ConstantProperty(show);
  }
};
