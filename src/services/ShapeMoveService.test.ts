import * as Cesium from 'cesium'
import { ShapeMoveService } from './ShapeMoveService'
import { at, circleEntity, degreesOf, fakeGlobe, pixel, polygonEntity } from './globeTestUtils'

const now = Cesium.JulianDate.now()
const corners = [at(10, 0), at(20, 0), at(20, 5)]

function editing(shape: Cesium.Entity) {
  const globe = fakeGlobe()
  const onPolygonMoved = vi.fn()
  const onCircleMoved = vi.fn()
  const onDrag = vi.fn()
  const service = new ShapeMoveService(onPolygonMoved, onCircleMoved, onDrag)
  service.setViewer(globe.viewer)
  service.editShape(shape)
  return { ...globe, service, onPolygonMoved, onCircleMoved, onDrag }
}

const outlineOf = (shape: Cesium.Entity) => shape.polyline.positions.getValue(now).map(degreesOf)
const verticesOf = (shape: Cesium.Entity) => shape.polygon.hierarchy.getValue(now).positions.map(degreesOf)
/** The length in meters of each edge, the closing one included. */
const edgesOf = (corners: Cesium.Cartesian3[]) =>
  corners.map((corner, i) => Cesium.Cartesian3.distance(corner, corners[(i + 1) % corners.length]))

it('moves the edited polygon and keeps its vertices', () => {
  const polygon = polygonEntity(corners)
  const { service, onPolygonMoved, onDrag, controller, groundPrimitives } = editing(polygon)

  service.handleLeftDown(pixel(15, 1))
  expect(service.isDragging).toBe(true)
  expect(controller.enableInputs).toBe(false)

  service.handleMouseMove(pixel(16, 1))
  expect(groundPrimitives.size).toBe(1)
  expect(polygon.polygon.show.getValue(now)).toBe(false)
  expect(polygon.polyline.show.getValue(now)).toBe(false)
  service.handleMouseMove(pixel(17, 1))
  expect(groundPrimitives.size).toBe(1)
  const labelWhileDragged = degreesOf(polygon.position.getValue(now))
  expect(labelWhileDragged[0]).toBeCloseTo(18.7, 1)
  expect(labelWhileDragged[1]).toBeCloseTo(1.7, 1)
  expect(onPolygonMoved).not.toHaveBeenCalled()

  service.handleLeftUp()
  expect(degreesOf(polygon.position.getValue(now))).toEqual(labelWhileDragged)
  expect(onPolygonMoved).toHaveBeenCalledExactlyOnceWith(polygon.id, expect.any(Array))
  expect(onPolygonMoved.mock.calls[0][1].map(degreesOf)).toEqual(verticesOf(polygon))
  expect(onDrag).toHaveBeenCalledTimes(2)
  expect(onDrag.mock.lastCall[0].map(degreesOf)).toEqual(verticesOf(polygon))
  expect(verticesOf(polygon)).toHaveLength(3)
  expect(verticesOf(polygon)[0][0]).toBeCloseTo(12, 0)
  expect(outlineOf(polygon)).toEqual([...verticesOf(polygon), verticesOf(polygon)[0]])
  expect(polygon.polygon.show.getValue(now)).toBe(true)
  expect(polygon.polyline.show.getValue(now)).toBe(true)
  expect(groundPrimitives.size).toBe(0)
  expect(controller.enableInputs).toBe(true)
  expect(service.isDragging).toBe(false)
})

it.each<[string, [number, number][], [number, number], [number, number]]>([
  ['far along the equator', [[-4, -4], [4, -4], [4, 4], [-4, 4]], [35, -4], [-4, -4]],
  ['far at a middle latitude', [[-4, 46], [4, 46], [4, 54], [-4, 54]], [60, 46], [-4, 46]],
  ['across the south pole', [[-15, -75], [15, -75], [12, -68], [-12, -68]], [165, -80], [-15, -75]],
  ['onto the north pole', [[-15, 75], [15, 75], [12, 68], [-12, 68]], [0, 90], [-15, 75]],
  ['across 180 degrees', [[160, 0], [170, 0], [170, 8], [160, 8]], [-172, 3], [160, 0]],
])('keeps the form of a polygon moved %s', (_, vertices, target, grabbed) => {
  const before = vertices.map(([lon, lat]) => at(lon, lat))
  const polygon = polygonEntity(before)
  const { service, onPolygonMoved } = editing(polygon)
  // The grab is on a vertex, on the limit of the inside.
  vi.spyOn(service, 'isOver').mockReturnValue(true)

  service.handleLeftDown(pixel(...grabbed))
  service.handleMouseMove(pixel(...target))
  service.handleLeftUp()

  const after: Cesium.Cartesian3[] = polygon.polygon.hierarchy.getValue(now).positions
  edgesOf(after).forEach((length, i) => expect(length).toBeCloseTo(edgesOf(before)[i], 2))
  // The diagonal, since edges alone do not fix the form.
  expect(Cesium.Cartesian3.distance(after[0], after[2])).toBeCloseTo(Cesium.Cartesian3.distance(before[0], before[2]), 2)
  // The grabbed vertex is under the cursor.
  expect(Cesium.Cartesian3.distance(after[0], at(...target))).toBeLessThan(0.01)
  for (const { longitude } of onPolygonMoved.mock.calls[0][1]) expect(Math.abs(longitude)).toBeLessThanOrEqual(Math.PI)
})

it('puts a polygon dragged back to its start where it was', () => {
  const polygon = polygonEntity(corners)
  const { service } = editing(polygon)
  service.handleLeftDown(pixel(15, 1))
  service.handleMouseMove(pixel(80, 40))
  service.handleMouseMove(pixel(15, 1))
  service.handleLeftUp()
  expect(verticesOf(polygon)).toEqual([[10, 0], [20, 0], [20, 5]])
})

it('puts the vertices on the ellipsoid, whatever the height of the terrain under the cursor', () => {
  const polygon = polygonEntity(corners)
  const { service, onPolygonMoved, viewer } = editing(polygon)
  service.handleLeftDown(pixel(15, 1))
  viewer.scene.pickPosition.mockReturnValue(Cesium.Cartesian3.fromDegrees(50, 1, 6000, Cesium.Ellipsoid.MOON))
  service.handleMouseMove(pixel(50, 1))
  service.handleLeftUp()
  for (const { height } of onPolygonMoved.mock.calls[0][1]) expect(height).toBeCloseTo(0, 3)
})

it('moves the edited circle', () => {
  const circle = circleEntity(at(30, 0))
  const { service, onCircleMoved, groundPrimitives, viewer } = editing(circle)
  const [marker] = viewer.entities.values
  expect(degreesOf(marker.position.getValue(now))).toEqual([30, 0])

  service.handleLeftDown(pixel(30, 0))
  service.handleMouseMove(pixel(33, 2))
  expect(circle.ellipse.show.getValue(now)).toBe(false)
  expect(groundPrimitives.size).toBe(1)
  expect(degreesOf(marker.position.getValue(now))).toEqual([33, 2])
  service.handleLeftUp()

  expect(onCircleMoved).toHaveBeenCalledExactlyOnceWith(circle.id, expect.anything())
  expect(degreesOf(onCircleMoved.mock.calls[0][1])).toEqual([33, 2])
  expect(degreesOf(circle.position.getValue(now))).toEqual([33, 2])
  expect(circle.ellipse.show.getValue(now)).toBe(true)
})

it.each([[33, 2], [30, 89], [-150, -88], [-179, 10], [0, 90]])('outlines a circle dragged to %d, %d at its radius', (lon, lat) => {
  const radius = 100_000
  const circle = circleEntity(at(30, 0), radius)
  const { service, groundPrimitives } = editing(circle)
  service.handleLeftDown(pixel(30, 0))
  service.handleMouseMove(pixel(lon, lat))

  const [outline] = [...groundPrimitives].map((line: any): Cesium.Cartesian3[] => line.geometryInstances.geometry._positions)
  expect(outline.length).toBeGreaterThan(60)
  for (const position of outline) {
    const angle = Cesium.Cartesian3.angleBetween(position, at(lon, lat))
    expect(angle * Cesium.Ellipsoid.MOON.maximumRadius).toBeCloseTo(radius, 0)
    expect(Cesium.Ellipsoid.MOON.cartesianToCartographic(position).height).toBeCloseTo(0, 3)
  }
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
  const { service, controller } = editing(polygonEntity(corners))
  service.handleLeftDown(pixel(12, 4))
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
  expect(viewer.scene.globe.pick).not.toHaveBeenCalled()
})

it('finds a circle up to its radius, and nothing off the globe', () => {
  // 30 km is 0.99 degrees.
  const { service, viewer } = editing(circleEntity(at(30, 0), 30_000))
  expect(service.isOver(pixel(30.9, 0))).toBe(true)
  expect(service.isOver(pixel(30.8, 0.8))).toBe(false)
  viewer.scene.globe.pick.mockReturnValue(undefined)
  expect(service.isOver(pixel(30, 0))).toBe(false)
})

it('moves a shape by its label, or by what shows of a tiny one', () => {
  const circle = circleEntity(at(30, 0), 100)
  const { service, viewer, onCircleMoved } = editing(circle)
  expect(service.isOver(pixel(30.7, 0))).toBe(false)
  viewer.scene.drillPick.mockReturnValue([{ id: new Cesium.Entity() }, { id: circle }])
  service.handleLeftDown(pixel(30.7, 0))
  service.handleMouseMove(pixel(35, 0))
  service.handleLeftUp()
  expect(onCircleMoved).toHaveBeenCalledOnce()

  service.editShape(null)
  expect(service.isDrawnAt(pixel(30.7, 0))).toBe(false)
})

it('moves a circle by its center marker, however small it is', () => {
  const circle = circleEntity(at(30, 0), 100)
  const { service, viewer } = editing(circle)
  const [marker] = viewer.entities.values
  // The marker reaches 6 pixels from the center.
  expect(service.isOver(pixel(30.5, 0))).toBe(true)
  expect(service.isOver(pixel(30.7, 0))).toBe(false)

  // Through a crater rim, the ground under the marker is not its own.
  viewer.scene.drillPick.mockReturnValue([{ id: marker }])
  expect(service.isDrawnAt(pixel(33, 0))).toBe(true)
  viewer.camera.positionWC = Cesium.Cartesian3.multiplyByScalar(at(210, 0), 2, new Cesium.Cartesian3())
  expect(service.isDrawnAt(pixel(33, 0))).toBe(false)
  expect(service.isOver(pixel(30.5, 0))).toBe(false)
})

it('shows the center marker of the edited circle only, in its color', () => {
  const circle = circleEntity(at(30, 0))
  const { service, viewer } = editing(circle)
  const colors = () => viewer.entities.values.map((marker: Cesium.Entity) => marker.point.outlineColor.getValue(now))
  expect(colors()).toEqual([Cesium.Color.CYAN])
  service.editShape(circle, Cesium.Color.RED)
  expect(colors()).toEqual([Cesium.Color.RED])
  const polygon = polygonEntity(corners)
  service.editShape(polygon)
  service.editShape(polygon, Cesium.Color.RED)
  expect(colors()).toEqual([])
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
