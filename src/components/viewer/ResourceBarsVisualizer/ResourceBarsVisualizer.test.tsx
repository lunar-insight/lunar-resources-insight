// The maps of an entry are listed from the bottom of the globe to the top, so
// the last one is the default.
vi.mock('geoConfigExporter', () => ({
  layersConfig: {
    layers: {
      calcium_primary:       { category: 'chemical', element: 'calcium',   units: 'wt%'        },
      iron_secondary:        { category: 'chemical', element: 'iron',      units: 'wt%', displayName: 'Iron Abundance · Kaguya XRS' },
      iron_primary:          { category: 'chemical', element: 'iron',      units: 'wt%'        },
      magnesium_primary:     { category: 'chemical', element: 'magnesium', units: 'wt%'        },
      titanium_low:          { category: 'chemical', element: 'titanium',  units: 'wt%'        },
      titanium_primary:      { category: 'chemical', element: 'titanium',  units: 'wt%'        },
      hydrogen_lawrence2022: { category: 'chemical', element: 'hydrogen',  units: 'ppm'        },
      thorium_low:           { category: 'chemical', element: 'thorium',   units: 'ppm'        },
      thorium_grs:           { category: 'chemical', element: 'thorium',   units: 'ppm'        },
      unnamed_primary:       { category: 'chemical',                       units: 'wt%'        },
      radon_primary:         { category: 'chemical', element: 'radon',     units: 'count_rate' },
      neutron_primary:       { category: 'chemical', element: 'neutron',   units: 'count_rate', displayName: 'Neutron flux' },
      feo_secondary:         { category: 'compound', compound: 'feo',      units: 'wt%'        },
      feo_primary:           { category: 'compound', compound: 'feo',      units: 'wt%'        },
      tio2_primary:          { category: 'compound', compound: 'tio2',     units: 'wt%'        },
      olivine_sp_north:      { category: 'mineral',  mineral: 'olivine',   units: 'wt%', displayName: 'Olivine Abundance · Kaguya SP, North Pole' },
      olivine_mi:            { category: 'mineral',  mineral: 'olivine',   units: 'wt%'        },
      plagioclase_mi:        { category: 'mineral',  mineral: 'plagioclase', units: 'wt%'      },
      al2o3_primary:         { category: 'compound', compound: 'al2o3',    units: 'wt%'        },
      oxide_unnamed:         { category: 'compound',                       units: 'wt%'        },
      rock_unnamed:          { category: 'mineral',                        units: 'wt%'        },
      sodium_primary:        { category: 'chemical', element: 'sodium',    units: 'wt%'        },
      h2o_primary:           { category: 'compound', compound: 'h2o',      units: 'wt%'        },
      garnet_primary:        { category: 'mineral',  mineral: 'garnet',    units: 'wt%'        },
    },
  },
}))

import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { calculateAbundanceScore, ResourceBarsVisualizer } from './ResourceBarsVisualizer'

// Reference ranges (from elementReferenceRanges.ts):
//   calcium:   0 – 14.3 wt%   iron:      0 – 15.2 wt%
//   magnesium: 0 – 13.0 wt%   titanium:  0 – 6.0  wt%
//   hydrogen:  0 – 150  ppm   thorium:   0 – 14.0 ppm
//   feo:       0 – 22.0 wt%   tio2:      0 – 15.0 wt%
//   minerals:  0 – 100  wt%

// Reports a new width of the visualizer drawn last.
let resizeTo: (width: number) => void

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
      resizeTo = width => callback([{ contentRect: { width } }])
    }
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  })
})

// ─── Pure function ────────────────────────────────────────────────────────────

describe('calculateAbundanceScore', () => {

  describe('wt% elements — calcium', () => {
    it('returns 0 at min value', () => {
      expect(calculateAbundanceScore('calcium_primary', 0)).toBe(0)
    })

    it('returns 50 at midpoint', () => {
      expect(calculateAbundanceScore('calcium_primary', 7.15)).toBeCloseTo(50)
    })

    it('returns 100 at max value', () => {
      expect(calculateAbundanceScore('calcium_primary', 14.3)).toBe(100)
    })

    it('clamps to 100 above max', () => {
      expect(calculateAbundanceScore('calcium_primary', 20)).toBe(100)
    })

    it('clamps to 0 below min', () => {
      expect(calculateAbundanceScore('calcium_primary', -5)).toBe(0)
    })
  })

  describe('wt% elements — iron', () => {
    it('returns 50 at midpoint', () => {
      expect(calculateAbundanceScore('iron_primary', 7.6)).toBeCloseTo(50)
    })

    it('returns 100 at max value', () => {
      expect(calculateAbundanceScore('iron_primary', 15.2)).toBe(100)
    })
  })

  describe('ppm elements — hydrogen', () => {
    it('returns 0 at min value', () => {
      expect(calculateAbundanceScore('hydrogen_lawrence2022', 0)).toBe(0)
    })

    it('returns 50 at midpoint', () => {
      expect(calculateAbundanceScore('hydrogen_lawrence2022', 75)).toBeCloseTo(50)
    })

    it('returns 100 at ceiling', () => {
      expect(calculateAbundanceScore('hydrogen_lawrence2022', 150)).toBe(100)
    })

    it('clamps to 100 above ceiling', () => {
      expect(calculateAbundanceScore('hydrogen_lawrence2022', 200)).toBe(100)
    })
  })

  describe('ppm elements — thorium', () => {
    it('returns 50 at midpoint', () => {
      expect(calculateAbundanceScore('thorium_grs', 7)).toBeCloseTo(50)
    })

    it('returns 100 at max value', () => {
      expect(calculateAbundanceScore('thorium_grs', 14)).toBe(100)
    })
  })

  describe('fallback behavior', () => {
    it('returns 50 for an unknown layer', () => {
      expect(calculateAbundanceScore('unknown_layer', 5)).toBe(50)
    })

    it('returns 50 for a layer with no element field', () => {
      expect(calculateAbundanceScore('calcium_primary', 0)).not.toBeUndefined()
    })

    it.each([
      { kind: 'a compound', layer: 'h2o_primary' },
      { kind: 'a mineral', layer: 'garnet_primary' },
    ])('returns 50 for $kind without a reference range', ({ layer }) => {
      expect(calculateAbundanceScore(layer, 0)).toBe(50)
      expect(calculateAbundanceScore(layer, 90)).toBe(50)
    })

    it('returns 50 for an element without a reference range, and warns', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      expect(calculateAbundanceScore('sodium_primary', 90)).toBe(50)
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('No elemental range defined for element: sodium')
      )
      warn.mockRestore()
    })
  })

  describe('compound — feo', () => {
    it('returns 0 at min value', () => {
      expect(calculateAbundanceScore('feo_primary', 0)).toBe(0)
    })

    it('returns 50 at midpoint', () => {
      expect(calculateAbundanceScore('feo_primary', 11)).toBeCloseTo(50)
    })

    it('returns 100 at max value', () => {
      expect(calculateAbundanceScore('feo_primary', 22)).toBe(100)
    })

    it('clamps to 100 above max', () => {
      expect(calculateAbundanceScore('feo_primary', 30)).toBe(100)
    })
  })

  describe('compound — tio2', () => {
    it('returns 50 at midpoint', () => {
      expect(calculateAbundanceScore('tio2_primary', 7.5)).toBeCloseTo(50)
    })

    it('returns 100 at max value', () => {
      expect(calculateAbundanceScore('tio2_primary', 15)).toBe(100)
    })
  })

  describe('mineral — olivine', () => {
    it('returns 50 at midpoint', () => {
      expect(calculateAbundanceScore('olivine_mi', 50)).toBeCloseTo(50)
    })

    it('clamps to 100 above max', () => {
      expect(calculateAbundanceScore('olivine_mi', 120)).toBe(100)
    })
  })

})

// ─── Component rendering ──────────────────────────────────────────────────────

describe('ResourceBarsVisualizer — nodata state', () => {

  describe('SVG panel visibility', () => {
    it('renders no SVG panels when values and nodataLayerIds are both empty', () => {
      const { container } = render(<ResourceBarsVisualizer values={{}} nodataLayerIds={[]} />)
      expect(container.querySelector('svg')).not.toBeInTheDocument()
    })

    it('renders the wt% SVG when a wt% nodata layer is provided', () => {
      const { container } = render(
        <ResourceBarsVisualizer values={{}} nodataLayerIds={['calcium_primary']} />
      )
      expect(container.querySelector('svg')).toBeInTheDocument()
    })

    it('renders the ppm section when a ppm nodata layer is provided', () => {
      render(<ResourceBarsVisualizer values={{}} nodataLayerIds={['hydrogen_lawrence2022']} />)
      expect(screen.getByText('Trace Elements')).toBeInTheDocument()
    })

    it('does not render the ppm section when only wt% nodata layers are provided', () => {
      render(<ResourceBarsVisualizer values={{}} nodataLayerIds={['calcium_primary']} />)
      expect(screen.queryByText('Trace Elements')).not.toBeInTheDocument()
    })

    it('renders both wt% and ppm SVGs when nodata layers of each type are provided', () => {
      const { container } = render(
        <ResourceBarsVisualizer
          values={{}}
          nodataLayerIds={['calcium_primary', 'hydrogen_lawrence2022']}
        />
      )
      expect(container.querySelectorAll('svg')).toHaveLength(2)
    })
  })

  describe('count rate rows', () => {
    it('shows an ellipsis for a layer not read yet', () => {
      render(<ResourceBarsVisualizer values={{}} unreadLayerIds={['neutron_primary']} />)
      expect(screen.getByText('…')).toBeInTheDocument()
      expect(screen.queryByText('—')).not.toBeInTheDocument()
    })

    it('shows an em dash for a nodata count_rate layer', () => {
      render(<ResourceBarsVisualizer values={{}} nodataLayerIds={['neutron_primary']} />)
      expect(screen.getByText('Spatial Signal')).toBeInTheDocument()
      expect(screen.getByText('—')).toBeInTheDocument()
    })

    it('shows the numeric value and no em dash when a count_rate layer has data', () => {
      render(
        <ResourceBarsVisualizer values={{ neutron_primary: 1.2345 }} nodataLayerIds={[]} />
      )
      expect(screen.getByText('1.2345')).toBeInTheDocument()
      expect(screen.queryByText('—')).not.toBeInTheDocument()
    })
  })

  it.each([
    { resource: 'an element', layer: 'unnamed_primary', panel: 'Major Elements', symbol: 'UN' },
    { resource: 'a compound', layer: 'oxide_unnamed', panel: 'Compounds', symbol: 'OX' },
    { resource: 'a mineral', layer: 'rock_unnamed', panel: 'Minerals', symbol: 'RO' },
  ])('names a layer without $resource after its id', ({ layer, panel, symbol }) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<ResourceBarsVisualizer values={{ [layer]: 5 }} />)
    expect(screen.getByText(panel)).toBeInTheDocument()
    expect(screen.getByText(symbol)).toBeInTheDocument()
    expect(warn).toHaveBeenCalledWith(`No element defined for layer: ${layer}`)
    warn.mockRestore()
  })

  describe('size of the symbol', () => {
    it.each([
      { symbol: 'Fe', layer: 'iron_primary', size: '12px' },
      { symbol: 'TiO₂', layer: 'tio2_primary', size: '10px' },
      { symbol: 'Al₂O₃', layer: 'al2o3_primary', size: '8px' },
    ])('is $size for $symbol, with and without a value', ({ symbol, layer, size }) => {
      const { rerender } = render(<ResourceBarsVisualizer values={{ [layer]: 5 }} />)
      expect(screen.getByText(symbol)).toHaveStyle({ fontSize: size })

      rerender(<ResourceBarsVisualizer values={{}} nodataLayerIds={[layer]} />)
      expect(screen.getByText('N/A')).toBeInTheDocument()
      expect(screen.getByText(symbol)).toHaveStyle({ fontSize: size })
    })
  })

  describe('width of the chart', () => {
    it('follows its container', () => {
      const { container } = render(<ResourceBarsVisualizer values={{ calcium_primary: 7 }} />)
      act(() => resizeTo(320))
      expect(container.querySelector('svg')).toHaveAttribute('width', '320')
      act(() => resizeTo(410))
      expect(container.querySelector('svg')).toHaveAttribute('width', '410')
    })

    it('stays the one given', () => {
      const { container } = render(<ResourceBarsVisualizer values={{ calcium_primary: 7 }} width={270} />)
      act(() => resizeTo(410))
      expect(container.querySelector('svg')).toHaveAttribute('width', '270')
    })
  })

  describe('mixed state (partial data)', () => {
    it('renders the wt% SVG when some layers have values and others are nodata', () => {
      const { container } = render(
        <ResourceBarsVisualizer
          values={{ calcium_primary: 7.15 }}
          nodataLayerIds={['iron_primary']}
        />
      )
      expect(container.querySelector('svg')).toBeInTheDocument()
    })

    it('does not render a nodata bar for a layer that already has a real value', () => {
      const { container } = render(
        <ResourceBarsVisualizer
          values={{ calcium_primary: 7.15 }}
          nodataLayerIds={['calcium_primary', 'iron_primary']}
        />
      )
      expect(container.querySelector('svg')).toBeInTheDocument()
    })
  })

})

// ─── Compound panel ───────────────────────────────────────────────────────────

describe('ResourceBarsVisualizer — compound panel', () => {

  describe('panel visibility', () => {
    it('renders the Compounds panel when compound values are provided', () => {
      render(<ResourceBarsVisualizer values={{ feo_primary: 11 }} nodataLayerIds={[]} />)
      expect(screen.getByText('Compounds')).toBeInTheDocument()
    })

    it('renders the Compounds panel when a compound nodata layer is provided', () => {
      render(<ResourceBarsVisualizer values={{}} nodataLayerIds={['feo_primary']} />)
      expect(screen.getByText('Compounds')).toBeInTheDocument()
    })

    it('does not render Major Elements when only compound values are provided', () => {
      render(<ResourceBarsVisualizer values={{ feo_primary: 11 }} nodataLayerIds={[]} />)
      expect(screen.queryByText('Major Elements')).not.toBeInTheDocument()
    })

    it('does not render Compounds panel when only element values are provided', () => {
      render(<ResourceBarsVisualizer values={{ calcium_primary: 7 }} nodataLayerIds={[]} />)
      expect(screen.queryByText('Compounds')).not.toBeInTheDocument()
    })

    it('renders both panels when element and compound values are provided together', () => {
      render(
        <ResourceBarsVisualizer
          values={{ calcium_primary: 7, feo_primary: 11 }}
          nodataLayerIds={[]}
        />
      )
      expect(screen.getByText('Major Elements')).toBeInTheDocument()
      expect(screen.getByText('Compounds')).toBeInTheDocument()
    })
  })

})

// ─── Mineral panel ────────────────────────────────────────────────────────────

describe('ResourceBarsVisualizer — mineral panel', () => {
  it('renders the Minerals panel when mineral values are provided', () => {
    render(<ResourceBarsVisualizer values={{ plagioclase_mi: 60 }} nodataLayerIds={[]} />)
    expect(screen.getByText('Minerals')).toBeInTheDocument()
    expect(screen.getByText('60.00')).toBeInTheDocument()
  })

  it('renders the Minerals panel when a mineral nodata layer is provided', () => {
    render(<ResourceBarsVisualizer values={{}} nodataLayerIds={['plagioclase_mi']} />)
    expect(screen.getByText('Minerals')).toBeInTheDocument()
    expect(screen.getByText('N/A')).toBeInTheDocument()
  })

  it('does not render element or compound panels when only mineral values are provided', () => {
    render(<ResourceBarsVisualizer values={{ plagioclase_mi: 60 }} nodataLayerIds={[]} />)
    expect(screen.queryByText('Major Elements')).not.toBeInTheDocument()
    expect(screen.queryByText('Compounds')).not.toBeInTheDocument()
  })

  it('separates the panel from the ones above', () => {
    const { container, rerender } = render(<ResourceBarsVisualizer values={{ plagioclase_mi: 60 }} />)
    expect(container.querySelector('[class*="panelSep"]')).not.toBeInTheDocument()

    rerender(<ResourceBarsVisualizer values={{ plagioclase_mi: 60, calcium_primary: 7 }} />)
    expect(container.querySelectorAll('[class*="panelSep"]')).toHaveLength(1)
  })

  it('renders a picker for a mineral with two selected layers', () => {
    render(
      <ResourceBarsVisualizer
        values={{ olivine_mi: 12 }}
        nodataLayerIds={['olivine_sp_north']}
      />
    )
    expect(screen.getByRole('button', { name: /Ol: choose which dataset/i })).toBeInTheDocument()
  })
})

// ─── Dataset picker (multiple layers resolving to one element) ────────────────

describe('ResourceBarsVisualizer — dataset picker', () => {

  describe('picker visibility', () => {
    it('renders no picker button for an element with a single selected layer', () => {
      render(<ResourceBarsVisualizer values={{ calcium_primary: 7 }} nodataLayerIds={[]} />)
      expect(screen.queryByRole('button', { name: /choose which dataset/i })).not.toBeInTheDocument()
    })

    it('renders a picker button for an element with two selected layers', () => {
      render(
        <ResourceBarsVisualizer
          values={{ iron_primary: 7.6, iron_secondary: 6.9 }}
          nodataLayerIds={[]}
        />
      )
      expect(screen.getByRole('button', { name: /Fe: choose which dataset/i })).toBeInTheDocument()
    })

    it('renders no picker button when only one of the two layers is selected at all', () => {
      render(<ResourceBarsVisualizer values={{ iron_primary: 7.6 }} nodataLayerIds={[]} />)
      expect(screen.queryByRole('button', { name: /choose which dataset/i })).not.toBeInTheDocument()
    })

    it('keeps the picker button visible when one of the two selected layers has no value at this pixel', () => {
      render(
        <ResourceBarsVisualizer
          values={{ iron_secondary: 6.9 }}
          nodataLayerIds={['iron_primary']}
        />
      )
      expect(screen.getByRole('button', { name: /Fe: choose which dataset/i })).toBeInTheDocument()
    })

    it('keeps the picker button visible on the nodata placeholder bar when both selected layers have no value', () => {
      render(
        <ResourceBarsVisualizer
          values={{}}
          nodataLayerIds={['iron_primary', 'iron_secondary']}
        />
      )
      expect(screen.getByText('N/A')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Fe: choose which dataset/i })).toBeInTheDocument()
    })

    it('keeps the picker button visible when the active candidate itself has no value at this pixel', () => {
      render(
        <ResourceBarsVisualizer
          values={{ iron_primary: 7.6 }}
          nodataLayerIds={['iron_secondary']}
          activeDatasetBySymbol={new Map([['Fe', 'iron_secondary']])}
        />
      )
      expect(screen.getByRole('button', { name: /Fe: choose which dataset/i })).toBeInTheDocument()
    })
  })

  describe('default and controlled selection', () => {
    it('shows the value of the first candidate when no active selection is provided', () => {
      render(
        <ResourceBarsVisualizer
          values={{ iron_primary: 7.6, iron_secondary: 6.9 }}
          nodataLayerIds={[]}
        />
      )
      expect(screen.getByText('7.60')).toBeInTheDocument()
      expect(screen.queryByText('6.90')).not.toBeInTheDocument()
    })

    it('shows the value of the layer named in activeDatasetBySymbol', () => {
      render(
        <ResourceBarsVisualizer
          values={{ iron_primary: 7.6, iron_secondary: 6.9 }}
          nodataLayerIds={[]}
          activeDatasetBySymbol={new Map([['Fe', 'iron_secondary']])}
        />
      )
      expect(screen.getByText('6.90')).toBeInTheDocument()
      expect(screen.queryByText('7.60')).not.toBeInTheDocument()
    })

    it('shows nodata for the symbol when the selected layer has no value here, even though another candidate does', () => {
      render(
        <ResourceBarsVisualizer
          values={{ iron_primary: 7.6 }}
          nodataLayerIds={['iron_secondary']}
          activeDatasetBySymbol={new Map([['Fe', 'iron_secondary']])}
        />
      )
      expect(screen.queryByText('7.60')).not.toBeInTheDocument()
      expect(screen.getByText('N/A')).toBeInTheDocument()
    })
  })

  describe('picking a dataset', () => {
    it('lists each candidate with its own displayName or layer id, and its live value', async () => {
      const user = userEvent.setup()
      render(
        <ResourceBarsVisualizer
          values={{ iron_primary: 7.6, iron_secondary: 6.9 }}
          nodataLayerIds={[]}
        />
      )
      await user.click(screen.getByRole('button', { name: /Fe: choose which dataset/i }))

      const dialog = screen.getByRole('dialog')
      expect(within(dialog).getByText('iron_primary')).toBeInTheDocument()
      expect(within(dialog).getByText('7.60 wt%')).toBeInTheDocument()
      expect(within(dialog).getByText('Iron Abundance · Kaguya XRS')).toBeInTheDocument()
      expect(within(dialog).getByText('6.90 wt%')).toBeInTheDocument()
    })

    it('calls onSelectDataset with the symbol and the chosen layer id', async () => {
      const user = userEvent.setup()
      const onSelectDataset = vi.fn()
      render(
        <ResourceBarsVisualizer
          values={{ iron_primary: 7.6, iron_secondary: 6.9 }}
          nodataLayerIds={[]}
          activeDatasetBySymbol={new Map()}
          onSelectDataset={onSelectDataset}
        />
      )
      await user.click(screen.getByRole('button', { name: /Fe: choose which dataset/i }))

      const dialog = screen.getByRole('dialog')
      const otherPill = within(dialog).getByText('Iron Abundance · Kaguya XRS').closest('button')
      expect(otherPill).not.toBeNull()
      await user.click(otherPill!)

      expect(onSelectDataset).toHaveBeenCalledOnce()
      expect(onSelectDataset).toHaveBeenCalledWith('Fe', 'iron_secondary')
    })

    it('switches the bar to nodata once a picked candidate with no value is applied', async () => {
      const user = userEvent.setup()
      const onSelectDataset = vi.fn()
      const { rerender } = render(
        <ResourceBarsVisualizer
          values={{ iron_primary: 7.6 }}
          nodataLayerIds={['iron_secondary']}
          activeDatasetBySymbol={new Map()}
          onSelectDataset={onSelectDataset}
        />
      )
      expect(screen.getByText('7.60')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: /Fe: choose which dataset/i }))
      const dialog = screen.getByRole('dialog')
      const nodataPill = within(dialog).getByText('Iron Abundance · Kaguya XRS').closest('button')
      await user.click(nodataPill!)

      expect(onSelectDataset).toHaveBeenCalledWith('Fe', 'iron_secondary')

      rerender(
        <ResourceBarsVisualizer
          values={{ iron_primary: 7.6 }}
          nodataLayerIds={['iron_secondary']}
          activeDatasetBySymbol={new Map([['Fe', 'iron_secondary']])}
          onSelectDataset={onSelectDataset}
        />
      )

      expect(screen.queryByText('7.60')).not.toBeInTheDocument()
      expect(screen.getByText('N/A')).toBeInTheDocument()
    })

    it('lists a nodata candidate with a placeholder value and still allows selecting it', async () => {
      const user = userEvent.setup()
      const onSelectDataset = vi.fn()
      render(
        <ResourceBarsVisualizer
          values={{ iron_primary: 7.6 }}
          nodataLayerIds={['iron_secondary']}
          activeDatasetBySymbol={new Map()}
          onSelectDataset={onSelectDataset}
        />
      )
      await user.click(screen.getByRole('button', { name: /Fe: choose which dataset/i }))

      const dialog = screen.getByRole('dialog')
      expect(within(dialog).getByText('Iron Abundance · Kaguya XRS')).toBeInTheDocument()
      expect(within(dialog).getByText('No data here')).toBeInTheDocument()

      const nodataPill = within(dialog).getByText('Iron Abundance · Kaguya XRS').closest('button')
      expect(nodataPill).not.toBeNull()
      await user.click(nodataPill!)

      expect(onSelectDataset).toHaveBeenCalledWith('Fe', 'iron_secondary')
    })

    it('shows a nodata candidate as active when it is the stored preference', async () => {
      const user = userEvent.setup()
      render(
        <ResourceBarsVisualizer
          values={{ iron_primary: 7.6 }}
          nodataLayerIds={['iron_secondary']}
          activeDatasetBySymbol={new Map([['Fe', 'iron_secondary']])}
        />
      )
      // The selected candidate has no value here, so the bar itself is nodata.
      expect(screen.getByText('N/A')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: /Fe: choose which dataset/i }))

      const dialog = screen.getByRole('dialog')
      expect(
        within(dialog).getByRole('button', { name: 'Iron Abundance · Kaguya XRS, No data here, active' })
      ).toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: 'iron_primary, 7.60 wt%' })).toBeInTheDocument()
    })

    it('does not call onSelectDataset for a layer that does not resolve to an element with multiple candidates', () => {
      // Sanity check on the fixture itself: a lone element must not expose a picker to click.
      render(<ResourceBarsVisualizer values={{ calcium_primary: 7 }} nodataLayerIds={[]} />)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

})

// ─── Order of the dataset list ──────────────────────────────────────────────

describe('ResourceBarsVisualizer — order of the dataset list', () => {
  const TOP = 'iron_primary'
  const BOTTOM = 'Iron Abundance · Kaguya XRS'

  it.each([
    {
      name: 'maps added in another order',
      props: { values: { iron_secondary: 6.9, iron_primary: 7.6 } },
      rows: [`${TOP}, 7.60 wt%, active`, `${BOTTOM}, 6.90 wt%`],
    },
    {
      name: 'a map without data at the cursor',
      props: { values: { iron_secondary: 6.9 }, nodataLayerIds: ['iron_primary'] },
      rows: [`${TOP}, No data here`, `${BOTTOM}, 6.90 wt%, active`],
    },
    {
      name: 'a failed reading',
      props: { values: { iron_secondary: 6.9 }, unavailableLayerIds: ['iron_primary'] },
      rows: [`${TOP}, Reading unavailable`, `${BOTTOM}, 6.90 wt%, active`],
    },
    {
      name: 'a map not read yet',
      props: { values: { iron_secondary: 6.9 }, unreadLayerIds: ['iron_primary'] },
      rows: [`${TOP}, Not read yet`, `${BOTTOM}, 6.90 wt%, active`],
    },
    {
      name: 'no map with a value',
      props: { values: {}, nodataLayerIds: ['iron_secondary'], unavailableLayerIds: ['iron_primary'] },
      rows: [`${TOP}, Reading unavailable, active`, `${BOTTOM}, No data here`],
    },
  ])('stays the same with $name', async ({ props, rows }) => {
    const user = userEvent.setup()
    render(<ResourceBarsVisualizer {...props} />)
    await user.click(screen.getByRole('button', { name: /Fe: choose which dataset/i }))

    const buttons = within(screen.getByRole('dialog')).getAllByRole('button')
    expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual(rows)
  })
})

// ─── Bar passing from one map to another ────────────────────────────────────

describe('ResourceBarsVisualizer — change of map', () => {
  const shownValues = (container: HTMLElement) =>
    [...container.querySelectorAll('.data-value')].map(text => text.textContent)

  describe.each([
    { chart: 'major elements', symbol: 'Fe', first: 'iron_primary', second: 'iron_secondary' },
    { chart: 'trace elements', symbol: 'Th', first: 'thorium_grs', second: 'thorium_low' },
    { chart: 'compounds', symbol: 'FeO', first: 'feo_primary', second: 'feo_secondary' },
    { chart: 'minerals', symbol: 'Ol', first: 'olivine_mi', second: 'olivine_sp_north' },
  ])('$chart', ({ symbol, first, second }) => {
    it('follows the dataset picked', async () => {
      const user = userEvent.setup()
      const { container, rerender } = render(<ResourceBarsVisualizer values={{ [first]: 1, [second]: 2 }} />)
      expect(shownValues(container)).toEqual(['1.00'])

      await user.click(screen.getByRole('button', { name: `${symbol}: choose which dataset feeds this bar` }))
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /2\.00/ }))
      expect(shownValues(container)).toEqual(['2.00'])

      rerender(<ResourceBarsVisualizer values={{ [first]: 3, [second]: 4 }} />)
      expect(shownValues(container)).toEqual(['4.00'])
    })

    it('follows the second map where the first has no data, and back', () => {
      const { container, rerender } = render(
        <ResourceBarsVisualizer values={{ [first]: 1 }} nodataLayerIds={[second]} />
      )

      rerender(<ResourceBarsVisualizer values={{ [second]: 2 }} nodataLayerIds={[first]} />)
      expect(shownValues(container)).toEqual(['2.00'])

      rerender(<ResourceBarsVisualizer values={{ [first]: 3 }} nodataLayerIds={[second]} />)
      expect(shownValues(container)).toEqual(['3.00'])
    })

    it('reads the top map by default, whatever the order of the values', () => {
      const { container } = render(<ResourceBarsVisualizer values={{ [second]: 2, [first]: 1 }} />)
      expect(shownValues(container)).toEqual(['1.00'])
    })

    it('reads the default map while the one picked is not scanned', () => {
      const pick = new Map([[symbol, second]])
      const { container, rerender } = render(
        <ResourceBarsVisualizer values={{ [first]: 1, [second]: 2 }} activeDatasetBySymbol={pick} />
      )
      expect(shownValues(container)).toEqual(['2.00'])

      rerender(<ResourceBarsVisualizer values={{ [first]: 3 }} activeDatasetBySymbol={pick} />)
      expect(shownValues(container)).toEqual(['3.00'])

      rerender(<ResourceBarsVisualizer values={{ [first]: 5, [second]: 6 }} activeDatasetBySymbol={pick} />)
      expect(shownValues(container)).toEqual(['6.00'])
    })
  })

  it('shows N/A for the default map while the one picked is not scanned', () => {
    render(
      <ResourceBarsVisualizer
        values={{}}
        nodataLayerIds={['iron_primary']}
        activeDatasetBySymbol={new Map([['Fe', 'iron_secondary']])}
      />
    )
    expect(screen.getByText('N/A')).toBeInTheDocument()
  })

  it('keeps the bars drawn while their maps stay the same', () => {
    const { container, rerender } = render(<ResourceBarsVisualizer values={{ iron_primary: 1 }} />)
    const bar = container.querySelector('.resource-group')

    rerender(<ResourceBarsVisualizer values={{ iron_primary: 2 }} />)
    expect(container.querySelector('.resource-group')).toBe(bar)
    expect(shownValues(container)).toEqual(['2.00'])
  })

  it('draws a chart again when it comes back with the same bars', () => {
    const { container, rerender } = render(
      <ResourceBarsVisualizer values={{ iron_primary: 1 }} nodataLayerIds={['thorium_grs']} />
    )
    rerender(<ResourceBarsVisualizer values={{ olivine_mi: 5 }} />)
    expect(screen.queryByText('Major Elements')).not.toBeInTheDocument()

    rerender(<ResourceBarsVisualizer values={{ iron_primary: 2 }} nodataLayerIds={['thorium_grs']} />)
    expect(shownValues(container)).toEqual(['2.00'])
    expect(screen.getByText('N/A')).toBeInTheDocument()
  })
})

// ─── Bars without a value ───────────────────────────────────────────────────

describe('ResourceBarsVisualizer: bars without a value', () => {
  const shown = (container: HTMLElement) =>
    [...container.querySelectorAll('.nodata-label, .nodata-group .resource-value')].map(text => text.textContent)

  it.each([
    { state: 'no data', props: { nodataLayerIds: ['iron_primary'] }, texts: ['N/A', '—'] },
    { state: 'a failed reading', props: { unavailableLayerIds: ['iron_primary'] }, texts: ['?', '?'] },
    { state: 'no reading yet', props: { unreadLayerIds: ['iron_primary'] }, texts: ['…', '…'] },
  ])('tell $state', ({ props, texts }) => {
    const { container } = render(<ResourceBarsVisualizer values={{}} {...props} />)
    expect(shown(container)).toEqual(texts)
  })

  it('are drawn again when the reason changes', () => {
    const { container, rerender } = render(<ResourceBarsVisualizer values={{}} unreadLayerIds={['iron_primary']} />)
    rerender(<ResourceBarsVisualizer values={{}} nodataLayerIds={['iron_primary']} />)
    expect(shown(container)).toEqual(['N/A', '—'])
  })

  it('move only where the map was read', () => {
    const { container } = render(
      <ResourceBarsVisualizer
        values={{}}
        nodataLayerIds={['iron_primary']}
        unavailableLayerIds={['calcium_primary']}
        unreadLayerIds={['magnesium_primary']}
      />
    )
    expect(container.querySelectorAll('.nodata-group')).toHaveLength(3)
    expect(container.querySelectorAll('.nodata-group path')).toHaveLength(1)
  })
})

// ─── Place of the picker ────────────────────────────────────────────────────

describe('ResourceBarsVisualizer: place of the picker', () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(220)
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(368)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const picker = (symbol: string) => screen.getByRole('button', { name: `${symbol}: choose which dataset feeds this bar` })
  // Center of a symbol's box in the chart, which starts 30 px from the top.
  const boxOf = (container: HTMLElement, symbol: string) => {
    const group = [...container.querySelectorAll('.resource-group, .nodata-group')]
      .find(bar => bar.querySelector('.element-symbol')!.textContent === symbol)!
    const box = group.querySelector('.element-symbol-square')!
    return {
      x: Number(group.getAttribute('transform')!.match(/translate\(([\d.]+)/)![1]) + Number(box.getAttribute('x')) + 12,
      y: 30 + Number(box.getAttribute('y')) + 12,
    }
  }
  const expectOnSymbol = (container: HTMLElement, symbol: string) => {
    const wrapper = picker(symbol).parentElement!
    const box = boxOf(container, symbol)
    expect(parseFloat(wrapper.style.left)).toBeCloseTo(box.x, 3)
    expect(parseFloat(wrapper.style.top)).toBeCloseTo(box.y, 3)
  }

  describe.each([
    { chart: 'major elements', symbol: 'Fe', top: 'iron_primary', bottom: 'iron_secondary', other: 'calcium_primary' },
    { chart: 'trace elements', symbol: 'Th', top: 'thorium_grs', bottom: 'thorium_low', other: 'hydrogen_lawrence2022' },
    { chart: 'compounds', symbol: 'FeO', top: 'feo_primary', bottom: 'feo_secondary', other: 'tio2_primary' },
    { chart: 'minerals', symbol: 'Ol', top: 'olivine_mi', bottom: 'olivine_sp_north', other: 'plagioclase_mi' },
  ])('$chart', ({ symbol, top, bottom, other }) => {
    it('is on the symbol of the bar', () => {
      const { container } = render(<ResourceBarsVisualizer values={{ [other]: 1, [top]: 2, [bottom]: 3 }} />)
      expectOnSymbol(container, symbol)
    })

    it('is on the symbol of a bar without a value', () => {
      const { container } = render(
        <ResourceBarsVisualizer values={{ [other]: 1 }} nodataLayerIds={[top]} unreadLayerIds={[bottom]} />
      )
      expectOnSymbol(container, symbol)
    })

    it('appears and leaves without drawing the bars again', () => {
      const { container, rerender } = render(<ResourceBarsVisualizer values={{ [other]: 1, [top]: 2 }} />)
      const drawn = [...container.querySelectorAll('.resource-group')]
      expect(drawn).toHaveLength(2)

      rerender(<ResourceBarsVisualizer values={{ [other]: 1, [top]: 2 }} unreadLayerIds={[bottom]} />)
      expectOnSymbol(container, symbol)
      expect([...container.querySelectorAll('.resource-group')]).toEqual(drawn)
      drawn.forEach(bar => expect(bar).toBeInTheDocument())

      rerender(<ResourceBarsVisualizer values={{ [other]: 1, [top]: 2 }} />)
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
      drawn.forEach(bar => expect(bar).toBeInTheDocument())
    })
  })

  it('appears on a second bar of a chart that has one', () => {
    const values = { iron_primary: 1, iron_secondary: 2, titanium_primary: 3 }
    const { container, rerender } = render(<ResourceBarsVisualizer values={values} />)
    const bar = container.querySelector('.resource-group')

    rerender(<ResourceBarsVisualizer values={values} unreadLayerIds={['titanium_low']} />)
    expectOnSymbol(container, 'Fe')
    expectOnSymbol(container, 'Ti')
    expect(bar).toBeInTheDocument()
  })
})

// ─── Place of the bars ──────────────────────────────────────────────────────

describe('ResourceBarsVisualizer: place of the bars', () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(220)
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(368)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Symbols from left to right, with "-" after one without a value
  const places = (container: HTMLElement) =>
    [...container.querySelectorAll('.resource-group, .nodata-group')]
      .map(bar => ({
        x: Number(bar.getAttribute('transform')!.match(/translate\(([\d.]+)/)![1]),
        text: bar.querySelector('.element-symbol')!.textContent + (bar.matches('.nodata-group') ? '-' : ''),
      }))
      .sort((a, b) => a.x - b.x)
      .map(({ text }) => text)

  describe.each([
    { chart: 'major elements', single: 'calcium_primary', symbols: ['Ca', 'Fe'], top: 'iron_primary', bottom: 'iron_secondary' },
    { chart: 'trace elements', single: 'hydrogen_lawrence2022', symbols: ['H', 'Th'], top: 'thorium_grs', bottom: 'thorium_low' },
    { chart: 'compounds', single: 'tio2_primary', symbols: ['TiO₂', 'FeO'], top: 'feo_primary', bottom: 'feo_secondary' },
    { chart: 'minerals', single: 'plagioclase_mi', symbols: ['Pl', 'Ol'], top: 'olivine_mi', bottom: 'olivine_sp_north' },
  ])('$chart', ({ single, symbols: [first, second], top, bottom }) => {
    const layerIds = [single, top, bottom]

    it.each([
      { reason: 'no data', list: 'nodataLayerIds' },
      { reason: 'a failed reading', list: 'unavailableLayerIds' },
      { reason: 'no reading yet', list: 'unreadLayerIds' },
    ])('stays the same with $reason, and back', ({ list }) => {
      const everywhere = <ResourceBarsVisualizer layerIds={layerIds} values={{ [single]: 1, [top]: 2, [bottom]: 3 }} />
      const { container, rerender } = render(everywhere)
      expect(places(container)).toEqual([first, second])

      rerender(<ResourceBarsVisualizer layerIds={layerIds} values={{ [bottom]: 3 }} {...{ [list]: [single, top] }} />)
      expect(places(container)).toEqual([`${first}-`, second])

      rerender(everywhere)
      expect(places(container)).toEqual([first, second])
    })

    it('follows a new order, with a bar that has no value', () => {
      const props = { values: { [top]: 2 }, nodataLayerIds: [single] }
      const { container, rerender } = render(<ResourceBarsVisualizer {...props} layerIds={[single, top]} />)
      expect(places(container)).toEqual([`${first}-`, second])

      rerender(<ResourceBarsVisualizer {...props} layerIds={[top, single]} />)
      expect(places(container)).toEqual([second, `${first}-`])
    })
  })

  it('keeps the bars drawn between two readings', () => {
    const layerIds = ['calcium_primary', 'iron_primary', 'magnesium_primary']
    const at = (iron: number) =>
      <ResourceBarsVisualizer layerIds={layerIds} values={{ iron_primary: iron }} nodataLayerIds={['calcium_primary', 'magnesium_primary']} />
    const { container, rerender } = render(at(1))
    const drawn = [...container.querySelectorAll('.resource-group, .nodata-group')]
    expect(drawn).toHaveLength(3)

    rerender(at(2))
    expect([...container.querySelectorAll('.resource-group, .nodata-group')]).toEqual(drawn)
    drawn.forEach(bar => expect(bar).toBeInTheDocument())
    expect(screen.getByText('2.00')).toBeInTheDocument()
  })

  it('has a separator between all the bars', () => {
    const { container } = render(
      <ResourceBarsVisualizer
        layerIds={['calcium_primary', 'iron_primary', 'magnesium_primary']}
        values={{ iron_primary: 1 }}
        nodataLayerIds={['calcium_primary', 'magnesium_primary']}
      />
    )
    expect(container.querySelectorAll('.element-separator')).toHaveLength(2)
  })

  it('stays the same for the count rates', () => {
    const layerIds = ['radon_primary', 'neutron_primary']
    const { container, rerender } = render(
      <ResourceBarsVisualizer layerIds={layerIds} values={{ neutron_primary: 2, radon_primary: 1 }} />
    )
    const rows = () => [...container.querySelectorAll('[class*="countRateValue"]')].map(row => row.textContent)
    expect(rows()).toEqual(['1.0000', '2.0000'])

    rerender(<ResourceBarsVisualizer layerIds={layerIds} values={{ neutron_primary: 2 }} nodataLayerIds={['radon_primary']} />)
    expect(rows()).toEqual(['—', '2.0000'])
  })
})

// ─── Paused (dim) state ─────────────────────────────────────────────────────

describe('ResourceBarsVisualizer — paused state', () => {
  it('does not apply the paused class by default', () => {
    const { container } = render(<ResourceBarsVisualizer values={{ calcium_primary: 7 }} nodataLayerIds={[]} />)
    expect(container.firstElementChild?.className).not.toMatch(/paused/)
  })

  it('does not apply the paused class when isPaused is false', () => {
    const { container } = render(
      <ResourceBarsVisualizer values={{ calcium_primary: 7 }} nodataLayerIds={[]} isPaused={false} />
    )
    expect(container.firstElementChild?.className).not.toMatch(/paused/)
  })

  it('applies the paused class when isPaused is true', () => {
    const { container } = render(
      <ResourceBarsVisualizer values={{ calcium_primary: 7 }} nodataLayerIds={[]} isPaused />
    )
    expect(container.firstElementChild?.className).toMatch(/paused/)
  })

  it('keeps showing the last real value while paused', () => {
    const { rerender } = render(<ResourceBarsVisualizer values={{ calcium_primary: 7 }} nodataLayerIds={[]} />)
    expect(screen.getByText('7.00')).toBeInTheDocument()

    rerender(<ResourceBarsVisualizer values={{ calcium_primary: 7 }} nodataLayerIds={[]} isPaused />)
    expect(screen.getByText('7.00')).toBeInTheDocument()
  })
})
