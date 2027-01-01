import { useEffect } from 'react'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('components/layout/DraggableBoxContentContainer/DraggableBoxContentContainer', () => ({
  default: ({ isOpen, title, children, onClose }: {
    isOpen: boolean; title: React.ReactNode; children: React.ReactNode; onClose: () => void
  }) => (isOpen ? (
    <section aria-label="Inspector window">
      <h3>{title}</h3>
      <button onClick={onClose}>close window</button>
      {children}
    </section>
  ) : null),
}))

vi.mock('components/reference/BoundaryRefProvider', () => ({
  useBoundaryRef: (): { current: null } => ({ current: null }),
}))

vi.mock('utils/context/LayerContext', () => ({
  useLayerContext: () => ({
    selectedLayers: [] as string[],
    visibleLayers: new Set(),
    activeVariants: new Map(),
    isInspectorLayer: () => false,
    getMapDisplay: (): undefined => undefined,
  }),
}))

vi.mock('utils/featureUtils', () => ({ flyToFeature: vi.fn() }))

const csv = vi.hoisted(() => ({ downloadCsv: vi.fn() }))
vi.mock('services/inspector/inspectorCsv', async importOriginal => ({
  ...(await importOriginal<typeof import('services/inspector/inspectorCsv')>()),
  downloadCsv: csv.downloadCsv,
}))

import { ViewerProvider } from 'utils/context/ViewerContext'
import { FeaturesProvider, useFeaturesContext } from 'utils/context/FeaturesContext'
import { InspectorProvider, useInspectorContext } from 'utils/context/InspectorContext'
import { layerStatsService } from 'services/LayerStatsService'
import type { Feature } from 'components/navigation/FeaturesSection/types'
import type { FeatureResults, LineResult } from 'services/inspector/InspectorStore'
import { flyToFeature } from 'utils/featureUtils'
import { deg, fakeStore, makeFeature, makeResults, moonStats, shapeStats } from '../inspectorTestUtils'
import { InspectorWindows } from '../InspectorWindows'
import styles from './InspectorWindow.module.scss'

let inspector: ReturnType<typeof useInspectorContext>
let features: ReturnType<typeof useFeaturesContext>

function Probe({ seed }: { seed: Feature[] }): null {
  features = useFeaturesContext()
  inspector = useInspectorContext()
  useEffect(() => { seed.forEach(f => features.addFeature(f)) }, [])
  return null
}

async function renderWindow(feature: Feature, results?: FeatureResults) {
  const store = fakeStore({ [feature.id]: results })
  render(
    <ViewerProvider><FeaturesProvider><InspectorProvider store={store}>
      <Probe seed={[feature]} />
      <InspectorWindows />
    </InspectorProvider></FeaturesProvider></ViewerProvider>
  )
  await act(async () => { await Promise.resolve() })
  return store
}

const polygon = makeFeature({
  id: 'plateau', name: 'Aristarchus Plateau', type: 'polygon',
  metadata: { createdAt: new Date(0), positions: [deg(-52, 20), deg(-43, 20), deg(-43, 28), deg(-52, 28)] },
})
const point = makeFeature({ id: 'apollo', name: 'Apollo 15', type: 'point', metadata: { createdAt: new Date(0), position: deg(3.634, 26.132) } })
const line = makeFeature({ id: 'traverse', name: 'Imbrium traverse', type: 'line', metadata: { createdAt: new Date(0), positions: [deg(-21.4, 38.1), deg(-16, 33.6)] } })

const lineOf = (id: string) => document.querySelector(`[data-line="${id}"]`) as HTMLElement

beforeEach(() => {
  csv.downloadCsv.mockClear()
  vi.spyOn(layerStatsService, 'getFileStats').mockReturnValue(moonStats)
  vi.spyOn(layerStatsService, 'retryMissing').mockResolvedValue()
})

describe('show on the map slot', () => {
  const noValue: Record<string, Partial<LineResult>> = {
    thorium_kaguya_grs: { value: undefined, noData: 'outside', stats: undefined, profile: undefined },
  }
  const toggle = (lineId: string) => within(lineOf(lineId)).queryByRole('button', { name: /on the map$/ })

  it.each([
    ['point', point],
    ['line', line],
    ['shape', polygon],
  ] as const)('holds the button on a %s row with a value, and an empty slot without one', async (kind, feature) => {
    await renderWindow(feature, makeResults(kind, noValue))
    expect(toggle('thorium_grs')).not.toBeNull()
    expect(toggle('thorium_kaguya_grs')).toBeNull()
    expect(lineOf('thorium_kaguya_grs').querySelector('span[aria-hidden="true"]')).not.toBeNull()
  })
})

describe('pictures in the popovers', () => {
  const pictureRegion = () => within(screen.getByRole('dialog')).queryByText('Loading the picture')
  const footerButton = () => within(screen.getByRole('dialog')).queryByRole('button', { name: 'Go to the feature' })

  it('shows on a point bar with a value, requesting its picture', async () => {
    const store = await renderWindow(point, makeResults('point'))
    await userEvent.click(within(lineOf('thorium_grs')).getByRole('button', { name: 'Bar scale' }))
    expect(pictureRegion()).toBeInTheDocument()
    expect(footerButton()).toBeInTheDocument()
    expect(store.pictures.request).toHaveBeenCalledWith(expect.objectContaining({ id: 'apollo' }), expect.objectContaining({ layerId: 'thorium_grs' }), 'data')
  })

  it('does not show on a point bar with no data', async () => {
    await renderWindow(point, makeResults('point', { thorium_grs: { value: undefined, noData: 'outside', extent: '50°N to 50°S' } }))
    await userEvent.click(within(lineOf('thorium_grs')).getAllByRole('button', { name: 'No data' })[0])
    expect(pictureRegion()).toBeNull()
    expect(footerButton()).toBeNull()
  })

  it('shows in the limit popover of a point', async () => {
    await renderWindow(point, makeResults('point', {
      feo_kaguya_mi_shi2026: { value: 24, clip: { range: [0, 24], longitudes: [-180, 60] } },
    }, { center: { lon: 3.634, lat: 26.132 } }))
    await userEvent.click(within(lineOf('feo_kaguya_mi_shi2026')).getByRole('button', { name: "At the map's limit" }))
    expect(pictureRegion()).toBeInTheDocument()
    expect(footerButton()).toBeInTheDocument()
  })

  it('shows in the spread popover of a shape, not on its bar', async () => {
    await renderWindow(polygon, makeResults('shape'))
    await userEvent.click(within(lineOf('thorium_grs')).getByRole('button', { name: 'Bar scale' }))
    expect(pictureRegion()).toBeNull()
    expect(footerButton()).toBeNull()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(within(lineOf('thorium_grs')).getByRole('button', { name: 'Uniform' }))
    expect(pictureRegion()).toBeInTheDocument()
    expect(footerButton()).toBeInTheDocument()
  })

  it('does not show on the bar of a line with no profile', async () => {
    await renderWindow(line, makeResults('line', { thorium_grs: { profile: undefined } }))
    await userEvent.click(within(lineOf('thorium_grs')).getByRole('button', { name: 'Bar scale' }))
    expect(pictureRegion()).toBeNull()
    expect(footerButton()).toBeNull()
  })
})

describe('shape window', () => {
  it('shows the header facts and elevation', async () => {
    await renderWindow(polygon, makeResults('shape', {}, { elevation: { value: -1293.4, lowest: -2000, highest: 150 } }))
    expect(screen.getByText('Inspector: Aristarchus Plateau')).toBeInTheDocument()
    const meta = screen.getByText('Type').parentElement!
    expect(meta).toHaveTextContent('Type polygon')
    expect(meta).toHaveTextContent('Center 24.1°N 47.5°W')
    expect(meta).toHaveTextContent(/Area [\d,]+ km²/)
    expect(screen.getByTitle('Mean over the area. Lowest -2,000 m, highest 150 m')).toHaveTextContent('Elevation -1,293 m mean')
  })

  it('lists cards by category with one line per dataset', async () => {
    await renderWindow(polygon, makeResults('shape'))
    expect(screen.getByRole('region', { name: 'Chemical Elements' })).toHaveTextContent(/^Chemical Elements24/)
    expect(screen.getByRole('region', { name: 'Minerals' })).toBeInTheDocument()
    expect(lineOf('thorium_grs')).toHaveTextContent('LP GRS0.5° low-alt')
    expect(lineOf('thorium_grs')).toHaveTextContent('avg 11.0 ppm')
    expect(lineOf('feo_lp_grs')).toHaveTextContent(/avg [\d.]+ wt%/)
  })

  it('shows the spread icon, low resolution and partial coverage', async () => {
    await renderWindow(polygon, makeResults('shape', {
      thorium_grs: { stats: shapeStats(11), resolutionKm: 45 },
      thorium_kaguya_grs: { stats: shapeStats(11), resolutionKm: 1000 },
      iron_ch2_class: { stats: shapeStats(11, { coverage: 71 }) },
    }))
    expect(within(lineOf('thorium_grs')).getByRole('button', { name: 'Uniform' })).toBeInTheDocument()
    expect(within(lineOf('thorium_kaguya_grs')).getByRole('button', { name: 'Low resolution' })).toBeInTheDocument()
    await userEvent.click(within(lineOf('iron_ch2_class')).getByRole('button', { name: 'Partial data, 71%' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Covered71% of the area')
  })

  it('shows no data with an explanation', async () => {
    await renderWindow(polygon, makeResults('shape', {
      olivine_kaguya_sp_lemelin2022: { value: undefined, stats: undefined, noData: 'outside', extent: 'the poles, from 50° latitude' },
    }))
    const nodata = lineOf('olivine_kaguya_sp_lemelin2022')
    expect(within(nodata).getAllByRole('button', { name: 'No data' })).toHaveLength(2)
    await userEvent.click(within(nodata).getByText('No data'))
    expect(screen.getByRole('dialog')).toHaveTextContent('This dataset covers the poles, from 50° latitude.')
  })

  it('names a shape with no area as such', async () => {
    await renderWindow(polygon, makeResults('shape', {
      thorium_grs: { value: undefined, stats: undefined, noData: 'no-area' },
    }))
    const line = lineOf('thorium_grs')
    expect(within(line).getAllByRole('button', { name: 'No area' })).toHaveLength(2)
    await userEvent.click(within(line).getByText('No area'))
    expect(screen.getByRole('dialog')).toHaveTextContent('This shape has no area, so it has no average.')
  })

  it('filters the layer list', async () => {
    await renderWindow(polygon, makeResults('shape'))
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter layers' }), 'plagio')
    expect(screen.queryByRole('region', { name: 'Chemical Elements' })).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Minerals' })).toHaveTextContent(/^Minerals2/)

    await userEvent.clear(screen.getByRole('textbox', { name: 'Filter layers' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter layers' }), 'nothing at all')
    expect(screen.getByText('No layer matches the filter.')).toBeInTheDocument()
  })

  it('exports the statistics as CSV', async () => {
    await renderWindow(polygon, makeResults('shape'))
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    expect(csv.downloadCsv).toHaveBeenCalledWith('aristarchus-plateau-statistics.csv', expect.stringContaining('Symbol,Name,Dataset'))
  })

  it('adds the feature to the comparison and opens it', async () => {
    await renderWindow(polygon, makeResults('shape'))
    await userEvent.click(screen.getByRole('button', { name: 'Compare features' }))
    expect(inspector.comparedIds.has('plateau')).toBe(true)
    expect(inspector.isComparisonOpen).toBe(true)
  })

  /** A shape still computing: a strip line reading, a single read reading, a line waiting, the rest done. */
  const computingShape = (extra: Partial<FeatureResults> = {}): FeatureResults => {
    const results = makeResults('shape')
    const lines = { ...results.lines }
    delete lines.feo_kaguya_mi_shi2026
    delete lines.thorium_kaguya_grs
    delete lines.thorium_grs
    return {
      ...results, status: 'computing', lines, done: 44, partialDone: 0.4,
      progress: { feo_kaguya_mi_shi2026: { started: true, read: 2, total: 5 }, thorium_kaguya_grs: { started: true } },
      ...extra,
    }
  }
  const rowIds = () => [...document.querySelectorAll<HTMLElement>('[data-line]')].map(row => row.dataset.line)

  it('shows every row of a computing shape, each with its state, and the count above them', async () => {
    await renderWindow(polygon, computingShape())
    expect(rowIds()).toHaveLength(47)
    expect(lineOf('thorium_grs')).toHaveTextContent('Waiting')
    expect(lineOf('thorium_grs')).toHaveClass(styles.lineNoData)
    expect(lineOf('feo_kaguya_mi_shi2026')).toHaveTextContent('Reading 40%')
    expect(lineOf('thorium_kaguya_grs')).toHaveTextContent(/Reading$/)
    expect(lineOf('feo_lp_grs')).toHaveTextContent('avg')
    expect(screen.getByRole('status')).toHaveTextContent('Computing 44 of 47 layers')
    expect(screen.getByRole('status').querySelector('span > span')).toHaveStyle({ width: `${(44.4 / 47) * 100}%` })
  })

  it('lets the filter work while a shape computes, and keeps the export disabled', async () => {
    await renderWindow(polygon, computingShape())
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter layers' }), 'thorium')
    expect(rowIds()).toEqual(expect.arrayContaining(['thorium_grs', 'thorium_kaguya_grs']))
    expect(lineOf('feo_lp_grs')).toBeNull()
  })

  it('turns a pending row into its value in place, and drops the count once ready', async () => {
    const store = await renderWindow(polygon, computingShape())
    const order = rowIds()
    const done = makeResults('shape')
    act(() => store.set('plateau', { ...computingShape(), lines: { ...done.lines }, done: 45 }))
    expect(rowIds()).toEqual(order)
    expect(lineOf('thorium_grs')).toHaveTextContent('avg')

    act(() => store.set('plateau', done))
    expect(rowIds()).toEqual(order)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
  })

  it('shows the failed requests only once the shape is ready', async () => {
    await renderWindow(polygon, computingShape({ failedRequests: 1 }))
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('shows one computing state with the count for a line feature', async () => {
    await renderWindow(line, { ...makeResults('line'), status: 'computing', done: 12, partialDone: 2.5 })
    expect(screen.getByRole('status')).toHaveTextContent('Computing12 of 47 layers')
    expect(screen.getByRole('status').querySelector('span > span')).toHaveStyle({ width: `${(14.5 / 47) * 100}%` })
    expect(screen.queryByRole('region', { name: 'Chemical Elements' })).not.toBeInTheDocument()
  })

  it('shows one computing state for a point, the filter disabled', async () => {
    await renderWindow(point, { ...makeResults('point'), status: 'computing', done: 0 })
    expect(screen.getByRole('status')).toHaveTextContent(/^Computing$/)
    expect(screen.queryByRole('region', { name: 'Chemical Elements' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Filter layers' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  it('offers a retry after failed requests', async () => {
    const store = await renderWindow(polygon, makeResults('shape', { thorium_grs: { value: undefined, failed: true } }, { failedRequests: 1 }))
    expect(within(lineOf('thorium_grs')).getByRole('button', { name: 'Not computed' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(store.retry).toHaveBeenCalledWith('plateau')
  })

  it('retries missing statistics on open and closes', async () => {
    await renderWindow(polygon, makeResults('shape'))
    expect(layerStatsService.retryMissing).toHaveBeenCalled()
    await userEvent.click(screen.getByText('close window'))
    expect(features.features[0].inspectorOpen).toBe(false)
    expect(screen.queryByText('Inspector: Aristarchus Plateau')).not.toBeInTheDocument()
  })
})

describe('point window', () => {
  it('labels no value with "avg" and shows the coordinates', async () => {
    await renderWindow(point, makeResults('point', {}, { elevation: { value: -1069, lowest: -1069, highest: -1069 } }))
    expect(screen.getByText('Type').parentElement).toHaveTextContent('Lat 26.132°N')
    expect(screen.getByTitle('Elevation at the point')).toHaveTextContent('-1,069 m')
    expect(lineOf('thorium_grs')).not.toHaveTextContent('avg')
    expect(within(lineOf('thorium_grs')).queryByRole('button', { name: 'Uniform' })).not.toBeInTheDocument()
  })

  it("marks a value at its map's limit and keeps the slot on every line", async () => {
    await renderWindow(point, makeResults('point', {
      feo_kaguya_mi_shi2026: { value: 24, clip: { range: [0, 24], longitudes: [-180, 60], notes: { high: 'Artifacts.' } } },
      tio2_kaguya_mi_shi2026: { value: 5, clip: { range: [0, 12] } },
    }, { center: { lon: 3.634, lat: 26.132 } }))
    await userEvent.click(within(lineOf('feo_kaguya_mi_shi2026')).getByRole('button', { name: "At the map's limit" }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Limit24.0 wt%')
    expect(screen.getByRole('dialog')).toHaveTextContent('Artifacts.')
    expect(within(lineOf('tio2_kaguya_mi_shi2026')).queryByRole('button', { name: "At the map's limit" })).toBeNull()
    expect(lineOf('thorium_grs').querySelector('span[aria-hidden="true"]')).not.toBeNull()
  })

  it('has no limit slot when no value is at a limit', async () => {
    await renderWindow(point, makeResults('point', {
      feo_kaguya_mi_shi2026: { value: 24, clip: { range: [0, 24], longitudes: [-180, 60] } },
    }, { center: { lon: 120, lat: 0 } }))
    expect(within(lineOf('feo_kaguya_mi_shi2026')).queryByRole('button', { name: "At the map's limit" })).toBeNull()
    expect(lineOf('thorium_grs').querySelector(`.${styles.barSet}`)).toBeNull()
  })

  it('shows Computing before any results', async () => {
    await renderWindow(point, undefined)
    expect(screen.getByRole('status')).toHaveTextContent(/^Computing$/)
  })
})

describe('line window', () => {
  it('draws a sparkline per line and a chart per unit', async () => {
    await renderWindow(line, makeResults('line', {}, { elevation: { value: -2180, lowest: -2640, highest: -1720 } }))
    expect(screen.getByTitle('Mean along the line. Lowest -2,640 m, highest -1,720 m')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'wt%' })).toBeChecked()
    expect(screen.getByText('Pick a wt% layer with the chart button on its row.')).toBeInTheDocument()
    expect(lineOf('feo_lp_grs').querySelector('svg path')).not.toBeNull()
    expect(within(lineOf('thorium_grs')).getByRole('button', { name: 'Th · LP GRS on the chart' })).toBeInTheDocument()
  })

  it('adds a layer from its row and removes it from its legend tag', async () => {
    await renderWindow(line, makeResults('line'))
    await userEvent.click(within(lineOf('thorium_kaguya_grs')).getByRole('button', { name: 'Th · Kaguya on the chart' }))
    expect(screen.getByRole('radio', { name: 'ppm, 1 picked' })).toBeChecked()

    await userEvent.click(screen.getByRole('button', { name: 'Remove Th · Kaguya from the chart' }))
    expect(screen.getByRole('radio', { name: 'ppm' })).toBeChecked()
    expect(screen.getByText('Pick a ppm layer with the chart button on its row.')).toBeInTheDocument()
  })

  it('has no chart button on a row without data along the line', async () => {
    await renderWindow(line, makeResults('line', {
      thorium_grs: { value: undefined, stats: undefined, noData: 'outside', extent: '50°N to 50°S', profile: [null, null, null, null] },
    }))
    expect(within(lineOf('thorium_grs')).queryByRole('button', { name: /on the chart/ })).toBeNull()
    expect(within(lineOf('thorium_kaguya_grs')).getByRole('button', { name: /on the chart/ })).toBeInTheDocument()
  })

  it('lists only the rows holding a result', async () => {
    const results = makeResults('line')
    delete results.lines.thorium_grs
    await renderWindow(line, results)
    expect(lineOf('thorium_grs')).toBeNull()
    expect(lineOf('thorium_kaguya_grs')).not.toBeNull()
  })

  it('draws the sparklines of a line of zero length', async () => {
    await renderWindow(line, makeResults('line', {}, { samples: [0, 0, 0, 0].map(distanceKm => ({ distanceKm, lon: 0, lat: 0 })) }))
    expect(lineOf('feo_lp_grs').querySelector('svg path')!.getAttribute('d')).toMatch(/^M0\.00 /)
  })

  it('disables the filter and the sparkline switch while computing', async () => {
    await renderWindow(line, { ...makeResults('line'), status: 'computing', done: 3 })
    expect(screen.getByRole('textbox', { name: 'Filter layers' })).toBeDisabled()
    expect(screen.getByRole('radio', { name: 'Moon scale' })).toBeDisabled()
    expect(screen.getByRole('radio', { name: 'Own range' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Export CSV: statistics or profile' })).toBeDisabled()
  })

  it('switches unit charts and sparkline scales', async () => {
    await renderWindow(line, makeResults('line'))
    await userEvent.click(screen.getByRole('radio', { name: 'ppm' }))
    expect(screen.getByRole('radio', { name: 'ppm' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: 'Own range' }))
    expect(screen.getByRole('radio', { name: 'Own range' })).toBeChecked()
  })

  it('exports the statistics or the profile', async () => {
    await renderWindow(line, makeResults('line'))
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV: statistics or profile' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Profile' }))
    expect(csv.downloadCsv).toHaveBeenLastCalledWith('imbrium-traverse-profile.csv', expect.stringContaining('Distance (km)'))

    await userEvent.click(screen.getByRole('button', { name: 'Export CSV: statistics or profile' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Statistics' }))
    expect(csv.downloadCsv).toHaveBeenLastCalledWith('imbrium-traverse-statistics.csv', expect.stringContaining('point samples'))
  })

  it('disables the chart button of a full unit', async () => {
    await renderWindow(line, makeResults('line'))
    const wt = ['silicon_lp_grs', 'silicon_ch2_class', 'titanium_lp_grs', 'oxygen_lp_grs', 'magnesium_lp_grs',
      'magnesium_ch2_class', 'iron_lp_grs', 'iron_ch2_class']
    for (const id of wt) await userEvent.click(within(lineOf(id)).getByRole('button', { name: /on the chart/ }))
    expect(screen.getByText('Chart full: remove a layer to add another.')).toBeInTheDocument()
    expect(within(lineOf('calcium_lp_grs')).getByRole('button', { name: /on the chart/ })).toBeDisabled()
  })
})

describe('during an edit of the shape', () => {
  const elevation = { value: -100, lowest: -200, highest: 0 }
  const outdated = { createdAt: new Date(0), positions: [deg(10, 20), deg(12, 20), deg(12, 22)] }
  const DETAIL = 'historyOut of date, recalculated when editing ends'

  it('keeps the values, marked as out of date, without the export or the retry', async () => {
    const store = await renderWindow(polygon, makeResults('shape', {}, { elevation, outdated, failedRequests: 2 }))
    expect(screen.getByRole('status')).toHaveTextContent(DETAIL)
    expect(screen.getByTitle('Elevation from before the edit, recalculated when editing ends')).toBeInTheDocument()
    expect(lineOf('thorium_grs').closest('[data-outdated]')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()

    act(() => store.set('plateau', makeResults('shape', {}, { elevation })))
    expect(screen.queryByText(/Out of date/)).toBeNull()
    expect(lineOf('thorium_grs').closest('[data-outdated]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
  })

  it('shows the mark in place of the progress of a computation that still runs', async () => {
    await renderWindow(polygon, makeResults('shape', {}, { outdated, status: 'computing', done: 3 }))
    expect(screen.getByRole('status')).toHaveTextContent(DETAIL)
    expect(screen.queryByText(/^Computing/)).toBeNull()
  })

  it('disables the exports of a line', async () => {
    await renderWindow(line, makeResults('line', {}, { outdated }))
    expect(screen.getByRole('button', { name: 'Export CSV: statistics or profile' })).toBeDisabled()
  })

  it('pictures the shape the values belong to, and goes to the one on the globe', async () => {
    const store = await renderWindow(polygon, makeResults('shape', {}, { outdated }))
    await userEvent.click(within(lineOf('thorium_grs')).getAllByRole('button')[1])
    expect(store.pictures.request).toHaveBeenCalledWith(expect.objectContaining({ id: 'plateau', metadata: outdated }), expect.anything(), 'data')
    await userEvent.click(screen.getByRole('button', { name: 'Go to the feature' }))
    expect(flyToFeature).toHaveBeenCalledExactlyOnceWith(null, expect.objectContaining({ metadata: polygon.metadata }))
  })
})
