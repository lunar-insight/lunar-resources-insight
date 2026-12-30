// d3 takes its clock when it is imported, so the clock is replaced before the imports.
vi.hoisted(() => { vi.useFakeTimers() })

vi.mock('geoConfigExporter', () => ({
  layersConfig: {
    layers: {
      calcium_primary: { category: 'chemical', element: 'calcium', units: 'wt%' },
      sodium_primary: { category: 'chemical', element: 'sodium', units: 'wt%' },
      h2o_primary: { category: 'compound', compound: 'h2o', units: 'wt%' },
      garnet_primary: { category: 'mineral', mineral: 'garnet', units: 'wt%' },
    },
  },
}))

import { render } from '@testing-library/react'
import { ResourceBarsVisualizer } from './ResourceBarsVisualizer'

// Calcium ranges from 0 to 14.3 wt%.
const MAX_VALUE = 14.3
// Chart of 300 px, less the margins of 30 and 55.
const FULL_HEIGHT = 215

describe('ResourceBarsVisualizer: bar movement', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class {
      observe = vi.fn()
      disconnect = vi.fn()
    })
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300)
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const stripHeights = (container: HTMLElement) =>
    [...container.querySelectorAll('.noise-bar')].map(strip => Number(strip.getAttribute('height')))

  const expectHeights = (container: HTMLElement, expected: number) => {
    const heights = stripHeights(container)
    expect(heights).toHaveLength(5)
    heights.forEach(height => expect(height).toBeCloseTo(expected, 3))
  }

  it('ends the movement under way before it takes a new value', () => {
    // Each movement is at its slowest, 350 ms, and at full height.
    vi.spyOn(Math, 'random').mockReturnValue(1)
    const { container, rerender } = render(<ResourceBarsVisualizer values={{ calcium_primary: MAX_VALUE }} />)
    vi.advanceTimersByTime(420)
    expectHeights(container, FULL_HEIGHT)

    rerender(<ResourceBarsVisualizer values={{ calcium_primary: MAX_VALUE / 2 }} />)
    vi.advanceTimersByTime(150)
    expectHeights(container, FULL_HEIGHT)

    vi.advanceTimersByTime(650)
    expectHeights(container, FULL_HEIGHT / 2)
  })

  it.each([
    { kind: 'an element', layer: 'sodium_primary' },
    { kind: 'a compound', layer: 'h2o_primary' },
    { kind: 'a mineral', layer: 'garnet_primary' },
  ])('fills half the bar of $kind without a reference range', ({ layer }) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(Math, 'random').mockReturnValue(1)
    const { container } = render(<ResourceBarsVisualizer values={{ [layer]: 90 }} />)
    vi.advanceTimersByTime(420)
    expectHeights(container, FULL_HEIGHT / 2)
  })

  it('moves the strips of a bar out of step', () => {
    // Alternates the shortest and the longest movement, all at the same height.
    let call = 0
    vi.spyOn(Math, 'random').mockImplementation(() => [1, 0, 1, 1][call++ % 4])
    const { container } = render(<ResourceBarsVisualizer values={{ calcium_primary: MAX_VALUE }} />)
    vi.advanceTimersByTime(120)

    expect(new Set(stripHeights(container)).size).toBeGreaterThan(1)
  })

  it('stops moving once removed from the page', () => {
    const { container, unmount } = render(<ResourceBarsVisualizer values={{ calcium_primary: MAX_VALUE }} />)
    const strip = container.querySelector('.noise-bar')!
    unmount()
    vi.advanceTimersByTime(1000)
    const height = strip.getAttribute('height')

    vi.advanceTimersByTime(1000)
    expect(strip.getAttribute('height')).toBe(height)
  })
})
