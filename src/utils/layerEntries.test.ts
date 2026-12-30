import { describe, it, expect } from 'vitest'
import type { LayersConfig } from 'types/layers'
import { layersConfig } from '../layersConfig'
import { entryName, entryOfLayer, hasFixedOrder, mapLabelOf, mapName, mapsOfEntry, mapsTickedAtOpening, mapUnit } from './layerEntries'

const entriesWithSeveralMaps = [...new Set(Object.keys(layersConfig.layers).map(id => entryOfLayer(id)))]
  .filter(entryId => mapsOfEntry(entryId).length > 1)

describe('entryOfLayer', () => {
  it('groups the layers of an element, a compound or a mineral', () => {
    expect(entryOfLayer('thorium_kaguya_grs')).toBe('chemical:thorium')
    expect(entryOfLayer('feo_lp_grs')).toBe('compound:feo')
    expect(entryOfLayer('olivine_kaguya_mi_lemelin2016')).toBe('mineral:olivine')
  })

  it('keeps any other layer on its own', () => {
    expect(entryOfLayer('lroc_wac_basemap')).toBe('lroc_wac_basemap')
    expect(entryOfLayer('mg_number')).toBe('mg_number')
    expect(entryOfLayer('not_in_config')).toBe('not_in_config')
  })
})

describe('mapsOfEntry', () => {
  it('lists the top map first', () => {
    expect(mapsOfEntry('chemical:thorium')).toEqual([
      'thorium_kaguya_grs', 'thorium_count_rate_wilson', 'thorium_lp_grs_prettyman2006', 'thorium_grs',
    ])
  })

  it('puts the finer Shi 2026 map of CaO over the maps of the whole Moon', () => {
    expect(mapsOfEntry('compound:cao')).toEqual([
      'cao_kaguya_mi_shi2026', 'cao_kaguya_grs', 'cao_lp_grs_prettyman2006',
    ])
  })

  it('finds 17 entries with several maps', () => {
    expect(entriesWithSeveralMaps).toHaveLength(17)
  })

  it.each(entriesWithSeveralMaps)('%s has a different name for each map', entryId => {
    const names = mapsOfEntry(entryId).map(id => mapName(id))
    expect(new Set(names).size).toBe(names.length)
  })

  // A map of the whole Moon over a partial one would hide it.
  it.each(entriesWithSeveralMaps)('%s has its partial maps on top', entryId => {
    const partial = mapsOfEntry(entryId).map(id => !!layersConfig.layers[id].region)
    expect(partial).toEqual([...partial].sort((a, b) => Number(b) - Number(a)))
  })
})

describe('hasFixedOrder', () => {
  it('fixes the order of the maps of a mineral only', () => {
    expect(hasFixedOrder('mineral:olivine')).toBe(true)
    expect(hasFixedOrder('chemical:thorium')).toBe(false)
  })
})

describe('mapsTickedAtOpening', () => {
  it('ticks the three regions of a mineral', () => {
    expect(mapsTickedAtOpening('mineral:olivine')).toEqual([
      'olivine_kaguya_sp_lemelin2022_south_pole',
      'olivine_kaguya_sp_lemelin2022_north_pole',
      'olivine_kaguya_mi_lemelin2016',
    ])
  })

  it('ticks the first map of the config for an element or a compound', () => {
    expect(mapsTickedAtOpening('chemical:thorium')).toEqual(['thorium_grs'])
    expect(mapsTickedAtOpening('compound:feo')).toEqual(['feo_lp_grs'])
    expect(mapsTickedAtOpening('lroc_wac_basemap')).toEqual(['lroc_wac_basemap'])
  })

  it.each(entriesWithSeveralMaps.filter(id => !id.startsWith('mineral:')))('%s opens on one map of the whole Moon', entryId => {
    const ticked = mapsTickedAtOpening(entryId)
    expect(ticked).toHaveLength(1)
    expect(layersConfig.layers[ticked[0]].region).toBeUndefined()
  })
})

describe('entryName', () => {
  it('names an element, a mineral and a compound', () => {
    expect(entryName('chemical:thorium')).toBe('Thorium')
    expect(entryName('chemical:aluminum')).toBe('Aluminium')
    expect(entryName('mineral:olivine')).toBe('Olivine')
    expect(entryName('compound:feo')).toBe('Iron(II) oxide')
  })

  it('names an element without its isotope or quantity, and keeps the name of an index', () => {
    expect(entryName('chemical:radon')).toBe('Radon')
    expect(mapName('radon222_lp_aps')).toBe('Rn-222 count rate (LP APS)')
    expect(entryName('chemical:hydrogen')).toBe('Hydrogen')
    expect(entryName('mg_number')).toBe('Mg# Magnesium Number')
  })

  it('falls back to the display name, then to the id', () => {
    expect(entryName('lroc_wac_basemap')).toBe('LRO LROC WAC Global Mosaic (100m, June 2013)')
    const config: LayersConfig = { layers: { m: { filename: '', category: 'compound', compound: 'unknown' } } }
    expect(entryName('m', config)).toBe('m')
    expect(entryName('basalt')).toBe('basalt')
  })
})

describe('mapLabelOf', () => {
  it('leaves out the region of a mineral', () => {
    expect(mapLabelOf('olivine_kaguya_sp_lemelin2022_north_pole')).toBe('Kaguya SP (Lemelin 2022)')
  })
})

describe('mapName', () => {
  it('uses the short name, then the dataset', () => {
    expect(mapName('thorium_count_rate_wilson')).toBe('Count rate (Wilson 2018)')
    expect(mapName('feo_kaguya_mi_shi2026')).toBe('Kaguya MI (Shi 2026)')
    expect(mapName('thorium_grs')).toBe('LP GRS')
  })

  it('adds the region for a mineral', () => {
    expect(mapName('olivine_kaguya_sp_lemelin2022_north_pole')).toBe('Kaguya SP (Lemelin 2022), North Pole')
    const config: LayersConfig = { layers: { m: { filename: '', category: 'mineral', datasetLabel: 'Global' } } }
    expect(mapName('m', config)).toBe('Global')
  })

  it('falls back to the display name, then to the id', () => {
    expect(mapName('geological_global')).toBe('Global Geological Map')
    expect(mapName('not_in_config')).toBe('not_in_config')
  })
})

describe('mapUnit', () => {
  it('separates the count rate of thorium from its abundance', () => {
    const units = mapsOfEntry('chemical:thorium').map(id => mapUnit(layersConfig.layers[id]))
    expect(units).toEqual(['ppm', 'count rate', 'ppm', 'ppm'])
  })

  it('gives one unit to the FeO maps', () => {
    expect(new Set(mapsOfEntry('compound:feo').map(id => mapUnit(layersConfig.layers[id])))).toEqual(new Set(['wt%']))
  })
})
