import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLayerContext } from 'utils/context/LayerContext'
import { RangeFilterCheckbox } from './RangeFilterCheckbox'

vi.mock('utils/context/LayerContext', () => ({
  useLayerContext: vi.fn(),
}))

const updateLayerRangeFilter = vi.fn()
const getLayerStyle = vi.fn()

beforeEach(() => {
  updateLayerRangeFilter.mockReset()
  getLayerStyle.mockReset().mockReturnValue({ filter: false })
  vi.mocked(useLayerContext).mockReturnValue({ updateLayerRangeFilter, getLayerStyle } as any)
})

const checkbox = () => screen.getByRole('checkbox', { name: 'Filter values outside range' })

it('shows the state of the entry of its layer', () => {
  getLayerStyle.mockReturnValue({ filter: true })
  render(<RangeFilterCheckbox layerId="iron_ch2_class" />)
  expect(getLayerStyle).toHaveBeenCalledWith('iron_ch2_class')
  expect(checkbox()).toBeChecked()
})

it('follows a change made elsewhere', () => {
  const { rerender } = render(<RangeFilterCheckbox layerId="iron_ch2_class" />)
  expect(checkbox()).not.toBeChecked()

  getLayerStyle.mockReturnValue({ filter: true })
  rerender(<RangeFilterCheckbox layerId="iron_ch2_class" />)
  expect(checkbox()).toBeChecked()
})

it('is unticked for a layer that is not in the list', () => {
  getLayerStyle.mockReturnValue(undefined)
  render(<RangeFilterCheckbox layerId="iron_ch2_class" />)
  expect(checkbox()).not.toBeChecked()
})

it('sends each toggle to the state', async () => {
  const { rerender } = render(<RangeFilterCheckbox layerId="iron_ch2_class" />)
  await userEvent.click(checkbox())
  expect(updateLayerRangeFilter).toHaveBeenLastCalledWith('iron_ch2_class', true)

  getLayerStyle.mockReturnValue({ filter: true })
  rerender(<RangeFilterCheckbox layerId="iron_ch2_class" />)
  await userEvent.click(checkbox())
  expect(updateLayerRangeFilter).toHaveBeenLastCalledWith('iron_ch2_class', false)
})

it('is disabled and inert without a layer', async () => {
  render(<RangeFilterCheckbox />)
  expect(checkbox()).toBeDisabled()
  expect(checkbox()).not.toBeChecked()

  await userEvent.click(checkbox())
  expect(updateLayerRangeFilter).not.toHaveBeenCalled()
})
