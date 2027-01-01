import * as Cesium from 'cesium';

// Left out of Cesium's types. Destructuring the Cesium namespace would put all of
// Cesium in the bundle.
const BoundingSphereState = (Cesium as unknown as { BoundingSphereState: { PENDING: number } }).BoundingSphereState;
interface FillVisualizer {
  getBoundingSphere(entity: Cesium.Entity, result: Cesium.BoundingSphere): number;
}
interface EntityDisplay {
  defaultDataSource: { _visualizers: unknown[] };
}

const STAND_IN_ID = 'stand-in';
/**
 * The size of the pieces a polygon is built from. At Cesium's default of 1 degree, one
 * over most of the near side takes 1.2 s, against 0.07 s. The edges stay in place, since
 * they follow great circles at any size.
 */
const POLYGON_GRANULARITY = Cesium.Math.toRadians(4);

export const createStandIn = (geometry: Cesium.PolygonGeometry | Cesium.EllipseGeometry, color: Cesium.Color) => new Cesium.GroundPrimitive({
  geometryInstances: new Cesium.GeometryInstance({
    id: STAND_IN_ID,
    geometry: geometry as unknown as Cesium.Geometry,
    attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) },
  }),
  appearance: new Cesium.PerInstanceColorAppearance({ flat: true }),
  asynchronous: false,
  allowPicking: false,
});

const fillGeometry = ({ polygon, ellipse, position }: Cesium.Entity, ellipsoid: Cesium.Ellipsoid) => {
  const now = Cesium.JulianDate.now();
  if (polygon) {
    return new Cesium.PolygonGeometry({ polygonHierarchy: polygon.hierarchy.getValue(now), ellipsoid, granularity: POLYGON_GRANULARITY });
  }
  return new Cesium.EllipseGeometry({
    center: position.getValue(now),
    semiMajorAxis: ellipse.semiMajorAxis.getValue(now),
    semiMinorAxis: ellipse.semiMinorAxis.getValue(now),
    ellipsoid,
  });
};

const fillColor = ({ polygon, ellipse }: Cesium.Entity): Cesium.Color =>
  (polygon ?? ellipse).material.getValue(Cesium.JulianDate.now()).color;

/** The properties that change when the shape is edited or moved. */
const fillPlace = ({ polygon, ellipse, position }: Cesium.Entity): unknown[] =>
  (polygon ? [polygon.hierarchy] : [position, ellipse.semiMajorAxis]);

const isFillShown = ({ polygon, ellipse }: Cesium.Entity): boolean =>
  (polygon ?? ellipse).show?.getValue(Cesium.JulianDate.now()) ?? true;

/**
 * Shows a stand-in for the fill of a polygon or a circle just added, while Cesium
 * builds it in a worker. The first fill of a session can take over ten seconds,
 * since the worker's script loads behind the Inspector's requests. The stand-in is
 * built during the next render, and again when the shape is edited before its fill is
 * ready. It is hidden with the shape.
 */
export function showUntilBuilt({ entities, dataSourceDisplay, scene }: Cesium.CesiumWidget, shape: Cesium.Entity): void {
  // Only the fill counts: the outline of a polygon is never ready when Cesium cannot build it.
  const isBuilding = () => {
    if (!entities.contains(shape)) return false;
    const visualizer = (dataSourceDisplay as unknown as EntityDisplay).defaultDataSource._visualizers
      .find(candidate => candidate instanceof Cesium.GeometryVisualizer) as unknown as FillVisualizer;
    return visualizer.getBoundingSphere(shape, new Cesium.BoundingSphere()) === BoundingSphereState.PENDING;
  };

  let color = fillColor(shape);
  let place = fillPlace(shape);
  // First in the collection, so it is drawn below the lines.
  const addStandIn = (): Cesium.GroundPrimitive =>
    scene.groundPrimitives.add(createStandIn(fillGeometry(shape, scene.globe.ellipsoid), color), 0);
  let standIn = addStandIn();

  // Cesium draws a fill from the render after the one that makes it ready, so the
  // two never overlap.
  const removeListener = scene.postRender.addEventListener(() => {
    // Cesium builds no fill while the shape is hidden, as during a drag.
    const isHidden = entities.contains(shape) && !isFillShown(shape);
    if (standIn.show === isHidden) {
      standIn.show = !isHidden;
      scene.requestRender();
    }
    if (isHidden) return;
    if (!isBuilding()) {
      removeListener();
      scene.groundPrimitives.remove(standIn);
      scene.requestRender();
      return;
    }
    if (fillPlace(shape).some((property, index) => property !== place[index])) {
      place = fillPlace(shape);
      color = fillColor(shape);
      scene.groundPrimitives.remove(standIn);
      standIn = addStandIn();
      scene.requestRender();
      return;
    }
    const newColor = fillColor(shape);
    if (Cesium.Color.equals(color, newColor)) return;
    color = newColor;
    standIn.getGeometryInstanceAttributes(STAND_IN_ID).color = Cesium.ColorGeometryInstanceAttribute.toValue(color);
    scene.requestRender();
  });
}
