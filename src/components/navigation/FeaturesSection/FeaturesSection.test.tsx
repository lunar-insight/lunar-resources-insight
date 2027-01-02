import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as Cesium from 'cesium'
import { ViewerProvider, useViewer } from 'utils/context/ViewerContext'
import { FeaturesProvider, useFeaturesContext } from 'utils/context/FeaturesContext'
import { ToastProvider, useToast } from 'utils/context/ToastContext'
import { MeasurementProvider, useMeasurementContext } from 'utils/context/MeasurementContext'
import { makeFeature } from 'components/inspector/inspectorTestUtils'
import { at, fakeGlobe, polygonEntity } from 'services/globeTestUtils'
import type { Feature } from './types'

type Service = {
  setCallbacks: ReturnType<typeof vi.fn<(...callbacks: ((...args: any[]) => void)[]) => void>>
} & Record<'setViewer' | 'setVisibility' | 'startDrawing' | 'cancelDrawing' | 'editFeature' | 'destroy', ReturnType<typeof vi.fn>>

const { created } = vi.hoisted(() => ({ created: { service: null as any } }))
vi.mock('services/FeatureDrawingService', () => ({
  FeatureDrawingService: vi.fn(function (this: any) {
    for (const name of ['setViewer', 'setCallbacks', 'setVisibility', 'startDrawing', 'cancelDrawing', 'editFeature', 'destroy']) this[name] = vi.fn()
    created.service = this
  }),
}))
const { surroundings } = vi.hoisted(() => ({ surroundings: { popup: null as object | null, isWindowOpen: true } }))
vi.mock('utils/context/GlobePopupContext', () => ({ useGlobePopup: () => ({ popup: surroundings.popup }) }))
vi.mock('utils/DialogWindowManagement', () => ({ useDialogContext: () => ({ isDialogOpen: () => surroundings.isWindowOpen }) }))
const { warmUp } = vi.hoisted(() => ({ warmUp: { stop: vi.fn(), start: vi.fn() } }))
vi.mock('services/drawing/keepDrawingShadersCompiled', () => ({ keepDrawingShadersCompiled: warmUp.start }))
vi.mock('./components/FeaturesList', () => ({ FeaturesList: (): null => null }))

import FeaturesSection from './FeaturesSection'

let context: ReturnType<typeof useFeaturesContext>
let measurement: ReturnType<typeof useMeasurementContext>
let setViewer: ReturnType<typeof useViewer>['setViewer']
let toast: ReturnType<typeof useToast>['toast']
const Probe = (): null => {
  context = useFeaturesContext()
  measurement = useMeasurementContext()
  setViewer = useViewer().setViewer
  toast = useToast().toast
  return null
}

function show() {
  const ui = () => <ToastProvider><ViewerProvider><FeaturesProvider><MeasurementProvider><Probe /><FeaturesSection /></MeasurementProvider></FeaturesProvider></ViewerProvider></ToastProvider>
  const view = render(ui())
  act(() => setViewer(fakeGlobe().viewer))
  const surround = (change: Partial<typeof surroundings>) => {
    Object.assign(surroundings, change)
    view.rerender(ui())
  }
  return { ...view, surround, service: created.service as Service }
}

function edit() {
  const view = show()
  act(() => {
    context.addFeature(polygon())
    context.toggleFeatureEditing('p')
  })
  return view
}

beforeEach(() => {
  Object.assign(surroundings, { popup: null, isWindowOpen: true })
  warmUp.stop.mockClear()
  warmUp.start.mockClear().mockReturnValue(warmUp.stop)
})

const corners = [at(10, 0), at(20, 0), at(20, 5)]
const polygon = (): Feature => makeFeature({ id: 'p', type: 'polygon', color: '#FF0000FF', entity: polygonEntity(corners) })
const place = Cesium.Cartographic.fromDegrees(1, 2)

it('gives the drawing service the feature in edit mode, until Escape', () => {
  const { service } = edit()
  expect(service.editFeature).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'p' }))

  fireEvent.keyDown(window, { key: 'a' })
  expect(context.editedFeatureId).toBe('p')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(context.editedFeatureId).toBeNull()
  expect(service.editFeature).toHaveBeenLastCalledWith(null)
})

it('compiles the shaders of the drawing tools while the window is open', () => {
  surroundings.isWindowOpen = false
  const { surround } = show()
  expect(warmUp.start).not.toHaveBeenCalled()
  surround({ isWindowOpen: true })
  expect(warmUp.start).toHaveBeenCalledOnce()
  expect(warmUp.stop).not.toHaveBeenCalled()
  surround({ isWindowOpen: false })
  expect(warmUp.stop).toHaveBeenCalledOnce()
})

it('leaves edit mode with Escape while a tooltip is open, which stops the event', () => {
  edit()
  const stop = (event: Event) => event.stopPropagation()
  document.addEventListener('keydown', stop, true)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  document.removeEventListener('keydown', stop, true)
  expect(context.editedFeatureId).toBeNull()
})

it('leaves an Escape that closes a popup or belongs to a text field', () => {
  const { surround } = edit()
  const input = document.body.appendChild(document.createElement('input'))
  fireEvent.keyDown(input, { key: 'Escape' })
  input.remove()
  expect(context.editedFeatureId).toBe('p')

  surround({ popup: {} })
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(context.editedFeatureId).toBe('p')
  surround({ popup: null })
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(context.editedFeatureId).toBeNull()
})

it('leaves edit mode when a measurement starts', () => {
  edit()
  act(() => measurement.toggleMeasurement())
  expect(context.editedFeatureId).toBeNull()
})

it('leaves edit mode when the window closes', () => {
  const { surround } = edit()
  surround({ isWindowOpen: false })
  expect(context.editedFeatureId).toBeNull()
})

it.each([
  ['Draw points', 'point'], ['Draw lines', 'line'], ['Draw polygons', 'polygon'], ['Draw circles', 'circle'],
  ['Draw circle by two points', 'two-point-circle'], ['Draw circle by three points', 'three-point-circle'],
])('starts and stops "%s"', async (name, tool) => {
  const { service } = show()
  const button = () => screen.getByRole('button', { name })
  await userEvent.click(button())
  expect(service.startDrawing).toHaveBeenCalledWith(tool)
  expect(context.activeDrawingTool).toBe(tool)
  await userEvent.click(button())
  expect(service.cancelDrawing).toHaveBeenCalledTimes(1)
  expect(context.activeDrawingTool).toBeNull()
})

it('has one tool on at a time, the measurement included', async () => {
  const { service } = show()
  const [, onCancelled] = service.setCallbacks.mock.lastCall
  service.cancelDrawing.mockImplementation(() => onCancelled())

  act(() => measurement.toggleMeasurement())
  expect(service.cancelDrawing).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Draw lines' }))
  expect(measurement.isActive).toBe(false)
  expect(context.activeDrawingTool).toBe('line')
  expect(service.cancelDrawing).not.toHaveBeenCalled()

  act(() => measurement.toggleMeasurement())
  expect(measurement.isActive).toBe(true)
  expect(context.activeDrawingTool).toBeNull()
  expect(service.cancelDrawing).toHaveBeenCalledOnce()
})

it('says why a polygon whose edges cross is not saved', () => {
  const { service } = show()
  const onEdgesCross = service.setCallbacks.mock.lastCall[6]
  act(() => onEdgesCross(false))
  expect(toast.message).toBe('Not saved: the edges of the polygon cross')
  act(() => onEdgesCross(true))
  expect(toast.message).toBe('Not saved: the edges of the polygon cross. Backspace removes the last point')
})

it('says how many points are left when one is removed', () => {
  const { service } = show()
  const onPointRemoved = service.setCallbacks.mock.lastCall[7]
  act(() => onPointRemoved(3))
  expect(toast.message).toBe('Point removed, 3 left')
  act(() => onPointRemoved(0))
  expect(toast.message).toBe('Point removed, none left')
})

it('saves what the drawing service draws and changes', () => {
  const { service } = show()
  const [onCreated, onCancelled, onLine, onPolygon, onCircle, onCircleRadius] = service.setCallbacks.mock.lastCall
  const line = makeFeature({ id: 'l', type: 'line', color: '#FF0000FF', entity: new Cesium.Entity() })
  const circle = makeFeature({ id: 'c', type: 'circle', color: '#FF0000FF', entity: new Cesium.Entity() })
  act(() => context.setActiveDrawingTool('polygon'))
  act(() => {
    onCreated(polygon())
    onCreated(line)
    onCreated(circle)
  })
  expect(context.activeDrawingTool).toBeNull()

  act(() => {
    onLine('l', [place])
    onPolygon('p', [place, place])
    onCircle('c', place)
    onCircleRadius('c', 2000)
  })
  const metadata = Object.fromEntries(context.features.map(feature => [feature.id, feature.metadata]))
  expect(metadata.l.positions).toEqual([place])
  expect(metadata.p.positions).toEqual([place, place])
  expect(metadata.c).toMatchObject({ center: place, radius: 2000 })

  act(() => context.setActiveDrawingTool('line'))
  act(() => onCancelled())
  expect(context.activeDrawingTool).toBeNull()
})

it('shows and hides features and labels, and has an upload button', async () => {
  const { service, unmount } = show()
  await userEvent.click(screen.getByRole('button', { name: 'Upload Shape Tool' }))
  act(() => context.toggleLabelVisibility())
  expect(service.setVisibility).toHaveBeenLastCalledWith(true, false)
  unmount()
  expect(service.destroy).toHaveBeenCalledTimes(1)
})
