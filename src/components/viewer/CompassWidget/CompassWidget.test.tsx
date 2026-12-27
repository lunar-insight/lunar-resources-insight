import * as Cesium from 'cesium'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const viewerRef: { viewer: unknown } = { viewer: null }
vi.mock('utils/context/ViewerContext', () => ({ useViewer: () => viewerRef }))

import CompassWidget from './CompassWidget'

function fakeViewer(headingDegrees: number) {
  return {
    scene: { preRender: new Cesium.Event(), requestRender: vi.fn() },
    camera: {
      heading: Cesium.Math.toRadians(headingDegrees),
      pitch: -1,
      position: new Cesium.Cartesian3(1, 2, 3),
      flyTo: vi.fn(),
    },
  }
}

const arrowDegrees = (container: HTMLElement) =>
  Number(/^rotate\((\S+) 40 40\)$/.exec(container.querySelector('g')!.getAttribute('transform')!)![1])

afterEach(() => { viewerRef.viewer = null })

it('points the arrow north when shown', () => {
  viewerRef.viewer = fakeViewer(30)
  const { container } = render(<CompassWidget />)
  expect(arrowDegrees(container)).toBeCloseTo(-30)
})

it('follows the heading on each render of the scene', () => {
  const viewer = fakeViewer(0)
  viewerRef.viewer = viewer
  const { container } = render(<CompassWidget />)

  viewer.camera.heading = Cesium.Math.toRadians(90)
  viewer.scene.preRender.raiseEvent()
  expect(arrowDegrees(container)).toBeCloseTo(-90)
})

it('requests no render, so the scene can stay idle', () => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  const viewer = fakeViewer(0)
  viewerRef.viewer = viewer
  render(<CompassWidget />)

  viewer.scene.preRender.raiseEvent()
  vi.advanceTimersByTime(1000)
  expect(viewer.scene.requestRender).not.toHaveBeenCalled()
  vi.useRealTimers()
})

it('stops following the scene once removed', () => {
  const viewer = fakeViewer(0)
  viewerRef.viewer = viewer
  const { unmount } = render(<CompassWidget />)
  expect(viewer.scene.preRender.numberOfListeners).toBe(1)

  unmount()
  expect(viewer.scene.preRender.numberOfListeners).toBe(0)
})

it('turns the camera north on a press, keeping its place and pitch', async () => {
  const viewer = fakeViewer(120)
  viewerRef.viewer = viewer
  render(<CompassWidget />)

  await userEvent.click(screen.getByRole('button', { name: 'Reset north orientation' }))
  expect(viewer.camera.flyTo).toHaveBeenCalledWith(expect.objectContaining({
    destination: viewer.camera.position,
    orientation: { heading: 0, pitch: -1, roll: 0 },
  }))
})

it('does nothing on a press before the globe exists', async () => {
  const { container } = render(<CompassWidget />)
  await userEvent.click(screen.getByRole('button', { name: 'Reset north orientation' }))
  expect(arrowDegrees(container)).toBe(0)
})
