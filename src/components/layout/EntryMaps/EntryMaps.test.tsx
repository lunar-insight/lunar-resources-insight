import { render, screen } from '@testing-library/react'

vi.mock('./MapList', () => ({
  MapList: ({ entryId, maps }: { entryId: string; maps: string[] }) => <div data-testid="list">{entryId} {maps.join()}</div>,
}))
vi.mock('./EntryColors', () => ({
  EntryColors: ({ entryId, maps }: { entryId: string; maps: string[] }) => <div data-testid="colors">{entryId} {maps.join()}</div>,
}))

import { EntryMaps } from './EntryMaps'

it('shows the maps of the entry, then its colors', () => {
  render(<EntryMaps entryId="chemical:iron" maps={['iron_ch2_class', 'iron_lp_grs']} />)
  const list = screen.getByTestId('list')
  expect(list).toHaveTextContent('chemical:iron iron_ch2_class,iron_lp_grs')
  expect(screen.getByTestId('colors')).toHaveTextContent('chemical:iron iron_ch2_class,iron_lp_grs')
  expect(list.nextElementSibling).toBe(screen.getByTestId('colors'))
})

it('tells what the values of a derived index mean, between its map and its colors', () => {
  render(<EntryMaps entryId="mg_number" maps={['mg_number']} />)
  const meaning = screen.getByText('Mare').parentElement!
  expect(meaning).toHaveTextContent(/^Mare◄─+►Highland$/)
  expect(meaning.previousElementSibling).toBe(screen.getByTestId('list'))
  expect(meaning.nextElementSibling).toBe(screen.getByTestId('colors'))
})

it('tells nothing more for other entries', () => {
  render(<EntryMaps entryId="chemical:hydrogen" maps={['hydrogen_lawrence2022']} />)
  expect(screen.getByTestId('list').nextElementSibling).toBe(screen.getByTestId('colors'))
})
