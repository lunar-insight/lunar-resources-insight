import { act, fireEvent, render, screen } from '@testing-library/react'

const context = vi.hoisted(() => ({
  getLayerStyle: vi.fn(),
  updateRampValues: vi.fn(),
}))
const spans = vi.hoisted(() => new Map<string, [number, number]>())
const statsListeners = vi.hoisted(() => new Set<() => void>())

vi.mock('utils/context/LayerContext', () => ({
  useLayerContext: () => context,
}))
vi.mock('utils/layerState', () => ({
  loadedSharedRange: (layerId: string) => spans.get(layerId),
}))
vi.mock('services/LayerStatsService', () => ({
  layerStatsService: {
    subscribe: (listener: () => void) => {
      statsListeners.add(listener)
      return () => statsListeners.delete(listener)
    },
  },
}))

import { createRef } from 'react'
import { LayerRangeSlider, type LayerRangeSliderHandle } from './LayerRangeSlider'

const KAGUYA = 'thorium_kaguya_grs'
const IRON = 'iron_lp_grs'
const styles = new Map<string, { min: number; max: number }>()

beforeEach(() => {
  vi.useFakeTimers()
  context.updateRampValues.mockReset()
  context.getLayerStyle.mockReset().mockImplementation((layerId: string) => styles.get(layerId))
  spans.clear()
  spans.set(KAGUYA, [0, 10])
  spans.set(IRON, [0, 20])
  styles.clear()
  styles.set(KAGUYA, { min: 2, max: 8 })
  styles.set(IRON, { min: 0, max: 20 })
})

afterEach(() => vi.useRealTimers())

/** The thumb inputs of a slider, min then max. */
const thumbs = (index = 0) => {
  const all = screen.getAllByRole('slider') as HTMLInputElement[]
  return [all[index * 2], all[index * 2 + 1]]
}

const move = (thumb: HTMLInputElement, value: number) => fireEvent.change(thumb, { target: { value: String(value) } })

describe('LayerRangeSlider', () => {
  it('shows the range of the state over the shared range', () => {
    render(<LayerRangeSlider layerId={KAGUYA} />)
    const [min, max] = thumbs()
    expect(min).toHaveValue('2')
    expect(max).toHaveValue('8')
    expect(min).toHaveAttribute('min', '0')
    expect(max).toHaveAttribute('max', '10')
    expect(screen.getByText('0.000')).toBeInTheDocument()
    expect(screen.getByText('10.000')).toBeInTheDocument()
  })

  it('follows a change made elsewhere', () => {
    const { rerender } = render(<LayerRangeSlider layerId={KAGUYA} />)
    styles.set(KAGUYA, { min: 3, max: 4 })
    rerender(<LayerRangeSlider layerId={KAGUYA} />)
    expect(thumbs()[0]).toHaveValue('3')
    expect(thumbs()[1]).toHaveValue('4')
  })

  it('follows the pointer, and sends the range once it rests', () => {
    render(<LayerRangeSlider layerId={KAGUYA} />)
    move(thumbs()[0], 3)
    act(() => { vi.advanceTimersByTime(299) })
    move(thumbs()[0], 4)
    expect(thumbs()[0]).toHaveValue('4')
    act(() => { vi.advanceTimersByTime(299) })
    expect(context.updateRampValues).not.toHaveBeenCalled()

    act(() => { vi.advanceTimersByTime(1) })
    expect(context.updateRampValues).toHaveBeenCalledOnce()
    expect(context.updateRampValues).toHaveBeenCalledWith(KAGUYA, 4, 8)
  })

  it('shows the state again once the range is sent', () => {
    render(<LayerRangeSlider layerId={KAGUYA} />)
    move(thumbs()[0], 4)
    styles.set(KAGUYA, { min: 5, max: 8 })
    act(() => { vi.advanceTimersByTime(300) })
    expect(thumbs()[0]).toHaveValue('5')
  })

  it('keeps the change of each slider when two move together', () => {
    render(<><LayerRangeSlider layerId={KAGUYA} /><LayerRangeSlider layerId={IRON} /></>)
    move(thumbs(0)[1], 6)
    move(thumbs(1)[1], 15)
    act(() => { vi.advanceTimersByTime(300) })
    expect(context.updateRampValues).toHaveBeenCalledWith(KAGUYA, 2, 6)
    expect(context.updateRampValues).toHaveBeenCalledWith(IRON, 0, 15)
  })

  it('sends a waiting change when it goes away', () => {
    const { unmount } = render(<LayerRangeSlider layerId={KAGUYA} />)
    move(thumbs()[1], 7)
    unmount()
    expect(context.updateRampValues).toHaveBeenCalledWith(KAGUYA, 2, 7)
    act(() => { vi.advanceTimersByTime(300) })
    expect(context.updateRampValues).toHaveBeenCalledOnce()
  })

  it('drops a waiting change on demand, and shows the state', () => {
    const ref = createRef<LayerRangeSliderHandle>()
    const { unmount } = render(<LayerRangeSlider ref={ref} layerId={KAGUYA} />)
    move(thumbs()[1], 7)
    act(() => ref.current!.discard())
    expect(thumbs()[1]).toHaveValue('8')
    act(() => { vi.advanceTimersByTime(300) })
    unmount()
    expect(context.updateRampValues).not.toHaveBeenCalled()
  })

  it('widens the track to a range set outside the shared range', () => {
    styles.set(KAGUYA, { min: -1, max: 12 })
    render(<LayerRangeSlider layerId={KAGUYA} />)
    expect(thumbs()[0]).toHaveAttribute('min', '-1')
    expect(thumbs()[1]).toHaveAttribute('max', '12')
    expect(screen.getByText('10.000')).toBeInTheDocument()
  })

  it('waits for the statistics of the entry', () => {
    spans.delete(KAGUYA)
    render(<LayerRangeSlider layerId={KAGUYA} />)
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
    expect(screen.getByText('Statistics of this map are not loaded.')).toBeInTheDocument()

    spans.set(KAGUYA, [0, 10])
    act(() => statsListeners.forEach(listener => listener()))
    expect(thumbs()[1]).toHaveValue('8')
  })

  it('shows no slider for a layer that is not in the list', () => {
    styles.delete(KAGUYA)
    render(<LayerRangeSlider layerId={KAGUYA} />)
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
  })
})
