// A globe drawn flat for the tests of the editing services: 10 pixels are one degree,
// so the point at 20°E 10°N shows at pixel (200, 100).
import * as Cesium from 'cesium';

// Cesium's materials check their values against these, and jsdom has neither.
vi.stubGlobal('ImageBitmap', class {});
vi.stubGlobal('OffscreenCanvas', class {});

const PIXELS_PER_DEGREE = 10;
const { MOON } = Cesium.Ellipsoid;

export const at = (lon: number, lat: number) => Cesium.Cartesian3.fromDegrees(lon, lat, 0, MOON);
export const pixel = (lon: number, lat: number) => new Cesium.Cartesian2(lon * PIXELS_PER_DEGREE, lat * PIXELS_PER_DEGREE);

/** Longitude and latitude in degrees, rounded to 0.01. */
export const degreesOf = (position: Cesium.Cartesian3 | Cesium.Cartographic): [number, number] => {
  const { longitude, latitude } = position instanceof Cesium.Cartographic ? position : Cesium.Cartographic.fromCartesian(position, MOON);
  return [longitude, latitude].map(angle => Math.round(Cesium.Math.toDegrees(angle) * 100) / 100 + 0) as [number, number];
};

export function fakeGlobe() {
  const controller = { enableInputs: true };
  const primitives = new Set<unknown>();
  const viewer = {
    canvas: document.createElement('canvas'),
    entities: new Cesium.EntityCollection(),
    camera: { pickEllipsoid: vi.fn((): Cesium.Cartesian3 => undefined) },
    scene: {
      globe: { ellipsoid: MOON },
      screenSpaceCameraController: controller,
      requestRender: vi.fn(),
      primitives: { add: (primitive: unknown) => primitives.add(primitive), remove: (primitive: unknown) => primitives.delete(primitive) },
      pick: vi.fn((): unknown => undefined),
      drillPick: vi.fn((): unknown[] => []),
      pickPosition: vi.fn((screen: Cesium.Cartesian2) => at(screen.x / PIXELS_PER_DEGREE, screen.y / PIXELS_PER_DEGREE)),
      cartesianToCanvasCoordinates: vi.fn((position: Cesium.Cartesian3) => {
        const { longitude, latitude } = MOON.cartesianToCartographic(position);
        return pixel(Cesium.Math.toDegrees(longitude), Cesium.Math.toDegrees(latitude));
      }),
    },
  };
  return { viewer: viewer as typeof viewer & Cesium.CesiumWidget, primitives, controller };
}

export const polygonEntity = (corners: Cesium.Cartesian3[]) =>
  new Cesium.Entity({ position: corners[0], polygon: { hierarchy: new Cesium.PolygonHierarchy(corners) } });
export const circleEntity = (center: Cesium.Cartesian3, radius = 30000) =>
  new Cesium.Entity({ position: center, ellipse: { semiMajorAxis: radius, semiMinorAxis: radius } });
export const lineEntity = (vertices: Cesium.Cartesian3[]) => new Cesium.Entity({ polyline: { positions: vertices } });
