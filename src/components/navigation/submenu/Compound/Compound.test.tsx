import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import CompoundComponent from './Compound'

const layerContext = vi.hoisted(() => ({
  selectedEntries: [] as string[],
  addEntry: vi.fn(),
  removeEntry: vi.fn(),
}))

vi.mock('utils/context/LayerContext', () => ({ useLayerContext: () => layerContext }))

const option = (list: string, name: string) => {
  const found = within(screen.getByRole('listbox', { name: list }))
    .getAllByRole('option')
    .find(item => item.textContent?.includes(name))
  if (!found) throw new Error(`No option ${name} in ${list}`)
  return found
}
const feo = () => option('Lunar Soil Oxides', 'FeO')
const carbonDioxide = () => option('Gases and Volatiles', 'CO₂')

beforeEach(() => {
  layerContext.selectedEntries = []
  vi.clearAllMocks()
})

describe('Compound selection', () => {
  it('selects nothing without entries', () => {
    render(<CompoundComponent />)
    expect(feo()).toHaveAttribute('aria-selected', 'false')
  })

  it('selects a compound in Layer Management', () => {
    layerContext.selectedEntries = ['compound:feo']
    render(<CompoundComponent />)
    expect(feo()).toHaveAttribute('aria-selected', 'true')
  })

  it('adds the entry of a compound on press', async () => {
    render(<CompoundComponent />)
    await userEvent.click(feo())
    expect(layerContext.addEntry).toHaveBeenCalledExactlyOnceWith('compound:feo')
  })

  it('removes a compound on press', async () => {
    layerContext.selectedEntries = ['compound:feo']
    render(<CompoundComponent />)
    await userEvent.click(feo())
    expect(layerContext.removeEntry).toHaveBeenCalledExactlyOnceWith('compound:feo')
    expect(layerContext.addEntry).not.toHaveBeenCalled()
  })

  it('does nothing on a compound without a map layer', async () => {
    render(<CompoundComponent />)
    expect(carbonDioxide()).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(carbonDioxide())
    expect(layerContext.addEntry).not.toHaveBeenCalled()
  })

  it('leaves the layers alone on select all', async () => {
    layerContext.selectedEntries = ['compound:feo']
    render(<CompoundComponent />)
    feo().focus()
    await userEvent.keyboard('{Control>}a{/Control}')
    expect(layerContext.addEntry).not.toHaveBeenCalled()
    expect(layerContext.removeEntry).not.toHaveBeenCalled()
  })

  it('keeps the layers on Escape and lets the key reach the modal', async () => {
    layerContext.selectedEntries = ['compound:feo']
    const onKeyDown = vi.fn()
    render(<div onKeyDown={onKeyDown}><CompoundComponent /></div>)
    feo().focus()
    await userEvent.keyboard('{Escape}')
    expect(layerContext.removeEntry).not.toHaveBeenCalled()
    expect(onKeyDown).toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }))
  })
})
