import { beforeEach, describe, expect, it, vi } from 'vitest'

const stats = vi.hoisted(() => new Map<string, { min: number; max: number; loaded: boolean }>())

vi.mock('services/LayerStatsService', () => ({
  layerStatsService: {
    getLayerStats: (layerId: string) => stats.get(layerId) ?? { min: 0, max: 100, loaded: false },
  },
}))

import {
  EMPTY_LAYER_STATE, addEntry, changeStyle, clearRange, isDrawn, layerStyle, listedEntries, loadedSharedRange, mapDisplay,
  moveMap, orderLayers, orderMaps, removeEntry, setOpacity, setRange, sharedRange, showEntries, tickLayer, tickOnlyLayer, tickedRange,
  type LayerState,
} from './layerState'
import { mapsOfEntry } from './layerEntries'

const THORIUM = 'chemical:thorium'
const KAGUYA = 'thorium_kaguya_grs'
const COUNT_RATE = 'thorium_count_rate_wilson'
const PRETTYMAN = 'thorium_lp_grs_prettyman2006'
const LP = 'thorium_grs'
const MAPS = [KAGUYA, COUNT_RATE, PRETTYMAN, LP]
const IRON = 'chemical:iron'
const IRON_MAPS = ['iron_ch2_class', 'iron_lp_grs']

const drawn = (state: LayerState) => state.layers.filter(id => isDrawn(state, id))
const thorium = () => addEntry(EMPTY_LAYER_STATE, THORIUM, [LP])
const thoriumAndIron = () => addEntry(thorium(), IRON, ['iron_lp_grs'])

beforeEach(() => {
  stats.clear()
  stats.set(KAGUYA, { min: 1, max: 12, loaded: true })
  stats.set(PRETTYMAN, { min: 0.5, max: 9, loaded: true })
  stats.set(LP, { min: 2, max: 11, loaded: true })
  stats.set(COUNT_RATE, { min: 300, max: 500, loaded: true })
})

describe('addEntry', () => {
  it('lists every map and draws the ticked ones', () => {
    const state = thorium()
    expect(state.layers).toEqual(MAPS)
    expect(drawn(state)).toEqual([LP])
  })

  it('goes on top of the list', () => {
    const state = thoriumAndIron()
    expect(state.layers).toEqual([...IRON_MAPS, ...MAPS])
    expect(listedEntries(state)).toEqual([IRON, THORIUM])
  })

  it('changes nothing for an entry in the list', () => {
    const state = thorium()
    expect(addEntry(state, THORIUM, [KAGUYA], 'magma')).toBe(state)
  })

  it('lists a resource without a layer by its id', () => {
    const state = addEntry(EMPTY_LAYER_STATE, 'basalt', ['basalt'])
    expect(state.layers).toEqual(['basalt'])
    expect(isDrawn(state, 'basalt')).toBe(true)
  })
})

describe('removeEntry', () => {
  it('forgets the ticks, opacities, range and colors', () => {
    let state = tickLayer(thoriumAndIron(), KAGUYA, true)
    state = setOpacity(state, LP, 0.5)
    state = setRange(changeStyle(state, LP, { colormap: 'magma', filter: true, locked: true }), LP, [3, 4])
    state = removeEntry(state, THORIUM)
    expect(state.layers).toEqual(IRON_MAPS)
    expect(layerStyle(state, LP)).toBeUndefined()

    state = addEntry(state, THORIUM, [LP])
    expect(drawn(state)).toEqual([LP, 'iron_lp_grs'])
    expect(state.opacities.has(LP)).toBe(false)
    expect(layerStyle(state, LP)).toEqual({ colormap: 'gray', min: 0.5, max: 12, rangeSet: false, filter: false, locked: false })
  })

  it('keeps the other entries', () => {
    const state = removeEntry(setOpacity(thoriumAndIron(), 'iron_lp_grs', 0.3), THORIUM)
    expect(drawn(state)).toEqual(['iron_lp_grs'])
    expect(state.opacities.get('iron_lp_grs')).toBe(0.3)
    expect(layerStyle(state, 'iron_lp_grs')).toBeDefined()
  })

  it('changes nothing for an entry not in the list', () => {
    const state = thorium()
    expect(removeEntry(state, IRON)).toBe(state)
  })
})

describe('tickLayer', () => {
  it('draws a map with the others', () => {
    expect(drawn(tickLayer(thorium(), KAGUYA, true))).toEqual([KAGUYA, LP])
  })

  it('stops drawing an unticked map, which stays in the list', () => {
    const state = tickLayer(thorium(), LP, false)
    expect(drawn(state)).toEqual([])
    expect(state.layers).toEqual(MAPS)
  })

  it('makes a hidden entry visible when a map is ticked', () => {
    const hidden = showEntries(thorium(), [])
    expect(drawn(tickLayer(hidden, KAGUYA, true))).toEqual([KAGUYA, LP])
    expect(drawn(tickLayer(hidden, LP, true))).toEqual([LP])
  })

  it('leaves a hidden entry hidden when a map is unticked', () => {
    const state = tickLayer(showEntries(thorium(), []), LP, false)
    expect(state.visibleEntries.has(THORIUM)).toBe(false)
    expect(state.ticked.has(LP)).toBe(false)
  })

  it.each([
    ['a ticked map ticked again', LP, true],
    ['an unticked map unticked again', KAGUYA, false],
    ['a layer not in the list', 'iron_lp_grs', true],
  ])('changes nothing for %s', (_name, layerId, on) => {
    const state = thorium()
    expect(tickLayer(state, layerId, on)).toBe(state)
  })
})

describe('tickOnlyLayer', () => {
  it('unticks the other maps of the entry alone', () => {
    const state = tickLayer(thoriumAndIron(), COUNT_RATE, true)
    expect(drawn(tickOnlyLayer(state, KAGUYA))).toEqual(['iron_lp_grs', KAGUYA])
  })

  it('changes nothing for the one map drawn', () => {
    const state = thorium()
    expect(tickOnlyLayer(state, LP)).toBe(state)
  })
})

describe('showEntries', () => {
  it('keeps the ticks of a hidden entry', () => {
    const hidden = showEntries(thoriumAndIron(), [IRON, 'not_in_list'])
    expect(drawn(hidden)).toEqual(['iron_lp_grs'])
    expect([...hidden.visibleEntries]).toEqual([IRON])
    expect(drawn(showEntries(hidden, [IRON, THORIUM]))).toEqual(['iron_lp_grs', LP])
  })
})

describe('orderLayers', () => {
  it('moves a map inside its entry, and the entry with it', () => {
    const state = orderLayers(thoriumAndIron(), [LP, ...IRON_MAPS, KAGUYA, COUNT_RATE, PRETTYMAN])
    expect(state.layers).toEqual([LP, KAGUYA, COUNT_RATE, PRETTYMAN, ...IRON_MAPS])
  })

  it('keeps a layer left out, and ignores one that is not in the list', () => {
    expect(orderLayers(thorium(), ['iron_lp_grs', PRETTYMAN]).layers).toEqual([PRETTYMAN, KAGUYA, COUNT_RATE, LP])
  })

  it('moves a mineral with its maps in their default order', () => {
    const olivine = mapsOfEntry('mineral:olivine')
    const state = orderLayers(addEntry(thorium(), 'mineral:olivine', olivine), [olivine[2], ...MAPS])
    expect(state.layers).toEqual([...olivine, ...MAPS])
  })
})

describe('orderMaps', () => {
  it('orders the maps of an entry in their places', () => {
    const state = orderMaps(thoriumAndIron(), [LP, KAGUYA, PRETTYMAN, COUNT_RATE])
    expect(state.layers).toEqual([...IRON_MAPS, LP, KAGUYA, PRETTYMAN, COUNT_RATE])
    expect(listedEntries(state)).toEqual([IRON, THORIUM])
  })

  it.each([
    ['the same order', MAPS],
    ['maps left out', [LP, KAGUYA]],
    ['a map given twice', [LP, LP, KAGUYA, PRETTYMAN]],
    ['maps of two entries', [LP, KAGUYA, PRETTYMAN, 'iron_lp_grs']],
    ['no map', []],
  ])('changes nothing for %s', (_name, maps) => {
    const state = thoriumAndIron()
    expect(orderMaps(state, maps)).toBe(state)
  })
})

describe('moveMap', () => {
  it('moves a map one place up or down inside its entry', () => {
    const state = thoriumAndIron()
    expect(moveMap(state, PRETTYMAN, -1).layers).toEqual([...IRON_MAPS, KAGUYA, PRETTYMAN, COUNT_RATE, LP])
    expect(moveMap(state, PRETTYMAN, 1).layers).toEqual([...IRON_MAPS, KAGUYA, COUNT_RATE, LP, PRETTYMAN])
  })

  it.each([
    ['the top map up', KAGUYA, -1],
    ['the last map down', LP, 1],
    ['a map not in the list', 'iron_lp_grs', 1],
  ] as const)('changes nothing for %s', (_name, layerId, step) => {
    const state = thorium()
    expect(moveMap(state, layerId, step)).toBe(state)
  })
})

describe('setOpacity', () => {
  it('belongs to one map', () => {
    const { opacities } = setOpacity(thorium(), LP, 0.4)
    expect([...opacities]).toEqual([[LP, 0.4]])
  })

  it('changes nothing for a layer not in the list', () => {
    expect(setOpacity(EMPTY_LAYER_STATE, LP, 0.4)).toBe(EMPTY_LAYER_STATE)
  })
})

describe('colors of an entry', () => {
  it('are the same for every map', () => {
    const state = changeStyle(thorium(), KAGUYA, { colormap: 'magma' })
    expect(MAPS.map(id => layerStyle(state, id)!.colormap)).toEqual(Array(4).fill('magma'))
  })

  it('share a range between the maps with the same unit, ticked or not', () => {
    expect(sharedRange(LP)).toEqual([0.5, 12])
    expect(sharedRange(KAGUYA)).toEqual([0.5, 12])
    expect(sharedRange(COUNT_RATE)).toEqual([300, 500])
  })

  it('leave out of the shared range a file without statistics', () => {
    stats.delete(KAGUYA)
    expect(sharedRange(LP)).toEqual([0.5, 11])
    stats.clear()
    expect(sharedRange(LP)).toEqual([0, 100])
    expect(sharedRange('basalt')).toEqual([0, 100])
  })

  it('have no loaded shared range while no map of the unit has statistics', () => {
    expect(loadedSharedRange(LP)).toEqual([0.5, 12])
    stats.delete(COUNT_RATE)
    expect(loadedSharedRange(COUNT_RATE)).toBeUndefined()
  })

  it('keep a set range when the files change, and follow them otherwise', () => {
    const state = setRange(thorium(), LP, [3, 4])
    stats.set(KAGUYA, { min: 1, max: 20, loaded: true })
    stats.set(COUNT_RATE, { min: 200, max: 600, loaded: true })
    expect(layerStyle(state, KAGUYA)).toMatchObject({ min: 3, max: 4 })
    expect(layerStyle(state, COUNT_RATE)).toMatchObject({ min: 200, max: 600 })
  })

  it('tell whether the range of a unit was set', () => {
    const state = setRange(thorium(), LP, [3, 4])
    expect(layerStyle(thorium(), LP)?.rangeSet).toBe(false)
    expect(layerStyle(state, KAGUYA)?.rangeSet).toBe(true)
    expect(layerStyle(state, COUNT_RATE)?.rangeSet).toBe(false)
  })

  it('go back to the shared range of one unit', () => {
    const state = clearRange(setRange(setRange(thorium(), LP, [3, 4]), COUNT_RATE, [350, 400]), KAGUYA)
    expect(layerStyle(state, LP)).toMatchObject({ min: 0.5, max: 12, rangeSet: false })
    expect(layerStyle(state, COUNT_RATE)).toMatchObject({ min: 350, max: 400, rangeSet: true })
  })

  it('change nothing for a layer not in the list', () => {
    expect(changeStyle(EMPTY_LAYER_STATE, LP, { locked: true })).toBe(EMPTY_LAYER_STATE)
    expect(setRange(EMPTY_LAYER_STATE, LP, [1, 2])).toBe(EMPTY_LAYER_STATE)
    expect(clearRange(EMPTY_LAYER_STATE, LP)).toBe(EMPTY_LAYER_STATE)
  })

  it('change nothing when the range of the unit is not set', () => {
    const state = thorium()
    expect(clearRange(state, LP)).toBe(state)
  })
})

describe('tickedRange', () => {
  it('spans the ticked maps with the unit of the layer', () => {
    const state = tickLayer(tickLayer(thorium(), PRETTYMAN, true), COUNT_RATE, true)
    expect(tickedRange(state, KAGUYA)).toEqual([0.5, 11])
    expect(tickedRange(state, COUNT_RATE)).toEqual([300, 500])
  })

  it('is undefined while no ticked map of the unit has statistics', () => {
    expect(tickedRange(thorium(), COUNT_RATE)).toBeUndefined()
    stats.delete(LP)
    expect(tickedRange(thorium(), LP)).toBeUndefined()
  })
})

describe('mapDisplay', () => {
  it('is undefined for a layer not in the list', () => {
    expect(mapDisplay(EMPTY_LAYER_STATE, LP)).toBeUndefined()
  })

  it.each([
    [false, false, { colormap: 'magma', rescale: [5, 8], filter: null }],
    [true, false, { colormap: 'magma', rescale: [0.5, 12], filter: null }],
    [false, true, { colormap: 'magma', rescale: [5, 8], filter: [5, 8] }],
    [true, true, { colormap: 'magma', rescale: [0.5, 12], filter: [5, 8] }],
  ])('follows lock %s and filter %s', (locked, filter, expected) => {
    const state = setRange(changeStyle(thorium(), LP, { colormap: 'magma', locked, filter }), LP, [5, 8])
    expect(mapDisplay(state, KAGUYA)).toEqual(expected)
  })

  it('filters on the shared range until one is set', () => {
    expect(mapDisplay(changeStyle(thorium(), LP, { filter: true }), LP)?.filter).toEqual([0.5, 12])
  })
})
