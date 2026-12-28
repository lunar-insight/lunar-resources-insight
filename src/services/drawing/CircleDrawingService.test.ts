import * as Cesium from 'cesium'
import { CircleDrawingService } from './CircleDrawingService'
import { BoundingSphereState, degreesOf, fakeGlobe, pixel } from '../globeTestUtils'

const now = Cesium.JulianDate.now()
const { PENDING, DONE } = BoundingSphereState

function finished(mode: Parameters<CircleDrawingService['startMode']>[0], clicks: Cesium.Cartesian2[], showFeatures = true) {
  const { viewer } = fakeGlobe()
  const onCreated = vi.fn()
  const service = new CircleDrawingService()
  service.setViewer(viewer)
  service.setCallback(onCreated)
  service.setVisibility(showFeatures, true)
  service.startMode(mode)
  clicks.forEach(click => service.handleClick(click))
  const circle: Cesium.Entity = onCreated.mock.calls[0][0].entity
  const standIns = () => viewer.entities.values.filter(entity => entity !== circle)
  return { viewer, circle, standIns }
}

const radiusOf = (entity: Cesium.Entity): number => entity.ellipse.semiMajorAxis.getValue(now)

it.each([
  ['center-radius', [pixel(10, 0), pixel(11, 0)]],
  ['two-point', [pixel(10, 0), pixel(12, 0)]],
  ['three-point', [pixel(10, 0), pixel(12, 0), pixel(11, 1)]],
] as const)('shows a stand-in for a %s circle until its fill is built', (mode, clicks) => {
  const { viewer, circle, standIns } = finished(mode, [...clicks])
  const { postRender } = viewer.scene
  const [standIn, ...others] = standIns()
  expect(others).toEqual([])
  expect(degreesOf(standIn.position.getValue(now))).toEqual(degreesOf(circle.position.getValue(now)))
  expect(radiusOf(standIn)).toBe(radiusOf(circle))
  expect(standIn.ellipse.semiMinorAxis.getValue(now)).toBe(radiusOf(circle))

  postRender.raiseEvent()
  expect(standIn.ellipse.show.getValue(now)).toBe(true)
  expect(standIns()).toEqual([standIn])

  // Hidden as soon as the fill is ready, then taken away after the render.
  viewer.dataSourceDisplay.getBoundingSphere.mockReturnValue(DONE)
  expect(standIn.ellipse.show.getValue(now)).toBe(false)
  postRender.raiseEvent()
  expect(standIns()).toEqual([])
  expect(postRender.numberOfListeners).toBe(0)
  expect(viewer.dataSourceDisplay.getBoundingSphere).toHaveBeenLastCalledWith(circle, false, expect.any(Cesium.BoundingSphere))
})

it('shows no stand-in while the features are hidden', () => {
  const { viewer, standIns } = finished('center-radius', [pixel(10, 0), pixel(11, 0)], false)
  expect(viewer.dataSourceDisplay.getBoundingSphere()).toBe(PENDING)
  expect(standIns()).toEqual([])
})
