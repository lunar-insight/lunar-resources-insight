// d3 takes its clock when it is imported, so the clock is replaced before the imports.
vi.hoisted(() => { vi.useFakeTimers() })

vi.mock('geoConfigExporter', () => ({
  layersConfig: {
    layers: {
      calcium_primary: { category: 'chemical', element: 'calcium', units: 'wt%' },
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

  const expectHeights = (container: HTMLElement, expected: number) => {
    const heights = [...container.querySelectorAll('.noise-bar')].map(bar => Number(bar.getAttribute('height')))
    expect(heights).toHaveLength(5)
    heights.forEach(height => expect(height).toBeCloseTo(expected, 3))
  }

  it('moves to a new value at once, not after the ripple under way', () => {
    // The ripple is at its slowest, 350 ms, and at full height.
    vi.spyOn(Math, 'random').mockReturnValue(1)
    const { container, rerender } = render(<ResourceBarsVisualizer values={{ calcium_primary: MAX_VALUE }} />)
    vi.advanceTimersByTime(420)
    expectHeights(container, FULL_HEIGHT)

    rerender(<ResourceBarsVisualizer values={{ calcium_primary: MAX_VALUE / 2 }} />)
    vi.advanceTimersByTime(150)
    expectHeights(container, FULL_HEIGHT / 2)
  })

  it('keeps the ripple running while readings bring the same value', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(1)
    const { container, rerender } = render(<ResourceBarsVisualizer values={{ calcium_primary: MAX_VALUE }} />)
    vi.advanceTimersByTime(420)

    random.mockReturnValue(0)
    for (let reading = 0; reading < 40; reading++) {
      rerender(<ResourceBarsVisualizer values={{ calcium_primary: MAX_VALUE }} />)
      vi.advanceTimersByTime(20)
    }
    expectHeights(container, FULL_HEIGHT * 0.85)
  })
})
