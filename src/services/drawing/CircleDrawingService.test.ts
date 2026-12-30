import * as Cesium from 'cesium'
import { CircleDrawingService } from './CircleDrawingService'
import { MIN_SHAPE_WIDTH_M } from './DrawingUtils'
import { degreesOf, fakeGlobe, pixel, standInsOf } from '../globeTestUtils'

const now = Cesium.JulianDate.now()

type Mode = Parameters<CircleDrawingService['startMode']>[0]

function drawing(mode: Mode, showFeatures = true) {
  const { viewer, groundPrimitives } = fakeGlobe()
  const onCreated = vi.fn()
  const service = new CircleDrawingService()
  service.setViewer(viewer)
  service.setCallback(onCreated)
  service.setVisibility(showFeatures, true)
  service.startMode(mode)
  const click = (...places: Cesium.Cartesian2[]) => places.forEach(place => service.handleClick(place))
  const preview = () => viewer.entities.values.find(entity => entity.ellipse)
  return { viewer, groundPrimitives, service, onCreated, click, preview }
}

function finished(mode: Mode, clicks: Cesium.Cartesian2[], showFeatures = true) {
  const { viewer, groundPrimitives, onCreated, click } = drawing(mode, showFeatures)
  click(...clicks)
  const circle: Cesium.Entity = onCreated.mock.calls[0][0].entity
  return { viewer, circle, standIns: standInsOf(groundPrimitives) }
}

const radiusOf = (circle: Cesium.Entity): number => circle.ellipse.semiMajorAxis.getValue(now)
const markers = (viewer: Cesium.CesiumWidget) => viewer.entities.values.filter(entity => entity.point)

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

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

it.each([
  ['center-radius', [pixel(10, 5), pixel(10, 5)], [pixel(11, 5)]],
  ['two-point', [pixel(10, 5), pixel(10, 5)], [pixel(12, 5)]],
  ['three-point', [pixel(10, 5), pixel(10, 5)], [pixel(12, 5), pixel(11, 6)]],
  ['three-point', [pixel(10, 5), pixel(12, 5), pixel(10, 5)], [pixel(11, 6)]],
] as const)('a %s circle ignores a click on a point already placed', (mode, clicks, lastClicks) => {
  const { viewer, click, onCreated } = drawing(mode)
  click(...clicks)
  expect(onCreated).not.toHaveBeenCalled()

  click(...lastClicks)
  const { entity } = onCreated.mock.calls[0][0]
  expect(viewer.entities.values).toEqual([entity])
  expect(radiusOf(entity)).toBeGreaterThan(1000)
})

it('a three-point circle waits for another third point when the three are on one line', () => {
  const { viewer, click, preview, onCreated } = drawing('three-point')
  click(pixel(0, 0), pixel(0, 1), pixel(0, 2))
  expect(onCreated).not.toHaveBeenCalled()
  expect(preview()).toBeDefined()
  expect(markers(viewer)).toHaveLength(2)

  click(pixel(1, 1))
  expect(viewer.entities.values).toEqual([onCreated.mock.calls[0][0].entity])
})

it.each(['center-radius', 'two-point'] as const)('the preview of a %s circle follows the cursor, with a radius above 0 on the first point', mode => {
  const { service, click, preview } = drawing(mode)
  click(pixel(10, 5))
  service.handleMouseMove(pixel(12, 5))
  expect(radiusOf(preview())).toBeGreaterThan(1000)
  service.handleMouseMove(pixel(10, 5))
  expect(radiusOf(preview())).toBe(MIN_SHAPE_WIDTH_M)
})
