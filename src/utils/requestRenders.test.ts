import * as Cesium from 'cesium'
import { requestRenders } from './requestRenders'

const makeScene = () => ({ postRender: new Cesium.Event(), requestRender: vi.fn() })
const run = (scene: ReturnType<typeof makeScene>) => requestRenders(scene as unknown as Cesium.Scene)

/** Renders for as long as the scene asks to, and counts the renders. */
function renderWhileRequested(scene: ReturnType<typeof makeScene>) {
  let renders = 0
  while (scene.requestRender.mock.calls.length > 0) {
    scene.requestRender.mockClear()
    renders += 1
    scene.postRender.raiseEvent()
  }
  return renders
}

it('renders three times, then lets the scene idle', () => {
  const scene = makeScene()
  run(scene)
  expect(renderWhileRequested(scene)).toBe(3)
  expect(scene.postRender.numberOfListeners).toBe(0)
})

it('counts again from the last of several calls, with one listener', () => {
  const scene = makeScene()
  run(scene)
  scene.postRender.raiseEvent()
  run(scene)
  expect(scene.postRender.numberOfListeners).toBe(1)
  expect(renderWhileRequested(scene)).toBe(3)
})

it('runs again once finished', () => {
  const scene = makeScene()
  run(scene)
  renderWhileRequested(scene)
  run(scene)
  expect(renderWhileRequested(scene)).toBe(3)
})
