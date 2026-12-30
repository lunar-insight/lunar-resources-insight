import * as Cesium from 'cesium'
import { act, cleanup, render, screen } from '@testing-library/react'

const { requestRenders } = vi.hoisted(() => ({ requestRenders: vi.fn() }))
vi.mock('utils/requestRenders', () => ({ requestRenders }))
vi.mock('cesium', async importOriginal => ({
  ...await importOriginal<object>(),
  LabelCollection: class {
    show = true
    labels: object[] = []
    add(label: object) { this.labels.push(label); return label }
    remove(label: object) { this.labels = this.labels.filter(other => other !== label) }
  },
}))
const viewerRef: { viewer: unknown } = { viewer: null }
vi.mock('utils/context/ViewerContext', () => ({ useViewer: () => viewerRef }))

import ViewerOptionsSection from './ViewerOptionsSection'

function makeViewer() {
  const position = Cesium.Cartesian3.fromDegrees(0, 0, 5_000_000, Cesium.Ellipsoid.MOON)
  const direction = Cesium.Cartesian3.normalize(Cesium.Cartesian3.negate(position, new Cesium.Cartesian3()), new Cesium.Cartesian3())
  return {
    scene: {
      requestRender: vi.fn(),
      globe: { ellipsoid: Cesium.Ellipsoid.MOON, tilesLoaded: true },
      primitives: { add: vi.fn() },
    },
    camera: {
      position, direction, up: Cesium.Cartesian3.UNIT_Z,
      positionCartographic: { height: 5_000_000 },
      frustum: new Cesium.PerspectiveFrustum({ fov: 1, aspectRatio: 1, near: 1, far: 1e10 }),
      changed: new Cesium.Event(), moveEnd: new Cesium.Event(),
    },
  }
}

const passTime = () => act(() => vi.advanceTimersByTimeAsync(300))
const toggleNames = async () => {
  act(() => screen.getByRole('checkbox', { name: /Show lunar names/ }).click())
  await passTime()
}

let viewer: ReturnType<typeof makeViewer>
const names = () => viewer.scene.primitives.add.mock.calls[0][0] as { show: boolean; labels: { text: string }[] }

async function show(rows: [string, number, number, number][]) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => rows }))
  viewer = makeViewer()
  viewerRef.viewer = viewer
  render(<ViewerOptionsSection />)
  await passTime()
}

beforeEach(async () => {
  vi.useFakeTimers()
  requestRenders.mockClear()
  await show([['Oceanus', 0, 0, 2500]])
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('renders the lunar names once they are placed', () => {
  expect(names().labels.map(({ text }) => text)).toEqual(['Oceanus'])
  expect(requestRenders).toHaveBeenCalledExactlyOnceWith(viewer.scene)
})

it('renders long lists of names in steps', async () => {
  cleanup()
  await show(Array.from({ length: 65 }, (_, i) => [`Mare ${i}`, i / 10, 0, 2500]))
  expect(names().labels).toHaveLength(65)
  // After 30 and after 60 names.
  expect(viewer.scene.requestRender).toHaveBeenCalledTimes(2)
})

it('renders when the lunar names are hidden, then shown', async () => {
  await toggleNames()
  expect(names().show).toBe(false)
  expect(viewer.scene.requestRender).toHaveBeenCalledTimes(1)

  await toggleNames()
  expect(names().show).toBe(true)
  expect(viewer.scene.requestRender).toHaveBeenCalledTimes(2)
  expect(requestRenders).toHaveBeenCalledTimes(2)
})
