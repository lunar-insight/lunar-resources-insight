import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLayerContext } from 'utils/context/LayerContext'
import { VariantButtons } from './VariantSelector'

vi.mock('geoConfigExporter', () => ({
  layersConfig: {
    layers: {
      'thorium': {
        variants: [
          { label: '0.5°', filename: 'th_05.tif', stac: 'th_05.json' },
          { label: '2°',   filename: 'th_2.tif',  stac: 'th_2.json'  },
        ],
      },
      'no-variants': {},
      'empty-variants': { variants: [] },
    },
  },
}))

vi.mock('utils/context/LayerContext', () => ({
  useLayerContext: vi.fn(),
}))

function makeContext(overrides = {}) {
  return {
    activeVariants: new Map(),
    swappingLayers: new Set(),
    swapLayerVariant: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as any
}

beforeEach(() => {
  vi.mocked(useLayerContext).mockReturnValue(makeContext())
})

// ─── Pill rendering ───────────────────────────────────────────────────────────

describe('pill rendering', () => {
  it('renders one pill per variant', () => {
    render(<VariantButtons layerId="thorium" />)
    expect(screen.getByRole('button', { name: '0.5°' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '2°' })).toBeInTheDocument()
  })

  it('selects the first pill by default', () => {
    render(<VariantButtons layerId="thorium" />)
    expect(screen.getByRole('button', { name: '0.5°' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '2°' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('selects the pill matching activeVariants index', () => {
    vi.mocked(useLayerContext).mockReturnValue(
      makeContext({ activeVariants: new Map([['thorium', 1]]) })
    )
    render(<VariantButtons layerId="thorium" />)
    expect(screen.getByRole('button', { name: '0.5°' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: '2°' })).toHaveAttribute('aria-pressed', 'true')
  })
})

// ─── Disabled state ───────────────────────────────────────────────────────────

describe('disabled state during swap', () => {
  it('disables all pills when swappingLayers contains the layerId', () => {
    vi.mocked(useLayerContext).mockReturnValue(
      makeContext({ swappingLayers: new Set(['thorium']) })
    )
    render(<VariantButtons layerId="thorium" />)
    expect(screen.getByRole('button', { name: '0.5°' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '2°' })).toBeDisabled()
  })

  it('does not disable pills when swappingLayers is empty', () => {
    render(<VariantButtons layerId="thorium" />)
    expect(screen.getByRole('button', { name: '0.5°' })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: '2°' })).not.toBeDisabled()
  })
})

// ─── Pill interaction ─────────────────────────────────────────────────────────

describe('pill interaction', () => {
  it('calls swapLayerVariant with correct args when a non-active pill is clicked', async () => {
    const swapLayerVariant = vi.fn().mockResolvedValue(undefined)
    vi.mocked(useLayerContext).mockReturnValue(makeContext({ swapLayerVariant }))
    render(<VariantButtons layerId="thorium" />)

    await userEvent.click(screen.getByRole('button', { name: '2°' }))

    expect(swapLayerVariant).toHaveBeenCalledOnce()
    expect(swapLayerVariant).toHaveBeenCalledWith('thorium', 1)
  })

  it('does not call swapLayerVariant when the active pill is clicked', async () => {
    const swapLayerVariant = vi.fn().mockResolvedValue(undefined)
    vi.mocked(useLayerContext).mockReturnValue(makeContext({ swapLayerVariant }))
    render(<VariantButtons layerId="thorium" />)

    await userEvent.click(screen.getByRole('button', { name: '0.5°' }))

    expect(swapLayerVariant).not.toHaveBeenCalled()
  })
})

describe('without versions', () => {
  it.each(['no-variants', 'empty-variants'])('shows no button for %s', layerId => {
    render(<VariantButtons layerId={layerId} />)
    expect(screen.getByRole('group', { name: 'Resolution' })).toBeEmptyDOMElement()
  })
})
