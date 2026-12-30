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

it('picks the terrain, then the ellipsoid', () => {
  const { viewer } = fakeGlobe()
  expect(DrawingUtils.pickGlobePosition(viewer, pixel(20, 10))).toEqual(at(20, 10))
  viewer.scene.pickPosition.mockReturnValue(undefined)
  expect(DrawingUtils.pickGlobePosition(viewer, pixel(20, 10))).toBeNull()
  viewer.camera.pickEllipsoid.mockReturnValue(at(1, 2))
  expect(DrawingUtils.pickGlobePosition(viewer, pixel(20, 10))).toEqual(at(1, 2))
})
