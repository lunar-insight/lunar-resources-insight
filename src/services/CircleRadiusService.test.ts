import * as Cesium from 'cesium'
import { CircleRadiusService } from './CircleRadiusService'
import { at, circleEntity, degreesOf, fakeGlobe, groundLines, pixel } from './globeTestUtils'

const now = Cesium.JulianDate.now()
const METERS_PER_DEGREE = (Cesium.Ellipsoid.MOON.maximumRadius * Math.PI) / 180
const RADIUS = 5 * METERS_PER_DEGREE

/** A circle of 50 pixels around pixel (200, 0), unless told otherwise. */
function editing(radius = RADIUS, center = at(20, 0)) {
  const globe = fakeGlobe()
  const onRadiusChanged = vi.fn()
  const service = new CircleRadiusService(onRadiusChanged)
  const circle = circleEntity(center, radius)
  service.setViewer(globe.viewer)
  service.editCircle(circle, Cesium.Color.RED)
  const handle = () => globe.viewer.entities.values[0]
  return { ...globe, service, circle, onRadiusChanged, handle }
}
const radiusOf = ({ ellipse }: Cesium.Entity) => [ellipse.semiMajorAxis, ellipse.semiMinorAxis].map(axis => axis.getValue(now))
const placeOf = (handle: Cesium.Entity) => degreesOf(handle.position.getValue(now))
const textOf = (handle: Cesium.Entity) => handle.label.text.getValue(now)

it('changes the radius with a drag from the rim', () => {
  const { service, circle, onRadiusChanged, controller, groundPrimitives, handle, viewer } = editing()
  expect(service.handleLeftDown(pixel(25, 0))).toBe(true)
  expect(controller.enableInputs).toBe(false)

  service.handleMouseMove(pixel(28, 0))
  expect(circle.ellipse.show.getValue(now)).toBe(false)
  expect(service.handleHover(pixel(28, 0))).toBe('grabbing')
  expect(placeOf(handle())).toEqual([28, 0])
  expect(textOf(handle())).toBe('Diameter 485.17 km')
  service.handleMouseMove(pixel(20, 7))
  expect(placeOf(handle())).toEqual([20, 7])
  expect(viewer.entities.values).toHaveLength(1)
  const [outline] = groundLines(groundPrimitives)
  expect(outline[0]).toEqual([27, 0])
  expect(groundPrimitives.size).toBe(1)
  expect(radiusOf(circle)).toEqual([RADIUS, RADIUS])
  expect(onRadiusChanged).not.toHaveBeenCalled()

  service.handleLeftUp()
  const [[id, radius]] = onRadiusChanged.mock.calls
  expect(id).toBe(circle.id)
  expect(radius).toBeCloseTo(7 * METERS_PER_DEGREE, 3)
  expect(radiusOf(circle)).toEqual([radius, radius])
  expect(circle.ellipse.show.getValue(now)).toBe(true)
  expect(groundPrimitives.size).toBe(0)
  expect(viewer.entities.values).toHaveLength(0)
  expect(controller.enableInputs).toBe(true)
  service.handleLeftUp()
  expect(onRadiusChanged).toHaveBeenCalledOnce()
})

it.each([
  ['the center', pixel(20, 0), 0.001, 'Diameter 0.0 m'],
  ['the far side', pixel(120, 0), 1_000_000, 'Diameter 2000.00 km'],
])('keeps a radius that Cesium can draw when the rim is dropped on %s', (_, place, expected, text) => {
  const { service, onRadiusChanged, handle } = editing()
  service.handleLeftDown(pixel(25, 0))
  service.handleMouseMove(place)
  expect(textOf(handle())).toBe(text)
  service.handleLeftUp()
  expect(onRadiusChanged).toHaveBeenCalledExactlyOnceWith(expect.any(String), expected)
})

it.each([
  ['right', pixel(25.4, 0), [25, 0], 'ew-resize'],
  ['left', pixel(15.4, 0), [15, 0], 'ew-resize'],
  ['top', pixel(20, 5.4), [20, 5], 'ns-resize'],
  ['bottom', pixel(20, -5.4), [20, -5], 'ns-resize'],
  ['lower right', pixel(23.7, 3.7), [23.53, 3.54], 'nwse-resize'],
  ['upper right', pixel(23.7, -3.7), [23.53, -3.54], 'nesw-resize'],
])('shows a handle on the rim under the cursor, on the %s', (_, cursor, [lon, lat], shown) => {
  const { service, handle } = editing()
  expect(service.handleHover(cursor)).toBe(shown)
  expect(placeOf(handle())[0]).toBeCloseTo(lon, 1)
  expect(placeOf(handle())[1]).toBeCloseTo(lat, 1)
  expect(textOf(handle())).toBe('')
  expect(handle().point.outlineColor.getValue(now)).toEqual(Cesium.Color.RED)
})

it('gives the rim a direction where the cursor is exactly on it', () => {
  const { service } = editing()
  expect(service.handleHover(pixel(25, 0))).toBe('ew-resize')
})

it('leaves the inside, the outside and the sky', () => {
  const { service, viewer, controller } = editing()
  service.handleHover(pixel(25, 0))
  expect(viewer.entities.values).toHaveLength(1)
  for (const place of [pixel(23.8, 0), pixel(26.2, 0), pixel(20, 0)]) {
    expect(service.handleHover(place)).toBeNull()
    expect(viewer.entities.values).toHaveLength(0)
    expect(service.handleLeftDown(place)).toBe(false)
  }
  viewer.scene.globe.pick.mockReturnValue(undefined)
  expect(service.handleHover(pixel(25, 0))).toBeNull()
  expect(controller.enableInputs).toBe(true)
})

it('leaves the rim behind the globe', () => {
  const { service, viewer } = editing()
  viewer.camera.positionWC = Cesium.Cartesian3.multiplyByScalar(at(200, 0), 2, new Cesium.Cartesian3())
  expect(service.handleHover(pixel(25, 0))).toBeNull()
})

it('leaves the middle of a small circle free', () => {
  // 20 pixels wide: half of the inside is free, and the rim can be caught from 10 pixels outside.
  const { service } = editing(METERS_PER_DEGREE)
  const isRim = (fromCenter: number) => service.handleHover(pixel(20 + fromCenter / 10, 0)) !== null
  expect([0, 3, 4.5, 6.5, 9, 10, 15, 19].map(isRim)).toEqual([false, false, false, true, true, true, true, true])
  expect(isRim(21)).toBe(false)
})

it('leaves the center marker of a circle smaller than it', () => {
  const { service } = editing(0.2 * METERS_PER_DEGREE)
  const isRim = (fromCenter: number) => service.handleHover(pixel(20, fromCenter / 10)) !== null
  expect([0, 2, 5, 7, 11, 13].map(isRim)).toEqual([false, false, false, true, true, false])
})

it('finds the rim of a circle that fits in one point on screen', () => {
  const { service, viewer, handle } = editing(0.001)
  viewer.scene.cartesianToCanvasCoordinates.mockReturnValue(pixel(20, 0))
  expect(service.handleHover(pixel(20.8, 0))).not.toBeNull()
  expect(placeOf(handle())).toEqual([20, 0])
})

it('leaves the middle of a circle at the edge of the globe, where no ground is across', () => {
  const { service, viewer } = editing(METERS_PER_DEGREE)
  const groundAt = viewer.scene.globe.pick.getMockImplementation()
  viewer.scene.globe.pick.mockImplementation(screen => (screen.x < 190 ? undefined : groundAt(screen)))
  expect(service.handleHover(pixel(20.7, 0))).not.toBeNull()
  viewer.scene.globe.pick.mockImplementation(screen => (screen.x < 200 ? undefined : groundAt(screen)))
  expect(service.handleHover(pixel(20.7, 0))).toBeNull()
})

it('saves nothing for a press that does not move the rim', () => {
  const { service, onRadiusChanged, controller, viewer, circle } = editing()
  service.handleLeftDown(pixel(25, 0))
  service.handleMouseMove(pixel(25.3, 0))
  service.handleLeftUp()
  // Off the globe, the rim has nowhere to go.
  service.handleLeftDown(pixel(25, 0))
  viewer.scene.pickPosition.mockReturnValue(undefined)
  service.handleMouseMove(pixel(40, 0))
  service.handleLeftUp()
  expect(onRadiusChanged).not.toHaveBeenCalled()
  expect(radiusOf(circle)).toEqual([RADIUS, RADIUS])
  expect(controller.enableInputs).toBe(true)
})

it('undoes the drag in progress when editing stops', () => {
  const { service, circle, onRadiusChanged, controller, groundPrimitives, viewer } = editing()
  service.handleLeftDown(pixel(25, 0))
  service.handleMouseMove(pixel(28, 0))
  service.editCircle(circle)
  expect(service.handleHover(pixel(28, 0))).toBe('grabbing')

  service.editCircle(null)
  service.handleMouseMove(pixel(29, 0))
  service.handleLeftUp()
  expect(onRadiusChanged).not.toHaveBeenCalled()
  expect(radiusOf(circle)).toEqual([RADIUS, RADIUS])
  expect(circle.ellipse.show.getValue(now)).toBe(true)
  expect(groundPrimitives.size).toBe(0)
  expect(viewer.entities.values).toHaveLength(0)
  expect(controller.enableInputs).toBe(true)
})

it('takes the handle away when the circle changes from elsewhere', () => {
  const { service, circle, viewer } = editing()
  service.handleHover(pixel(25, 0))
  service.editCircle(circle)
  expect(viewer.entities.values).toHaveLength(0)
})

it('does nothing without a circle', () => {
  const { service, viewer } = editing()
  service.editCircle(null)
  expect(service.handleHover(pixel(25, 0))).toBeNull()
  expect(service.handleLeftDown(pixel(25, 0))).toBe(false)
  expect(viewer.scene.globe.pick).not.toHaveBeenCalled()
})
