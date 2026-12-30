import * as Cesium from 'cesium'
import { loadSkyBox } from './skyBox'

function makeViewer() {
  const scene = { skyBox: undefined as Cesium.SkyBox | undefined, postRender: new Cesium.Event(), requestRender: vi.fn(), cameraUnderground: false }
  return { scene, viewer: { scene } as unknown as Cesium.CesiumWidget }
}

afterEach(() => { vi.restoreAllMocks() })

it('shows each image on its face and requests a render', async () => {
  const fetchImage = vi.spyOn(Cesium.Resource, 'fetchImage')
    .mockImplementation((({ url }: { url: string }) => Promise.resolve({ url, close: vi.fn() })) as never)
  const { scene, viewer } = makeViewer()
  await loadSkyBox(viewer)

  expect(fetchImage).toHaveBeenCalledTimes(6)
  const sources = (scene.skyBox as any).sources
  const files = Object.fromEntries(Object.entries<any>(sources).map(([face, { url }]) => [face, url.match(/(\w+)\.jpg/)[1]]))
  expect(files).toEqual({ positiveX: 'px', negativeX: 'nx', positiveY: 'py', negativeY: 'ny', positiveZ: 'pz', negativeZ: 'nz' })
  expect(scene.requestRender).toHaveBeenCalledTimes(1)
})

it('frees the images after the first render only', async () => {
  const close = vi.fn()
  vi.spyOn(Cesium.Resource, 'fetchImage').mockResolvedValue({ close } as never)
  const { scene, viewer } = makeViewer()
  await loadSkyBox(viewer)
  expect(close).not.toHaveBeenCalled()

  scene.postRender.raiseEvent()
  expect(close).toHaveBeenCalledTimes(6)
  expect(scene.postRender.numberOfListeners).toBe(0)
})

it('keeps the images while the camera is underground, where the sky is not drawn', async () => {
  const close = vi.fn()
  vi.spyOn(Cesium.Resource, 'fetchImage').mockResolvedValue({ close } as never)
  const { scene, viewer } = makeViewer()
  await loadSkyBox(viewer)

  scene.cameraUnderground = true
  scene.postRender.raiseEvent()
  expect(close).not.toHaveBeenCalled()

  scene.cameraUnderground = false
  scene.postRender.raiseEvent()
  expect(close).toHaveBeenCalledTimes(6)
})

it('accepts image elements, which have nothing to close', async () => {
  vi.spyOn(Cesium.Resource, 'fetchImage').mockResolvedValue(new Image() as never)
  const { scene, viewer } = makeViewer()
  await loadSkyBox(viewer)
  expect(() => scene.postRender.raiseEvent()).not.toThrow()
})

it('leaves the sky black when an image fails to load', async () => {
  vi.spyOn(Cesium.Resource, 'fetchImage').mockRejectedValue(new Error('404'))
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { scene, viewer } = makeViewer()
  await loadSkyBox(viewer)

  expect(logged).toHaveBeenCalled()
  expect(scene.skyBox).toBeUndefined()
  expect(scene.requestRender).not.toHaveBeenCalled()
})
