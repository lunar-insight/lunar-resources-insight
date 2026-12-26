import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Element } from 'constants/periodicTableData'
import { pointValueService } from 'services/PointValueService'
import ChemistrySection from './ChemistrySection'

const layerContext = vi.hoisted(() => ({
  selectedLayers: [] as string[],
  tickedLayers: new Set<string>(),
  addEntry: vi.fn(),
  removeEntry: vi.fn(),
}))
const scanners = vi.hoisted(() => ({
  showElementScanner: false, toggleElementScanner: vi.fn(),
  showCompoundScanner: false, toggleCompoundScanner: vi.fn(),
  showDerivedIndexScanner: false, toggleDerivedIndexScanner: vi.fn(),
  showMineralScanner: false, toggleMineralScanner: vi.fn(),
}))
const point = vi.hoisted(() => ({
  listener: undefined as undefined | ((data: { values: Record<string, number>; unavailableLayerIds: string[] }) => void),
}))

vi.mock('utils/context/LayerContext', () => ({ useLayerContext: () => layerContext }))
vi.mock('utils/context/ScannerContext', () => ({ useScannerContext: () => scanners }))
vi.mock('utils/context/ViewerContext', () => ({ useViewer: () => ({ viewer: undefined as unknown }) }))
vi.mock('utils/ZIndexProvider', () => ({ useZIndex: () => ({ registerModal: vi.fn(), unregisterModal: vi.fn() }) }))
vi.mock('components/reference/BoundaryRefProvider', () => ({ useBoundaryRef: () => ({ current: null as HTMLElement | null }) }))
vi.mock('hooks/useMouseTrackingControl', () => ({ useMouseTrackingControl: vi.fn() }))
vi.mock('components/layout/DraggableBoxContentContainer/DraggableBoxContentContainer', () => ({
  DraggableBoxContentContainer: ({ isOpen, title, children }: { isOpen: boolean; title: string; children: React.ReactNode }) =>
    isOpen ? <section aria-label={title}>{children}</section> : null,
}))
vi.mock('services/PointValueService', () => ({
  pointValueService: {
    setViewer: vi.fn(),
    setSelectedLayers: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    onValuesUpdate: (listener: typeof point.listener) => {
      point.listener = listener
      return () => {}
    },
  },
}))

// The layers a scanner shows, by kind.
type BarsProps = { values: Record<string, number>; nodataLayerIds: string[]; unavailableLayerIds: string[] }
const bars = vi.hoisted(() => ({ values, nodataLayerIds, unavailableLayerIds }: BarsProps) =>
  JSON.stringify({ values: Object.keys(values), nodata: nodataLayerIds, unavailable: unavailableLayerIds }))
vi.mock('components/viewer/ResourceBarsVisualizer/ResourceBarsVisualizer', () => ({ ResourceBarsVisualizer: bars }))
vi.mock('components/viewer/DerivedIndexVisualizer/DerivedIndexVisualizer', () => ({ DerivedIndexVisualizer: bars }))

// One button per element, which reports it as pressed.
vi.mock('../submenu/PeriodicTable/PeriodicTable', async importOriginal => ({
  ...await importOriginal<object>(),
  default: ({ onElementSelect, selectedElements }: {
    onElementSelect: (element: Element) => void
    selectedElements: Element[]
  }) => (
    <>
      {[
        { name: 'Thorium', atomicNumber: 90 },
        { name: 'Neon', atomicNumber: 10 },
      ].map(element => (
        <button key={element.name} onClick={() => onElementSelect(element as Element)}>
          {element.name}{selectedElements.some(({ name }) => name === element.name) ? ' (selected)' : ''}
        </button>
      ))}
    </>
  ),
}))

async function openTable() {
  render(<ChemistrySection />)
  await userEvent.click(screen.getByRole('button', { name: 'Periodic Table' }))
}

beforeEach(() => {
  layerContext.selectedLayers = []
  layerContext.tickedLayers = new Set()
  vi.clearAllMocks()
})

describe('ChemistrySection element selection', () => {
  it('adds the entry of an element', async () => {
    await openTable()
    await userEvent.click(screen.getByRole('button', { name: 'Thorium' }))
    expect(layerContext.addEntry).toHaveBeenCalledExactlyOnceWith('chemical:thorium')
    expect(layerContext.removeEntry).not.toHaveBeenCalled()
  })

  it('removes the entry of an element with a map in Layer Management', async () => {
    layerContext.selectedLayers = ['thorium_grs']
    await openTable()
    await userEvent.click(screen.getByRole('button', { name: 'Thorium (selected)' }))
    expect(layerContext.removeEntry).toHaveBeenCalledExactlyOnceWith('chemical:thorium')
    expect(layerContext.addEntry).not.toHaveBeenCalled()
  })

  it('does nothing for an element without a map', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await openTable()
    await userEvent.click(screen.getByRole('button', { name: 'Neon' }))
    expect(warn).toHaveBeenCalledExactlyOnceWith('No layers found for element Neon')
    expect(layerContext.addEntry).not.toHaveBeenCalled()
  })
})

describe('ChemistrySection scanners', () => {
  const unticked = ['thorium_kaguya_grs', 'feo_kaguya_mi_shi2026', 'olivine_kaguya_sp_lemelin2022_north_pole']
  const ticked = [
    'thorium_grs', 'feo_lp_grs', 'mg_number',
    'olivine_kaguya_mi_lemelin2016', 'olivine_kaguya_sp_lemelin2022_south_pole',
  ]
  const shown = (title: string) => JSON.parse(screen.getByRole('region', { name: title }).textContent ?? '')

  beforeEach(() => {
    layerContext.selectedLayers = [...unticked, ...ticked]
    layerContext.tickedLayers = new Set(ticked)
    Object.assign(scanners, {
      showElementScanner: true, showCompoundScanner: true, showDerivedIndexScanner: true, showMineralScanner: true,
    })
  })

  afterEach(() => {
    Object.assign(scanners, {
      showElementScanner: false, showCompoundScanner: false, showDerivedIndexScanner: false, showMineralScanner: false,
    })
  })

  it('read the ticked maps alone', () => {
    render(<ChemistrySection />)
    expect(vi.mocked(pointValueService.setSelectedLayers)).toHaveBeenLastCalledWith([
      'thorium_grs', 'feo_lp_grs', 'mg_number',
      'olivine_kaguya_mi_lemelin2016', 'olivine_kaguya_sp_lemelin2022_south_pole',
    ])

    act(() => point.listener!({
      values: Object.fromEntries([...unticked, 'thorium_grs', 'feo_lp_grs', 'mg_number'].map(id => [id, 1])),
      unavailableLayerIds: ['olivine_kaguya_mi_lemelin2016'],
    }))
    expect(shown('Element Scanner')).toEqual({ values: ['thorium_grs'], nodata: [], unavailable: [] })
    expect(shown('Compound Scanner')).toEqual({ values: ['feo_lp_grs'], nodata: [], unavailable: [] })
    expect(shown('Derived Index Scanner')).toEqual({ values: ['mg_number'], nodata: [], unavailable: [] })
    expect(shown('Mineral Scanner')).toEqual({
      values: [],
      nodata: ['olivine_kaguya_sp_lemelin2022_south_pole'],
      unavailable: ['olivine_kaguya_mi_lemelin2016'],
    })

    act(() => point.listener!({ values: {}, unavailableLayerIds: ticked }))
    expect(shown('Element Scanner')).toEqual({ values: [], nodata: [], unavailable: ['thorium_grs'] })
    expect(shown('Compound Scanner')).toEqual({ values: [], nodata: [], unavailable: ['feo_lp_grs'] })
    expect(shown('Derived Index Scanner')).toEqual({ values: [], nodata: [], unavailable: ['mg_number'] })
  })

  it.each([
    { title: 'Element Scanner', open: 'showElementScanner', layer: 'thorium_grs' },
    { title: 'Compound Scanner', open: 'showCompoundScanner', layer: 'feo_lp_grs' },
    { title: 'Derived Index Scanner', open: 'showDerivedIndexScanner', layer: 'mg_number' },
    { title: 'Mineral Scanner', open: 'showMineralScanner', layer: 'olivine_kaguya_mi_lemelin2016' },
  ])('show the values of the $title when it is open alone', ({ title, open, layer }) => {
    Object.assign(scanners, {
      showElementScanner: false, showCompoundScanner: false, showDerivedIndexScanner: false, showMineralScanner: false,
      [open]: true,
    })
    render(<ChemistrySection />)
    expect(vi.mocked(pointValueService.setSelectedLayers).mock.lastCall![0]).toContain(layer)

    act(() => point.listener!({ values: { [layer]: 1 }, unavailableLayerIds: [] }))
    expect(shown(title).values).toEqual([layer])
  })

  it('give the values in the order of Layer Management', () => {
    const listed = [
      'iron_lp_grs', 'thorium_grs', 'tio2_kaguya_mi_shi2026', 'feo_lp_grs',
      'plagioclase_kaguya_mi_lemelin2016', 'olivine_kaguya_mi_lemelin2016',
    ]
    layerContext.selectedLayers = listed
    layerContext.tickedLayers = new Set(listed)
    render(<ChemistrySection />)

    act(() => point.listener!({
      values: Object.fromEntries([...listed].reverse().map(id => [id, 1])),
      unavailableLayerIds: [],
    }))
    expect(shown('Element Scanner').values).toEqual(['iron_lp_grs', 'thorium_grs'])
    expect(shown('Compound Scanner').values).toEqual(['tio2_kaguya_mi_shi2026', 'feo_lp_grs'])
    expect(shown('Mineral Scanner').values).toEqual(['plagioclase_kaguya_mi_lemelin2016', 'olivine_kaguya_mi_lemelin2016'])
  })
})
