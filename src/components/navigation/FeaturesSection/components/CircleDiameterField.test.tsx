import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CircleDiameterField } from './CircleDiameterField'

function show(radius = 25_000) {
  const onRadiusChange = vi.fn()
  const onListKey = vi.fn()
  const field = (meters: number) => <div onKeyDownCapture={event => onListKey(event.key)}><CircleDiameterField radius={meters} onRadiusChange={onRadiusChange} /></div>
  const { rerender } = render(field(radius))
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Diameter in km' })
  const type = async (text: string) => {
    await userEvent.clear(input)
    await userEvent.type(input, text)
  }
  return { input, type, onRadiusChange, onListKey, setRadius: (meters: number) => rerender(field(meters)) }
}

/** Waits for what the field does once it has lost the focus. */
const settle = () => act(() => new Promise(resolve => setTimeout(resolve)))

it.each([
  [25_000, '50'], [6172.83945, '12.3457'], [750_250, '1500.5'], [0.001, '0.000002'],
])('shows the diameter of a radius of %d m as %s km', (radius, text) => {
  expect(show(radius).input).toHaveValue(text)
})

it.each([
  ['80', 40_000, '80'], ['12.3456789', 6172.83945, '12.3457'], [' 1,500.5 ', 750_250, '1500.5'], ['.5', 250, '0.5'],
  ['5000', 1_000_000, '2000'], ['0.0000001', 0.001, '0.000002'],
])('saves %j on Enter', async (text, radius, shown) => {
  const { input, type, onRadiusChange } = show()
  await type(`${text}{Enter}`)
  expect(onRadiusChange).toHaveBeenCalledOnce()
  expect(onRadiusChange.mock.calls[0][0]).toBeCloseTo(radius, 6)
  expect(input).toHaveValue(shown)
})

it.each(['0', '-3', 'abc', '.', ' ', '12,5', '1e3', '50', '50.0'])('saves nothing for %j, and shows the saved diameter', async text => {
  const { input, type, onRadiusChange } = show()
  await type(`${text}{Enter}`)
  expect(onRadiusChange).not.toHaveBeenCalled()
  expect(input).toHaveValue('50')
})

it('saves when the field loses focus, once', async () => {
  const { input, type, onRadiusChange, setRadius } = show()
  await type('80{Enter}')
  setRadius(40_000)
  await userEvent.tab()
  await settle()
  expect(onRadiusChange).toHaveBeenCalledOnce()
  await type('90')
  fireEvent.blur(input)
  // The press that takes the focus comes first.
  expect(onRadiusChange).toHaveBeenCalledOnce()
  await settle()
  expect(onRadiusChange).toHaveBeenCalledTimes(2)
})

it('keeps the radius behind a rounded diameter when nothing is typed', async () => {
  const { input, onRadiusChange } = show(6172.83945)
  await userEvent.click(input)
  await userEvent.keyboard('{Enter}')
  await userEvent.tab()
  await settle()
  expect(onRadiusChange).not.toHaveBeenCalled()
})

it('brings the saved diameter back on Escape, and after a drag of the rim', async () => {
  const { input, type, onRadiusChange, setRadius } = show()
  await type('80{Escape}')
  expect(input).toHaveValue('50')
  await type('80')
  setRadius(30_000)
  expect(input).toHaveValue('60')
  await userEvent.tab()
  await settle()
  expect(onRadiusChange).not.toHaveBeenCalled()
})

it('keeps its keys from the list, except Tab', async () => {
  const { input, onListKey } = show()
  await userEvent.click(input)
  await userEvent.keyboard('{ArrowLeft}c{Enter}{Escape}')
  expect(onListKey).not.toHaveBeenCalled()
  await userEvent.tab()
  expect(onListKey).toHaveBeenCalledExactlyOnceWith('Tab')
  fireEvent.keyDown(document.body, { key: 'Enter' })
  expect(input).toHaveValue('50')
})
