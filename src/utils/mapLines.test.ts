import { describe, expect, it } from 'vitest'
import type { StacItem } from 'services/StacService'
import { hiddenUnder, mapDetails, resolutionText, stacOf, type MapCover } from './mapLines'

const item = (properties: StacItem['properties']): StacItem => ({ properties })
const MOON = [-180, -90, 180, 90]
const BAND = [-180, -65, 180, 65]

describe('stacOf', () => {
  it('follows the version shown', () => {
    expect(stacOf('thorium_grs')).toBe('lunar_prospector/grs/0.5deg/thorium/thoriumhd.json')
    expect(stacOf('thorium_grs', 3)).toBe('lunar_prospector/grs/5deg/thorium/thorium5d.json')
  })

  it('uses the record of a layer without versions, or none', () => {
    expect(stacOf('thorium_kaguya_grs', 2)).toBe('kaguya/grs/nuclide_map/thorium/thorium_nmap.json')
    expect(stacOf('not_in_config')).toBeUndefined()
  })
})

describe('resolutionText', () => {
  it('writes kilometers, and meters below one', () => {
    expect(resolutionText(item({ 'lri:resolution_km': 130 }))).toBe('130 km')
    expect(resolutionText(item({ 'lri:resolution_km': 0.059 }))).toBe('59 m')
  })

  it('is undefined without a resolution', () => {
    expect(resolutionText(item({}))).toBeUndefined()
    expect(resolutionText(null)).toBeUndefined()
  })
})

describe('mapDetails', () => {
  it('gives the resolution, the region and the mission', () => {
    const record = item({ 'lri:resolution_km': 0.1, mission: 'Kaguya (SELENE)' })
    expect(mapDetails('feo_kaguya_mi_shi2026', record)).toBe('100 m · 65°N-65°S · Kaguya (SELENE)')
  })

  it('leaves out the region of a mineral, which its name holds', () => {
    expect(mapDetails('olivine_kaguya_sp_lemelin2022_north_pole', item({ mission: 'Kaguya (SELENE)' }))).toBe('Kaguya (SELENE)')
  })

  it('is empty while the record loads', () => {
    expect(mapDetails('thorium_grs', undefined)).toBe('')
    expect(mapDetails('not_in_config', null)).toBe('')
  })
})

describe('hiddenUnder', () => {
  const full: MapCover = { drawn: true, opaque: true, validPercent: 100, bbox: MOON }
  const covers = (byId: Record<string, MapCover>) => (id: string) => byId[id]

  it('hides a drawn map under an opaque map covering it with data everywhere', () => {
    const hidden = hiddenUnder(['top', 'under'], covers({ top: full, under: { ...full, bbox: BAND } }), false)
    expect([...hidden]).toEqual([['under', 'top']])
  })

  it('names the top one of several maps hiding it', () => {
    const hidden = hiddenUnder(['a', 'b', 'c'], covers({ a: full, b: full, c: full }), false)
    expect([...hidden]).toEqual([['b', 'a'], ['c', 'a']])
  })

  it.each<[string, Partial<MapCover>]>([
    ['not drawn', { drawn: false }],
    ['faded', { opaque: false }],
    ['with gaps', { validPercent: 24 }],
    ['without statistics', { validPercent: undefined }],
    ['smaller', { bbox: BAND }],
    ['without bounds', { bbox: undefined }],
  ])('hides nothing when the top map is %s', (_name, change) => {
    expect(hiddenUnder(['top', 'under'], covers({ top: { ...full, ...change }, under: full }), false).size).toBe(0)
  })

  it('hides no map that is not drawn or has no bounds', () => {
    expect(hiddenUnder(['top', 'off'], covers({ top: full, off: { ...full, drawn: false } }), false).size).toBe(0)
    expect(hiddenUnder(['top', 'loading'], covers({ top: full, loading: { ...full, bbox: undefined } }), false).size).toBe(0)
  })

  it('hides nothing under a range filter', () => {
    expect(hiddenUnder(['top', 'under'], covers({ top: full, under: full }), true).size).toBe(0)
  })
})
