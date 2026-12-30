import * as Cesium from 'cesium'
import { CLICK_TOLERANCE_PX, DrawingUtils } from './DrawingUtils'
import { at, fakeGlobe, pixel } from '../globeTestUtils'

it('tells a drag from a click by its movement', () => {
  const press = new Cesium.Cartesian2(100, 100)
  expect(DrawingUtils.isDrag(press, new Cesium.Cartesian2(100, 100 + CLICK_TOLERANCE_PX - 1))).toBe(false)
  expect(DrawingUtils.isDrag(press, new Cesium.Cartesian2(100, 100 + CLICK_TOLERANCE_PX))).toBe(true)
})

it('picks the terrain, then the ellipsoid', () => {
  const { viewer } = fakeGlobe()
  expect(DrawingUtils.pickGlobePosition(viewer, pixel(20, 10))).toEqual(at(20, 10))
  viewer.scene.pickPosition.mockReturnValue(undefined)
  expect(DrawingUtils.pickGlobePosition(viewer, pixel(20, 10))).toBeNull()
  viewer.camera.pickEllipsoid.mockReturnValue(at(1, 2))
  expect(DrawingUtils.pickGlobePosition(viewer, pixel(20, 10))).toEqual(at(1, 2))
})
