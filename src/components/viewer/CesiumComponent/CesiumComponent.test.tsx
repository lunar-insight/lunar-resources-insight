import { act, render } from '@testing-library/react'

const { widget, loadSkyBox, requestRenders } = vi.hoisted(() => ({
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
        scene: { requestRender: vi.fn() },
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
vi.mock('utils/context/FeaturesContext', () => ({ useFeaturesContext: () => ({ activeDrawingTool: null as string | null }) }))
vi.mock('services/PointValueService', () => ({ pointValueService: { enableMouseTracking: vi.fn() } }))
vi.mock('services/TerrainService', () => ({ TerrainService: { initializeLocalTerrain: vi.fn().mockResolvedValue({}) } }))
vi.mock('hooks/useMouseTrackingControl', () => ({ useMouseTrackingControl: vi.fn() }))
vi.mock('hooks/useLoadingScreen', () => ({ default: vi.fn() }))
vi.mock('../BottomRightControls/BottomRightControls', () => ({ default: (): null => null }))
vi.mock('../TopRightControls/TopRightControls', () => ({ default: (): null => null }))

import CesiumComponent from './CesiumComponent'

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

/** The component, once its terrain has loaded. */
const show = () => act(async () => render(<CesiumComponent />))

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
