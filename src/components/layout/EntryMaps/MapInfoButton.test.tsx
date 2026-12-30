import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { StacItem } from 'services/StacService'
import { MapInfoButton } from './MapInfoButton'

const KAGUYA_MI = 'feo_kaguya_mi_shi2026'

const record: StacItem = {
  properties: {
    mission: 'Kaguya (SELENE)',
    instruments: ['Multiband Imager'],
    'lri:resolution_km': 0.1,
    'lri:role': 'Modeled',
    'lri:quality_note': 'Long note.',
    'lri:quality_note_short': 'Short note.',
  },
}

async function open(props: Partial<React.ComponentProps<typeof MapInfoButton>> = {}) {
  render(<MapInfoButton layerId={KAGUYA_MI} name="Kaguya MI (Shi 2026)" item={record} stacPath="kaguya/feo.json" {...props} />)
  await userEvent.click(screen.getByRole('button', { name: 'About Kaguya MI (Shi 2026)' }))
  return screen.getByRole('dialog')
}

const facts = (dialog: HTMLElement) =>
  [...dialog.querySelectorAll('dt')].map(term => `${term.textContent}: ${term.nextElementSibling!.textContent}`)

describe('MapInfoButton', () => {
  it('tells what the record holds, with the short quality note and a link to the record', async () => {
    const dialog = await open()
    expect(within(dialog).getByRole('heading', { name: 'Kaguya MI (Shi 2026)' })).toBeInTheDocument()
    expect(facts(dialog)).toEqual([
      'Mission: Kaguya (SELENE)',
      'Instrument: Multiband Imager',
      'Covers: 65°N-65°S',
      'Resolution: 100 m',
      'Unit: wt%',
      'Type: Modeled',
    ])
    expect(within(dialog).getByText('Short note.')).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: /STAC record/ })).toHaveAttribute('href', '/stac/kaguya/feo.json')
  })

  it('falls back to the quality note', async () => {
    const dialog = await open({ item: { properties: { 'lri:quality_note': 'Long note.' } } })
    expect(within(dialog).getByText('Long note.')).toBeInTheDocument()
  })

  it('gives what the configuration knows while the record loads', async () => {
    const dialog = await open({ layerId: 'thorium_grs', item: undefined, stacPath: undefined })
    expect(facts(dialog)).toEqual(['Covers: Whole Moon', 'Unit: ppm'])
    expect(within(dialog).queryByRole('paragraph')).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument()
  })

  it('opens for a layer that is not in the configuration', async () => {
    const dialog = await open({ layerId: 'basalt', item: null })
    expect(facts(dialog)).toEqual(['Covers: Whole Moon'])
  })
})
