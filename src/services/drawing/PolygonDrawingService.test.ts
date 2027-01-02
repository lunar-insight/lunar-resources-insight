import * as Cesium from 'cesium'
import { PolygonDrawingService } from './PolygonDrawingService'
import { at, degreesOf, fakeGlobe, groundLines, lineColors, pixel, standInsOf } from '../globeTestUtils'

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
  expect(lines()).toEqual([[[10, 0], [20, 0]], [[20, 0], [20, 5]], [[20, 5], [10, 0]]])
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
  expect(service[finish]()).toBe('saved')

  const corners = [[10, 0], [20, 0], [20, 5]]
  const [entity] = viewer.entities.values
  expect(entity.polygon.hierarchy.getValue(now).positions.map(degreesOf)).toEqual(corners)
  expect(entity.polyline.positions.getValue(now).map(degreesOf)).toEqual([...corners, corners[0]])
  expect(entity.polyline.clampToGround.getValue(now)).toBe(true)
  const [labelLon, labelLat] = degreesOf(entity.position.getValue(now))
  expect(labelLon).toBeCloseTo(16.7, 1)
  expect(labelLat).toBeCloseTo(1.7, 1)
  expect(onCreated).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: entity.id, type: 'polygon', entity }))
  expect(onCreated.mock.calls[0][0].metadata.positions.map(degreesOf)).toEqual(corners)
})

/** A press of the button that gives a click. */
const click = (service: PolygonDrawingService, place: Cesium.Cartesian2) => {
  service.handlePress()
  service.handleClick(place)
}

const savedCorners = (viewer: Cesium.CesiumWidget) =>
  viewer.entities.values[0].polygon.hierarchy.getValue(now).positions.map(degreesOf)

describe('with edges that would cross', () => {
  const HOOK = [[10, 0], [20, 0], [20, 5]] as const
  // Its last edge, back to the first corner, crosses the second one. The halves have the same area.
  const FIGURE_EIGHT = [[10, 0], [20, 0], [10, 10], [20, 10]] as const
  const draw = (corners: readonly (readonly [number, number])[]) => {
    const setup = drawing()
    for (const corner of corners) click(setup.service, pixel(...corner))
    return setup
  }
  const CYAN = '#00ffff'
  const PREVIEW = '#00ffff80'
  const RED = '#ff0000'

  it('turns only the edge to the cursor red where a click is refused', () => {
    const { service, groundPrimitives, lines } = draw(HOOK)
    service.handleMouseMove(pixel(15, 3))
    expect(lineColors(groundPrimitives)).toEqual([CYAN, PREVIEW, PREVIEW])
    service.handleMouseMove(pixel(15, -5))
    expect(lines()).toEqual([HOOK, [[20, 5], [15, -5]], [[15, -5], [10, 0]]])
    expect(lineColors(groundPrimitives)).toEqual([CYAN, RED, PREVIEW])

    click(service, pixel(15, -5))
    expect(lines()[0]).toEqual(HOOK)
    expect(lineColors(groundPrimitives)).toEqual([CYAN, RED, PREVIEW])
    service.handleMouseMove(pixel(15, 3))
    expect(lineColors(groundPrimitives)).toEqual([CYAN, PREVIEW, PREVIEW])
  })

  it.each([['crosses an edge', [15, -5]], ['is on an edge', [15, 0]], ['is on the first corner', [10, 0]]] as const)('adds no corner with a click that %s', (_, place) => {
    const { service, viewer } = draw([...HOOK, place])
    expect(service.handleRightClick()).toBe('saved')
    expect(savedCorners(viewer)).toEqual(HOOK)
  })

  it('leaves the edge that closes the polygon free to cross while drawing', () => {
    const { service, groundPrimitives } = draw(FIGURE_EIGHT.slice(0, 3))
    service.handleMouseMove(pixel(20, 10))
    expect(lineColors(groundPrimitives)).toEqual([CYAN, PREVIEW, PREVIEW])
  })

  it.each(['handleRightClick', 'handleDoubleClick'] as const)('goes on after a refused %s, and is saved once the edges are clear', finish => {
    const { service, viewer, onCreated, lines } = draw(FIGURE_EIGHT)
    expect(service[finish]()).toBe('refused')
    expect(onCreated).not.toHaveBeenCalled()
    expect(viewer.entities.values).toHaveLength(0)
    expect(lines()).toEqual([FIGURE_EIGHT, [[20, 10], [10, 0]]])

    service.handleMouseMove(pixel(5, 15))
    click(service, pixel(5, 15))
    expect(service[finish]()).toBe('saved')
    expect(savedCorners(viewer)).toEqual([...FIGURE_EIGHT, [5, 15]])
    expect(onCreated).toHaveBeenCalledOnce()
  })

  it('takes the corner of the second click away from the preview when the double click is refused', () => {
    const { service, lines } = draw([...FIGURE_EIGHT, [20.1, 10]])
    expect(lines()[0]).toHaveLength(5)
    expect(service.handleDoubleClick()).toBe('refused')
    expect(lines()).toEqual([FIGURE_EIGHT, [[20, 10], [10, 0]]])
  })

  it.each<[string, [number, number][]]>([
    ['both clicks are', [[15, -5], [15, -5]]],
    ['the first click is', [[15, -0.5], [15, 0.5]]],
  ])('goes on without the corner of a double click when %s refused', (_, clicks) => {
    const { service, viewer, lines, onCreated } = draw([...HOOK, ...clicks])
    expect(service.handleDoubleClick()).toBe('refused')
    expect(onCreated).not.toHaveBeenCalled()
    expect(lines()[0]).toEqual(HOOK)

    for (let i = 0; i < 2; i++) click(service, pixel(15, 4))
    expect(service.handleDoubleClick()).toBe('saved')
    expect(savedCorners(viewer)).toEqual([...HOOK, [15, 4]])
  })

  it('goes on when the first click of the double click slipped and the second is refused', () => {
    const { service } = draw(HOOK)
    // Cesium reports no click when the mouse slips during it.
    service.handlePress()
    click(service, pixel(15, -5))
    expect(service.handleDoubleClick()).toBe('refused')
  })

  it('saves the corner of a double click whose second click slips to a refused place', () => {
    const { service, viewer } = draw([...HOOK, [15, 0.5], [15, -0.5]])
    expect(service.handleDoubleClick()).toBe('saved')
    expect(savedCorners(viewer)).toEqual([...HOOK, [15, 0.5]])
  })

  it.each<[string, [number, number][]]>([
    ['on', [[10, 0], [10, 0]]],
    ['a few pixels beside', [[10.4, -0.2], [10.4, -0.2]]],
    ['beside, with a slip,', [[10.4, -0.2], [11.2, 0.2]]],
  ])('closes the polygon with a double click %s its first corner', (_, clicks) => {
    const { service, viewer } = draw([...HOOK, ...clicks])
    expect(service.handleDoubleClick()).toBe('saved')
    expect(savedCorners(viewer)).toEqual(HOOK)
  })

  it.each<[string, [number, number][]]>([
    ['on', [[20, 5], [20, 5]]],
    ['a pixel outside', [[20.1, 5], [20.1, 5]]],
    ['outside, with a slip,', [[20.1, 5], [21.2, 5]]],
  ])('closes the polygon with a double click %s its last corner', (_, clicks) => {
    const { service, viewer } = draw([...HOOK, ...clicks])
    expect(service.handleDoubleClick()).toBe('saved')
    expect(savedCorners(viewer)).toEqual(HOOK)
  })

  it('closes the polygon with a double click that is refused beside its last corner', () => {
    // The last corner is a few pixels from the first edge, and the clicks are on its other side.
    const { service, viewer } = draw([[10, 0], [20, 0], [20, 5], [15, 0.2], [15, -0.2], [15, -0.2]])
    expect(service.handleDoubleClick()).toBe('saved')
    expect(savedCorners(viewer)).toEqual([[10, 0], [20, 0], [20, 5], [15, 0.2]])
  })

  it.each<[string, (readonly [number, number])[], [number, number]]>([
    ['the last one, over an edge', [...HOOK, [15, 0.5]], [15, -0.6]],
    ['the first one, over an edge', [...HOOK], [11, -0.5]],
    ['the last one, with a closing edge that crosses', [...HOOK], [21.1, 5]],
  ])('goes on after a double click for a new corner about 11 pixels from %s', (_, corners, place) => {
    const { service, onCreated } = draw([...corners, place, place])
    expect(service.handleDoubleClick()).toBe('refused')
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('adds no corner when a refused double click on the last one is repeated', () => {
    const { service, lines } = draw(FIGURE_EIGHT)
    for (const lon of [20.1, 20.2, 19.9]) {
      for (let i = 0; i < 2; i++) click(service, pixel(lon, 10))
      expect(service.handleDoubleClick()).toBe('refused')
      expect(lines()).toEqual([FIGURE_EIGHT, [[20, 10], [10, 0]]])
    }
  })

  it('does not take a click for one on the first corner when that corner is behind the globe', () => {
    const { service, viewer } = draw(HOOK)
    for (let i = 0; i < 2; i++) click(service, pixel(10.4, -0.2))
    viewer.camera.positionWC = at(-170, 0)
    Cesium.Cartesian3.multiplyByScalar(viewer.camera.positionWC, 1000, viewer.camera.positionWC)
    expect(service.handleDoubleClick()).toBe('refused')
  })

  it('draws around a pole', () => {
    const { service, viewer } = draw([[0, 80], [90, 75], [180, 80], [-90, 60]])
    expect(service.handleRightClick()).toBe('saved')
    expect(savedCorners(viewer)).toHaveLength(4)
  })

  it('refuses a figure eight over 180 degrees', () => {
    const { service } = draw([[170, 0], [190, 0], [170, 10], [190, 10]])
    expect(service.handleRightClick()).toBe('refused')
  })
})

it('adds no corner with the second click of a double click that moved by a pixel', () => {
  const { service, viewer, lines } = drawing()
  for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5), pixel(19.9, 5)]) click(service, corner)
  service.handleDoubleClick()
  expect(savedCorners(viewer)).toEqual([[10, 0], [20, 0], [20, 5]])
  expect(lines()).toEqual([[[10, 0], [20, 0], [20, 5], [10, 0]]])
})

it('adds no corner with a double click whose two clicks each slip by a few pixels', () => {
  const { service, viewer } = drawing()
  for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5), pixel(19.1, 5)]) click(service, corner)
  service.handleDoubleClick()
  expect(savedCorners(viewer)).toEqual([[10, 0], [20, 0], [20, 5]])
})

it('keeps the corner of a double click on the place an older corner had on screen before the globe moved', () => {
  const { service, viewer } = drawing()
  for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5)]) click(service, corner)
  viewer.scene.cartesianToCanvasCoordinates.mockReturnValue(pixel(60, 40))
  click(service, pixel(19.9, 5))
  service.handleDoubleClick()
  expect(savedCorners(viewer)).toEqual([[10, 0], [20, 0], [20, 5], [19.9, 5]])
})

it.each([
  ['a right click', [pixel(19.9, 5)], 'handleRightClick'],
  ['a double click that did not move', [pixel(19.9, 5), pixel(19.9, 5)], 'handleDoubleClick'],
] as const)('keeps two corners placed a pixel apart when %s finishes the polygon', (_, clicks, finish) => {
  const { service, viewer } = drawing()
  for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5), ...clicks]) click(service, corner)
  service[finish]()
  expect(savedCorners(viewer)).toEqual([[10, 0], [20, 0], [20, 5], [19.9, 5]])
})

it('keeps the corner of a double click whose first click missed the globe', () => {
  const { service, viewer } = drawing()
  click(service, pixel(10, 0))
  click(service, pixel(20, 0))
  viewer.scene.pickPosition.mockReturnValueOnce(undefined)
  click(service, pixel(20, 5))
  click(service, pixel(19.9, 5))
  service.handleDoubleClick()
  expect(savedCorners(viewer)).toEqual([[10, 0], [20, 0], [19.9, 5]])
})

it('keeps the corner of a double click whose first click slipped', () => {
  const { service, viewer } = drawing()
  for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5)]) click(service, corner)
  // Cesium reports no click when the mouse slips during it.
  service.handlePress()
  click(service, pixel(19.1, 5))
  service.handleDoubleClick()
  expect(savedCorners(viewer)).toEqual([[10, 0], [20, 0], [20, 5], [19.1, 5]])
})

describe('with time between the clicks', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('adds no corner with the second click of a double click that a busy page handles late', () => {
    const { service, viewer } = drawing()
    for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5)]) click(service, corner)
    vi.advanceTimersByTime(5000)
    click(service, pixel(19.9, 5))
    service.handleDoubleClick()
    expect(savedCorners(viewer)).toEqual([[10, 0], [20, 0], [20, 5]])
  })

  it('keeps two corners placed a pixel apart when Cesium does not report the second click of the double click', () => {
    const { service, viewer } = drawing()
    for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5), pixel(19.9, 5)]) click(service, corner)
    service.handlePress()
    vi.advanceTimersByTime(1)
    service.handleDoubleClick()
    expect(savedCorners(viewer)).toHaveLength(4)
  })
})

it('keeps two corners placed a pixel apart when the double click that finishes misses the globe', () => {
  const { service, viewer } = drawing()
  for (const corner of [pixel(10, 0), pixel(20, 0), pixel(20, 5), pixel(19.9, 5)]) click(service, corner)
  viewer.scene.pickPosition.mockReturnValue(undefined)
  click(service, pixel(90, 0))
  click(service, pixel(90, 0))
  service.handleDoubleClick()
  expect(savedCorners(viewer)).toHaveLength(4)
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
  expect(service.handleRightClick()).toBe('cancelled')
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
