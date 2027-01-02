import * as Cesium from 'cesium'
import type { Feature } from 'components/navigation/FeaturesSection/types'
import { FeatureDrawingService } from './FeatureDrawingService'
import { at, circleEntity, degreesOf, fakeGlobe, groundLines, lineEntity, pixel, polygonEntity } from './globeTestUtils'

const { LEFT_CLICK, LEFT_DOUBLE_CLICK, LEFT_DOWN, LEFT_UP, MOUSE_MOVE, RIGHT_CLICK } = Cesium.ScreenSpaceEventType

const featureOf = (type: Feature['type'], entity: Cesium.Entity): Feature => ({
  id: entity.id, type, name: type, entity, color: '#FF0000FF', metadata: { createdAt: new Date(0) }, inspectorOpen: false, visible: true,
})

function globeWithService() {
  const globe = fakeGlobe()
  const service = new FeatureDrawingService() as any
  const callbacks = { created: vi.fn(), cancelled: vi.fn(), line: vi.fn(), polygon: vi.fn(), circle: vi.fn(), radius: vi.fn(), edgesCross: vi.fn(), pointRemoved: vi.fn() }
  service.setViewer(globe.viewer)
  service.setCallbacks(callbacks.created, callbacks.cancelled, callbacks.line, callbacks.polygon, callbacks.circle, callbacks.radius, callbacks.edgesCross, callbacks.pointRemoved)
  const input = (type: Cesium.ScreenSpaceEventType, position: Cesium.Cartesian2) =>
    service.handler.getInputAction(type)({ position, endPosition: position })
  const drag = (from: Cesium.Cartesian2, to: Cesium.Cartesian2) => {
    input(LEFT_DOWN, from)
    const isCameraOn = globe.controller.enableInputs
    input(MOUSE_MOVE, to)
    input(LEFT_UP, to)
    return { isCameraOn }
  }
  return { ...globe, service, callbacks, input, drag, cursor: () => globe.viewer.canvas.style.cursor }
}

const polygon = () => featureOf('polygon', polygonEntity([at(5, -10), at(35, -10), at(35, 10), at(5, 10)]))
const circle = () => featureOf('circle', circleEntity(at(15, 0)))
const line = () => featureOf('line', lineEntity([at(10, 0), at(20, 0), at(30, 0)]))

describe('outside edit mode', () => {
  it.each([['polygon', polygon], ['circle', circle], ['line', line]])('a drag that starts on a %s turns the globe', (_, make) => {
    const { viewer, drag, input, callbacks, cursor } = globeWithService()
    const { entity } = make()
    viewer.scene.pick.mockReturnValue({ id: entity })

    expect(drag(pixel(15, 0), pixel(25, 0)).isCameraOn).toBe(true)
    input(LEFT_DOWN, pixel(15, 0))
    input(LEFT_UP, pixel(15, 0))
    input(RIGHT_CLICK, pixel(20, 0))

    expect(callbacks.line).not.toHaveBeenCalled()
    expect(callbacks.polygon).not.toHaveBeenCalled()
    expect(callbacks.circle).not.toHaveBeenCalled()
    expect(cursor()).toBe('')
  })
})

describe('in edit mode', () => {
  it.each([['polygon', polygon], ['circle', circle]] as const)('a drag moves the edited %s', (type, make) => {
    const { service, drag, callbacks } = globeWithService()
    const feature = make()
    service.editFeature(feature)
    expect(drag(pixel(15, 0), pixel(25, 0)).isCameraOn).toBe(false)
    expect(callbacks[type]).toHaveBeenCalledExactlyOnceWith(feature.id, expect.anything())
  })

  it('a drag from a vertex or an edge of the edited polygon edits it, and a drag from its inside moves it', () => {
    const { service, viewer, drag, input, callbacks, cursor } = globeWithService()
    const feature = featureOf('polygon', polygonEntity([at(10, 0), at(30, 0), at(30, 10), at(10, 10)]))
    const saved = () => callbacks.polygon.mock.lastCall[1].map(degreesOf)
    service.editFeature(feature)

    drag(pixel(30, 10), pixel(32, 12))
    expect(saved()).toEqual([[10, 0], [30, 0], [32, 12], [10, 10]])
    drag(pixel(20, 0), pixel(20, -4))
    expect(saved()).toEqual([[10, 0], [20, -4], [30, 0], [32, 12], [10, 10]])

    const markers = () => viewer.entities.values.map((marker: Cesium.Entity) => degreesOf(marker.position.getValue(Cesium.JulianDate.now())))
    drag(pixel(20, 5), pixel(25, 5))
    expect(callbacks.polygon).toHaveBeenCalledTimes(3)
    expect(saved()).toHaveLength(5)
    expect(markers()).toEqual(saved())

    input(MOUSE_MOVE, pixel(...(saved()[0] as [number, number])))
    expect(cursor()).toBe('grab')
  })

  it('says that the edges of the edited polygon would cross', () => {
    const { service, drag, callbacks } = globeWithService()
    service.editFeature(featureOf('polygon', polygonEntity([at(10, 0), at(30, 0), at(30, 10), at(10, 10)])))
    drag(pixel(10, 0), pixel(40, 5))
    expect(callbacks.edgesCross).toHaveBeenCalledExactlyOnceWith(false)
    expect(callbacks.polygon).not.toHaveBeenCalled()
  })

  it('a drag from the rim of the edited circle resizes it, and a drag from its center moves it', () => {
    const { service, drag, input, callbacks, cursor } = globeWithService()
    const feature = featureOf('two-point-circle', circleEntity(at(20, 0), 150_000))
    service.editFeature(feature)
    input(MOUSE_MOVE, pixel(24.9, 0))
    expect(cursor()).toBe('ew-resize')
    input(MOUSE_MOVE, pixel(20, 0))
    expect(cursor()).toBe('grab')

    expect(drag(pixel(24.9, 0), pixel(28, 0)).isCameraOn).toBe(false)
    expect(callbacks.radius).toHaveBeenCalledExactlyOnceWith(feature.id, expect.closeTo(242_590, -2))
    expect(callbacks.circle).not.toHaveBeenCalled()
    drag(pixel(20, 0), pixel(30, 0))
    expect(callbacks.circle).toHaveBeenCalledExactlyOnceWith(feature.id, expect.anything())
    expect(callbacks.radius).toHaveBeenCalledOnce()
    service.editFeature(null)
  })

  it('resizes a circle when nothing listens', () => {
    const { viewer } = fakeGlobe()
    const service = new FeatureDrawingService() as any
    const feature = featureOf('circle', circleEntity(at(20, 0), 150_000))
    service.setViewer(viewer)
    service.editFeature(feature)
    service.handler.getInputAction(LEFT_DOWN)({ position: pixel(24.9, 0) })
    service.handler.getInputAction(MOUSE_MOVE)({ endPosition: pixel(28, 0) })
    service.handler.getInputAction(LEFT_UP)()
    expect(feature.entity.ellipse.semiMajorAxis.getValue(Cesium.JulianDate.now())).toBeCloseTo(242_590, -2)
  })

  it.each([['line', line], ['polygon', polygon]])('changes a %s when nothing listens', (_, make) => {
    const { viewer } = fakeGlobe()
    const service = new FeatureDrawingService() as any
    const feature = make()
    service.setViewer(viewer)
    service.editFeature(feature)
    const firstVertex = () => degreesOf(feature.entity.polyline.positions.getValue(Cesium.JulianDate.now())[0])
    const [lon, lat] = firstVertex()
    service.handler.getInputAction(LEFT_DOWN)({ position: pixel(lon, lat) })
    service.handler.getInputAction(MOUSE_MOVE)({ endPosition: pixel(lon + 1, lat + 1) })
    service.handler.getInputAction(LEFT_UP)()
    expect(firstVertex()).toEqual([lon + 1, lat + 1])
  })

  it('a drag that starts on another shape turns the globe', () => {
    const { service, viewer, drag, callbacks } = globeWithService()
    service.editFeature(polygon())
    const other = featureOf('circle', circleEntity(at(50, 0)))
    viewer.scene.pick.mockReturnValue({ id: other.entity })
    expect(drag(pixel(50, 0), pixel(55, 0)).isCameraOn).toBe(true)
    expect(callbacks.polygon).not.toHaveBeenCalled()
    expect(callbacks.circle).not.toHaveBeenCalled()
  })

  it('a drag moves a vertex of the edited line, and a right click deletes one', () => {
    const { service, viewer, drag, input, callbacks } = globeWithService()
    const feature = line()
    service.editFeature(feature)
    drag(pixel(20, 0), pixel(20, 5))
    expect(callbacks.line).toHaveBeenCalledTimes(1)
    viewer.scene.pick.mockReturnValue({ id: viewer.entities.values[0] })
    input(RIGHT_CLICK, pixel(10, 0))
    expect(callbacks.line).toHaveBeenCalledTimes(2)
  })

  it.each(['SHIFT', 'CTRL', 'ALT'] as const)('a drag ends when the button is released with %s held', key => {
    const { service, input, callbacks, controller } = globeWithService()
    const feature = polygon()
    service.editFeature(feature)
    input(LEFT_DOWN, pixel(15, 0))
    input(MOUSE_MOVE, pixel(25, 0))
    service.handler.getInputAction(LEFT_UP, Cesium.KeyboardEventModifier[key])()
    expect(callbacks.polygon).toHaveBeenCalledTimes(1)
    expect(controller.enableInputs).toBe(true)
  })

  it('changes nothing once editing stops', () => {
    const { service, drag, callbacks } = globeWithService()
    const feature = polygon()
    service.editFeature(feature)
    service.editFeature(null)
    expect(drag(pixel(15, 0), pixel(25, 0)).isCameraOn).toBe(true)
    expect(callbacks.polygon).not.toHaveBeenCalled()
  })

  it('shows the grab cursor over the edited shape only', () => {
    const { service, input, cursor } = globeWithService()
    service.editFeature(polygon())
    input(MOUSE_MOVE, pixel(15, 1))
    expect(cursor()).toBe('grab')
    input(MOUSE_MOVE, pixel(40, 1))
    expect(cursor()).toBe('default')

    input(LEFT_DOWN, pixel(15, 1))
    input(MOUSE_MOVE, pixel(16, 1))
    expect(cursor()).toBe('grabbing')
  })

  it('shows the grab cursor over the label of the edited shape', () => {
    const { service, viewer, input, cursor } = globeWithService()
    const feature = circle()
    service.editFeature(feature)
    // Each move tells where the mouse is, however soon it follows the last one.
    for (const [picked, shown] of [[[], 'default'], [[{ id: feature.entity }], 'grab'], [[], 'default']] as const) {
      viewer.scene.drillPick.mockReturnValue([...picked])
      input(MOUSE_MOVE, pixel(15, 5))
      expect(cursor()).toBe(shown)
    }
  })

  it('shows the cursors of the edited line', () => {
    const { service, input, cursor } = globeWithService()
    service.editFeature(line())
    input(MOUSE_MOVE, pixel(20, 0))
    expect(cursor()).toBe('grab')
    input(MOUSE_MOVE, pixel(20, 20))
    expect(cursor()).toBe('default')
  })

  it('takes over from a drawing tool', () => {
    const { service, callbacks } = globeWithService()
    service.startDrawing('polygon')
    service.editFeature(polygon())
    expect(callbacks.cancelled).toHaveBeenCalledTimes(1)
  })

  it('needs a globe, and starts again on a new one', () => {
    const service = new FeatureDrawingService() as any
    expect(() => service.editFeature(polygon())).not.toThrow()
    const { viewer } = fakeGlobe()
    service.setViewer(viewer)
    service.setViewer(viewer)
    service.editFeature(line())
    expect(viewer.entities.values).toHaveLength(3)
    const next = fakeGlobe().viewer
    service.setViewer(next)
    service.editFeature(line())
    expect(next.entities.values).toHaveLength(3)
    service.destroy()
    expect(next.entities.values).toHaveLength(0)
  })
})

describe('the end of a drawing', () => {
  const TRIANGLE = [pixel(10, 0), pixel(20, 0), pixel(20, 5)]
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it.each([
    ['line', RIGHT_CLICK], ['line', LEFT_DOUBLE_CLICK], ['polygon', RIGHT_CLICK], ['polygon', LEFT_DOUBLE_CLICK],
  ] as const)('saves a %s, or cancels it when it is only a point (input %i)', (tool, finish) => {
    const { service, callbacks, input } = globeWithService()
    service.startDrawing(tool)
    TRIANGLE.forEach(corner => input(LEFT_CLICK, corner))
    input(finish, TRIANGLE[2])
    expect(callbacks.created).toHaveBeenCalledOnce()
    expect(callbacks.cancelled).not.toHaveBeenCalled()

    service.startDrawing(tool)
    input(LEFT_CLICK, TRIANGLE[0])
    input(finish, TRIANGLE[0])
    expect(callbacks.created).toHaveBeenCalledOnce()
    expect(callbacks.cancelled).toHaveBeenCalledOnce()
    // The globe takes presses again.
    expect(service.handler.getInputAction(LEFT_DOWN)).toBeDefined()
  })

  it.each([RIGHT_CLICK, LEFT_DOUBLE_CLICK])('goes on with a polygon whose edges cross, and says so (input %i)', finish => {
    const { service, callbacks, input } = globeWithService()
    service.startDrawing('polygon')
    for (const corner of [pixel(10, 0), pixel(20, 0), pixel(10, 10), pixel(20, 10)]) input(LEFT_CLICK, corner)
    input(finish, pixel(20, 10))
    expect(callbacks.edgesCross).toHaveBeenCalledExactlyOnceWith(true)
    expect(callbacks.created).not.toHaveBeenCalled()
    expect(callbacks.cancelled).not.toHaveBeenCalled()

    input(LEFT_CLICK, pixel(5, 15))
    input(finish, pixel(5, 15))
    expect(callbacks.created).toHaveBeenCalledOnce()
    expect(callbacks.edgesCross).toHaveBeenCalledOnce()
  })

  it('refuses crossing edges when nothing listens', () => {
    const { viewer } = fakeGlobe()
    const service = new FeatureDrawingService() as any
    service.setViewer(viewer)
    service.startDrawing('polygon')
    for (const position of [pixel(10, 0), pixel(20, 0), pixel(10, 10), pixel(20, 10)]) service.handler.getInputAction(LEFT_CLICK)({ position })
    service.handler.getInputAction(RIGHT_CLICK)()
    expect(viewer.entities.values).toHaveLength(0)
    service.cancelDrawing()

    service.editFeature(featureOf('polygon', polygonEntity([at(10, 0), at(30, 0), at(30, 10), at(10, 10)])))
    service.handler.getInputAction(LEFT_DOWN)({ position: pixel(10, 0) })
    service.handler.getInputAction(MOUSE_MOVE)({ endPosition: pixel(40, 5) })
    expect(() => service.handler.getInputAction(LEFT_UP)()).not.toThrow()
  })

  it.each([undefined, Cesium.KeyboardEventModifier.SHIFT])('keeps the last vertex when the first click of the double click slipped (modifier: %s)', modifier => {
    const { service, callbacks, input } = globeWithService()
    const click = (place: Cesium.Cartesian2) => {
      input(LEFT_DOWN, place)
      input(LEFT_CLICK, place)
    }
    const saved = () => callbacks.created.mock.lastCall[0].metadata.positions.map(degreesOf)
    for (const tool of ['line', 'polygon']) {
      service.startDrawing(tool)
      TRIANGLE.forEach(click)
      service.handler.getInputAction(LEFT_DOWN, modifier)()
      click(pixel(19.1, 5))
      input(LEFT_DOUBLE_CLICK, pixel(19.1, 5))
      expect(saved()).toEqual([[10, 0], [20, 0], [20, 5], [19.1, 5]])

      service.startDrawing(tool)
      TRIANGLE.forEach(click)
      click(pixel(19.1, 5))
      input(LEFT_DOUBLE_CLICK, pixel(19.1, 5))
      expect(saved()).toEqual([[10, 0], [20, 0], [20, 5]])
    }
  })
})

describe('a right click with a circle tool', () => {
  const [first, second] = [pixel(10, 0), pixel(20, 0)]

  it.each([
    ['circle', []], ['circle', [first]],
    ['two-point-circle', []], ['two-point-circle', [first]],
    ['three-point-circle', []], ['three-point-circle', [first]], ['three-point-circle', [first, second]],
  ])('removes the unfinished %s and leaves the tool (clicks: %j)', (tool, clicks) => {
    const { service, viewer, groundPrimitives, callbacks, input } = globeWithService()
    service.startDrawing(tool)
    clicks.forEach(place => input(LEFT_CLICK, place))
    input(MOUSE_MOVE, pixel(20, 5))
    expect(viewer.entities.values.length > 0).toBe(clicks.length > 0)

    input(RIGHT_CLICK, pixel(20, 5))
    expect(viewer.entities.values).toHaveLength(0)
    expect(groundPrimitives.size).toBe(0)
    expect(callbacks.cancelled).toHaveBeenCalledOnce()
    expect(callbacks.created).not.toHaveBeenCalled()
    // The globe takes presses again.
    expect(service.handler.getInputAction(LEFT_DOWN)).toBeDefined()
  })
})

describe('a tool picked during a drawing', () => {
  const escape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))

  it.each(['line', 'polygon', 'circle', 'two-point-circle', 'three-point-circle'])('removes the unfinished %s and stays on', tool => {
    const { service, viewer, groundPrimitives, callbacks, input } = globeWithService()
    service.startDrawing(tool)
    input(LEFT_CLICK, pixel(10, 0))
    input(MOUSE_MOVE, pixel(20, 0))
    expect(groundPrimitives.size + viewer.entities.values.length).toBeGreaterThan(0)

    service.startDrawing('point')
    expect(groundPrimitives.size).toBe(0)
    expect(viewer.entities.values).toHaveLength(0)
    expect(callbacks.cancelled).not.toHaveBeenCalled()
    input(LEFT_CLICK, pixel(20, 5))
    expect(callbacks.created).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'point' }))
  })

  it('leaves one Escape listener, which goes with the tool', () => {
    const { service, callbacks } = globeWithService()
    service.startDrawing('line')
    service.startDrawing('polygon')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    expect(callbacks.cancelled).not.toHaveBeenCalled()
    escape()
    escape()
    expect(callbacks.cancelled).toHaveBeenCalledOnce()
  })
})

describe('Backspace during a drawing', () => {
  const backspace = (target: EventTarget = window, init: KeyboardEventInit = {}) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, ...init }))
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it('takes back a corner that makes the edges cross, and the polygon can be saved', () => {
    const { service, callbacks, input } = globeWithService()
    service.startDrawing('polygon')
    for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5), pixel(20.1, 5)]) input(LEFT_CLICK, corner)
    input(RIGHT_CLICK, pixel(20.1, 5))
    expect(callbacks.edgesCross).toHaveBeenCalledOnce()

    backspace()
    expect(callbacks.pointRemoved).toHaveBeenCalledExactlyOnceWith(3)
    input(RIGHT_CLICK, pixel(20.1, 5))
    expect(callbacks.created.mock.lastCall[0].metadata.positions.map(degreesOf)).toEqual([[10, 0], [20, 0], [20, 5]])
    backspace()
    expect(callbacks.pointRemoved).toHaveBeenCalledOnce()
  })

  it.each(['line', 'polygon'])('draws the preview of a %s from the point before to the cursor', tool => {
    const { service, groundPrimitives, input } = globeWithService()
    service.startDrawing(tool)
    input(LEFT_CLICK, pixel(10, 0))
    input(LEFT_CLICK, pixel(20, 0))
    // Cesium reuses the event of a move.
    const movement = { endPosition: pixel(15, 3) }
    service.handler.getInputAction(MOUSE_MOVE)(movement)
    Cesium.Cartesian2.clone(pixel(0, 0), movement.endPosition)
    backspace()
    expect(groundLines(groundPrimitives)).toEqual([[[10, 0], [15, 3]]])
  })

  it.each(['line', 'polygon'])('removes every point of a %s, and the tool stays on', tool => {
    const { service, callbacks, groundPrimitives, input } = globeWithService()
    service.startDrawing(tool)
    input(LEFT_CLICK, pixel(10, 0))
    input(LEFT_CLICK, pixel(20, 0))
    input(MOUSE_MOVE, pixel(15, 3))
    backspace()
    backspace()
    backspace()
    expect(callbacks.pointRemoved.mock.calls).toEqual([[1], [0]])
    expect(groundPrimitives.size).toBe(0)
    input(MOUSE_MOVE, pixel(16, 3))
    expect(groundPrimitives.size).toBe(0)
    expect(callbacks.cancelled).not.toHaveBeenCalled()

    for (const place of [pixel(0, 0), pixel(5, 0), pixel(5, 5)]) input(LEFT_CLICK, place)
    input(RIGHT_CLICK, pixel(5, 5))
    expect(callbacks.created.mock.lastCall[0].metadata.positions.map(degreesOf)).toEqual([[0, 0], [5, 0], [5, 5]])
  })

  it('does nothing in a text field, while the key is held down, or with a circle', () => {
    const { service, callbacks, input } = globeWithService()
    service.startDrawing('line')
    input(LEFT_CLICK, pixel(10, 0))
    const field = document.body.appendChild(document.createElement('input'))
    backspace(field)
    field.remove()
    backspace(window, { repeat: true })
    expect(callbacks.pointRemoved).not.toHaveBeenCalled()
    backspace(document.body)
    expect(callbacks.pointRemoved).toHaveBeenCalledOnce()

    service.startDrawing('circle')
    input(LEFT_CLICK, pixel(10, 0))
    backspace()
    expect(callbacks.pointRemoved).toHaveBeenCalledOnce()
  })

  it('removes a point when nothing listens', () => {
    const service = new FeatureDrawingService() as any
    service.setViewer(fakeGlobe().viewer)
    service.startDrawing('line')
    service.handler.getInputAction(LEFT_CLICK)({ position: pixel(10, 0) })
    backspace()
    expect(service.lineDrawingService.removeLastPoint()).toBeNull()
  })

  it.each(['line', 'polygon'])('does not take the next click for the second of a double click on the removed point of a %s', tool => {
    const { service, callbacks, input } = globeWithService()
    const click = (place: Cesium.Cartesian2) => {
      input(LEFT_DOWN, place)
      input(LEFT_CLICK, place)
    }
    service.startDrawing(tool)
    for (const place of [pixel(10, 0), pixel(20, 0), pixel(20, 5)]) click(place)
    backspace()
    click(pixel(20.1, 5))
    input(LEFT_DOUBLE_CLICK, pixel(20.1, 5))
    expect(callbacks.created.mock.lastCall[0].metadata.positions.map(degreesOf)).toEqual([[10, 0], [20, 0], [20.1, 5]])
  })
})

it('keeps the point tool on after a click off the globe', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { service, viewer, callbacks, input } = globeWithService()
  service.startDrawing('point')
  viewer.scene.pickPosition.mockReturnValueOnce(undefined)
  input(LEFT_CLICK, pixel(10, 0))
  expect(callbacks.created).not.toHaveBeenCalled()
  input(LEFT_CLICK, pixel(10, 0))
  expect(callbacks.created).toHaveBeenCalledOnce()
  // The globe takes presses again.
  expect(service.handler.getInputAction(LEFT_DOWN)).toBeDefined()
  warn.mockRestore()
})

it('needs only the callbacks of a drawing', () => {
  const service = new FeatureDrawingService() as any
  const [created, cancelled] = [vi.fn(), vi.fn()]
  service.setViewer(fakeGlobe().viewer)
  service.setCallbacks(created, cancelled)
  service.startDrawing('line')
  service.handler.getInputAction(LEFT_CLICK)({ position: pixel(10, 0) })
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }))
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  expect(cancelled).toHaveBeenCalledOnce()
  expect(created).not.toHaveBeenCalled()
})

it.each([[true, true], [true, false], [false, true]])('draws with the features shown: %s, and the labels: %s', (showFeatures, showLabels) => {
  const { service, callbacks, input } = globeWithService()
  service.setVisibility(showFeatures, showLabels)
  service.startDrawing('line')
  input(LEFT_CLICK, pixel(10, 0))
  input(LEFT_CLICK, pixel(20, 0))
  input(RIGHT_CLICK, pixel(20, 0))
  const { entity } = callbacks.created.mock.lastCall[0]
  const now = Cesium.JulianDate.now()
  expect(entity.polyline.show.getValue(now)).toBe(showFeatures)
  expect(entity.label.show.getValue(now)).toBe(showFeatures && showLabels)
})

it('needs a globe to start a tool', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  new FeatureDrawingService().startDrawing('line')
  expect(error).toHaveBeenCalledOnce()
  error.mockRestore()
})

describe('renders of what is drawn', () => {
  const cursor = new Cesium.Cartesian2(1, 1)

  function drawing(tool: string) {
    const service = new FeatureDrawingService() as any
    const requestRender = vi.fn()
    service.setViewer({
      canvas: document.createElement('canvas'),
      entities: new Cesium.EntityCollection(),
      scene: { requestRender, pickPosition: () => at(10, 20), globe: { ellipsoid: Cesium.Ellipsoid.MOON } },
    })
    service.startDrawing(tool)
    return { service, requestRender }
  }

  it('renders the preview on a click and on each move of the cursor', () => {
    const { service, requestRender } = drawing('circle')
    service.handler.getInputAction(LEFT_CLICK)({ position: cursor })
    expect(requestRender).toHaveBeenCalledTimes(1)
    service.handler.getInputAction(MOUSE_MOVE)({ endPosition: cursor })
    expect(requestRender).toHaveBeenCalledTimes(2)
  })

  it('renders once the drawing is cancelled, so its preview goes', () => {
    const { service, requestRender } = drawing('circle')
    service.cancelDrawing()
    expect(requestRender).toHaveBeenCalledTimes(1)
  })

  it('closes without a globe', () => {
    expect(() => new FeatureDrawingService().destroy()).not.toThrow()
  })
})
