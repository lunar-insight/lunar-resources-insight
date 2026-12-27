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
  listener: undefined as undefined | ((data: { values: Record<string, number>; unavailableLayerIds: string[]; isPaused?: boolean }) => void),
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
      return () => { point.listener = undefined }
    },
  },
}))

// The layers a scanner shows, by kind.
type BarsProps = {
  layerIds: string[]
  values: Record<string, number>; nodataLayerIds: string[]; unavailableLayerIds: string[]; unreadLayerIds: string[]
}
const order = vi.hoisted(() => ({ layerIds: [] as string[][] }))
const bars = vi.hoisted(() => ({ layerIds, values, nodataLayerIds, unavailableLayerIds, unreadLayerIds }: BarsProps) => {
  order.layerIds.push(layerIds)
  return JSON.stringify({
    values: Object.keys(values), nodata: nodataLayerIds, unavailable: unavailableLayerIds, unread: unreadLayerIds,
  })
})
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
    expect(shown('Element Scanner')).toEqual({ values: ['thorium_grs'], nodata: [], unavailable: [], unread: [] })
    expect(shown('Compound Scanner')).toEqual({ values: ['feo_lp_grs'], nodata: [], unavailable: [], unread: [] })
    expect(shown('Derived Index Scanner')).toEqual({ values: ['mg_number'], nodata: [], unavailable: [], unread: [] })
    expect(shown('Mineral Scanner')).toEqual({
      values: [],
      nodata: ['olivine_kaguya_sp_lemelin2022_south_pole'],
      unavailable: ['olivine_kaguya_mi_lemelin2016'],
      unread: [],
    })

    act(() => point.listener!({ values: {}, unavailableLayerIds: ticked }))
    expect(shown('Element Scanner')).toEqual({ values: [], nodata: [], unavailable: ['thorium_grs'], unread: [] })
    expect(shown('Compound Scanner')).toEqual({ values: [], nodata: [], unavailable: ['feo_lp_grs'], unread: [] })
    expect(shown('Derived Index Scanner')).toEqual({ values: [], nodata: [], unavailable: ['mg_number'], unread: [] })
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

  it('give all their ticked maps in the order of Layer Management, with or without a value', () => {
    const listed = ['iron_ch2_class', 'aluminum_ch2_class', 'aluminum_lp_grs', 'sodium_ch2_class']
    layerContext.selectedLayers = listed
    layerContext.tickedLayers = new Set(listed)
    render(<ChemistrySection />)

    order.layerIds = []
    act(() => point.listener!({ values: { aluminum_lp_grs: 1 }, unavailableLayerIds: ['aluminum_ch2_class'] }))
    expect(order.layerIds).toContainEqual(listed)
  })

  describe('after a change of the ticked maps', () => {
    const kinds = [
      { title: 'Element Scanner', first: 'thorium_grs', second: 'thorium_kaguya_grs' },
      { title: 'Compound Scanner', first: 'feo_lp_grs', second: 'feo_kaguya_mi_shi2026' },
      { title: 'Mineral Scanner', first: 'olivine_kaguya_mi_lemelin2016', second: 'olivine_kaguya_sp_lemelin2022_north_pole' },
    ]
    const listed = [...kinds.flatMap(({ first, second }) => [first, second]), 'mg_number']
    const pause = () => act(() => point.listener!({ values: {}, unavailableLayerIds: [], isPaused: true }))
    const read = (ids: string[], unavailableLayerIds: string[] = []) => act(() => point.listener!({
      values: Object.fromEntries(ids.map(id => [id, 1])), unavailableLayerIds,
    }))
    const renderWith = (ids: string[]) => {
      layerContext.selectedLayers = listed
      layerContext.tickedLayers = new Set(ids)
      const { rerender } = render(<ChemistrySection />)
      return (next: string[]) => {
        layerContext.tickedLayers = new Set(next)
        rerender(<ChemistrySection />)
      }
    }

    it.each(kinds)('an unticked map leaves the $title at once', ({ title, first, second }) => {
      const tick = renderWith([first, second])
      read([first, second])
      pause()
      tick([second])
      expect(shown(title)).toEqual({ values: [second], nodata: [], unavailable: [], unread: [] })
    })

    it.each(kinds)('a map ticked in the $title is not read until the next reading', ({ title, first, second }) => {
      const tick = renderWith([first])
      read([first])
      pause()
      tick([first, second])
      expect(shown(title)).toEqual({ values: [first], nodata: [], unavailable: [], unread: [second] })

      tick([second])
      expect(shown(title)).toEqual({ values: [], nodata: [], unavailable: [], unread: [second] })

      read([])
      expect(shown(title)).toEqual({ values: [], nodata: [second], unavailable: [], unread: [] })
    })

    it('a derived index is not read until the next reading', () => {
      const tick = renderWith(['thorium_grs'])
      read(['thorium_grs'])
      tick(['thorium_grs', 'mg_number'])
      expect(shown('Derived Index Scanner')).toEqual({ values: [], nodata: [], unavailable: [], unread: ['mg_number'] })
    })

    it('keep a failed reading while paused', () => {
      renderWith(['thorium_grs'])
      read([], ['thorium_grs'])
      pause()
      expect(shown('Element Scanner')).toEqual({ values: [], nodata: [], unavailable: ['thorium_grs'], unread: [] })
    })

    it.each([...kinds.map(({ title }) => title), 'Derived Index Scanner'])('the %s says when no map is ticked', title => {
      const tick = renderWith(listed)
      read(listed)
      pause()
      tick([])
      expect(screen.getByRole('region', { name: title })).toHaveTextContent(
        'No map ticked' + 'Tick a map in Layer Management to scan it'
      )
    })
  })

  it('ask for the cursor before the first reading', () => {
    render(<ChemistrySection />)
    ;['Element Scanner', 'Compound Scanner', 'Derived Index Scanner', 'Mineral Scanner'].forEach(title =>
      expect(screen.getByRole('region', { name: title })).toHaveTextContent('Hover over the map to scan resources'))
  })

  it('ask for the cursor while Layer Management has no layer for them', () => {
    layerContext.selectedLayers = ['thorium_grs']
    layerContext.tickedLayers = new Set(['thorium_grs'])
    render(<ChemistrySection />)
    expect(screen.getByRole('region', { name: 'Mineral Scanner' })).toHaveTextContent('Hover over the map to scan resources')
  })

  it('ask for the cursor again once every window was closed', () => {
    const { rerender } = render(<ChemistrySection />)
    act(() => point.listener!({ values: { thorium_grs: 1 }, unavailableLayerIds: [] }))
    const open = { ...scanners }
    Object.assign(scanners, {
      showElementScanner: false, showCompoundScanner: false, showDerivedIndexScanner: false, showMineralScanner: false,
    })
    rerender(<ChemistrySection />)
    expect(pointValueService.stop).toHaveBeenCalled()

    Object.assign(scanners, open)
    rerender(<ChemistrySection />)
    expect(screen.getByRole('region', { name: 'Element Scanner' })).toHaveTextContent('Hover over the map to scan resources')
  })

  // A chart cannot be drawn in a hidden window.
  it.each([
    { title: 'Element Scanner', open: 'showElementScanner' },
    { title: 'Compound Scanner', open: 'showCompoundScanner' },
    { title: 'Derived Index Scanner', open: 'showDerivedIndexScanner' },
    { title: 'Mineral Scanner', open: 'showMineralScanner' },
  ])('forget the reading of the $title when it closes', ({ title, open }) => {
    const { rerender } = render(<ChemistrySection />)
    act(() => point.listener!({ values: {}, unavailableLayerIds: ticked }))
    Object.assign(scanners, { [open]: false })
    rerender(<ChemistrySection />)
    Object.assign(scanners, { [open]: true })
    rerender(<ChemistrySection />)

    const texts = screen.getAllByRole('region').map(region => [region.getAttribute('aria-label'), region.textContent])
    expect(texts.filter(([, text]) => text === 'Hover over the map to scan resources').map(([label]) => label)).toEqual([title])
  })

  it('receive an answer given during the change of selection', () => {
    layerContext.selectedLayers = ['thorium_grs', 'thorium_kaguya_grs']
    layerContext.tickedLayers = new Set(['thorium_grs'])
    const { rerender } = render(<ChemistrySection />)
    vi.mocked(pointValueService.setSelectedLayers).mockImplementationOnce(() =>
      point.listener?.({ values: {}, unavailableLayerIds: [] }))
    layerContext.tickedLayers = new Set(['thorium_kaguya_grs'])
    rerender(<ChemistrySection />)
    expect(shown('Element Scanner')).toEqual({ values: [], nodata: ['thorium_kaguya_grs'], unavailable: [], unread: [] })
  })

  it('show the derived index window as paused', () => {
    render(<ChemistrySection />)
    act(() => point.listener!({ values: { mg_number: 1 }, unavailableLayerIds: [] }))
    act(() => point.listener!({ values: {}, unavailableLayerIds: [], isPaused: true }))
    expect(screen.getByRole('region', { name: 'Derived Index Scanner' })).toHaveTextContent('Scan paused')
  })
})
