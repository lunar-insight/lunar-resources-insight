import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const context = vi.hoisted(() => ({
  selectedLayers: [] as string[],
  selectedEntries: [] as string[],
  tickedLayers: new Set<string>(),
  visibleEntries: new Set<string>(),
  dynamicLayerMetadata: new Map<string, { displayName: string; category: string; element?: string }>(),
  removeEntry: vi.fn(),
  reorderLayers: vi.fn(),
  setVisibleEntries: vi.fn(),
}))
const stac = vi.hoisted(() => ({ pending: new Map<string, (item: unknown) => void>() }))
const sidebar = vi.hoisted(() => ({ isSidebarOpen: true, closeSidebar: vi.fn() }))

vi.mock('utils/context/SidebarContext', () => ({
  useSidebarContext: () => sidebar,
}))
vi.mock('utils/context/LayerContext', () => ({ useLayerContext: () => context }))
vi.mock('services/StacService', () => ({
  stacService: { fetchStacItem: (path: string) => new Promise(resolve => stac.pending.set(path, resolve)) },
  getStacRole: (properties: { 'lri:role'?: string }) => properties['lri:role'],
}))

type Item = { id: string; maps: string[] }
type ItemProps = {
  children: string
  layerId: string
  entryId?: string
  category?: string
  role?: string
  isFirstOfNewCategory?: boolean
  accordionContent: React.ReactNode
  onRemove: () => void
}

// The list shows each row's props, and reorders by reversing its items.
vi.mock('../GridListLayerComponent/GridListLayerComponent', () => ({
  GridListLayer: ({ items, children, onReorder, centerText }: {
    items: Item[]; children: (item: Item) => React.ReactNode; onReorder: (items: Item[]) => void; centerText: React.ReactNode
  }) => (
    <div>
      {items.length === 0 && centerText}
      <button onClick={() => onReorder([...items].reverse())}>Reverse</button>
      {items.map(item => <div key={item.id}>{children(item)}</div>)}
    </div>
  ),
  GridListLayerItem: ({ children, layerId, entryId, category, role, isFirstOfNewCategory, accordionContent, onRemove }: ItemProps) => (
    <div
      data-testid={layerId}
      data-entry={entryId}
      data-category={category}
      data-role={role}
      data-first={isFirstOfNewCategory}
    >
      <span>{children}</span>
      <button onClick={onRemove}>Remove</button>
      {accordionContent}
    </div>
  ),
}))
vi.mock('../EntryMaps/EntryMaps', () => ({
  EntryMaps: ({ entryId, maps }: { entryId: string; maps: string[] }) => <div>Maps of {entryId}: {maps.join()}</div>,
}))
vi.mock('components/ui/VariantSelector/VariantSelector', () => ({ VariantSelector: () => <div>Versions</div> }))
vi.mock('components/ui/LayerGradientSelect/LayerGradientSelect', () => ({ default: () => <div>Ramp</div> }))
vi.mock('../Slider/LayerRangeSlider/LayerRangeSlider', () => ({ LayerRangeSlider: () => <div>Range</div> }))
vi.mock('../Slider/LayerOpacitySlider/LayerOpacitySlider', () => ({ LayerOpacitySlider: () => <div>Opacity</div> }))
vi.mock('../Checkbox/RangeFilterCheckbox/RangeFilterCheckbox', () => ({ RangeFilterCheckbox: () => <div>Filter</div> }))
vi.mock('../Checkbox/GradientLockCheckbox/GradientLockCheckbox', () => ({ GradientLockCheckbox: () => <div>Lock</div> }))

import { Sidebar } from './Sidebar'

const THORIUM_MAPS = ['thorium_kaguya_grs', 'thorium_count_rate_wilson', 'thorium_lp_grs_prettyman2006', 'thorium_grs']
const FEO_MAPS = ['feo_kaguya_mi_shi2026', 'feo_lp_grs_prettyman2006', 'feo_lp_grs']
const HYDROGEN = 'hydrogen_lawrence2022'

function list(entries: [string, string[]][], ticked: string[]) {
  context.selectedEntries = entries.map(([entryId]) => entryId)
  context.selectedLayers = entries.flatMap(([, maps]) => maps)
  context.tickedLayers = new Set(ticked)
}

beforeEach(() => {
  list([], [])
  context.visibleEntries = new Set()
  context.dynamicLayerMetadata = new Map()
  context.removeEntry.mockReset()
  context.reorderLayers.mockReset()
  context.setVisibleEntries.mockReset()
  stac.pending.clear()
  sidebar.isSidebarOpen = true
})

describe('Sidebar', () => {
  it('opens and closes', () => {
    const { container, rerender } = render(<Sidebar />)
    expect((container.firstChild as HTMLElement).className).toMatch(/open/)
    sidebar.isSidebarOpen = false
    rerender(<Sidebar />)
    expect((container.firstChild as HTMLElement).className).toMatch(/closed/)
  })

  it('says how to add a layer while the list is empty', () => {
    render(<Sidebar />)
    expect(screen.getByText(/No geographic layer selected/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove all layers' })).toBeDisabled()
  })

  it('gives an entry with several maps one row, with the ticked ones on its second line', () => {
    list([['chemical:thorium', THORIUM_MAPS]], ['thorium_kaguya_grs', 'thorium_grs'])
    render(<Sidebar />)
    const row = screen.getByTestId('thorium_kaguya_grs')
    expect(row).toHaveAttribute('data-entry', 'chemical:thorium')
    expect(row).toHaveTextContent('Thorium · 2 of 4 maps · Kaguya GRS, LP GRS')
    expect(row).toHaveTextContent(`Maps of chemical:thorium: ${THORIUM_MAPS.join()}`)
    expect(row).not.toHaveAttribute('data-role')
  })

  it('names each ticked dataset once, and none when no map is ticked', () => {
    list([['mineral:olivine', ['olivine_kaguya_sp_lemelin2022_south_pole', 'olivine_kaguya_sp_lemelin2022_north_pole']]],
      ['olivine_kaguya_sp_lemelin2022_south_pole', 'olivine_kaguya_sp_lemelin2022_north_pole'])
    const { rerender } = render(<Sidebar />)
    expect(screen.getByText('Olivine · 2 of 2 maps · Kaguya SP (Lemelin 2022)')).toBeInTheDocument()
    context.tickedLayers = new Set()
    rerender(<Sidebar />)
    expect(screen.getByText('Olivine · 0 of 2 maps')).toBeInTheDocument()
  })

  it('keeps the row and panel of a single map, with its role', async () => {
    list([['chemical:hydrogen', [HYDROGEN]]], [HYDROGEN])
    render(<Sidebar />)
    const row = screen.getByTestId(HYDROGEN)
    expect(row).not.toHaveAttribute('data-entry')
    expect(row).toHaveTextContent('Hydrogen Abundance · LP NS (Lawrence 2022)')
    expect(within(row).getByText('Versions')).toBeInTheDocument()
    expect(within(row).getByText('Opacity')).toBeInTheDocument()

    await act(async () => stac.pending.get('lunar_prospector/lawrence2022/hydrogen_abundance/hydrogen_abundance_lawrence.json')!({
      properties: { 'lri:role': 'Measured' },
    }))
    expect(row).toHaveAttribute('data-role', 'Measured')
  })

  it('names a layer without a configuration from its metadata, or by its id', () => {
    list([['basalt', ['basalt']], ['custom', ['custom']]], ['basalt', 'custom'])
    context.dynamicLayerMetadata = new Map([['basalt', { displayName: 'Basalt', category: 'rock' }]])
    render(<Sidebar />)
    expect(screen.getByTestId('basalt')).toHaveTextContent('Basalt')
    expect(screen.getByTestId('basalt')).toHaveAttribute('data-category', 'rock')
    expect(screen.getByTestId('custom')).toHaveTextContent('custom')
    expect(screen.getByTestId('custom')).toHaveAttribute('data-first', 'true')
  })

  it('marks the first row of each category', () => {
    list([['chemical:thorium', THORIUM_MAPS], ['chemical:hydrogen', [HYDROGEN]], ['compound:feo', FEO_MAPS]], [])
    render(<Sidebar />)
    expect(screen.getByTestId('thorium_kaguya_grs')).toHaveAttribute('data-first', 'false')
    expect(screen.getByTestId(HYDROGEN)).toHaveAttribute('data-first', 'false')
    expect(screen.getByTestId('feo_kaguya_mi_shi2026')).toHaveAttribute('data-first', 'true')
  })

  it('shows the interpretation of a derived index', () => {
    list([['mg_number', ['mg_number']]], ['mg_number'])
    render(<Sidebar />)
    expect(screen.getByText(/─►/)).toBeInTheDocument()
  })

  it('moves the maps of an entry together', async () => {
    list([['chemical:thorium', THORIUM_MAPS], ['chemical:hydrogen', [HYDROGEN]]], [])
    render(<Sidebar />)
    await userEvent.click(screen.getByRole('button', { name: 'Reverse' }))
    expect(context.reorderLayers).toHaveBeenCalledWith([HYDROGEN, ...THORIUM_MAPS])
  })

  it('removes an entry by its row, and every entry with Remove all', async () => {
    list([['chemical:thorium', THORIUM_MAPS], ['chemical:hydrogen', [HYDROGEN]]], [])
    render(<Sidebar />)
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0])
    expect(context.removeEntry).toHaveBeenCalledExactlyOnceWith('chemical:thorium')
    context.removeEntry.mockReset()
    await userEvent.click(screen.getByRole('button', { name: 'Remove all layers' }))
    expect(context.removeEntry.mock.calls.map(([id]) => id)).toEqual(['chemical:thorium', 'chemical:hydrogen'])
  })

  it('shows and hides every entry', async () => {
    list([['chemical:thorium', THORIUM_MAPS]], [])
    render(<Sidebar />)
    await userEvent.click(screen.getByRole('button', { name: /Show All/ }))
    expect(context.setVisibleEntries).toHaveBeenCalledWith(new Set(['chemical:thorium']))
  })

  it('ignores records that arrive after the list changed', async () => {
    list([['chemical:hydrogen', [HYDROGEN]]], [HYDROGEN])
    const { rerender } = render(<Sidebar />)
    const answer = [...stac.pending.values()][0]
    list([['basalt', ['basalt']]], ['basalt'])
    rerender(<Sidebar />)
    await act(async () => answer({ properties: { 'lri:role': 'Measured' } }))
    expect(screen.getByTestId('basalt')).not.toHaveAttribute('data-role')
  })

  it('leaves out the role of a layer without a record', async () => {
    list([['chemical:hydrogen', [HYDROGEN]]], [HYDROGEN])
    render(<Sidebar />)
    await act(async () => [...stac.pending.values()][0](null))
    expect(screen.getByTestId(HYDROGEN)).not.toHaveAttribute('data-role')
  })
})
