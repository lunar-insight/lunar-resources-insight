// A globe drawn flat for the tests of the drawing and editing services: 10 pixels are one degree,
// so the point at 20°E 10°N shows at pixel (200, 100).
import * as Cesium from 'cesium';
import { LineMaterial } from './drawing/LineMaterial';

// Cesium's materials check their values against these, and jsdom has neither.
vi.stubGlobal('ImageBitmap', class {});
vi.stubGlobal('OffscreenCanvas', class {});
// Read from the graphics card, which jsdom does not have.
Object.assign((Cesium as any).ContextLimits, { _minimumAliasedLineWidth: 1, _maximumAliasedLineWidth: 1 });

// Left out of Cesium's types.
export const { BoundingSphereState } = Cesium as unknown as { BoundingSphereState: { PENDING: number; DONE: number } };

const PIXELS_PER_DEGREE = 10;
// The view is tilted: ground 100 m higher shows 1 pixel further along the latitudes.
const PIXELS_PER_METER = 0.01;
const { MOON } = Cesium.Ellipsoid;

export const at = (lon: number, lat: number) => Cesium.Cartesian3.fromDegrees(lon, lat, 0, MOON);
export const pixel = (lon: number, lat: number) => new Cesium.Cartesian2(lon * PIXELS_PER_DEGREE, lat * PIXELS_PER_DEGREE);

/** The vertices of the lines a drawing or a drag shows on the ground, in degrees. */
export const groundLines = (groundPrimitives: Set<unknown>) =>
  [...groundPrimitives].filter(primitive => primitive instanceof Cesium.GroundPolylinePrimitive)
    .map((line: any) => line.geometryInstances.geometry._positions.map(degreesOf) as [number, number][]);

/** The colors of these lines, as CSS hex colors. */
export const lineColors = (groundPrimitives: Set<unknown>) =>
  [...groundPrimitives].filter(primitive => primitive instanceof Cesium.GroundPolylinePrimitive)
    .map((line: any) => Cesium.Color.fromBytes(...(line.geometryInstances.attributes.color.value as [number, number, number, number])).toCssHexString());

/** The fills shown while Cesium builds the ones of saved shapes. */
export const standInsOf = (groundPrimitives: Set<unknown>) =>
  [...groundPrimitives].filter(primitive => primitive instanceof Cesium.GroundPrimitive) as Cesium.GroundPrimitive[];

/** Longitude and latitude in degrees, rounded to 0.01. */
export const degreesOf = (position: Cesium.Cartesian3 | Cesium.Cartographic): [number, number] => {
  const { longitude, latitude } = position instanceof Cesium.Cartographic ? position : Cesium.Cartographic.fromCartesian(position, MOON);
  return [longitude, latitude].map(angle => Math.round(Cesium.Math.toDegrees(angle) * 100) / 100 + 0) as [number, number];
};

/** A globe whose terrain is flat, at `terrainHeight` meters. */
export function fakeGlobe(terrainHeight = 0) {
  const groundAt = (screen: { x: number; y: number }) => Cesium.Cartesian3.fromDegrees(
    screen.x / PIXELS_PER_DEGREE, (screen.y - terrainHeight * PIXELS_PER_METER) / PIXELS_PER_DEGREE, terrainHeight, MOON);
  const controller = { enableInputs: true };
  const groundPrimitives = new Set<unknown>();
  const fillState = vi.fn((_shape: Cesium.Entity) => BoundingSphereState.PENDING);
  const geometryVisualizer = Object.assign(Object.create(Cesium.GeometryVisualizer.prototype), { getBoundingSphere: fillState });
  const viewer = {
    canvas: document.createElement('canvas'),
    entities: new Cesium.EntityCollection(),
    dataSourceDisplay: { defaultDataSource: { _visualizers: [{}, geometryVisualizer] } },
    camera: {
      pickEllipsoid: vi.fn((): Cesium.Cartesian3 => undefined),
      getPickRay: (screen: Cesium.Cartesian2) => screen,
      positionWC: Cesium.Cartesian3.multiplyByScalar(at(20, 0), 1000, new Cesium.Cartesian3()),
    },
    scene: {
      globe: { ellipsoid: MOON, pick: vi.fn(groundAt) },
      screenSpaceCameraController: controller,
      requestRender: vi.fn(),
      postRender: new Cesium.Event(),
      groundPrimitives: {
        add: (primitive: unknown) => { groundPrimitives.add(primitive); return primitive; },
        remove: (primitive: unknown) => groundPrimitives.delete(primitive),
      },
      pick: vi.fn((): unknown => undefined),
      drillPick: vi.fn((): unknown[] => []),
      pickPosition: vi.fn(groundAt),
      cartesianToCanvasCoordinates: vi.fn((position: Cesium.Cartesian3) => {
        const { longitude, latitude, height } = MOON.cartesianToCartographic(position);
        const place = pixel(Cesium.Math.toDegrees(longitude), Cesium.Math.toDegrees(latitude));
        return new Cesium.Cartesian2(place.x, place.y + height * PIXELS_PER_METER);
      }),
    },
  };
  return { viewer: viewer as typeof viewer & Cesium.CesiumWidget, groundPrimitives, controller, fillState };
}

export const polygonEntity = (corners: Cesium.Cartesian3[]) =>
  new Cesium.Entity({
    position: corners[0],
    polygon: { hierarchy: new Cesium.PolygonHierarchy(corners) },
    polyline: { positions: [...corners, corners[0]], material: new LineMaterial(Cesium.Color.CYAN) },
  });
export const circleEntity = (center: Cesium.Cartesian3, radius = 30000) =>
  new Cesium.Entity({ position: center, ellipse: { semiMajorAxis: radius, semiMinorAxis: radius } });
export const lineEntity = (vertices: Cesium.Cartesian3[]) => new Cesium.Entity({ polyline: { positions: vertices } });
