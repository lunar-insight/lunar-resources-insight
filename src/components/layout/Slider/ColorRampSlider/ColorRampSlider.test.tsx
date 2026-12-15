import { fireEvent, render, screen } from '@testing-library/react'
import { ColorRampSlider } from './ColorRampSlider'

describe('ColorRampSlider', () => {
  it('names its thumbs, fields and ends', () => {
    render(
      <ColorRampSlider
        label="Range"
        className="extra"
        defaultValue={[2, 8]}
        minValue={0}
        maxValue={10}
        absoluteMin={0}
        absoluteMax={10}
        thumbLabels={['Min', 'Max']}
      />,
    )
    expect(screen.getByRole('slider', { name: /Min/ })).toHaveValue('2')
    expect(screen.getByRole('textbox', { name: 'Max' })).toHaveValue('8')
    expect(screen.getByText('0.000')).toBeInTheDocument()
    expect(screen.getByText('10.000')).toBeInTheDocument()
  })

  it('has default names, and no ends without absolute values', () => {
    const { container } = render(<ColorRampSlider defaultValue={[2, 8]} minValue={0} maxValue={10} />)
    expect(screen.getByRole('group', { name: 'Color range selector' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Value 2' })).toHaveValue('8')
    expect(container.querySelector('.color-ramp-slider__absolute-values')).toBeEmptyDOMElement()
  })

  it('moves a thumb to a value typed in its field', () => {
    const onChange = vi.fn()
    render(<ColorRampSlider defaultValue={[2, 8]} minValue={0} maxValue={10} thumbLabels={['Min', 'Max']} onChange={onChange} />)
    const field = screen.getByRole('textbox', { name: 'Min' })
    fireEvent.change(field, { target: { value: '3' } })
    fireEvent.blur(field)
    expect(onChange).toHaveBeenCalledWith([3, 8])
  })
})
