import { fireEvent, render, screen } from '@testing-library/react'

const context = vi.hoisted(() => ({ updateLayerOpacity: vi.fn() }))
const opacity = vi.hoisted(() => ({ value: 1 }))

vi.mock('utils/context/LayerContext', () => ({
  useLayerContext: () => context,
  useLayerOpacity: () => opacity.value,
}))

import { LayerOpacitySlider } from './LayerOpacitySlider'

beforeEach(() => {
  context.updateLayerOpacity.mockReset()
  opacity.value = 1
})

const slider = () => screen.getByRole('slider', { name: 'Layer Opacity' })

describe('LayerOpacitySlider', () => {
  it('shows the opacity of its layer, in percent', () => {
    opacity.value = 0.29
    render(<LayerOpacitySlider layerId="iron_lp_grs" />)
    expect(slider()).toHaveValue('29')
    expect(screen.getByText('29')).toBeInTheDocument()
  })

  it('follows a change made elsewhere', () => {
    const { rerender } = render(<LayerOpacitySlider layerId="iron_lp_grs" />)
    expect(slider()).toHaveValue('100')
    opacity.value = 0.5
    rerender(<LayerOpacitySlider layerId="iron_lp_grs" />)
    expect(slider()).toHaveValue('50')
  })

  it('sends each step as a fraction', () => {
    render(<LayerOpacitySlider layerId="iron_lp_grs" />)
    fireEvent.change(slider(), { target: { value: '25' } })
    expect(context.updateLayerOpacity).toHaveBeenCalledWith('iron_lp_grs', 0.25)
  })

  it('takes another label', () => {
    render(<LayerOpacitySlider layerId="iron_lp_grs" label="Opacity" />)
    expect(screen.getByRole('slider', { name: 'Opacity' })).toBeInTheDocument()
  })
})
