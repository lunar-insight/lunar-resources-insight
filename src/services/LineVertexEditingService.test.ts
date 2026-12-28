import * as Cesium from 'cesium'
import { LineVertexEditingService } from './LineVertexEditingService'
import { at, degreesOf, fakeGlobe, lineEntity, pixel } from './globeTestUtils'

const now = Cesium.JulianDate.now()
const picked = (properties?: Record<string, unknown>) => ({ id: new Cesium.Entity({ properties }) })

describe('LineVertexEditingService.isVertexMarker', () => {
  it('recognizes a vertex marker', () => {
    expect(LineVertexEditingService.isVertexMarker(picked({ _isVertexMarker: true }))).toBe(true)
  })

  it('rejects anything else', () => {
    expect(LineVertexEditingService.isVertexMarker(undefined)).toBe(false)
    expect(LineVertexEditingService.isVertexMarker({ id: 'not an entity' })).toBe(false)
    expect(LineVertexEditingService.isVertexMarker(picked())).toBe(false)
    expect(LineVertexEditingService.isVertexMarker(picked({ other: true }))).toBe(false)
    expect(LineVertexEditingService.isVertexMarker(picked({ _isVertexMarker: false }))).toBe(false)
  })
})

function editing(vertices = [at(10, 0), at(20, 0), at(30, 0)]) {
  const globe = fakeGlobe()
  const onLineUpdated = vi.fn()
  const service = new LineVertexEditingService(onLineUpdated)
  const line = lineEntity(vertices)
  service.setViewer(globe.viewer)
  service.editLine(line)
  const markers = () => globe.viewer.entities.values.filter(entity => LineVertexEditingService.isVertexMarker({ id: entity }))
  const vertexList = () => line.polyline.positions.getValue(now).map(degreesOf)
  const isShown = () => line.polyline.show?.getValue(now) ?? true
  return { ...globe, service, line, onLineUpdated, markers, vertexList, isShown }
}
const placeOf = (entity: Cesium.Entity) => degreesOf(entity.position.getValue(now))

describe('the markers', () => {
  it('show the vertices of the edited line, in its color', () => {
    const { service, line, markers, viewer } = editing()
    expect(markers().map(placeOf)).toEqual([[10, 0], [20, 0], [30, 0]])

    service.editLine(line, Cesium.Color.RED)
    expect(markers().map(marker => marker.point.outlineColor.getValue(now))).toEqual(Array(3).fill(Cesium.Color.RED))

    service.editLine(lineEntity([at(0, 0), at(5, 0)]))
    expect(markers().map(placeOf)).toEqual([[0, 0], [5, 0]])
    service.editLine(null)
    expect(viewer.entities.values).toHaveLength(0)
  })
})

describe('a drag', () => {
  it('moves a vertex and saves the line once dropped', () => {
    const { service, onLineUpdated, vertexList, markers, isShown, controller, groundPrimitives } = editing()
    service.handleLeftDown(pixel(20, 0))
    expect(controller.enableInputs).toBe(false)
    service.handleMouseMove(pixel(20, 2))
    service.handleMouseMove(pixel(20, 4))
    expect(groundPrimitives.size).toBe(1)
    expect(isShown()).toBe(false)
    expect(placeOf(markers()[1])).toEqual([20, 4])
    expect(vertexList()).toEqual([[10, 0], [20, 0], [30, 0]])

    service.handleLeftUp()
    expect(vertexList()).toEqual([[10, 0], [20, 4], [30, 0]])
    expect(onLineUpdated).toHaveBeenCalledTimes(1)
    expect(onLineUpdated.mock.calls[0][1].map(degreesOf)).toEqual(vertexList())
    expect(markers().map(placeOf)).toEqual(vertexList())
    expect(isShown()).toBe(true)
    expect(groundPrimitives.size).toBe(0)
    expect(controller.enableInputs).toBe(true)
  })

  it('from a segment adds a vertex', () => {
    const { service, vertexList, markers } = editing()
    service.handleLeftDown(pixel(26, 0))
    service.handleMouseMove(pixel(26, 3))
    expect(markers()).toHaveLength(4)
    service.handleMouseMove(pixel(26, 5))
    service.handleLeftUp()
    expect(vertexList()).toEqual([[10, 0], [20, 0], [26, 5], [30, 0]])
  })

  it('takes a vertex whose marker is drawn away from it by the terrain', () => {
    const { service, vertexList, markers, viewer } = editing()
    viewer.scene.pick.mockReturnValue({ id: markers()[0] })
    service.handleLeftDown(pixel(10, 3))
    service.handleMouseMove(pixel(10, 6))
    service.handleLeftUp()
    expect(vertexList()).toEqual([[10, 6], [20, 0], [30, 0]])
  })

  it('takes the nearest of two vertices', () => {
    const { service, vertexList } = editing([at(10, 0), at(10.3, 0), at(30, 0)])
    service.handleLeftDown(pixel(10.25, 0))
    service.handleMouseMove(pixel(12, 5))
    service.handleLeftUp()
    expect(vertexList()).toEqual([[10, 0], [12, 5], [30, 0]])
  })

  it('away from the line is left to the camera', () => {
    const { service, controller, onLineUpdated } = editing()
    service.handleLeftDown(pixel(20, 20))
    service.handleMouseMove(pixel(25, 20))
    service.handleLeftUp()
    expect(controller.enableInputs).toBe(true)
    expect(onLineUpdated).not.toHaveBeenCalled()
  })

  it.each([['a vertex', 20], ['a segment', 26]])('that does not move from %s changes nothing', (_, lon) => {
    const { service, onLineUpdated, vertexList, markers, viewer, controller } = editing()
    service.handleLeftDown(pixel(lon, 0))
    service.handleMouseMove(pixel(lon, 0.2))
    viewer.scene.pickPosition.mockReturnValue(undefined)
    service.handleMouseMove(pixel(lon, 90))
    service.handleLeftUp()
    expect(onLineUpdated).not.toHaveBeenCalled()
    expect(vertexList()).toHaveLength(3)
    expect(markers()).toHaveLength(3)
    expect(controller.enableInputs).toBe(true)
  })

  it('is undone when editing stops', () => {
    const { service, onLineUpdated, vertexList, isShown, viewer, controller, groundPrimitives } = editing()
    service.handleLeftDown(pixel(26, 0))
    service.handleMouseMove(pixel(26, 5))
    service.editLine(null)
    service.handleLeftUp()
    expect(onLineUpdated).not.toHaveBeenCalled()
    expect(vertexList()).toHaveLength(3)
    expect(isShown()).toBe(true)
    expect(viewer.entities.values).toHaveLength(0)
    expect(groundPrimitives.size).toBe(0)
    expect(controller.enableInputs).toBe(true)
  })
})

describe('the hover', () => {
  it('offers to grab a vertex, and to add one on a segment', () => {
    const { service, viewer, markers } = editing()
    expect(service.handleHover(pixel(20, 0.1))).toBe('grab')
    expect(viewer.entities.values).toHaveLength(3)

    expect(service.handleHover(pixel(13, 0.5))).toBe('crosshair')
    const preview = viewer.entities.values.find(entity => !markers().includes(entity))
    expect(placeOf(preview)).toEqual([13, 0])
    expect(service.handleHover(pixel(17, 0.5))).toBe('crosshair')
    expect(placeOf(preview)).toEqual([17, 0])

    expect(service.handleHover(pixel(20, 20))).toBeNull()
    expect(viewer.entities.values).toHaveLength(3)
  })

  it('shows the grab during a drag', () => {
    const { service } = editing()
    service.handleLeftDown(pixel(20, 0))
    expect(service.handleHover(pixel(20, 0))).toBe('grabbing')
  })

  it('takes its preview away when editing stops', () => {
    const { service, viewer } = editing()
    service.handleHover(pixel(13, 0.5))
    service.editLine(null)
    expect(viewer.entities.values).toHaveLength(0)
  })

  it('finds nothing on a line behind the globe', () => {
    const { service, viewer } = editing()
    viewer.scene.cartesianToCanvasCoordinates.mockReturnValue(undefined)
    expect(service.handleHover(pixel(20, 0))).toBeNull()
  })

  it('finds a segment of no length', () => {
    const { service, viewer } = editing([at(10, 0), at(20, 0)])
    // The camera looks along the line, which shows as one point.
    viewer.scene.cartesianToCanvasCoordinates.mockReturnValue(pixel(15, 0))
    expect(service.handleHover(pixel(15, 0.8))).toBe('crosshair')
  })
})

describe('a right click', () => {
  it('deletes the vertex under it', () => {
    const { service, viewer, markers, vertexList, onLineUpdated } = editing()
    viewer.scene.pick.mockReturnValue({ id: markers()[1] })
    service.handleRightClick(pixel(20, 0))
    expect(vertexList()).toEqual([[10, 0], [30, 0]])
    expect(markers()).toHaveLength(2)
    expect(onLineUpdated).toHaveBeenCalledTimes(1)

    // The last two vertices stay.
    viewer.scene.pick.mockReturnValue({ id: markers()[1] })
    service.handleRightClick(pixel(30, 0))
    expect(vertexList()).toHaveLength(2)
  })

  it('leaves anything else', () => {
    const { service, viewer, vertexList, markers } = editing()
    service.handleRightClick(pixel(20, 0))
    viewer.scene.pick.mockReturnValue({ id: markers()[1] })
    service.handleLeftDown(pixel(20, 0))
    service.handleRightClick(pixel(20, 0))
    expect(vertexList()).toHaveLength(3)
  })
})

it('does nothing without a line', () => {
  const { service, viewer, controller } = editing()
  service.editLine(null)
  service.handleLeftDown(pixel(20, 0))
  service.handleMouseMove(pixel(20, 5))
  service.handleLeftUp()
  service.handleRightClick(pixel(20, 0))
  expect(service.handleHover(pixel(20, 0))).toBeNull()
  expect(viewer.scene.pick).not.toHaveBeenCalled()
  expect(controller.enableInputs).toBe(true)
})
