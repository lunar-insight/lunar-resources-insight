import * as Cesium from 'cesium'
import { CLICK_TOLERANCE_PX, DrawingUtils } from './DrawingUtils'
import { at, fakeGlobe, pixel } from '../globeTestUtils'

it('tells a drag from a click by its movement', () => {
  const press = new Cesium.Cartesian2(100, 100)
  expect(DrawingUtils.isDrag(press, new Cesium.Cartesian2(100, 100 + CLICK_TOLERANCE_PX - 1))).toBe(false)
  expect(DrawingUtils.isDrag(press, new Cesium.Cartesian2(100, 100 + CLICK_TOLERANCE_PX))).toBe(true)
})

it.each([
  ['a triangle', [at(10, 0), at(20, 0), at(20, 5)], true],
  ['a triangle one meter wide', [at(10, 0), at(10.00003, 0), at(10, 0.00003)], true],
  ['a parallel, which a polygon closes with a great circle', [at(0, 40), at(10, 40), at(20, 40)], true],
  ['a corner back on the first one', [at(3, 7), at(17, 22), at(3, 7)], false],
  ['edges drawn back and forth', [at(3, 7), at(17, 22), at(17, 5), at(17, 22)], false],
  ['the equator', [at(0, 0), at(10, 0), at(20, 0)], false],
  ['a meridian', [at(13, -20), at(13, 10), at(13, 20)], false],
] as const)('tells whether %s has an area', (_, corners, expected) => {
  expect(DrawingUtils.hasArea([...corners], Cesium.Ellipsoid.MOON)).toBe(expected)
})

it.each<[string, [number, number], [number, number][], boolean]>([
  ['inside', [17, 1], [[10, 0], [20, 0], [20, 5]], true],
  ['beside', [12, 4], [[10, 0], [20, 0], [20, 5]], false],
  ['in the notch of', [15, 6], [[10, 0], [20, 0], [20, 10], [15, 3], [10, 10]], false],
  ['north of a parallel, under the great circle that closes', [10, 40.2], [[0, 40], [20, 40], [10, 30]], true],
  ['inside, over 180 degrees,', [-179, 1], [[170, -5], [-170, -5], [-170, 5], [170, 5]], true],
  ['inside, on a pole,', [0, 90], [[0, 80], [120, 80], [-120, 80]], true],
  ['on the other side of the globe from', [-163, -1], [[10, 0], [20, 0], [20, 5]], false],
])('tells that a position is %s a polygon', (_, position, corners, expected) => {
  expect(DrawingUtils.isInside(at(...position), corners.map(corner => at(...corner)), Cesium.Ellipsoid.MOON)).toBe(expected)
})

it('picks the terrain, then the ellipsoid', () => {
  const { viewer } = fakeGlobe()
  expect(DrawingUtils.pickGlobePosition(viewer, pixel(20, 10))).toEqual(at(20, 10))
  viewer.scene.pickPosition.mockReturnValue(undefined)
  expect(DrawingUtils.pickGlobePosition(viewer, pixel(20, 10))).toBeNull()
  viewer.camera.pickEllipsoid.mockReturnValue(at(1, 2))
  expect(DrawingUtils.pickGlobePosition(viewer, pixel(20, 10))).toEqual(at(1, 2))
})
