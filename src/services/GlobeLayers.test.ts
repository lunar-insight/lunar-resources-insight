import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { imageryLayers, requests } from './globeLayersTestUtils'

vi.mock('cesium', async () => (await import('./globeLayersTestUtils')).cesiumMock)
vi.mock('geoConfigExporter', async importOriginal => ({
  ...await importOriginal<object>(),
  ...(await import('./globeLayersTestUtils')).tilerMock,
}))
vi.mock('services/ColormapService', () => ({
  colormapService: { getColormapFirstColor: (name: string) => `first of ${name}` },
}))
vi.mock('services/LayerStatsService', () => ({
  layerStatsService: { setActiveFile: vi.fn().mockResolvedValue(undefined) },
}))
vi.mock('services/PointValueService', () => ({
  pointValueService: {
    setLayerBounds: vi.fn().mockResolvedValue(undefined),
    updateActiveFilename: vi.fn(),
    enableMouseTracking: vi.fn(),
  },
}))

import { GlobeLayers, type LayerDrawing } from './GlobeLayers'
import { layersConfig } from 'geoConfigExporter'
import { layerStatsService } from 'services/LayerStatsService'
import { pointValueService } from 'services/PointValueService'

const TOP = 'thorium_kaguya_grs'
const MIDDLE = 'iron_lp_grs'
const BOTTOM = 'thorium_grs'
const fileOf = (id: string) => layersConfig.layers[id].filename

let order: string[]
let drawings: Map<string, Partial<LayerDrawing>>
let trackingDisabled: boolean
const onNewTiles = vi.fn()
const scene = { requestRender: vi.fn() }

function make() {
  return new GlobeLayers({
    viewer: { imageryLayers, scene } as any,
    drawingOf: id => ({ colormap: 'gray', rescale: [0, 10], filter: null, show: true, opacity: 1, ...drawings.get(id) }),
    order: () => order,
    onNewTiles,
    isTrackingDisabled: () => trackingDisabled,
  })
}

const flushPromises = () => vi.advanceTimersByTimeAsync(0)

const files = () => imageryLayers.order.map(layer => layer.imageryProvider?.url.split('?')[0] ?? 'basemap')

async function addAll(globe: GlobeLayers, ids: string[]) {
  ids.forEach(id => globe.add(id))
  ids.forEach(id => requests.get(fileOf(id))!.resolve([-180, -90, 180, 90]))
  await flushPromises()
}

beforeEach(() => {
  // A new layer starts a timer, which would end in a later test.
  vi.useFakeTimers()
  vi.clearAllMocks()
  imageryLayers.reset()
  requests.clear()
  order = [TOP, MIDDLE, BOTTOM]
  drawings = new Map()
  trackingDisabled = false
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('add', () => {
  it('follows the order of the list, whatever loads first, over the basemap', async () => {
    const globe = make()
    imageryLayers.add({})
    ;[BOTTOM, MIDDLE, TOP].forEach(id => globe.add(id))
    for (const id of [TOP, BOTTOM, MIDDLE]) {
      requests.get(fileOf(id))!.resolve([-180, -90, 180, 90])
      await flushPromises()
    }
    expect(files()).toEqual(['basemap', fileOf(BOTTOM), fileOf(MIDDLE), fileOf(TOP)])
  })

  it('loads a layer once', async () => {
    const globe = make()
    globe.add(TOP)
    const first = requests.get(fileOf(TOP))
    globe.add(TOP)
    expect(requests.get(fileOf(TOP))).toBe(first)
    first!.resolve([0, 0, 1, 1])
    await flushPromises()
    requests.clear()
    globe.add(TOP)
    expect(requests.size).toBe(0)
    expect(imageryLayers.order).toHaveLength(1)
  })

  it('ignores an id without a layer', () => {
    make().add('basalt')
    expect(requests.size).toBe(0)
  })

  it('draws what the state says when the loading ends', async () => {
    const globe = make()
    globe.add(TOP)
    drawings.set(TOP, { show: false, opacity: 0.4, colormap: 'magma', rescale: [2, 5] })
    globe.update()
    requests.get(fileOf(TOP))!.resolve([0, 0, 1, 1])
    await flushPromises()
    expect(imageryLayers.order[0]).toMatchObject({ show: false, alpha: 0.4 })
    expect(imageryLayers.order[0].imageryProvider).toMatchObject({
      url: `${fileOf(TOP)}?{"colormap":"magma","rescale":[2,5]}`,
      rectangle: [0, 0, 1, 1],
    })
  })

  it('reads the file of the layer for the values at the cursor', async () => {
    await addAll(make(), [TOP])
    expect(pointValueService.setLayerBounds).toHaveBeenCalledWith(TOP, [-180, -90, 180, 90])
    expect(pointValueService.updateActiveFilename).toHaveBeenCalledWith(TOP, fileOf(TOP))
  })

  it('can be tried again after a failure', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const globe = make()
    globe.add(TOP)
    requests.get(fileOf(TOP))!.reject(new Error('down'))
    await flushPromises()
    expect(error).toHaveBeenCalledOnce()
    expect(globe.has(TOP)).toBe(false)
    await addAll(globe, [TOP])
    expect(globe.has(TOP)).toBe(true)
  })

  it('names the layer by its id in the credit without a display name', async () => {
    vi.spyOn(layersConfig.layers[TOP], 'displayName', 'get').mockReturnValue(undefined)
    await addAll(make(), [TOP])
    expect(imageryLayers.order[0].imageryProvider.credit).toBe(TOP)
  })
})

describe('remove', () => {
  it('takes the layer off and destroys it', async () => {
    const globe = make()
    await addAll(globe, [TOP])
    const [imagery] = imageryLayers.order
    globe.remove(TOP)
    expect(imageryLayers.order).toEqual([])
    expect(imagery.destroyed).toBe(true)
    expect(globe.has(TOP)).toBe(false)
  })

  it('stops a load, and not the one of a later add', async () => {
    const globe = make()
    globe.add(TOP)
    const first = requests.get(fileOf(TOP))!
    globe.remove(TOP)
    globe.add(TOP)
    first.resolve([0, 0, 1, 1])
    await flushPromises()
    expect(globe.has(TOP)).toBe(false)
    requests.get(fileOf(TOP))!.resolve([0, 0, 1, 1])
    await flushPromises()
    expect(imageryLayers.order).toHaveLength(1)
  })

  it('stops a load that is storing its bounds', async () => {
    const globe = make()
    vi.mocked(pointValueService.setLayerBounds).mockImplementationOnce(async () => globe.remove(TOP))
    await addAll(globe, [TOP])
    expect(imageryLayers.order).toEqual([])
  })

  it('keeps quiet about a stopped load that fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const globe = make()
    const result = globe.load(TOP, 'a.tif')
    globe.remove(TOP)
    requests.get('a.tif')!.reject(new Error('down'))
    expect(await result).toBe('stopped')
    expect(error).not.toHaveBeenCalled()
  })
})

describe('load of another file', () => {
  it('keeps the place, and the file shown before until the new one is ready', async () => {
    const globe = make()
    await addAll(globe, [TOP, MIDDLE, BOTTOM])
    const result = globe.load(MIDDLE, 'iron_5d.tif')
    expect(files()).toEqual([fileOf(BOTTOM), fileOf(MIDDLE), fileOf(TOP)])
    requests.get('iron_5d.tif')!.resolve([0, 0, 1, 1])
    expect(await result).toBe('loaded')
    expect(files()).toEqual([fileOf(BOTTOM), 'iron_5d.tif', fileOf(TOP)])
    expect(pointValueService.updateActiveFilename).toHaveBeenLastCalledWith(MIDDLE, 'iron_5d.tif')
  })

  it('draws the maps that share its range once its statistics are known', async () => {
    const globe = make()
    await addAll(globe, [TOP, BOTTOM])
    vi.mocked(layerStatsService.setActiveFile).mockImplementationOnce(async () => {
      [TOP, BOTTOM].forEach(id => drawings.set(id, { rescale: [0, 20] }))
      return undefined
    })
    const result = globe.load(BOTTOM, 'thorium_5d.tif')
    requests.get('thorium_5d.tif')!.resolve([0, 0, 1, 1])
    await result
    expect(imageryLayers.order.map(layer => layer.imageryProvider.url)).toEqual([
      'thorium_5d.tif?{"rescale":[0,20]}', `${fileOf(TOP)}?{"rescale":[0,20]}`,
    ])
  })

  it('keeps the file shown before when it fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const globe = make()
    await addAll(globe, [TOP])
    const result = globe.load(TOP, 'missing.tif')
    requests.get('missing.tif')!.reject(new Error('404'))
    expect(await result).toBe('failed')
    expect(files()).toEqual([fileOf(TOP)])
  })

  it('stops when the layer is removed while its statistics load', async () => {
    const globe = make()
    await addAll(globe, [TOP])
    vi.mocked(layerStatsService.setActiveFile).mockImplementationOnce(async () => {
      globe.remove(TOP)
      return undefined
    })
    const result = globe.load(TOP, 'other.tif')
    requests.get('other.tif')!.resolve([0, 0, 1, 1])
    expect(await result).toBe('stopped')
    expect(imageryLayers.order).toEqual([])
  })
})

describe('update', () => {
  it('changes the visibility and opacity without new tiles', async () => {
    const globe = make()
    await addAll(globe, [TOP])
    const [imagery] = imageryLayers.order
    onNewTiles.mockClear()
    scene.requestRender.mockClear()
    drawings.set(TOP, { show: false, opacity: 0.2 })
    globe.update()
    expect(imageryLayers.order).toEqual([imagery])
    expect(imagery).toMatchObject({ show: false, alpha: 0.2 })
    expect(scene.requestRender).toHaveBeenCalledTimes(1)
    expect(onNewTiles).not.toHaveBeenCalled()
  })

  it('gives new tiles, in the same place, to a layer whose colors changed', async () => {
    const globe = make()
    await addAll(globe, [TOP, BOTTOM])
    const [bottom, top] = imageryLayers.order
    onNewTiles.mockClear()
    drawings.set(BOTTOM, { colormap: 'magma' })
    globe.update()
    expect(files()).toEqual([fileOf(BOTTOM), fileOf(TOP)])
    expect(imageryLayers.order[1]).toBe(top)
    expect(bottom.destroyed).toBe(true)
    expect(onNewTiles).toHaveBeenCalledOnce()
  })

  it('makes the values outside a filter transparent', async () => {
    const globe = make()
    await addAll(globe, [TOP])
    drawings.set(TOP, { colormap: 'magma', filter: [2, 5] })
    globe.update()
    const [imagery] = imageryLayers.order
    expect(imagery.colorToAlpha).toBe('first of magma')
    expect(JSON.parse(imagery.imageryProvider.url.split('?')[1])).toEqual({
      colormap: 'magma',
      rescale: [0, 10],
      expression: 'where((b1 >= 2) & (b1 <= 5), b1, -9999)',
      nodata: -9999,
      return_mask: true,
      format: 'png',
    })
  })
})

describe('reorder', () => {
  it('follows the list and leaves the basemap under it', async () => {
    const globe = make()
    imageryLayers.add({})
    await addAll(globe, [TOP, BOTTOM])
    order = [BOTTOM, MIDDLE, TOP]
    globe.reorder()
    expect(files()).toEqual(['basemap', fileOf(TOP), fileOf(BOTTOM)])
  })
})

describe('values at the cursor', () => {
  it.each([[false, 1], [true, 0]])('with tracking disabled %s, resume %i times after new tiles', async (disabled, times) => {
    trackingDisabled = disabled
    const globe = make()
    globe.add(TOP)
    requests.get(fileOf(TOP))!.resolve([0, 0, 1, 1])
    await vi.runAllTimersAsync()
    expect(pointValueService.enableMouseTracking).toHaveBeenCalledTimes(times)
  })
})
