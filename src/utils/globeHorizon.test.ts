import * as Cesium from 'cesium'
import { isBehindGlobe } from './globeHorizon'

const { MOON } = Cesium.Ellipsoid
const at = (lon: number, height: number) => Cesium.Cartesian3.fromDegrees(lon, 0, height, MOON)

it.each<[string, Cesium.Cartesian3, Cesium.Cartesian3, boolean]>([
  ['under a high camera', at(0, 0), at(0, 5_000_000), false],
  ['on the far side', at(180, 0), at(0, 5_000_000), true],
  ['on the far side, seen from low', at(100, 0), at(0, 1000), true],
  ['past the horizon of a low camera', at(20, 0), at(0, 1000), true],
  // The camera is in a mare or on a crater floor, under the place.
  ['at height 0, above the camera', at(0.1, 0), at(0, -1000), false],
  ['on a rim above the camera', at(1, 4000), at(0, -3000), false],
  ['next to a camera under the deepest ground', at(0.1, 0), at(0, -11_000), false],
])('tells whether the globe hides a place %s', (_, position, camera, expected) => {
  expect(isBehindGlobe(position, camera, MOON)).toBe(expected)
})
