import { render, screen } from '@testing-library/react'
import OpacitySlider from './OpacitySlider'

describe('OpacitySlider', () => {
  it('is named Opacity and starts opaque by default', () => {
    render(<OpacitySlider />)
    expect(screen.getByRole('slider', { name: 'Opacity' })).toHaveValue('100')
  })

  it('takes a label and a value', () => {
    render(<OpacitySlider label="Layer Opacity" value={40} />)
    expect(screen.getByRole('slider', { name: 'Layer Opacity' })).toHaveValue('40')
  })
})
