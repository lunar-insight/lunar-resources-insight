import { useEffect } from 'react'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ViewerProvider } from 'utils/context/ViewerContext'
import { FeaturesProvider, useFeaturesContext } from 'utils/context/FeaturesContext'
import { MeasurementProvider, useMeasurementContext } from 'utils/context/MeasurementContext'
import { InspectorProvider, useInspectorContext } from 'utils/context/InspectorContext'
import type { Feature } from '../types'
import { fakeStore, makeFeature, makeResults } from 'components/inspector/inspectorTestUtils'
import { FeaturesList } from './FeaturesList'
import { flyToFeature } from 'utils/featureUtils'

vi.mock('utils/featureUtils', () => ({ flyToFeature: vi.fn() }))
const dropState: { rowArrivals: Record<string, string> } = { rowArrivals: {} }
vi.mock('utils/context/PointDropContext', () => ({ usePointDrop: () => dropState }))

let inspector: ReturnType<typeof useInspectorContext>
let features: ReturnType<typeof useFeaturesContext>
let measurement: ReturnType<typeof useMeasurementContext>

function Probe({ seed }: { seed: Feature[] }): null {
  features = useFeaturesContext()
  inspector = useInspectorContext()
  measurement = useMeasurementContext()
  useEffect(() => { seed.forEach(features.addFeature) }, [])
  return null
}

function renderList(seed: Feature[], store = fakeStore()) {
  render(
    <ViewerProvider><FeaturesProvider><InspectorProvider store={store}><MeasurementProvider>
      <Probe seed={seed} />
      <FeaturesList />
    </MeasurementProvider></InspectorProvider></FeaturesProvider></ViewerProvider>
  )
  return store
}

const point = makeFeature({ id: 'p', name: 'Apollo 15', type: 'point', inspectorOpen: false })
const circle = makeFeature({ id: 'c', name: 'Basin', type: 'two-point-circle', inspectorOpen: false, metadata: { createdAt: new Date(0), radius: 25_000 } })

const rowOf = (name: string) => screen.getByRole('row', { name })

describe('FeaturesList', () => {
  beforeEach(() => { dropState.rowArrivals = {} })

  it('marks the row of a point arriving from the globe menu', () => {
    dropState.rowArrivals = { p: 'pending' }
    renderList([point, circle])
    expect(rowOf('Apollo 15')).toHaveAttribute('data-arrival', 'pending')
    expect(rowOf('Apollo 15')).toHaveAttribute('data-feature-row', 'p')
    expect(rowOf('Basin')).not.toHaveAttribute('data-arrival')
    expect(rowOf('Apollo 15').querySelector('[data-fly-target]')).toHaveTextContent('location_on')
  })

  it('reserves the width of the computing status, so the row keeps its width', () => {
    const store = fakeStore({ p: makeResults('point') })
    renderList([point, circle], store)
    expect(rowOf('Apollo 15').querySelector('[data-reserve]')).toHaveAttribute('data-reserve', '47 of 47 layers')
    expect(rowOf('Basin').querySelector('[data-reserve]')).toHaveAttribute('data-reserve', '47 of 47 layers')
  })

  it('shows a placeholder without features', () => {
    renderList([])
    expect(screen.getByText('No features selected')).toBeInTheDocument()
  })

  it('shows each shape type with its progress or ready state', () => {
    const store = fakeStore({
      p: makeResults('point'),
      c: { ...makeResults('shape'), status: 'computing', done: 29 },
    })
    renderList([point, circle], store)
    expect(rowOf('Apollo 15')).toHaveTextContent('point·47 layers ready')
    expect(rowOf('Basin')).toHaveTextContent('circle·29 of 47 layers')
    expect(within(rowOf('Basin')).getByText('circle', { selector: '[title]' })).toBeInTheDocument()

    act(() => store.set('c', undefined))
    expect(rowOf('Basin')).toHaveTextContent('circle·Computing')
  })

  it('tells that an edit made the values out of date, also while they compute', () => {
    const outdated = { createdAt: new Date(0) }
    const store = fakeStore({ c: makeResults('shape', {}, { outdated }) })
    renderList([circle], store)
    expect(rowOf('Basin')).toHaveTextContent('circle·historyOut of date')
    expect(screen.getByTitle('Values from before the edit, recalculated when editing ends')).toBeInTheDocument()
    act(() => store.set('c', makeResults('shape', {}, { outdated, status: 'computing', done: 3 })))
    expect(rowOf('Basin')).toHaveTextContent('circle·historyOut of date')
    act(() => store.set('c', makeResults('shape')))
    expect(rowOf('Basin')).toHaveTextContent('circle·47 layers ready')
  })

  it('ticks features for the comparison and opens it', async () => {
    renderList([point, circle])
    expect(screen.getByRole('button', { name: 'Compare (0)' })).toBeDisabled()

    await userEvent.click(within(rowOf('Apollo 15')).getByRole('checkbox', { name: 'Add to comparison' }))
    expect(inspector.comparedIds.has('p')).toBe(true)
    expect(screen.getByText('1 ticked')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Compare (1)' }))
    expect(inspector.isComparisonOpen).toBe(true)
  })

  it('opens and closes the Inspector of a feature', async () => {
    renderList([point])
    const inspect = within(rowOf('Apollo 15')).getByRole('button', { name: 'Inspect' })
    await userEvent.click(inspect)
    expect(features.features[0].inspectorOpen).toBe(true)
    expect(inspect).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(inspect)
    expect(features.features[0].inspectorOpen).toBe(false)
  })

  it('renames, hides and removes a feature', async () => {
    renderList([point])
    await userEvent.click(screen.getByText('Apollo 15'))
    const input = screen.getByRole('textbox')
    await userEvent.clear(input)
    await userEvent.type(input, 'Hadley{Enter}')
    expect(features.features[0].name).toBe('Hadley')

    await userEvent.click(within(rowOf('Hadley')).getByRole('button', { name: 'remove shape' }))
    expect(features.features).toHaveLength(0)
  })

  it('jumps to a feature, hides it, and keeps its name when a rename is canceled', async () => {
    renderList([circle])
    await userEvent.click(within(rowOf('Basin')).getByRole('button', { name: 'Jump to Feature' }))
    expect(flyToFeature).toHaveBeenCalledExactlyOnceWith(null, expect.objectContaining({ id: 'c' }))

    await userEvent.click(within(rowOf('Basin')).getByRole('button', { name: 'Feature Visibility' }))
    expect(features.features[0].visible).toBe(false)

    await userEvent.click(screen.getByText('Basin'))
    await userEvent.type(screen.getByRole('textbox'), 'x{Escape}')
    expect(features.features[0].name).toBe('Basin')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('turns the edit mode of a shape on and off', async () => {
    renderList([point, circle])
    expect(within(rowOf('Apollo 15')).queryByRole('button', { name: 'Edit shape' })).not.toBeInTheDocument()

    const edit = within(rowOf('Basin')).getByRole('button', { name: 'Edit shape' })
    await userEvent.click(edit)
    expect(features.editedFeatureId).toBe('c')
    expect(edit).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(edit)
    expect(features.editedFeatureId).toBeNull()
    expect(edit).toHaveAttribute('aria-pressed', 'false')
  })

  it('has the diameter of a circle in edit mode only', async () => {
    const polygon = makeFeature({ id: 's', name: 'Mare', type: 'polygon', inspectorOpen: false })
    renderList([circle, polygon])
    const field = () => screen.queryByRole('textbox', { name: 'Diameter in km' })
    expect(field()).not.toBeInTheDocument()
    await userEvent.click(within(rowOf('Mare')).getByRole('button', { name: 'Edit shape' }))
    expect(field()).not.toBeInTheDocument()

    await userEvent.click(within(rowOf('Basin')).getByRole('button', { name: 'Edit shape' }))
    expect(rowOf('Basin')).toContainElement(field())
    await userEvent.clear(field())
    await userEvent.type(field(), '80{Enter}')
    expect(features.features[0].metadata.radius).toBe(40_000)
    expect(field()).toHaveValue('80')
  })

  it('ends the measurement when editing starts', async () => {
    renderList([circle])
    act(() => measurement.toggleMeasurement())
    await userEvent.click(within(rowOf('Basin')).getByRole('button', { name: 'Edit shape' }))
    expect(measurement.isActive).toBe(false)
    expect(features.editedFeatureId).toBe('c')
  })

  it('does not edit a hidden shape', () => {
    renderList([circle])
    const edit = within(rowOf('Basin')).getByRole('button', { name: 'Edit shape' })
    act(() => features.toggleFeatureVisible('c'))
    expect(edit).toBeDisabled()
    act(() => features.toggleFeatureVisible('c'))
    expect(edit).toBeEnabled()
    act(() => features.toggleFeatureVisibility())
    expect(edit).toBeDisabled()
  })
})
