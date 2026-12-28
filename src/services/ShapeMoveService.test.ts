import * as Cesium from 'cesium'
import { ShapeMoveService } from './ShapeMoveService'
import { at, circleEntity, degreesOf, fakeGlobe, pixel, polygonEntity } from './globeTestUtils'

const now = Cesium.JulianDate.now()
const corners = [at(10, 0), at(20, 0), at(20, 5)]

function editing(shape: Cesium.Entity) {
  const globe = fakeGlobe()
  const onPolygonMoved = vi.fn()
  const onCircleMoved = vi.fn()
  const service = new ShapeMoveService(onPolygonMoved, onCircleMoved)
  service.setViewer(globe.viewer)
  service.editShape(shape)
  globe.viewer.scene.drillPick.mockReturnValue([{ id: new Cesium.Entity() }, { id: shape }])
  return { ...globe, service, onPolygonMoved, onCircleMoved }
}

const outlineOf = (shape: Cesium.Entity) => shape.polyline.positions.getValue(now).map(degreesOf)
const verticesOf = (shape: Cesium.Entity) => shape.polygon.hierarchy.getValue(now).positions.map(degreesOf)

it('moves the edited polygon and keeps its vertices', () => {
  const polygon = polygonEntity(corners)
  const { service, onPolygonMoved, controller, groundPrimitives } = editing(polygon)

  service.handleLeftDown(pixel(15, 1))
  expect(service.isDragging).toBe(true)
  expect(controller.enableInputs).toBe(false)

  service.handleMouseMove(pixel(16, 1))
  expect(groundPrimitives.size).toBe(1)
  expect(polygon.polygon.show.getValue(now)).toBe(false)
  expect(polygon.polyline.show.getValue(now)).toBe(false)
  service.handleMouseMove(pixel(17, 1))
  expect(groundPrimitives.size).toBe(1)
  expect(degreesOf(polygon.position.getValue(now))[0]).toBeCloseTo(12, 0)
  expect(onPolygonMoved).not.toHaveBeenCalled()

  service.handleLeftUp()
  expect(onPolygonMoved).toHaveBeenCalledExactlyOnceWith(polygon.id, expect.any(Array))
  expect(onPolygonMoved.mock.calls[0][1].map(degreesOf)).toEqual(verticesOf(polygon))
  expect(verticesOf(polygon)).toHaveLength(3)
  expect(verticesOf(polygon)[0][0]).toBeCloseTo(12, 0)
  expect(outlineOf(polygon)).toEqual([...verticesOf(polygon), verticesOf(polygon)[0]])
  expect(polygon.polygon.show.getValue(now)).toBe(true)
  expect(polygon.polyline.show.getValue(now)).toBe(true)
  expect(groundPrimitives.size).toBe(0)
  expect(controller.enableInputs).toBe(true)
  expect(service.isDragging).toBe(false)
})

it('moves the edited circle', () => {
  const circle = circleEntity(at(30, 0))
  const { service, onCircleMoved, groundPrimitives } = editing(circle)

  service.handleLeftDown(pixel(30, 0))
  service.handleMouseMove(pixel(33, 2))
  expect(circle.ellipse.show.getValue(now)).toBe(false)
  expect(groundPrimitives.size).toBe(1)
  service.handleLeftUp()

  expect(onCircleMoved).toHaveBeenCalledExactlyOnceWith(circle.id, expect.anything())
  expect(degreesOf(onCircleMoved.mock.calls[0][1])).toEqual([33, 2])
  expect(degreesOf(circle.position.getValue(now))).toEqual([33, 2])
  expect(circle.ellipse.show.getValue(now)).toBe(true)
})

it('saves nothing for a press that does not move the shape', () => {
  const polygon = polygonEntity(corners)
  const { service, onPolygonMoved, controller, viewer } = editing(polygon)

  service.handleLeftDown(new Cesium.Cartesian2(150, 10))
  service.handleMouseMove(new Cesium.Cartesian2(153, 12))
  service.handleLeftUp()
  // Off the globe, the shape has nowhere to go.
  service.handleLeftDown(new Cesium.Cartesian2(150, 10))
  viewer.scene.pickPosition.mockReturnValue(undefined)
  service.handleMouseMove(new Cesium.Cartesian2(900, 10))
  service.handleLeftUp()

  expect(onPolygonMoved).not.toHaveBeenCalled()
  expect(verticesOf(polygon)).toEqual([[10, 0], [20, 0], [20, 5]])
  expect(controller.enableInputs).toBe(true)
})

it('leaves the camera a press away from the edited shape', () => {
  const { service, controller, viewer } = editing(polygonEntity(corners))
  viewer.scene.drillPick.mockReturnValue([{ id: polygonEntity(corners) }, { primitive: {} }])
  service.handleLeftDown(pixel(15, 1))
  service.handleMouseMove(pixel(25, 1))
  service.handleLeftUp()
  expect(service.isDragging).toBe(false)
  expect(controller.enableInputs).toBe(true)
})

it('leaves the camera a press on the shape that finds no ground', () => {
  const { service, controller, viewer } = editing(polygonEntity(corners))
  viewer.scene.pickPosition.mockReturnValue(undefined)
  service.handleLeftDown(pixel(15, 1))
  expect(service.isDragging).toBe(false)
  expect(controller.enableInputs).toBe(true)
})

it('picks nothing without an edited shape', () => {
  const { service, viewer } = editing(polygonEntity(corners))
  service.editShape(null)
  expect(service.isOver(pixel(15, 1))).toBe(false)
  expect(viewer.scene.drillPick).not.toHaveBeenCalled()
})

it('undoes the drag in progress when editing stops', () => {
  const circle = circleEntity(at(30, 0))
  const { service, onCircleMoved, controller, groundPrimitives } = editing(circle)
  service.handleLeftDown(pixel(30, 0))
  service.handleMouseMove(pixel(33, 2))
  service.editShape(circle)
  expect(service.isDragging).toBe(true)

  service.editShape(null)
  service.handleLeftUp()
  expect(degreesOf(circle.position.getValue(now))).toEqual([30, 0])
  expect(circle.ellipse.show.getValue(now)).toBe(true)
  expect(groundPrimitives.size).toBe(0)
  expect(controller.enableInputs).toBe(true)
  expect(onCircleMoved).not.toHaveBeenCalled()
})
