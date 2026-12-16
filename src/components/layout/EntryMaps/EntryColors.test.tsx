import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const context = vi.hoisted(() => ({
  tickedLayers: new Set<string>(),
  rangeSet: false,
  tickedRange: undefined as [number, number] | undefined,
  updateRampValues: vi.fn(),
  resetRampValues: vi.fn(),
}))
const discard = vi.hoisted(() => vi.fn())
const statsListeners = vi.hoisted(() => new Set<() => void>())

vi.mock('utils/context/LayerContext', () => ({
  useLayerContext: () => ({
    ...context,
    getLayerStyle: () => ({ rangeSet: context.rangeSet }),
    getTickedRange: () => context.tickedRange,
  }),
}))
vi.mock('services/LayerStatsService', () => ({
  layerStatsService: {
    subscribe: (listener: () => void) => {
      statsListeners.add(listener)
      return () => statsListeners.delete(listener)
    },
  },
}))
vi.mock('components/ui/LayerGradientSelect/LayerGradientSelect', () => ({
  default: ({ layerId }: { layerId: string }) => <div data-testid="ramp">{layerId}</div>,
}))
vi.mock('../Slider/LayerRangeSlider/LayerRangeSlider', async () => {
  const { useImperativeHandle } = await import('react')
  return {
    LayerRangeSlider: ({ layerId, ref }: { layerId: string; ref: React.Ref<{ discard: () => void }> }) => {
      useImperativeHandle(ref, () => ({ discard }))
      return <div data-testid="range">{layerId}</div>
    },
  }
})
vi.mock('../Checkbox/RangeFilterCheckbox/RangeFilterCheckbox', () => ({
  RangeFilterCheckbox: ({ layerId }: { layerId: string }) => <div data-testid="filter">{layerId}</div>,
}))
vi.mock('../Checkbox/GradientLockCheckbox/GradientLockCheckbox', () => ({
  GradientLockCheckbox: ({ layerId }: { layerId: string }) => <div data-testid="lock">{layerId}</div>,
}))

import { EntryColors } from './EntryColors'

const KAGUYA = 'thorium_kaguya_grs'
const COUNT_RATE = 'thorium_count_rate_wilson'
const PRETTYMAN = 'thorium_lp_grs_prettyman2006'
const LP = 'thorium_grs'
const MAPS = [KAGUYA, COUNT_RATE, PRETTYMAN, LP]
const IRON_MAPS = ['iron_ch2_class', 'iron_lp_grs']

const renderColors = (maps = MAPS, entryId = 'chemical:thorium') => render(<EntryColors entryId={entryId} maps={maps} />)
const shown = () => ['ramp', 'range', 'filter', 'lock'].map(id => screen.getByTestId(id).textContent)
const unitButton = (name: string) => screen.getByRole('radio', { name })

beforeEach(() => {
  context.tickedLayers = new Set([LP])
  context.rangeSet = false
  context.tickedRange = [2, 11]
  context.updateRampValues.mockReset()
  context.resetRampValues.mockReset()
  discard.mockReset()
})

describe('EntryColors', () => {
  it('shows the range of the unit of the top ticked map', () => {
    renderColors()
    expect(screen.getByText('Thorium')).toBeInTheDocument()
    expect(unitButton('ppm')).toBeChecked()
    expect(unitButton('count rate')).not.toBeChecked()
    expect(shown()).toEqual(Array(4).fill(KAGUYA))
  })

  it('starts on the count rate when that map is the top ticked one', () => {
    context.tickedLayers = new Set([COUNT_RATE, LP])
    renderColors()
    expect(unitButton('count rate')).toBeChecked()
    expect(shown()).toEqual(Array(4).fill(COUNT_RATE))
  })

  it('keeps the unit chosen while the ticks change', async () => {
    const { rerender } = renderColors()
    await userEvent.click(unitButton('count rate'))
    expect(shown()).toEqual(Array(4).fill(COUNT_RATE))
    context.tickedLayers = new Set([KAGUYA])
    rerender(<EntryColors entryId="chemical:thorium" maps={MAPS} />)
    expect(unitButton('count rate')).toBeChecked()
  })

  it('has no unit buttons for an entry with one unit, and forgets a unit it does not have', async () => {
    const { rerender } = renderColors()
    await userEvent.click(unitButton('count rate'))
    context.tickedLayers = new Set(['iron_lp_grs'])
    rerender(<EntryColors entryId="chemical:iron" maps={IRON_MAPS} />)
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(shown()).toEqual(Array(4).fill('iron_ch2_class'))
  })

  it('fits the range to the ticked maps of the unit', async () => {
    renderColors()
    await userEvent.click(screen.getByRole('button', { name: 'Fit to visible maps' }))
    expect(context.updateRampValues).toHaveBeenCalledWith(KAGUYA, 2, 11)
    expect(discard).toHaveBeenCalledBefore(context.updateRampValues)
  })

  it.each([
    ['with the unit shown', MAPS, 'chemical:thorium', 'ticked maps in ppm, so'],
    ['without a unit when the entry has one', IRON_MAPS, 'chemical:iron', 'ticked maps, so'],
  ])('says what fitting does in its tooltip, %s', async (_name, maps, entryId, text) => {
    context.tickedLayers = new Set(maps)
    renderColors(maps, entryId)
    await userEvent.hover(screen.getByRole('button', { name: 'Fit to visible maps' }))
    const tooltip = await screen.findByRole('tooltip')
    expect(tooltip).toHaveTextContent('Sets the range to the values of the')
    expect(tooltip).toHaveTextContent(text)
  })

  it('says that no map of the unit is ticked', async () => {
    context.tickedRange = undefined
    renderColors()
    await userEvent.click(unitButton('count rate'))
    await userEvent.hover(screen.getByRole('button', { name: 'Fit to visible maps' }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('No map in count rate is ticked.')
  })

  it('cannot fit while no ticked map of the unit has statistics, says why, and follows them', async () => {
    context.tickedRange = undefined
    renderColors()
    const fit = screen.getByRole('button', { name: 'Fit to visible maps' })
    expect(fit).toHaveAttribute('aria-disabled', 'true')
    await userEvent.hover(fit)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('The statistics of the ticked maps are not loaded yet.')
    await userEvent.click(fit)
    expect(context.updateRampValues).not.toHaveBeenCalled()
    act(() => {
      context.tickedRange = [2, 11]
      statsListeners.forEach(listener => listener())
    })
    expect(fit).not.toHaveAttribute('aria-disabled')
  })

  it('goes back to the full range once a range is set', async () => {
    const { rerender } = renderColors()
    expect(screen.queryByRole('button', { name: 'Full range' })).not.toBeInTheDocument()
    context.rangeSet = true
    rerender(<EntryColors entryId="chemical:thorium" maps={MAPS} />)
    await userEvent.click(screen.getByRole('button', { name: 'Full range' }))
    expect(context.resetRampValues).toHaveBeenCalledWith(KAGUYA)
    expect(discard).toHaveBeenCalledBefore(context.resetRampValues)
  })

  it('has nothing to fit with one map, and still goes back to the full range', async () => {
    context.tickedLayers = new Set(['titanium_lp_grs'])
    context.rangeSet = true
    renderColors(['titanium_lp_grs'], 'chemical:titanium')
    expect(screen.queryByRole('button', { name: 'Fit to visible maps' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Full range' }))
    expect(context.resetRampValues).toHaveBeenCalledWith('titanium_lp_grs')
  })

  it('is dimmed and not usable while no map is ticked', () => {
    context.tickedLayers = new Set()
    renderColors()
    const controls = screen.getByTestId('ramp').parentElement!
    expect(controls).toHaveAttribute('inert')
    expect(controls.className).toMatch(/asleep/)
    expect(unitButton('ppm')).toBeChecked()
  })

  it('is usable while a map is ticked', () => {
    renderColors()
    const controls = screen.getByTestId('ramp').parentElement!
    expect(controls).not.toHaveAttribute('inert')
    expect(controls.className).not.toMatch(/asleep/)
  })
})
