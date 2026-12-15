import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, imageryLayers, requests } from 'services/globeLayersTestUtils'

const viewerContext = vi.hoisted(() => ({ viewer: undefined as any }))
const stats = vi.hoisted(() => ({
  values: new Map<string, { min: number; max: number }>(),
  activeFiles: new Map<string, string>(),
  listeners: new Set<() => void>(),
}))

vi.mock('cesium', async () => (await import('services/globeLayersTestUtils')).cesiumMock)
vi.mock('geoConfigExporter', async importOriginal => ({
  ...await importOriginal<object>(),
  ...(await import('services/globeLayersTestUtils')).tilerMock,
}))
vi.mock('services/ColormapService', () => ({ colormapService: { getColormapFirstColor: () => '#000000' } }))
vi.mock('services/LayerStatsService', () => ({
  layerStatsService: {
    getLayerStats: (layer: string) => {
      const found = stats.values.get(stats.activeFiles.get(layer) ?? layer)
      return found ? { ...found, loaded: true } : { min: 0, max: 100, loaded: false }
    },
    setActiveFile: async (layer: string, filename: string) => { stats.activeFiles.set(layer, filename) },
    clearActiveFile: (layer: string) => stats.activeFiles.delete(layer),
    subscribe: (listener: () => void) => {
      stats.listeners.add(listener)
      return () => stats.listeners.delete(listener)
    },
  },
}))
vi.mock('services/PointValueService', () => ({
  pointValueService: {
    setLayerBounds: vi.fn().mockResolvedValue(undefined),
    enableMouseTracking: vi.fn(),
    updateActiveFilename: vi.fn(),
    clearActiveFilename: vi.fn(),
  },
}))
vi.mock('utils/MouseTrackingProvider', () => ({ useMouseTracking: () => ({ hasDisableRequests: () => false }) }))
vi.mock('utils/context/ViewerContext', () => ({ useViewer: () => viewerContext }))

import { layersConfig } from 'geoConfigExporter'
import { pointValueService } from 'services/PointValueService'
import { LayerProvider, useLayerContext, useLayerOpacity } from './LayerContext'

const THORIUM = 'chemical:thorium'
const KAGUYA = 'thorium_kaguya_grs'
const LP = 'thorium_grs'
const MAPS = [KAGUYA, 'thorium_count_rate_wilson', 'thorium_lp_grs_prettyman2006', LP]
const FEO_MAPS = ['feo_kaguya_mi_shi2026', 'feo_lp_grs_prettyman2006', 'feo_lp_grs']
const LP_5D = layersConfig.layers[LP].variants!.findIndex(({ label }) => label === '5°')
const LP_5D_FILE = layersConfig.layers[LP].variants![LP_5D].filename

type Context = { current: ReturnType<typeof useLayerContext> }

const wrapper = ({ children }: { children: React.ReactNode }) => <LayerProvider>{children}</LayerProvider>
const setup = () => renderHook(() => useLayerContext(), { wrapper }).result

/** Answers the bounds requests of every file asked for. */
async function finishLoads() {
  act(() => requests.forEach(request => request.resolve([-180, -90, 180, 90])))
  await flushPromises()
}

async function open(result: Context, ...args: Parameters<Context['current']['addLayer']>) {
  act(() => result.current.addLayer(...args))
  await finishLoads()
}

const drawn = (result: Context) => [...result.current.visibleLayers]
const imageryOfFile = (filename: string) =>
  imageryLayers.order.find(({ imageryProvider }) => imageryProvider.url.startsWith(filename))
const imageryOf = (layer: string) => imageryOfFile(layersConfig.layers[layer].filename)

beforeEach(() => {
  vi.clearAllMocks()
  imageryLayers.reset()
  requests.clear()
  viewerContext.viewer = { imageryLayers }
  stats.activeFiles.clear()
  stats.values = new Map([
    [KAGUYA, { min: 1, max: 12 }],
    [LP, { min: 2, max: 11 }],
    [LP_5D_FILE, { min: 0.2, max: 30 }],
  ])
})

afterEach(() => vi.restoreAllMocks())

describe('addEntry', () => {
  it('lists every map and draws the one it opens on', async () => {
    const result = setup()
    act(() => result.current.addEntry(THORIUM))
    await finishLoads()
    expect(result.current.selectedLayers).toEqual(MAPS)
    expect(result.current.selectedEntries).toEqual([THORIUM])
    expect([...result.current.tickedLayers]).toEqual([LP])
    expect([...result.current.visibleEntries]).toEqual([THORIUM])
    expect(drawn(result)).toEqual([LP])
    expect(imageryLayers.order.map(({ show }) => show)).toEqual([true, false, false, false])
  })

  it('opens a mineral on its three regions', () => {
    const result = setup()
    act(() => result.current.addEntry('mineral:olivine'))
    expect(drawn(result)).toHaveLength(3)
  })
})

describe('addLayer', () => {
  it('adds the entry with this map alone ticked', async () => {
    const result = setup()
    await open(result, KAGUYA)
    expect(result.current.selectedLayers).toEqual(MAPS)
    expect(drawn(result)).toEqual([KAGUYA])
    expect(imageryOf(KAGUYA).show).toBe(true)
    expect(imageryOf(LP).show).toBe(false)
  })

  it('ticks the map of an entry in the list, and keeps its colors', async () => {
    const result = setup()
    await open(result, LP, undefined, { colormap: 'magma' })
    act(() => result.current.addLayer(KAGUYA, undefined, { colormap: 'viridis' }))
    expect(drawn(result)).toEqual([KAGUYA, LP])
    expect(result.current.getLayerStyle(KAGUYA)?.colormap).toBe('magma')
    expect(imageryLayers.order).toHaveLength(4)
  })

  it('ticks every map of a compound', () => {
    const result = setup()
    act(() => result.current.addLayer('feo', { displayName: 'FeO', category: 'compound' }))
    expect(result.current.selectedLayers).toEqual(FEO_MAPS)
    expect(drawn(result)).toEqual(FEO_MAPS)
  })

  it('lists a resource without a layer once, with its name', () => {
    const result = setup()
    const basalt = { displayName: 'Basalt', category: 'rock' }
    act(() => {
      result.current.addLayer('basalt', basalt)
      result.current.addLayer('basalt', basalt)
    })
    expect(result.current.selectedLayers).toEqual(['basalt'])
    expect(result.current.dynamicLayerMetadata.get('basalt')).toEqual(basalt)
    expect(requests.size).toBe(0)
  })

  it('lists a layer while there is no globe', () => {
    viewerContext.viewer = null
    const result = setup()
    act(() => result.current.addLayer(LP))
    expect(drawn(result)).toEqual([LP])
    expect(result.current.getMapDisplay(LP)).toBeUndefined()
    act(() => {
      result.current.reorderLayers([LP])
      result.current.removeLayer(LP)
      stats.listeners.forEach(listener => listener())
    })
    expect(result.current.selectedLayers).toEqual([])
  })
})

describe('removeLayer', () => {
  it('removes the whole entry and forgets its state', async () => {
    const result = setup()
    await open(result, LP, { displayName: 'Thorium', category: 'chemical' })
    act(() => {
      result.current.updateColormap(LP, 'magma')
      result.current.updateLayerOpacity(LP, 0.3)
      result.current.removeLayer(KAGUYA)
    })
    expect(result.current.selectedLayers).toEqual([])
    expect(result.current.dynamicLayerMetadata.size).toBe(0)
    expect(result.current.getLayerStyle(LP)).toBeUndefined()
    expect(imageryLayers.order).toEqual([])
    expect(pointValueService.clearActiveFilename).toHaveBeenCalledWith(LP)

    await open(result, LP)
    expect(result.current.getLayerStyle(LP)?.colormap).toBe('gray')
    expect(result.current.getLayerOpacity(LP)).toBe(1)
  })

  it('removes the maps of a compound', () => {
    const result = setup()
    act(() => {
      result.current.addLayer(LP)
      result.current.addLayer('feo')
      result.current.removeLayer('feo')
    })
    expect(result.current.selectedLayers).toEqual(MAPS)
  })

  it('stops the loads of the entry', async () => {
    const result = setup()
    act(() => {
      result.current.addLayer(LP)
      result.current.removeLayer(LP)
    })
    await finishLoads()
    expect(imageryLayers.order).toEqual([])
  })
})

describe('visibility', () => {
  it('follows the ticks made while a map loads', async () => {
    const result = setup()
    act(() => {
      result.current.addLayer(LP)
      result.current.setLayerTicked(LP, false)
      result.current.setLayerTicked(KAGUYA, true)
    })
    await finishLoads()
    expect(imageryOf(LP).show).toBe(false)
    expect(imageryOf(KAGUYA).show).toBe(true)
  })

  it('hides an entry and keeps its ticks', async () => {
    const result = setup()
    await open(result, LP)
    act(() => result.current.toggleEntryVisibility(THORIUM))
    expect(drawn(result)).toEqual([])
    expect([...result.current.tickedLayers]).toEqual([LP])
    expect(imageryOf(LP).show).toBe(false)
    act(() => result.current.toggleEntryVisibility(THORIUM))
    expect(imageryOf(LP).show).toBe(true)
  })

  it('shows the given entries alone', () => {
    const result = setup()
    act(() => {
      result.current.addLayer(LP)
      result.current.addLayer('feo_lp_grs')
      result.current.setVisibleEntries(new Set(['compound:feo']))
    })
    expect(drawn(result)).toEqual(['feo_lp_grs'])
  })

  it('toggles a layer, and draws one whose entry is hidden', () => {
    const result = setup()
    act(() => result.current.addLayer(LP))
    act(() => result.current.toggleLayerVisibility(LP))
    expect(drawn(result)).toEqual([])
    act(() => result.current.toggleLayerVisibility(LP))
    expect(drawn(result)).toEqual([LP])
    act(() => result.current.toggleEntryVisibility(THORIUM))
    act(() => result.current.toggleLayerVisibility(LP))
    expect(drawn(result)).toEqual([LP])
  })

  it('leaves one map ticked', () => {
    const result = setup()
    act(() => {
      result.current.addLayer(LP)
      result.current.tickOnlyLayer(KAGUYA)
    })
    expect(drawn(result)).toEqual([KAGUYA])
  })
})

describe('reorderLayers', () => {
  it('moves the maps on the globe', async () => {
    const result = setup()
    await open(result, LP)
    const [, ...above] = imageryLayers.order
    act(() => result.current.reorderLayers([LP]))
    expect(result.current.selectedLayers[0]).toBe(LP)
    expect(imageryLayers.order.slice(0, -1)).toEqual(above)
    expect(imageryLayers.order.at(-1)).toBe(imageryOf(LP))
  })
})

describe('order of the maps of an entry', () => {
  it("moves a map on the globe, and the entry is no longer the Inspector's", async () => {
    const result = setup()
    await open(result, LP, undefined, { fromInspector: true })
    act(() => result.current.moveMap(LP, -1))
    expect(result.current.selectedLayers).toEqual([KAGUYA, 'thorium_count_rate_wilson', LP, 'thorium_lp_grs_prettyman2006'])
    expect(imageryLayers.order.indexOf(imageryOf(LP)!)).toBe(1)
    expect(result.current.isInspectorLayer(LP)).toBe(false)
  })

  it('puts the maps in the order given', async () => {
    const result = setup()
    await open(result, LP)
    act(() => result.current.orderMaps([...MAPS].reverse()))
    expect(result.current.selectedLayers).toEqual([...MAPS].reverse())
    expect(imageryLayers.order[0]).toBe(imageryOf(KAGUYA))
    expect(imageryLayers.order.at(-1)).toBe(imageryOf(LP))
  })

  it('leaves the globe alone when the order does not change', async () => {
    const result = setup()
    await open(result, LP)
    const remove = vi.spyOn(imageryLayers, 'remove')
    act(() => {
      result.current.moveMap(KAGUYA, -1)
      result.current.orderMaps(MAPS)
    })
    expect(result.current.selectedLayers).toEqual(MAPS)
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('colors', () => {
  it('apply to every map of the entry, from the first change', async () => {
    const result = setup()
    await open(result, LP)
    act(() => {
      result.current.updateLayerRangeFilter(LP, true)
      result.current.updateLayerGradientLock(LP, true)
      result.current.updateRampValues(LP, 3, 4)
    })
    const expected = { colormap: 'gray', rescale: [1, 12], filter: [3, 4] }
    expect(result.current.getMapDisplay(LP)).toEqual(expected)
    expect(result.current.getMapDisplay(KAGUYA)).toEqual(expected)
    expect(result.current.getLayerStyle(KAGUYA)).toEqual({ colormap: 'gray', min: 3, max: 4, rangeSet: true, filter: true, locked: true })
  })

  it('go back to the shared range, and give the range of the ticked maps', async () => {
    const result = setup()
    await open(result, LP)
    expect(result.current.getTickedRange(KAGUYA)).toEqual([2, 11])
    act(() => result.current.updateRampValues(LP, 3, 4))
    act(() => result.current.resetRampValues(KAGUYA))
    expect(result.current.getLayerStyle(LP)).toMatchObject({ min: 1, max: 12, rangeSet: false })
  })

  it('are not read for a layer that is still loading', async () => {
    const result = setup()
    act(() => result.current.addLayer(LP))
    expect(result.current.getMapDisplay(LP)).toBeUndefined()
    await finishLoads()
    expect(result.current.getMapDisplay(LP)).toEqual({ colormap: 'gray', rescale: [1, 12], filter: null })
  })

  it('follow statistics that load after the map', async () => {
    const result = setup()
    const loaded = stats.values
    stats.values = new Map()
    await open(result, LP)
    expect(result.current.getMapDisplay(LP)?.rescale).toEqual([0, 100])
    const before = result.current
    stats.values = loaded
    act(() => stats.listeners.forEach(listener => listener()))
    expect(imageryOf(LP).imageryProvider.url).toContain('"rescale":[1,12]')
    expect(result.current).not.toBe(before)
  })
})

describe('updateLayerOpacity', () => {
  it('belongs to one map', async () => {
    const result = setup()
    await open(result, LP)
    act(() => result.current.updateLayerOpacity(LP, 0.5))
    expect(imageryOf(LP).alpha).toBe(0.5)
    expect(imageryOf(KAGUYA).alpha).toBe(1)
    expect(result.current.getLayerOpacity(LP)).toBe(0.5)
  })

  it('renders the readers of the opacity, and not those of the context', async () => {
    const { result, unmount } = renderHook(() => ({ context: useLayerContext(), opacity: useLayerOpacity(LP) }), { wrapper })
    act(() => result.current.context.addLayer(LP))
    await finishLoads()
    const { context } = result.current
    act(() => context.updateLayerOpacity(LP, 0.5))
    expect(result.current.opacity).toBe(0.5)
    expect(result.current.context).toBe(context)
    act(() => context.removeLayer(LP))
    expect(result.current.opacity).toBe(1)
    unmount()
  })
})

describe('swapLayerVariant', () => {
  const swapTo5d = (result: Context) => act(() => { void result.current.swapLayerVariant(LP, LP_5D) })

  it('keeps the place, opacity and visibility, and the shared range follows the new file', async () => {
    const result = setup()
    await open(result, LP)
    act(() => {
      result.current.updateLayerOpacity(LP, 0.5)
      result.current.setLayerTicked(LP, false)
    })
    swapTo5d(result)
    expect([...result.current.swappingLayers]).toEqual([LP])
    await finishLoads()
    expect(result.current.swappingLayers.size).toBe(0)
    expect(result.current.activeVariants.get(LP)).toBe(LP_5D)
    expect(imageryLayers.order[0]).toBe(imageryOfFile(LP_5D_FILE))
    expect(imageryLayers.order[0]).toMatchObject({ alpha: 0.5, show: false })
    expect(result.current.getMapDisplay(KAGUYA)?.rescale).toEqual([0.2, 30])
    expect(imageryOf(KAGUYA).imageryProvider.url).toContain('"rescale":[0.2,30]')
  })

  it('keeps a range set by the user', async () => {
    const result = setup()
    await open(result, LP)
    act(() => result.current.updateRampValues(LP, 3, 4))
    swapTo5d(result)
    await finishLoads()
    expect(result.current.getMapDisplay(LP)?.rescale).toEqual([3, 4])
  })

  it('keeps the variant shown when the new one fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = setup()
    await open(result, LP)
    swapTo5d(result)
    act(() => requests.get(LP_5D_FILE)!.reject(new Error('404')))
    await flushPromises()
    expect(result.current.swappingLayers.size).toBe(0)
    expect(result.current.activeVariants.size).toBe(0)
    expect(imageryOf(LP)).toBeDefined()
  })

  it('is dropped when the entry is removed, even if it is added again', async () => {
    const result = setup()
    await open(result, LP)
    swapTo5d(result)
    act(() => result.current.removeLayer(LP))
    expect(result.current.swappingLayers.size).toBe(0)
    act(() => result.current.addLayer(LP))
    await finishLoads()
    expect(result.current.activeVariants.size).toBe(0)
    expect(imageryOfFile(LP_5D_FILE)).toBeUndefined()
    expect(imageryOf(LP)).toBeDefined()
  })

  it('does nothing for an unknown layer or variant, a layer that is not loaded, or one already changing', async () => {
    const result = setup()
    await act(() => result.current.swapLayerVariant('basalt', 0))
    await act(() => result.current.swapLayerVariant(LP, 99))
    await act(() => result.current.swapLayerVariant(LP, LP_5D))
    expect(requests.size).toBe(0)
    await open(result, LP)
    swapTo5d(result)
    const first = requests.get(LP_5D_FILE)
    swapTo5d(result)
    expect(requests.get(LP_5D_FILE)).toBe(first)
  })
})

describe('isInspectorLayer', () => {
  async function inspectorLayer() {
    const result = setup()
    await open(result, LP, undefined, { colormap: 'viridis', fromInspector: true })
    expect(result.current.isInspectorLayer(LP)).toBe(true)
    expect(result.current.getLayerStyle(LP)?.colormap).toBe('viridis')
    return result
  }

  it('is off for an entry from the menus, even after the Inspector shows one of its maps', async () => {
    const result = setup()
    await open(result, LP)
    act(() => result.current.addLayer(KAGUYA, undefined, { fromInspector: true }))
    expect(result.current.isInspectorLayer(KAGUYA)).toBe(false)
  })

  it.each<[string, (context: Context['current']) => unknown]>([
    ['color', context => context.updateColormap(LP, 'magma')],
    ['range', context => context.updateRampValues(LP, 1, 2)],
    ['full range', context => { context.updateRampValues(LP, 1, 2); context.resetRampValues(LP) }],
    ['lock', context => context.updateLayerGradientLock(LP, true)],
    ['filter', context => context.updateLayerRangeFilter(LP, true)],
    ['opacity', context => context.updateLayerOpacity(LP, 0.5)],
    ['tick', context => context.setLayerTicked(KAGUYA, true)],
    ['variant', context => { void context.swapLayerVariant(LP, LP_5D) }],
  ])('a %s change clears it', async (_name, change) => {
    const result = await inspectorLayer()
    const before = result.current
    act(() => { change(result.current) })
    await finishLoads()
    expect(result.current.isInspectorLayer(LP)).toBe(false)
    expect(result.current).not.toBe(before)
  })

  it('stays when the entry is hidden, and goes with the entry', async () => {
    const result = await inspectorLayer()
    act(() => result.current.toggleEntryVisibility(THORIUM))
    expect(result.current.isInspectorLayer(LP)).toBe(true)
    act(() => result.current.removeLayer(LP))
    expect(result.current.isInspectorLayer(LP)).toBe(false)
  })
})

describe('useLayerContext', () => {
  it('needs the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderHook(() => useLayerContext())).toThrow('useLayerContext must be used within a LayerProvider')
  })
})
