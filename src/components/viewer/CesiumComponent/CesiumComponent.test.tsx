import { act, fireEvent, render } from '@testing-library/react'
import * as Cesium from 'cesium'

const { widget, loadSkyBox, requestRenders, tools } = vi.hoisted(() => ({
  tools: { drawing: null as string | null, isMeasuring: false, edited: null as string | null },
  widget: { current: null as any },
  loadSkyBox: vi.fn(),
  requestRenders: vi.fn(),
}))
vi.mock('cesium/Source/Widgets/CesiumWidget/CesiumWidget.css', () => ({}))
vi.mock('cesium', async importOriginal => {
  const actual = await importOriginal<typeof import('cesium')>()
  return {
    ...actual,
    Globe: class {},
    ImageryLayer: class { imageryProvider = { errorEvent: new actual.Event() } },
    CesiumWidget: vi.fn(function (this: any) {
      Object.assign(this, {
        canvas: document.createElement('canvas'),
        screenSpaceEventHandler: { setInputAction: vi.fn(), removeInputAction: vi.fn() },
        scene: { requestRender: vi.fn(), frameState: {} },
        camera: { moveStart: new actual.Event(), moveEnd: new actual.Event() },
        imageryLayers: { add: vi.fn() },
        entities: new actual.EntityCollection(),
      })
      widget.current = this
    }),
  }
})
vi.mock('./skyBox', () => ({ loadSkyBox }))
vi.mock('utils/requestRenders', () => ({ requestRenders }))
vi.mock('utils/lunarTerrainBounds', () => ({ applyLunarTerrainBounds: vi.fn() }))
const setViewer = vi.fn()
vi.mock('utils/context/ViewerContext', () => ({ useViewer: () => ({ setViewer }) }))
vi.mock('utils/context/FeaturesContext', () => ({ useFeaturesContext: () => ({ activeDrawingTool: tools.drawing, editedFeatureId: tools.edited }) }))
vi.mock('utils/context/MeasurementContext', () => ({ useMeasurementContext: () => ({ isActive: tools.isMeasuring }) }))
vi.mock('services/PointValueService', () => ({ pointValueService: { enableMouseTracking: vi.fn() } }))
vi.mock('services/TerrainService', () => ({ TerrainService: { initializeLocalTerrain: vi.fn().mockResolvedValue({}) } }))
vi.mock('hooks/useMouseTrackingControl', () => ({ useMouseTrackingControl: vi.fn() }))
vi.mock('hooks/useLoadingScreen', () => ({ default: vi.fn() }))
vi.mock('../BottomRightControls/BottomRightControls', () => ({ default: (): null => null }))
vi.mock('../TopRightControls/TopRightControls', () => ({ default: (): null => null }))

import { applyLunarTerrainBounds } from 'utils/lunarTerrainBounds'
import CesiumComponent from './CesiumComponent'

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(tools, { drawing: null, isMeasuring: false, edited: null })
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

/** The component, once its terrain has loaded. */
const show = () => act(async () => render(<CesiumComponent />))

// Creating the viewer starts the download of Earth's terrain heights unless they are
// already set, and a ground primitive built on its first frame stops the globe without them.
it('sets the terrain bounds of the Moon before it creates the viewer', async () => {
  await show()
  expect(applyLunarTerrainBounds).toHaveBeenCalledBefore(Cesium.CesiumWidget as any)
})

it('hides nothing on the lowest ground of the Moon', async () => {
  await show()
  expect(widget.current.scene.frameState.minimumTerrainHeight).toBeLessThan(-9200)
})

it('loads the sky box of the globe', async () => {
  await show()
  expect(loadSkyBox).toHaveBeenCalledExactlyOnceWith(widget.current)
})

it('renders when an entity is added, changed or removed, until it is removed itself', async () => {
  const { unmount } = await show()
  const { entities, scene } = widget.current

  const entity = entities.add({ name: 'a' })
  expect(requestRenders).toHaveBeenLastCalledWith(scene)
  entity.name = 'b'
  expect(requestRenders).toHaveBeenCalledTimes(2)
  entities.remove(entity)
  expect(requestRenders).toHaveBeenCalledTimes(3)

  unmount()
  entities.add({ name: 'c' })
  expect(requestRenders).toHaveBeenCalledTimes(3)
})

it.each([
  ['a drawing tool', { drawing: 'line' }], ['the measurement', { isMeasuring: true }],
])('keeps the crosshair while %s is on', async (_, on) => {
  const { rerender } = await show()
  const { canvas, screenSpaceEventHandler } = widget.current
  const input = (type: Cesium.ScreenSpaceEventType) =>
    screenSpaceEventHandler.setInputAction.mock.calls.find((call: unknown[]) => call[1] === type)[0]()
  /** The cursor at first, on the way back to the globe, during a press and after it. */
  const cursors = () => {
    const seen = [canvas.style.cursor]
    const see = (action: () => void) => {
      action()
      seen.push(canvas.style.cursor)
    }
    act(() => {
      fireEvent.mouseLeave(canvas)
      see(() => fireEvent.mouseEnter(canvas))
    })
    see(() => input(Cesium.ScreenSpaceEventType.LEFT_DOWN))
    see(() => input(Cesium.ScreenSpaceEventType.LEFT_UP))
    return seen
  }
  const idle = ['default', 'default', 'grabbing', 'default']
  expect(cursors()).toEqual(idle)

  Object.assign(tools, on)
  rerender(<CesiumComponent />)
  expect(cursors()).toEqual(Array(4).fill('crosshair'))

  Object.assign(tools, { drawing: null, isMeasuring: false })
  rerender(<CesiumComponent />)
  expect(cursors()).toEqual(idle)
})

it.each([
  ['the default cursor', {}, 'default'], ['the crosshair of the tool that takes over', { isMeasuring: true }, 'crosshair'],
])('shows %s once the edit mode ends', async (_, next, cursor) => {
  tools.edited = 'line'
  const { rerender } = await show()
  // The cursor over a segment of the edited line.
  widget.current.canvas.style.cursor = 'crosshair'
  Object.assign(tools, { edited: null }, next)
  rerender(<CesiumComponent />)
  expect(widget.current.canvas.style.cursor).toBe(cursor)
})
