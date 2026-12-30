import * as Cesium from 'cesium'
import { PolygonDrawingService } from './PolygonDrawingService'
import { degreesOf, fakeGlobe, groundLines, pixel, standInsOf } from '../globeTestUtils'

const now = Cesium.JulianDate.now()

function drawing() {
  const globe = fakeGlobe()
  const onCreated = vi.fn()
  const service = new PolygonDrawingService()
  service.setViewer(globe.viewer)
  service.setCallback(onCreated)
  return { ...globe, service, onCreated, lines: () => groundLines(globe.groundPrimitives) }
}

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

it('previews the edges on the ground, closed through the cursor', () => {
  const { service, lines } = drawing()
  service.handleMouseMove(pixel(5, 0))
  expect(lines()).toEqual([])

  service.handleClick(pixel(10, 0))
  expect(lines()).toEqual([])
  service.handleMouseMove(pixel(15, 0))
  expect(lines()).toEqual([[[10, 0], [15, 0]]])

  service.handleClick(pixel(20, 0))
  expect(lines()).toEqual([[[10, 0], [20, 0]], [[20, 0], [10, 0]]])
  service.handleMouseMove(pixel(20, 5))
  expect(lines()).toEqual([[[10, 0], [20, 0]], [[20, 0], [20, 5], [10, 0]]])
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

it.each(['handleRightClick', 'handleDoubleClick'] as const)('saves a polygon and its outline clamped to the ground on %s', finish => {
  const { service, viewer, onCreated } = drawing()
  service.handleClick(pixel(10, 0))
  service.handleClick(pixel(20, 0))
  service.handleClick(pixel(20, 5))
  // The second click of a double-click falls on the same point.
  service.handleClick(pixel(20, 5))
  expect(service[finish]()).toBe(true)

  const corners = [[10, 0], [20, 0], [20, 5]]
  const [entity] = viewer.entities.values
  expect(entity.polygon.hierarchy.getValue(now).positions.map(degreesOf)).toEqual(corners)
  expect(entity.polyline.positions.getValue(now).map(degreesOf)).toEqual([...corners, corners[0]])
  expect(entity.polyline.clampToGround.getValue(now)).toBe(true)
  expect(onCreated).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: entity.id, type: 'polygon', entity }))
  expect(onCreated.mock.calls[0][0].metadata.positions.map(degreesOf)).toEqual(corners)
})

it('keeps the closed outline until the saved polygon is drawn', () => {
  const { service, viewer, lines } = drawing()
  for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5)]) service.handleClick(corner)
  service.handleMouseMove(pixel(15, 5))
  service.handleRightClick()
  expect(lines()).toEqual([[[10, 0], [20, 0], [20, 5], [10, 0]]])

  viewer.scene.postRender.raiseEvent()
  viewer.scene.postRender.raiseEvent()
  expect(lines()).toEqual([])
})

it.each([[true, 1], [false, 0]])('with the features shown: %s, shows %i stand-in for the fill of the saved polygon', (showFeatures, count) => {
  const { service, groundPrimitives } = drawing()
  service.setVisibility(showFeatures, true)
  for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5)]) service.handleClick(corner)
  service.handleRightClick()
  expect(standInsOf(groundPrimitives)).toHaveLength(count)
})

it.each([
  ['back on the first one', [pixel(10, 0), pixel(20, 5), pixel(10, 0)]],
  ['on one line', [pixel(0, 0), pixel(0, 10), pixel(0, 20)]],
])('saves nothing with the third point %s', (_, corners) => {
  const { service, viewer, onCreated, lines } = drawing()
  corners.forEach(corner => service.handleClick(corner))
  expect(service.handleRightClick()).toBe(false)
  expect(lines()).toEqual([])
  expect(viewer.entities.values).toHaveLength(0)
  expect(onCreated).not.toHaveBeenCalled()
})

it('saves nothing with two points', () => {
  const { service, viewer, onCreated, lines } = drawing()
  service.handleClick(pixel(10, 0))
  service.handleClick(pixel(20, 0))
  service.handleRightClick()
  expect(lines()).toEqual([])
  expect(viewer.entities.values).toHaveLength(0)
  expect(onCreated).not.toHaveBeenCalled()
})

it('takes its preview away when the drawing is cancelled', () => {
  const { service, lines } = drawing()
  service.handleClick(pixel(10, 0))
  service.handleClick(pixel(20, 0))
  service.destroy()
  expect(lines()).toEqual([])
})

it('draws without a callback, and does nothing without a globe', () => {
  const service = new PolygonDrawingService()
  service.handleClick(pixel(10, 0))
  service.handleRightClick()

  const { viewer } = fakeGlobe()
  service.setViewer(viewer)
  for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5)]) service.handleClick(corner)
  service.handleRightClick()
  expect(viewer.entities.values).toHaveLength(1)
})
