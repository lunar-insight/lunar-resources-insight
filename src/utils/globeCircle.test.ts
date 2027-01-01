import * as Cesium from 'cesium'
import { circleOutline, circlesAround } from './globeCircle'

const { MOON } = Cesium.Ellipsoid
const at = (lon: number, lat: number, height = 0) => Cesium.Cartesian3.fromDegrees(lon, lat, height, MOON)

describe.each([[20, 0], [-150, -88], [0, 90], [179.9, 45]])('around %d, %d', (lon, lat) => {
  const around = circlesAround(at(lon, lat, -2300), MOON)

  it('puts the center on the ellipsoid', () => {
    expect(Cesium.Cartesian3.distance(around.center, at(lon, lat))).toBeLessThan(1e-6)
  })

  it.each([0.001, 30_000, 1_000_000])('gives back the distance and the bearing of a point at %d m', distance => {
    for (const bearing of [-3, -1, 0, 0.5, 2]) {
      const point = around.pointAt(bearing, distance)
      expect(MOON.cartesianToCartographic(point).height).toBeCloseTo(0, 3)
      expect(Math.abs(around.distanceTo(point) - distance)).toBeLessThan(1e-6)
      expect(around.bearingOf(point)).toBeCloseTo(bearing, 5)
    }
  })

  it('outlines a circle as a closed line at its radius', () => {
    const outline = circleOutline(around, 100_000)
    expect(outline).toHaveLength(65)
    expect(Cesium.Cartesian3.distance(outline[0], outline[64])).toBeLessThan(1e-3)
    for (const point of outline) expect(around.distanceTo(point)).toBeCloseTo(100_000, 2)
  })
})

it('measures on the surface, whatever the height of the ground', () => {
  expect(circlesAround(at(0, 0), MOON).distanceTo(at(90, 0, 6000))).toBeCloseTo((MOON.maximumRadius * Math.PI) / 2, 3)
})
