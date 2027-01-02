import * as Cesium from 'cesium'
import { VertexEditingService } from './VertexEditingService'
import { at, degreesOf, fakeGlobe, groundLines, lineEntity, pixel, polygonEntity } from './globeTestUtils'
import { polygonLabelPosition } from './drawing/labelPosition'

const now = Cesium.JulianDate.now()

describe('VertexEditingService.pickMarker', () => {
  const pickMarker = (id: unknown) => {
    const { viewer } = fakeGlobe()
    viewer.scene.pick.mockReturnValue(id === undefined ? undefined : { id })
    return VertexEditingService.pickMarker(viewer, pixel(20, 0))
  }
  const entity = (lon: number, properties?: Record<string, unknown>) => new Cesium.Entity({ position: at(lon, 0), properties })

  it('finds a vertex marker', () => {
    const marker = entity(20, { _isVertexMarker: true })
    expect(pickMarker(marker)).toBe(marker)
  })

  it('finds a marker that Cesium does not pick, up to its outline', () => {
    const { viewer } = fakeGlobe(-2000)
    const marker = viewer.entities.add(entity(20, { _isVertexMarker: true }))
    viewer.entities.add(entity(20.1))
    expect(VertexEditingService.pickMarker(viewer, pixel(20.5, -2))).toBe(marker)
    expect(VertexEditingService.pickMarker(viewer, pixel(20.7, -2))).toBeNull()
  })

  it('finds a marker drawn over the edge of the globe', () => {
    const { viewer } = fakeGlobe()
    const marker = entity(20, { _isVertexMarker: true })
    viewer.scene.globe.pick.mockReturnValue(undefined)
    viewer.scene.pick.mockReturnValue({ id: marker })
    expect(VertexEditingService.pickMarker(viewer, pixel(20, 0))).toBe(marker)
  })

  it('leaves anything else, and a marker behind the globe', () => {
    for (const id of [undefined, 'not an entity', entity(20), entity(20, { other: true }), entity(200, { _isVertexMarker: true })]) {
      expect(pickMarker(id)).toBeNull()
    }
  })
})

function editing(vertices = [at(10, 0), at(20, 0), at(30, 0)], terrainHeight = 0) {
  const globe = fakeGlobe(terrainHeight)
  const onShapeUpdated = vi.fn()
  const onEdgesCross = vi.fn()
  const service = new VertexEditingService(onShapeUpdated, onEdgesCross)
  const line = lineEntity(vertices)
  service.setViewer(globe.viewer)
  service.editShape(line)
  const markers = () => globe.viewer.entities.values.filter(entity => entity.properties?.hasProperty('_isVertexMarker'))
  const vertexList = () => line.polyline.positions.getValue(now).map(degreesOf)
  const isShown = () => line.polyline.show?.getValue(now) ?? true
  return { ...globe, service, line, onShapeUpdated, onEdgesCross, markers, vertexList, isShown }
}
const placeOf = (entity: Cesium.Entity) => degreesOf(entity.position.getValue(now))

describe('the markers', () => {
  it('show the vertices of the edited line, in its color', () => {
    const { service, line, markers, viewer } = editing()
    expect(markers().map(placeOf)).toEqual([[10, 0], [20, 0], [30, 0]])

    service.editShape(line, Cesium.Color.RED)
    expect(markers().map(marker => marker.point.outlineColor.getValue(now))).toEqual(Array(3).fill(Cesium.Color.RED))

    service.editShape(lineEntity([at(0, 0), at(5, 0)]))
    expect(markers().map(placeOf)).toEqual([[0, 0], [5, 0]])
    service.editShape(null)
    expect(viewer.entities.values).toHaveLength(0)
  })
})

describe('a drag', () => {
  it('moves a vertex and saves the line once dropped', () => {
    const { service, onShapeUpdated, vertexList, markers, isShown, controller, groundPrimitives } = editing()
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
    expect(onShapeUpdated).toHaveBeenCalledTimes(1)
    expect(onShapeUpdated.mock.calls[0][1].map(degreesOf)).toEqual(vertexList())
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

  it('keeps the label of the line halfway along it when a vertex is moved, added and deleted', () => {
    const { service, line } = editing()
    const dragTo = (from: Cesium.Cartesian2, to: Cesium.Cartesian2) => {
      service.handleLeftDown(from)
      service.handleMouseMove(to)
      service.handleLeftUp()
    }
    dragTo(pixel(30, 0), pixel(40, 0))
    expect(placeOf(line)).toEqual([25, 0])
    dragTo(pixel(30, 0), pixel(40, 10))
    expect(placeOf(line)[0]).toBeGreaterThan(25)
    service.handleRightClick(pixel(40, 10))
    expect(placeOf(line)).toEqual([25, 0])
    service.handleRightClick(pixel(40, 0))
    expect(placeOf(line)).toEqual([15, 0])
  })

  it('takes a vertex whose marker shows through the terrain in front of it', () => {
    const { service, vertexList, markers, viewer } = editing()
    viewer.scene.pick.mockReturnValue({ id: markers()[0] })
    service.handleLeftDown(pixel(10, 3))
    service.handleMouseMove(pixel(10, 6))
    service.handleLeftUp()
    expect(vertexList()).toEqual([[10, 6], [20, 0], [30, 0]])
  })

  it('shows the grab over a marker that shows through the terrain in front of it', () => {
    const { service, markers, viewer } = editing()
    viewer.scene.pick.mockReturnValue({ id: markers()[0] })
    expect(service.handleHover(pixel(10, 3))).toBe('grab')
    viewer.scene.pick.mockReturnValue(undefined)
    expect(service.handleHover(pixel(10, 5))).toBeNull()
  })

  it('takes the nearest of two vertices', () => {
    const { service, vertexList } = editing([at(10, 0), at(10.3, 0), at(30, 0)])
    service.handleLeftDown(pixel(10.25, 0))
    service.handleMouseMove(pixel(12, 5))
    service.handleLeftUp()
    expect(vertexList()).toEqual([[10, 0], [12, 5], [30, 0]])
  })

  it('away from the line is left to the camera', () => {
    const { service, controller, onShapeUpdated } = editing()
    service.handleLeftDown(pixel(20, 20))
    service.handleMouseMove(pixel(25, 20))
    service.handleLeftUp()
    expect(controller.enableInputs).toBe(true)
    expect(onShapeUpdated).not.toHaveBeenCalled()
  })

  it.each([['a vertex', 20], ['a segment', 26]])('that does not move from %s changes nothing', (_, lon) => {
    const { service, onShapeUpdated, vertexList, markers, viewer, controller } = editing()
    service.handleLeftDown(pixel(lon, 0))
    service.handleMouseMove(pixel(lon, 0.2))
    viewer.scene.pickPosition.mockReturnValue(undefined)
    service.handleMouseMove(pixel(lon, 90))
    service.handleLeftUp()
    expect(onShapeUpdated).not.toHaveBeenCalled()
    expect(vertexList()).toHaveLength(3)
    expect(markers()).toHaveLength(3)
    expect(controller.enableInputs).toBe(true)
  })

  it('is undone when editing stops', () => {
    const { service, onShapeUpdated, vertexList, isShown, viewer, controller, groundPrimitives } = editing()
    service.handleLeftDown(pixel(26, 0))
    service.handleMouseMove(pixel(26, 5))
    service.editShape(null)
    service.handleLeftUp()
    expect(onShapeUpdated).not.toHaveBeenCalled()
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
    service.editShape(null)
    expect(viewer.entities.values).toHaveLength(0)
  })

  it('finds nothing on a line behind the globe or out of the view', () => {
    const { service, viewer } = editing()
    viewer.scene.cartesianToCanvasCoordinates.mockReturnValue(undefined)
    expect(service.handleHover(pixel(20, 0))).toBeNull()

    const hidden = editing()
    Cesium.Cartesian3.negate(hidden.viewer.camera.positionWC, hidden.viewer.camera.positionWC)
    expect(hidden.service.handleHover(pixel(20, 0))).toBeNull()
  })

  it('finds nothing off the globe', () => {
    const { service, viewer, controller } = editing()
    viewer.scene.globe.pick.mockReturnValue(undefined)
    expect(service.handleHover(pixel(20, 0))).toBeNull()
    expect(service.handleLeftDown(pixel(20, 0))).toBe(false)
    expect(controller.enableInputs).toBe(true)
  })

  // The line shows 20 pixels from its place at height 0.
  it.each([[-2000, -2], [2000, 2]])('follows a line on terrain at %i m', (terrainHeight, shift) => {
    const { service, viewer, markers } = editing(undefined, terrainHeight)
    expect(service.handleHover(pixel(20, shift))).toBe('grab')
    expect(service.handleHover(pixel(13, shift))).toBe('crosshair')
    const preview = viewer.entities.values.find(entity => !markers().includes(entity))
    expect(placeOf(preview)).toEqual([13, 0])
    expect(service.handleHover(pixel(13, shift + 0.9))).toBe('crosshair')
    expect(service.handleHover(pixel(13, shift + 1.1))).toBeNull()
    expect(service.handleHover(pixel(13, 0))).toBeNull()
  })

  it('finds an edge that goes behind the globe', () => {
    const { service, viewer } = editing([at(10, 0), at(20, 0)])
    // From 10 km up, the horizon is 6 degrees away.
    viewer.camera.positionWC = Cesium.Cartesian3.fromDegrees(12, 0, 10_000, Cesium.Ellipsoid.MOON)
    expect(service.handleHover(pixel(17, 0.9))).toBe('crosshair')
    // A place on the ground hides what is past the horizon.
    expect(service.handleHover(pixel(19, 0))).toBeNull()
  })

  it('finds a vertex and an edge on a rim above the camera', () => {
    const { service, viewer } = editing(undefined, 2000)
    viewer.camera.positionWC = Cesium.Cartesian3.fromDegrees(19, 0, -1000, Cesium.Ellipsoid.MOON)
    expect(service.handleHover(pixel(20, 2))).toBe('grab')
    expect(service.handleHover(pixel(17, 2))).toBe('crosshair')
  })

  it('deletes a vertex stored above the camera', () => {
    const { service, viewer, markers, vertexList } = editing(undefined, -2500)
    viewer.camera.positionWC = Cesium.Cartesian3.fromDegrees(19, 0, -1000, Cesium.Ellipsoid.MOON)
    expect(service.handleHover(pixel(20, -2.5))).toBe('grab')
    expect(service.handleHover(pixel(17, -2.5))).toBe('crosshair')
    viewer.scene.pick.mockReturnValue({ id: markers()[1] })
    service.handleRightClick(pixel(20, -2.5))
    expect(vertexList()).toHaveLength(2)
  })

  it('measures the distance on screen, where the nearest ground is not the nearest pixel', () => {
    const { service, viewer } = editing([at(10, 0), at(20, 10)])
    // A view close to the horizon flattens the latitudes 5 times.
    viewer.scene.globe.pick.mockImplementation(({ x, y }) => at(x / 10, y / 2))
    viewer.scene.cartesianToCanvasCoordinates.mockImplementation(position => {
      const [lon, lat] = degreesOf(position)
      return new Cesium.Cartesian2(lon * 10, lat * 2)
    })
    // On screen, the line rises 20 pixels over 100. The nearest ground alone is 15 pixels away.
    expect(service.handleHover(new Cesium.Cartesian2(150, 19))).toBe('crosshair')
    expect(service.handleHover(new Cesium.Cartesian2(150, 23))).toBeNull()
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
    const { service, viewer, markers, vertexList, onShapeUpdated } = editing()
    viewer.scene.pick.mockReturnValue({ id: markers()[1] })
    service.handleRightClick(pixel(20, 0))
    expect(vertexList()).toEqual([[10, 0], [30, 0]])
    expect(markers()).toHaveLength(2)
    expect(onShapeUpdated).toHaveBeenCalledTimes(1)

    // The last two vertices stay.
    viewer.scene.pick.mockReturnValue({ id: markers()[1] })
    service.handleRightClick(pixel(30, 0))
    expect(vertexList()).toHaveLength(2)
  })

  it('leaves anything else', () => {
    const { service, viewer, vertexList, markers } = editing()
    service.handleRightClick(pixel(20, 5))
    viewer.scene.pick.mockReturnValue({ id: markers()[1] })
    service.handleLeftDown(pixel(20, 0))
    service.handleRightClick(pixel(20, 0))
    expect(vertexList()).toHaveLength(3)
  })
})

it('does nothing without a line', () => {
  const { service, viewer, controller } = editing()
  service.editShape(null)
  service.handleLeftDown(pixel(20, 0))
  service.handleMouseMove(pixel(20, 5))
  service.handleLeftUp()
  service.handleRightClick(pixel(20, 0))
  expect(service.handleHover(pixel(20, 0))).toBeNull()
  expect(viewer.scene.pick).not.toHaveBeenCalled()
  expect(controller.enableInputs).toBe(true)
})

describe('a polygon', () => {
  const corners = [at(10, 0), at(30, 0), at(30, 10), at(10, 10)]
  function editingPolygon(vertices = corners) {
    const setup = editing()
    const polygon = polygonEntity(vertices)
    setup.service.editShape(polygon)
    const vertexList = () => polygon.polygon.hierarchy.getValue(now).positions.map(degreesOf)
    const outline = () => polygon.polyline.positions.getValue(now).map(degreesOf)
    const isShown = () => [polygon.polygon, polygon.polyline].map(part => part.show?.getValue(now) ?? true)
    return { ...setup, polygon, vertexList, outline, isShown }
  }

  it('has one marker for each vertex, which follow it when it is moved', () => {
    const { service, markers } = editingPolygon()
    expect(markers().map(placeOf)).toEqual([[10, 0], [30, 0], [30, 10], [10, 10]])
    service.moveMarkers([at(11, 1), at(31, 1), at(31, 11), at(11, 11)])
    expect(markers().map(placeOf)).toEqual([[11, 1], [31, 1], [31, 11], [11, 11]])
  })

  it('moves a vertex, and its outline and its label with it', () => {
    const { service, polygon, onShapeUpdated, vertexList, outline, isShown, groundPrimitives } = editingPolygon()
    expect(service.handleLeftDown(pixel(10, 0))).toBe(true)
    service.handleMouseMove(pixel(5, -5))
    expect(isShown()).toEqual([false, false])
    expect(groundLines(groundPrimitives)).toEqual([[[5, -5], [30, 0], [30, 10], [10, 10], [5, -5]]])

    service.handleLeftUp()
    expect(vertexList()).toEqual([[5, -5], [30, 0], [30, 10], [10, 10]])
    expect(outline()).toEqual([...vertexList(), [5, -5]])
    expect(placeOf(polygon)).toEqual(degreesOf(polygonLabelPosition([at(5, -5), at(30, 0), at(30, 10), at(10, 10)])))
    expect(isShown()).toEqual([true, true])
    expect(onShapeUpdated).toHaveBeenCalledExactlyOnceWith(polygon, expect.any(Array))
    expect(onShapeUpdated.mock.calls[0][1].map(degreesOf)).toEqual(vertexList())
  })

  it.each<[string, [number, number], number]>([['an edge', [30, 5], 2], ['the edge that closes it', [10, 5], 4]])('adds a vertex on %s', (_, place, index) => {
    const { service, vertexList, markers } = editingPolygon()
    expect(service.handleHover(pixel(...place))).toBe('crosshair')
    expect(service.handleLeftDown(pixel(...place))).toBe(true)
    service.handleMouseMove(pixel(20, 5))
    service.handleLeftUp()
    expect(vertexList()).toHaveLength(5)
    expect(vertexList()[index]).toEqual([20, 5])
    expect(markers()).toHaveLength(5)
  })

  it.each<[number, string, number]>([[10.55, 'grab', 4], [10.65, 'crosshair', 5]])('does what the cursor shows on an edge at %d degrees, near a corner', (lon, cursor, count) => {
    const { service, viewer, markers, vertexList } = editingPolygon()
    viewer.scene.pick.mockReturnValue({ id: markers()[0] })
    expect(service.handleHover(pixel(lon, 0))).toBe(cursor)
    service.handleLeftDown(pixel(lon, 0))
    service.handleMouseMove(pixel(12, -5))
    service.handleLeftUp()
    expect(vertexList()).toHaveLength(count)
  })

  it('leaves a press on its inside', () => {
    const { service, controller } = editingPolygon()
    expect(service.handleHover(pixel(20, 5))).toBeNull()
    expect(service.handleLeftDown(pixel(20, 5))).toBe(false)
    expect(controller.enableInputs).toBe(true)
  })

  it.each<[string, Cesium.Cartesian3[], [number, number], [number, number]]>([
    ['small', [at(15, 0), at(16.8, 0), at(16.8, 1.8), at(15, 1.8)], [15.9, 0.9], [15.9, 0]],
    ['thin', [at(10, 0), at(30, 0), at(30, 1), at(10, 1)], [20, 0.5], [20, 0]],
    // 10 pixels wide: the marker under the cursor leaves the press to the inside.
    ['tiny and thin', [at(15, 0), at(17, 0), at(16, 0.4)], [16, 0.13], [15.7, 0]],
    ['tiny', [at(15, 0), at(16, 0), at(16, 1), at(15, 1)], [15.5, 0.5], [15.5, 0]],
  ])('keeps an inside to move it from when it is %s on screen', (size, vertices, middle, edge) => {
    const { service, viewer, markers } = editingPolygon(vertices)
    if (size.startsWith('tiny')) viewer.scene.pick.mockReturnValue({ id: markers()[0] })
    expect(service.handleHover(pixel(...middle))).toBeNull()
    expect(service.handleLeftDown(pixel(...middle))).toBe(false)
    expect(service.handleHover(pixel(...edge))).toBe('crosshair')
  })

  it('catches a vertex around its marker from outside a tiny polygon', () => {
    const { service, vertexList } = editingPolygon([at(15, 0), at(16, 0), at(16, 1), at(15, 1)])
    expect(service.handleHover(pixel(14.7, -0.3))).toBe('grab')
    service.handleLeftDown(pixel(14.7, -0.3))
    service.handleMouseMove(pixel(14, -2))
    service.handleLeftUp()
    expect(vertexList()).toEqual([[14, -2], [16, 0], [16, 1], [15, 1]])
  })

  it('keeps an inside when it is thin and goes behind the globe', () => {
    const { service, viewer } = editingPolygon([at(10, 0), at(30, 0), at(30, 1.5), at(10, 1.5)])
    // From 10 km up, the horizon is 6 degrees away.
    viewer.camera.positionWC = Cesium.Cartesian3.fromDegrees(12, 0, 10_000, Cesium.Ellipsoid.MOON)
    expect(service.handleHover(pixel(13, 0.75))).toBeNull()
    expect(service.handleHover(pixel(13, 0.2))).toBe('crosshair')
    expect(service.handleHover(pixel(13, -0.9))).toBe('crosshair')
  })

  it('has its edges caught when they cross', () => {
    // Two lobes of the same size, whose signed areas cancel out.
    const { service } = editingPolygon([at(10, 0), at(30, 10), at(30, 0), at(10, 10)])
    expect(service.handleHover(pixel(30, 5))).toBe('crosshair')
    expect(service.handleHover(pixel(29.3, 5))).toBe('crosshair')
    expect(service.handleHover(pixel(27, 5))).toBeNull()
  })

  it('leaves a press on a marker that shows through the globe', () => {
    const { service, viewer, markers, vertexList } = editingPolygon()
    Cesium.Cartesian3.negate(viewer.camera.positionWC, viewer.camera.positionWC)
    viewer.scene.pick.mockReturnValue({ id: markers()[0] })
    expect(service.handleLeftDown(pixel(10, 0))).toBe(false)
    service.handleRightClick(pixel(10, 0))
    expect(vertexList()).toHaveLength(4)
  })

  it('takes a marker drawn over the edge of the globe', () => {
    const { service, viewer, markers } = editingPolygon()
    viewer.scene.globe.pick.mockReturnValue(undefined)
    viewer.scene.pick.mockReturnValue({ id: markers()[0] })
    expect(service.handleLeftDown(pixel(10, 0))).toBe(true)
  })

  it('has its edges caught when it goes behind the globe', () => {
    const { service, viewer } = editingPolygon()
    // From 10 km up, the horizon is 6 degrees away.
    viewer.camera.positionWC = Cesium.Cartesian3.fromDegrees(12, 0, 10_000, Cesium.Ellipsoid.MOON)
    expect(service.handleHover(pixel(13, 0.9))).toBe('crosshair')
  })

  it('keeps at least three vertices', () => {
    const { service, viewer, markers, vertexList, onShapeUpdated } = editingPolygon()
    const deleteFirst = () => {
      viewer.scene.pick.mockReturnValue({ id: markers()[0] })
      service.handleRightClick(pixel(10, 0))
    }
    deleteFirst()
    expect(vertexList()).toEqual([[30, 0], [30, 10], [10, 10]])
    deleteFirst()
    expect(vertexList()).toHaveLength(3)
    expect(onShapeUpdated).toHaveBeenCalledTimes(1)
  })

  it.each<[string, [number, number], [number, number]]>([
    ['a vertex moved', [10, 0], [40, 5]],
    ['a vertex added', [20, 0], [20, 15]],
  ])('undoes %s over another edge, and says so', (_, from, to) => {
    const { service, markers, vertexList, onShapeUpdated, onEdgesCross, isShown } = editingPolygon()
    const before = vertexList()
    service.handleLeftDown(pixel(...from))
    service.handleMouseMove(pixel(...to))
    expect(onEdgesCross).not.toHaveBeenCalled()
    service.handleLeftUp()
    expect(onEdgesCross).toHaveBeenCalledOnce()
    expect(onShapeUpdated).not.toHaveBeenCalled()
    expect(vertexList()).toEqual(before)
    expect(markers().map(placeOf)).toEqual(before)
    expect(isShown()).toEqual([true, true])
  })

  it('keeps a vertex whose deletion makes edges cross, and says so', () => {
    // The corner at 20°E 12°N takes the outline around the one at 20°E 8°N.
    const { service, markers, vertexList, onShapeUpdated, onEdgesCross } = editingPolygon([at(10, 0), at(30, 0), at(20, 12), at(10, 10), at(20, 8)])
    service.handleRightClick(pixel(20, 12))
    expect(onEdgesCross).toHaveBeenCalledOnce()
    expect(onShapeUpdated).not.toHaveBeenCalled()
    expect(vertexList()).toHaveLength(5)
    expect(markers()).toHaveLength(5)
  })

  it('keeps an area', () => {
    const { service, viewer, markers, vertexList, onShapeUpdated, isShown } = editingPolygon([at(10, 0), at(20, 0), at(30, 0), at(20, 5)])
    viewer.scene.pick.mockReturnValue({ id: markers()[3] })
    service.handleRightClick(pixel(20, 5))
    expect(vertexList()).toHaveLength(4)

    service.handleLeftDown(pixel(20, 5))
    service.handleMouseMove(pixel(25, 0))
    service.handleLeftUp()
    expect(vertexList()[3]).toEqual([20, 5])
    expect(markers().map(placeOf)).toEqual(vertexList())
    expect(isShown()).toEqual([true, true])
    expect(onShapeUpdated).not.toHaveBeenCalled()
  })
})
