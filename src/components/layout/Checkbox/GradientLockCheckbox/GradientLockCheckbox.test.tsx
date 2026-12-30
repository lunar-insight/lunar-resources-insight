import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLayerContext } from 'utils/context/LayerContext'
import { GradientLockCheckbox } from './GradientLockCheckbox'

vi.mock('utils/context/LayerContext', () => ({
  useLayerContext: vi.fn(),
}))

const updateLayerGradientLock = vi.fn()
const getLayerStyle = vi.fn()

beforeEach(() => {
  updateLayerGradientLock.mockReset()
  getLayerStyle.mockReset().mockReturnValue({ locked: false })
  vi.mocked(useLayerContext).mockReturnValue({ updateLayerGradientLock, getLayerStyle } as any)
})

const checkbox = () => screen.getByRole('checkbox', { name: 'Lock gradient to data range' })

it('shows the state of the entry of its layer', () => {
  getLayerStyle.mockReturnValue({ locked: true })
  render(<GradientLockCheckbox layerId="thorium_kaguya_grs" />)
  expect(getLayerStyle).toHaveBeenCalledWith('thorium_kaguya_grs')
  expect(checkbox()).toBeChecked()
})

it('follows a change made elsewhere', () => {
  const { rerender } = render(<GradientLockCheckbox layerId="thorium_kaguya_grs" />)
  expect(checkbox()).not.toBeChecked()

  getLayerStyle.mockReturnValue({ locked: true })
  rerender(<GradientLockCheckbox layerId="thorium_kaguya_grs" />)
  expect(checkbox()).toBeChecked()
})

it('is unticked for a layer that is not in the list', () => {
  getLayerStyle.mockReturnValue(undefined)
  render(<GradientLockCheckbox layerId="thorium_kaguya_grs" />)
  expect(checkbox()).not.toBeChecked()
})

it('sends each toggle to the state', async () => {
  const { rerender } = render(<GradientLockCheckbox layerId="thorium_kaguya_grs" />)
  await userEvent.click(checkbox())
  expect(updateLayerGradientLock).toHaveBeenLastCalledWith('thorium_kaguya_grs', true)

  getLayerStyle.mockReturnValue({ locked: true })
  rerender(<GradientLockCheckbox layerId="thorium_kaguya_grs" />)
  await userEvent.click(checkbox())
  expect(updateLayerGradientLock).toHaveBeenLastCalledWith('thorium_kaguya_grs', false)
})

it('is disabled and inert without a layer', async () => {
  render(<GradientLockCheckbox />)
  expect(checkbox()).toBeDisabled()
  expect(checkbox()).not.toBeChecked()

  await userEvent.click(checkbox())
  expect(updateLayerGradientLock).not.toHaveBeenCalled()
})
