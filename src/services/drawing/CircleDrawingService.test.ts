import * as Cesium from 'cesium'
import { CircleDrawingService } from './CircleDrawingService'
import { degreesOf, fakeGlobe, pixel, standInsOf } from '../globeTestUtils'

const now = Cesium.JulianDate.now()

function finished(mode: Parameters<CircleDrawingService['startMode']>[0], clicks: Cesium.Cartesian2[], showFeatures = true) {
  const { viewer, groundPrimitives } = fakeGlobe()
  const onCreated = vi.fn()
  const service = new CircleDrawingService()
  service.setViewer(viewer)
  service.setCallback(onCreated)
  service.setVisibility(showFeatures, true)
  service.startMode(mode)
  clicks.forEach(click => service.handleClick(click))
  const circle: Cesium.Entity = onCreated.mock.calls[0][0].entity
  return { viewer, circle, standIns: standInsOf(groundPrimitives) }
}

it.each([
  ['center-radius', [pixel(10, 0), pixel(11, 0)], [10, 0]],
  ['two-point', [pixel(10, 0), pixel(12, 0)], [11, 0]],
  ['three-point', [pixel(10, 0), pixel(12, 0), pixel(11, 1)], [11, 0]],
] as const)('saves a %s circle, with a stand-in for its fill', (mode, clicks, center) => {
  const { viewer, circle, standIns } = finished(mode, [...clicks])
  expect(viewer.entities.values).toEqual([circle])
  expect(degreesOf(circle.position.getValue(now))).toEqual(center)
  expect(standIns).toHaveLength(1)
})

it('shows no stand-in while the features are hidden', () => {
  expect(finished('center-radius', [pixel(10, 0), pixel(11, 0)], false).standIns).toEqual([])
})
