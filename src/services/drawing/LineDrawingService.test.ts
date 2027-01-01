import * as Cesium from 'cesium'
import { LineDrawingService } from './LineDrawingService'
import { at, degreesOf, fakeGlobe, groundLines, pixel } from '../globeTestUtils'

const now = Cesium.JulianDate.now()

function drawing() {
  const globe = fakeGlobe()
  const onCreated = vi.fn()
  const service = new LineDrawingService()
  service.setViewer(globe.viewer)
  service.setCallback(onCreated)
  return { ...globe, service, onCreated, lines: () => groundLines(globe.groundPrimitives) }
}

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

it('previews the line on the ground, up to the cursor', () => {
  const { service, lines } = drawing()
  service.handleMouseMove(pixel(5, 0))
  expect(lines()).toEqual([])

  service.handleClick(pixel(10, 0))
  expect(lines()).toEqual([])
  service.handleMouseMove(pixel(15, 0))
  expect(lines()).toEqual([[[10, 0], [15, 0]]])

  service.handleClick(pixel(20, 0))
  expect(lines()).toEqual([[[10, 0], [20, 0]]])
  service.handleMouseMove(pixel(20, 5))
  expect(lines()).toEqual([[[10, 0], [20, 0]], [[20, 0], [20, 5]]])
})

it('keeps the preview when the cursor leaves the globe', () => {
  const { service, viewer, lines } = drawing()
  service.handleClick(pixel(10, 0))
  service.handleMouseMove(pixel(15, 0))
  viewer.scene.pickPosition.mockReturnValue(undefined)
  service.handleMouseMove(pixel(90, 0))
  service.handleClick(pixel(90, 0))
  expect(lines()).toEqual([[[10, 0], [15, 0]]])
})

it.each(['handleRightClick', 'handleDoubleClick'] as const)('saves a line clamped to the ground on %s', finish => {
  const { service, viewer, onCreated } = drawing()
  service.handleClick(pixel(10, 0))
  service.handleClick(pixel(20, 0))
  // The second click of a double-click falls on the same point.
  service.handleClick(pixel(20, 0))
  service.handleMouseMove(pixel(25, 0))
  expect(service[finish]()).toBe(true)

  const [entity] = viewer.entities.values
  expect(entity.polyline.positions.getValue(now).map(degreesOf)).toEqual([[10, 0], [20, 0]])
  expect(entity.polyline.clampToGround.getValue(now)).toBe(true)
  expect(onCreated).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: entity.id, type: 'line', entity }))
  expect(onCreated.mock.calls[0][0].metadata.positions.map(degreesOf)).toEqual([[10, 0], [20, 0]])
})

/** A press of the button that gives a click. */
const click = (service: LineDrawingService, place: Cesium.Cartesian2) => {
  service.handlePress()
  service.handleClick(place)
}

it('adds no vertex with the second click of a double click that moved by a pixel', () => {
  const { service, viewer, lines } = drawing()
  for (const vertex of [pixel(10, 0), pixel(20, 0), pixel(20.1, 0)]) click(service, vertex)
  expect(service.handleDoubleClick()).toBe(true)
  expect(viewer.entities.values[0].polyline.positions.getValue(now).map(degreesOf)).toEqual([[10, 0], [20, 0]])
  expect(lines()).toEqual([[[10, 0], [20, 0]]])
})

it('saves nothing when the only point comes from a double click that moved by a pixel', () => {
  const { service, viewer, lines } = drawing()
  click(service, pixel(10, 0))
  click(service, pixel(10.1, 0))
  expect(service.handleDoubleClick()).toBe(false)
  expect(viewer.entities.values).toHaveLength(0)
  expect(lines()).toEqual([])
})

it('keeps two vertices placed a pixel apart', () => {
  const { service, viewer } = drawing()
  for (const vertex of [pixel(10, 0), pixel(20, 0), pixel(20.1, 0)]) click(service, vertex)
  service.handleRightClick()
  expect(viewer.entities.values[0].polyline.positions.getValue(now).map(degreesOf)).toEqual([[10, 0], [20, 0], [20.1, 0]])
})

it('keeps the preview until the saved line is drawn, without the part to the cursor', () => {
  const { service, viewer, lines } = drawing()
  service.handleClick(pixel(10, 0))
  service.handleClick(pixel(20, 0))
  service.handleMouseMove(pixel(25, 0))
  service.handleRightClick()
  expect(lines()).toEqual([[[10, 0], [20, 0]]])

  // The next drawing has a preview of its own.
  service.handleClick(pixel(30, 0))
  service.handleMouseMove(pixel(35, 0))
  viewer.scene.postRender.raiseEvent()
  viewer.scene.postRender.raiseEvent()
  expect(lines()).toEqual([[[30, 0], [35, 0]]])
})

it('saves nothing with one point, and starts again after', () => {
  const { service, viewer, onCreated, lines } = drawing()
  service.handleClick(pixel(10, 0))
  service.handleMouseMove(pixel(15, 0))
  service.handleRightClick()
  expect(lines()).toEqual([])
  expect(viewer.entities.values).toHaveLength(0)
  expect(onCreated).not.toHaveBeenCalled()

  service.handleClick(pixel(30, 0))
  service.handleMouseMove(pixel(35, 0))
  expect(lines()).toEqual([[[30, 0], [35, 0]]])
})

it('takes its preview away when the drawing is cancelled', () => {
  const { service, lines } = drawing()
  service.handleClick(pixel(10, 0))
  service.handleClick(pixel(20, 0))
  service.handleMouseMove(pixel(25, 0))
  service.destroy()
  expect(lines()).toEqual([])
})

it('draws without a callback, and does nothing without a globe', () => {
  const service = new LineDrawingService()
  service.handleClick(pixel(10, 0))
  service.handleRightClick()

  const { viewer } = fakeGlobe()
  service.setViewer(viewer)
  service.handleClick(pixel(10, 0))
  service.handleClick(pixel(20, 0))
  service.handleRightClick()
  expect(viewer.entities.values).toHaveLength(1)
  expect(viewer.entities.values[0].position.getValue(now)).toEqual(at(10, 0))
})
