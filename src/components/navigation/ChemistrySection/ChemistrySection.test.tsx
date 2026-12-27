import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Element } from 'constants/periodicTableData'
import { layersConfig } from 'geoConfigExporter'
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
const zIndex = vi.hoisted(() => ({ registerModal: vi.fn(), unregisterModal: vi.fn() }))
const point = vi.hoisted(() => ({
  listener: undefined as undefined | ((data: { values: Record<string, number>; unavailableLayerIds: string[]; isPaused?: boolean }) => void),
}))

vi.mock('utils/context/LayerContext', () => ({ useLayerContext: () => layerContext }))
vi.mock('utils/context/ScannerContext', () => ({ useScannerContext: () => scanners }))
vi.mock('utils/context/ViewerContext', () => ({ useViewer: () => ({ viewer: undefined as unknown }) }))
vi.mock('utils/ZIndexProvider', () => ({ useZIndex: () => zIndex }))
vi.mock('components/reference/BoundaryRefProvider', () => ({ useBoundaryRef: () => ({ current: null as HTMLElement | null }) }))
vi.mock('hooks/useMouseTrackingControl', () => ({ useMouseTrackingControl: vi.fn() }))
vi.mock('components/layout/DraggableBoxContentContainer/DraggableBoxContentContainer', () => ({
  DraggableBoxContentContainer: ({ isOpen, onClose, title, children }: {
    isOpen: boolean
    onClose: () => void
    title: string
    children: React.ReactNode
  }) =>
    isOpen ? <section aria-label={title}><button aria-label="Close" onClick={onClose} />{children}</section> : null,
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
type LayersProps = {
  layerIds: string[]
  values: Record<string, number>; nodataLayerIds: string[]; unavailableLayerIds: string[]; unreadLayerIds: string[]
}
type BarsProps = LayersProps & {
  activeDatasetBySymbol: Map<string, string>
  onSelectDataset: (symbol: string, layerName: string) => void
}
const layersByState = vi.hoisted(() => ({ values, nodataLayerIds, unavailableLayerIds, unreadLayerIds }: LayersProps) =>
  JSON.stringify({
    values: Object.keys(values), nodata: nodataLayerIds, unavailable: unavailableLayerIds, unread: unreadLayerIds,
  }))
// One button per layer, which picks it as the dataset of the bar "Sy".
vi.mock('components/viewer/ResourceBarsVisualizer/ResourceBarsVisualizer', () => ({
  ResourceBarsVisualizer: (props: BarsProps) => (
    <div
      data-testid="bars"
      data-props={JSON.stringify({
        layerIds: props.layerIds, values: props.values, datasets: Object.fromEntries(props.activeDatasetBySymbol),
      })}
    >
      {layersByState(props)}
      {props.layerIds.map(id => (
        <button key={id} aria-label={`Pick ${id}`} onClick={() => props.onSelectDataset('Sy', id)} />
      ))}
    </div>
  ),
}))
vi.mock('components/viewer/DerivedIndexVisualizer/DerivedIndexVisualizer', () => ({ DerivedIndexVisualizer: layersByState }))

vi.mock('../submenu/Compound/Compound', () => ({ default: () => <p>List of compounds</p> }))
vi.mock('../submenu/DerivedIndices/DerivedIndices', () => ({ default: () => <p>List of derived indices</p> }))

// One button per element, which reports it as pressed, and the list of the selected ones.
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
      <ul>{selectedElements.map(({ name }) => <li key={name}>{name}</li>)}</ul>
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

  describe('with maps that name no element of the table', () => {
    beforeEach(() => {
      layersConfig.layers.unnamed_map = { filename: 'unnamed.tif', category: 'chemical' }
      layersConfig.layers.unknown_map = { filename: 'unknown.tif', category: 'chemical', element: 'unobtainium' }
    })
    afterEach(() => {
      delete layersConfig.layers.unnamed_map
      delete layersConfig.layers.unknown_map
    })

    it('selects the elements of the other maps alone', async () => {
      layerContext.selectedLayers = ['unnamed_map', 'unknown_map', 'thorium_grs']
      await openTable()
      expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Thorium'])
    })
  })
})

describe('ChemistrySection windows', () => {
  it.each([
    { button: 'Periodic Table', title: 'Periodic Table of Elements', id: 'periodic-table-modal', content: 'Thorium' },
    { button: 'Compound', title: 'Chemical Compounds', id: 'compound-modal', content: 'List of compounds' },
    { button: 'Derived Indices', title: 'Derived Indices', id: 'derived-indices-modal', content: 'List of derived indices' },
  ])('open and close from the $button button', async ({ button, title, id, content }) => {
    render(<ChemistrySection />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: button }))
    const dialog = screen.getByRole('dialog', { name: title })
    expect(within(dialog).getByText(content)).toBeInTheDocument()
    expect(zIndex.registerModal).toHaveBeenCalledExactlyOnceWith(id)
    expect(zIndex.unregisterModal).not.toHaveBeenCalled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(zIndex.unregisterModal).toHaveBeenCalledExactlyOnceWith(id)
  })
})

describe('ChemistrySection scanners', () => {
  const unticked = ['thorium_kaguya_grs', 'feo_kaguya_mi_shi2026', 'olivine_kaguya_sp_lemelin2022_north_pole']
  const ticked = [
    'thorium_grs', 'feo_lp_grs', 'mg_number',
    'olivine_kaguya_mi_lemelin2016', 'olivine_kaguya_sp_lemelin2022_south_pole',
  ]
  const shown = (title: string) => JSON.parse(screen.getByRole('region', { name: title }).textContent ?? '')
  // Whether each scanner was asked to open or close
  const toggles = () => [
    scanners.toggleElementScanner, scanners.toggleCompoundScanner,
    scanners.toggleDerivedIndexScanner, scanners.toggleMineralScanner,
  ].map(toggle => toggle.mock.calls.length > 0)
  const barsOf = (title: string): { layerIds: string[]; values: Record<string, number>; datasets: Record<string, string> } =>
    JSON.parse(within(screen.getByRole('region', { name: title })).getByTestId('bars').dataset.props!)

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

    act(() => point.listener!({ values: { aluminum_lp_grs: 1 }, unavailableLayerIds: ['aluminum_ch2_class'] }))
    expect(barsOf('Element Scanner').layerIds).toEqual(listed)
  })

  it.each([
    { title: 'Element Scanner', toggle: scanners.toggleElementScanner },
    { title: 'Compound Scanner', toggle: scanners.toggleCompoundScanner },
    { title: 'Derived Index Scanner', toggle: scanners.toggleDerivedIndexScanner },
    { title: 'Mineral Scanner', toggle: scanners.toggleMineralScanner },
  ])('close the $title from its close button', async ({ title, toggle }) => {
    render(<ChemistrySection />)
    await userEvent.click(within(screen.getByRole('region', { name: title })).getByRole('button', { name: 'Close' }))
    expect(toggle).toHaveBeenCalledExactlyOnceWith(false)
    expect(toggles().filter(called => called)).toHaveLength(1)
  })

  it.each([
    { title: 'Element Scanner', toggle: scanners.toggleElementScanner, category: 'chemical' },
    { title: 'Compound Scanner', toggle: scanners.toggleCompoundScanner, category: 'compound' },
    { title: 'Derived Index Scanner', toggle: scanners.toggleDerivedIndexScanner, category: 'derived-index' },
    { title: 'Mineral Scanner', toggle: scanners.toggleMineralScanner, category: 'mineral' },
  ])('close the $title once its last map leaves Layer Management', ({ toggle, category }) => {
    const all = layerContext.selectedLayers
    const others = all.filter(id => layersConfig.layers[id].category !== category)
    const last = all.find(id => !others.includes(id))!
    const { rerender } = render(<ChemistrySection />)

    layerContext.selectedLayers = [...others, last]
    rerender(<ChemistrySection />)
    expect(toggles()).not.toContain(true)

    layerContext.selectedLayers = others
    rerender(<ChemistrySection />)
    expect(toggle).toHaveBeenCalledExactlyOnceWith(false)
    expect(toggles().filter(called => called)).toHaveLength(1)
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

    it.each(kinds)('the bars of the $title follow a new order while paused, with their values', ({ title, first, second }) => {
      layerContext.selectedLayers = listed
      layerContext.tickedLayers = new Set([first, second])
      const { rerender } = render(<ChemistrySection />)
      act(() => point.listener!({ values: { [first]: 1, [second]: 2 }, unavailableLayerIds: [] }))
      pause()
      expect(barsOf(title)).toMatchObject({ layerIds: [first, second], values: { [first]: 1, [second]: 2 } })

      layerContext.selectedLayers = [...listed].reverse()
      rerender(<ChemistrySection />)
      expect(barsOf(title)).toMatchObject({ layerIds: [second, first], values: { [first]: 1, [second]: 2 } })
    })

    it.each(kinds)('the $title alone takes the dataset picked in it, and keeps it while paused', async ({ title, first, second }) => {
      renderWith(listed)
      read(listed)
      const region = within(screen.getByRole('region', { name: title }))
      await userEvent.click(region.getByRole('button', { name: `Pick ${second}` }))
      const datasets = () => kinds.map(kind => [kind.title, barsOf(kind.title).datasets])
      const expected = (picked: string) => kinds.map(kind => [kind.title, kind.title === title ? { Sy: picked } : {}])
      expect(datasets()).toEqual(expected(second))

      pause()
      expect(datasets()).toEqual(expected(second))

      await userEvent.click(region.getByRole('button', { name: `Pick ${first}` }))
      expect(datasets()).toEqual(expected(first))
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
