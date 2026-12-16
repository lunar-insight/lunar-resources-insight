import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const context = vi.hoisted(() => ({
  updateColormap: vi.fn(),
  getLayerStyle: vi.fn(),
}))

vi.mock('utils/context/LayerContext', () => ({
  useLayerContext: () => context,
}))

import LayerGradientSelect from './LayerGradientSelect'

beforeEach(() => {
  context.updateColormap.mockClear()
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})

afterEach(() => vi.unstubAllGlobals())

const shownValue = () => screen.getByRole('button', { name: /Select a gradient/ })

describe('LayerGradientSelect', () => {
  it('shows gray for a layer without a style', () => {
    context.getLayerStyle.mockReturnValue(undefined)
    render(<LayerGradientSelect layerId="feo" />)
    expect(shownValue()).toHaveTextContent(/gray/i)
  })

  it('shows a stored style', () => {
    context.getLayerStyle.mockReturnValue({ colormap: 'viridis' })
    render(<LayerGradientSelect layerId="feo" />)
    expect(shownValue()).toHaveTextContent(/viridis/i)
  })

  it('changes the colors of its layer', async () => {
    context.getLayerStyle.mockReturnValue({ colormap: 'gray' })
    render(<LayerGradientSelect layerId="feo" />)
    await userEvent.click(shownValue())
    await userEvent.click(screen.getByRole('option', { name: /viridis/i }))
    expect(context.updateColormap).toHaveBeenCalledWith('feo', 'viridis')
  })
})
