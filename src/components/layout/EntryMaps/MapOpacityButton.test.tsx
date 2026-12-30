import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'

const opacity = vi.hoisted(() => ({ value: 1 }))

vi.mock('utils/context/LayerContext', () => ({
  useLayerContext: () => ({
    updateLayerOpacity: vi.fn(),
    activeVariants: new Map(),
    swappingLayers: new Set(),
    swapLayerVariant: vi.fn(),
  }),
  useLayerOpacity: () => opacity.value,
}))

import { MapOpacityButton } from './MapOpacityButton'

const onOpenChange = vi.fn()

function Line({ layerId, name, isOpen = false }: { layerId: string; name: string; isOpen?: boolean }) {
  const lineRef = useRef<HTMLDivElement>(null)
  return (
    <div ref={lineRef}>
      <MapOpacityButton layerId={layerId} name={name} lineRef={lineRef} isOpen={isOpen} onOpenChange={onOpenChange} />
    </div>
  )
}

beforeEach(() => {
  opacity.value = 1
  onOpenChange.mockReset()
})

describe('MapOpacityButton', () => {
  it('shows the opacity, filled only when the map is faded', () => {
    const { rerender } = render(<Line layerId="thorium_kaguya_grs" name="Kaguya GRS" />)
    const button = screen.getByRole('button', { name: 'Opacity of Kaguya GRS' })
    expect(button).toHaveTextContent('100%')
    expect(button.className).not.toMatch(/faded/)

    opacity.value = 0.42
    rerender(<Line layerId="thorium_kaguya_grs" name="Kaguya GRS" />)
    expect(button).toHaveTextContent('42%')
    expect(button.className).toMatch(/faded/)
    expect(button.style.getPropertyValue('--fill')).toBe('42%')
  })

  it('opens and closes its panel', async () => {
    const { rerender } = render(<Line layerId="thorium_kaguya_grs" name="Kaguya GRS" />)
    await userEvent.click(screen.getByRole('button', { name: 'Opacity of Kaguya GRS' }))
    expect(onOpenChange).toHaveBeenLastCalledWith(true)

    rerender(<Line layerId="thorium_kaguya_grs" name="Kaguya GRS" isOpen />)
    const button = screen.getByRole('button', { name: 'Opacity of Kaguya GRS', hidden: true })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('holds the opacity slider, and no resolution for a map with one version', () => {
    render(<Line layerId="thorium_kaguya_grs" name="Kaguya GRS" isOpen />)
    const panel = screen.getByRole('dialog', { name: 'Opacity of Kaguya GRS' })
    expect(within(panel).getByRole('slider', { name: 'Opacity' })).toBeInTheDocument()
    expect(within(panel).queryByRole('group', { name: 'Resolution' })).not.toBeInTheDocument()
  })

  it('holds the resolutions of a map with several versions', () => {
    render(<Line layerId="thorium_grs" name="LP GRS" isOpen />)
    const panel = screen.getByRole('dialog', { name: 'Opacity and resolution of LP GRS' })
    expect(within(within(panel).getByRole('group', { name: 'Resolution' })).getAllByRole('button')).toHaveLength(4)
  })
})
