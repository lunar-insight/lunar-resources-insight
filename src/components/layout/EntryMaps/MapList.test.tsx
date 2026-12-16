import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { stacOf } from 'utils/mapLines'
import { mapsOfEntry } from 'utils/layerEntries'
import type { DroppableCollectionReorderEvent } from 'react-aria-components'

const context = vi.hoisted(() => ({
  tickedLayers: new Set<string>(),
  visibleLayers: new Set<string>(),
  activeVariants: new Map<string, number>(),
  opacities: new Map<string, number>(),
  opacityListeners: new Set<() => void>(),
  filter: false,
  setLayerTicked: vi.fn(),
  tickOnlyLayer: vi.fn(),
  orderMaps: vi.fn(),
}))
const dnd = vi.hoisted(() => ({ options: undefined as any }))
const stats = vi.hoisted(() => ({ valid: new Map<string, number>(), listeners: new Set<() => void>() }))
const records = vi.hoisted(() => new Map<string, unknown>())

vi.mock('utils/context/LayerContext', () => ({
  useLayerContext: () => ({
    ...context,
    getLayerStyle: () => ({ filter: context.filter }),
    getLayerOpacity: (id: string) => context.opacities.get(id) ?? 1,
    subscribeToOpacity: (listener: () => void) => {
      context.opacityListeners.add(listener)
      return () => context.opacityListeners.delete(listener)
    },
  }),
}))
vi.mock('services/LayerStatsService', () => ({
  layerStatsService: {
    getLayerStats: (id: string) => ({ validPercent: stats.valid.get(id) }),
    subscribe: (listener: () => void) => {
      stats.listeners.add(listener)
      return () => stats.listeners.delete(listener)
    },
  },
}))
vi.mock('react-aria-components', async importOriginal => {
  const original = await importOriginal<typeof import('react-aria-components')>()
  return {
    ...original,
    useDragAndDrop: (options: any) => {
      dnd.options = options
      return original.useDragAndDrop(options)
    },
  }
})
vi.mock('hooks/useStacItems', () => ({ useStacItems: () => records }))
vi.mock('./MapOpacityButton', () => ({
  MapOpacityButton: ({ name, isOpen, onOpenChange }: { name: string; isOpen: boolean; onOpenChange: (open: boolean) => void }) => (
    <button aria-label={`Opacity of ${name}`} aria-expanded={isOpen} onClick={() => onOpenChange(!isOpen)} />
  ),
}))
vi.mock('./MapInfoButton', () => ({
  MapInfoButton: ({ name, stacPath }: { name: string; stacPath?: string }) => <button aria-label={`About ${name}`} data-stac={stacPath} />,
}))

import { MapList, droppedOrder } from './MapList'

const KAGUYA = 'thorium_kaguya_grs'
const COUNT_RATE = 'thorium_count_rate_wilson'
const PRETTYMAN = 'thorium_lp_grs_prettyman2006'
const LP = 'thorium_grs'
const MAPS = [KAGUYA, COUNT_RATE, PRETTYMAN, LP]
const MOON = [-180, -90, 180, 90]

const renderList = (maps = MAPS) => render(<MapList entryId="chemical:thorium" maps={maps} />)
const line = (name: string) => screen.getByRole('row', { name })
const drawn = (...ids: string[]) => {
  ids.forEach(id => { context.tickedLayers.add(id); context.visibleLayers.add(id) })
}

beforeEach(() => {
  context.tickedLayers = new Set()
  context.visibleLayers = new Set()
  context.activeVariants = new Map()
  context.opacities.clear()
  context.filter = false
  context.setLayerTicked.mockReset()
  context.tickOnlyLayer.mockReset()
  context.orderMaps.mockReset()
  stats.valid = new Map(MAPS.map(id => [id, 100]))
  records.clear()
  MAPS.forEach(id => records.set(stacOf(id)!, { bbox: MOON, properties: { mission: 'Mission', 'lri:resolution_km': 150 } }))
  records.set(stacOf(KAGUYA)!, { bbox: MOON, properties: { mission: 'Kaguya (SELENE)', 'lri:resolution_km': 130, 'lri:role': 'Measured' } })
})

describe('MapList', () => {
  it('lists every map of the entry, the top one first, with its details', () => {
    renderList()
    expect(screen.getByText('Maps, top one first')).toBeInTheDocument()
    const list = screen.getByRole('grid', { name: 'Maps of Thorium' })
    expect(within(list).getAllByRole('row').map(row => row.getAttribute('data-map'))).toEqual(MAPS)
    expect(within(line('Kaguya GRS')).getByText('130 km · Kaguya (SELENE)')).toHaveAttribute('title', '130 km · Kaguya (SELENE)')
    expect(within(line('Kaguya GRS')).getByTitle('Measured (direct instrument reading)')).toHaveTextContent('straighten')
    expect(within(line('LP GRS')).queryByTitle(/Measured/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'About LP GRS' })).toHaveAttribute('data-stac', stacOf(LP))
  })

  it.each([
    ['Measured', 'straighten', 'Measured (direct instrument reading)'],
    ['Modeled', 'model_training', 'Modeled (derived by a model from an indirect signal)'],
    ['Estimated', 'functions', 'Estimated (computed from other layers)'],
    ['Indicator', 'sensors', 'Indicator (proxy signal, not a real quantity)'],
  ])('shows the %s role with its own icon and tooltip', (role, icon, tooltip) => {
    records.set(stacOf(LP)!, { bbox: MOON, properties: { 'lri:role': role } })
    renderList()
    expect(within(line('LP GRS')).getByTitle(tooltip)).toHaveTextContent(icon)
  })

  it('follows the version a map shows', () => {
    context.activeVariants = new Map([[LP, 3]])
    renderList()
    expect(screen.getByRole('button', { name: 'About LP GRS' })).toHaveAttribute('data-stac', stacOf(LP, 3))
  })

  it('gives the % button to the ticked maps alone', () => {
    drawn(LP)
    renderList()
    expect(within(line('LP GRS')).getByRole('checkbox', { name: 'Show LP GRS' })).toBeChecked()
    expect(within(line('Kaguya GRS')).getByRole('checkbox', { name: 'Show Kaguya GRS' })).not.toBeChecked()
    expect(line('LP GRS')).toHaveAttribute('data-ticked', 'true')
    expect(screen.getAllByRole('button', { name: /^Opacity of/ })).toHaveLength(1)
  })

  it('ticks, unticks, and shows one map alone', async () => {
    drawn(LP)
    renderList()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Show Kaguya GRS' }))
    expect(context.setLayerTicked).toHaveBeenLastCalledWith(KAGUYA, true)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Show LP GRS' }))
    expect(context.setLayerTicked).toHaveBeenLastCalledWith(LP, false)
    await userEvent.click(screen.getByRole('button', { name: 'Show only Count rate (Wilson 2018)' }))
    expect(context.tickOnlyLayer).toHaveBeenCalledWith(COUNT_RATE)
  })

  it('marks a drawn map hidden under an opaque map with data everywhere', () => {
    drawn(KAGUYA, LP)
    renderList()
    expect(within(line('LP GRS')).getByText('Hidden')).toHaveAttribute('title', 'Hidden under Kaguya GRS')
    expect(within(line('Kaguya GRS')).queryByText('Hidden')).not.toBeInTheDocument()
  })

  it('marks nothing under a range filter', () => {
    drawn(KAGUYA, LP)
    context.filter = true
    renderList()
    expect(screen.queryByText('Hidden')).not.toBeInTheDocument()
  })

  it('follows the opacity of the top map', () => {
    drawn(KAGUYA, LP)
    renderList()
    act(() => {
      context.opacities.set(KAGUYA, 0.5)
      context.opacityListeners.forEach(listener => listener())
    })
    expect(screen.queryByText('Hidden')).not.toBeInTheDocument()
  })

  it('follows the statistics of the top map', () => {
    drawn(KAGUYA, LP)
    stats.valid.delete(KAGUYA)
    renderList()
    expect(screen.queryByText('Hidden')).not.toBeInTheDocument()
    act(() => {
      stats.valid.set(KAGUYA, 100)
      stats.listeners.forEach(listener => listener())
    })
    expect(screen.getByText('Hidden')).toBeInTheDocument()
  })

  it('lists a map without a record', () => {
    render(<MapList entryId="basalt" maps={['basalt']} />)
    expect(screen.getByRole('grid', { name: 'Maps of basalt' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'About basalt' })).not.toHaveAttribute('data-stac')
  })

  describe('entry with one map', () => {
    const IRON_LP = 'iron_lp_grs'
    const IRON_CLASS = 'iron_ch2_class'
    const controls = (row: HTMLElement) => [
      ...within(row).queryAllByRole('checkbox').map(() => 'checkbox'),
      ...within(row).queryAllByRole('button').map(button => button.getAttribute('aria-label')),
    ]

    beforeEach(() => {
      records.set(stacOf(IRON_LP)!, { bbox: MOON, properties: { mission: 'Lunar Prospector', 'lri:resolution_km': 150 } })
    })

    it('shows its map as one line, without what needs several maps', () => {
      drawn(IRON_LP)
      render(<MapList entryId="chemical:iron" maps={[IRON_LP]} />)
      expect(screen.queryByText('Maps, top one first')).not.toBeInTheDocument()
      const row = screen.getByRole('row', { name: 'LP GRS' })
      expect(row.className).toMatch(/single/)
      expect(within(row).getByText('150 km · Lunar Prospector')).toBeInTheDocument()
      expect(controls(row)).toEqual(['Opacity of LP GRS', 'About LP GRS'])
    })

    it('gains the checkbox, the handle, "Only" and the header with a second map, and nothing else', () => {
      drawn(IRON_LP)
      const { rerender } = render(<MapList entryId="chemical:iron" maps={[IRON_LP]} />)
      const alone = screen.getByRole('row', { name: 'LP GRS' }).textContent
      rerender(<MapList entryId="chemical:iron" maps={[IRON_CLASS, IRON_LP]} />)
      const row = screen.getByRole('row', { name: 'LP GRS' })
      expect(row.className).not.toMatch(/single/)
      expect(screen.getByText('Maps, top one first')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Reset order' })).not.toBeInTheDocument()
      expect(controls(row)).toEqual([
        'checkbox', 'Move LP GRS. Use the up and down arrow keys.', 'Opacity of LP GRS', 'Show only LP GRS', 'About LP GRS',
      ])
      expect(row.textContent).toBe(`reorder${alone}Only`)
    })
  })

  describe('order', () => {
    const drop = (keys: string[], key: string, dropPosition: 'before' | 'after') =>
      ({ type: 'drop', keys: new Set(keys), target: { type: 'item', key, dropPosition } }) as unknown as DroppableCollectionReorderEvent

    it('moves a map with its handle', () => {
      renderList()
      const handle = within(line('LP GRS')).getByRole('button', { name: 'Move LP GRS. Use the up and down arrow keys.' })
      expect(handle).toHaveAttribute('data-map-handle')
      expect(dnd.options.getItems(new Set([LP]))).toEqual([{ 'text/plain': 'LP GRS' }])
      dnd.options.onReorder(drop([LP], KAGUYA, 'before'))
      expect(context.orderMaps).toHaveBeenCalledWith([LP, KAGUYA, COUNT_RATE, PRETTYMAN])
    })

    it('offers to reset an order that was changed', async () => {
      const { rerender } = renderList()
      expect(screen.queryByRole('button', { name: 'Reset order' })).not.toBeInTheDocument()
      rerender(<MapList entryId="chemical:thorium" maps={[LP, KAGUYA, COUNT_RATE, PRETTYMAN]} />)
      await userEvent.click(screen.getByRole('button', { name: 'Reset order' }))
      expect(context.orderMaps).toHaveBeenCalledWith(MAPS)
    })

    it('is fixed for a mineral', () => {
      const maps = mapsOfEntry('mineral:olivine')
      render(<MapList entryId="mineral:olivine" maps={maps} />)
      expect(screen.getAllByRole('row')).toHaveLength(maps.length)
      expect(screen.queryByRole('button', { name: /^Move/ })).not.toBeInTheDocument()
    })

    it.each([
      ['before a map', [PRETTYMAN], KAGUYA, 'before', [PRETTYMAN, KAGUYA, COUNT_RATE, LP]],
      ['after a map', [KAGUYA], PRETTYMAN, 'after', [COUNT_RATE, PRETTYMAN, KAGUYA, LP]],
      ['after the last map', [KAGUYA], LP, 'after', [COUNT_RATE, PRETTYMAN, LP, KAGUYA]],
      ['on itself', [KAGUYA], KAGUYA, 'after', MAPS],
    ] as const)('puts a map dropped %s in its place', (_name, keys, key, position, expected) => {
      expect(droppedOrder(MAPS, drop([...keys], key, position))).toEqual(expected)
    })
  })

  describe('panel of a map', () => {
    it('opens one at a time, and closes', async () => {
      drawn(KAGUYA, LP)
      renderList()
      const kaguya = screen.getByRole('button', { name: 'Opacity of Kaguya GRS' })
      const lp = screen.getByRole('button', { name: 'Opacity of LP GRS' })
      await userEvent.click(kaguya)
      expect(kaguya).toHaveAttribute('aria-expanded', 'true')
      await userEvent.click(lp)
      expect(kaguya).toHaveAttribute('aria-expanded', 'false')
      expect(lp).toHaveAttribute('aria-expanded', 'true')
      await userEvent.click(lp)
      expect(lp).toHaveAttribute('aria-expanded', 'false')
    })

    it('closes when its map is unticked, and stays closed when it is ticked again', async () => {
      drawn(LP)
      const { rerender } = renderList()
      await userEvent.click(screen.getByRole('button', { name: 'Opacity of LP GRS' }))
      context.tickedLayers = new Set()
      rerender(<MapList entryId="chemical:thorium" maps={MAPS} />)
      expect(screen.queryByRole('button', { name: 'Opacity of LP GRS' })).not.toBeInTheDocument()
      context.tickedLayers = new Set([LP])
      rerender(<MapList entryId="chemical:thorium" maps={MAPS} />)
      expect(screen.getByRole('button', { name: 'Opacity of LP GRS' })).toHaveAttribute('aria-expanded', 'false')
    })
  })
})
