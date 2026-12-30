import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as Cesium from 'cesium'
import { TerrainService } from './TerrainService'

const LEVEL = 11
const TILE_DEGREES = 180 / 2 ** LEVEL

const requestTileGeometry = vi.fn()

const provider = () => Object.assign(Object.create(Cesium.CesiumTerrainProvider.prototype), {
  _tilingScheme: new Cesium.GeographicTilingScheme({ ellipsoid: Cesium.Ellipsoid.MOON }),
  requestTileGeometry,
}) as Cesium.CesiumTerrainProvider

const useProvider = async (terrain: unknown) => {
  vi.spyOn(Cesium.CesiumTerrainProvider, 'fromUrl').mockResolvedValue(terrain as Cesium.CesiumTerrainProvider)
  return TerrainService.initializeLocalTerrain()
}

/** A position inside the tile `index` tiles east of the prime meridian, `share` of its width in. */
const onTile = (index: number, share = 0.5) => Cesium.Cartographic.fromDegrees((index + share) * TILE_DEGREES, TILE_DEGREES / 2)

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  requestTileGeometry.mockReset().mockImplementation(async (x: number) => ({ interpolateHeight: () => x }))
})

afterEach(() => {
  TerrainService.clearTerrainProvider()
  vi.restoreAllMocks()
})

describe('the terrain provider', () => {
  it('loads from a URL and is held until cleared', async () => {
    const terrain = provider()
    await expect(useProvider(terrain)).resolves.toBe(terrain)
    expect(Cesium.CesiumTerrainProvider.fromUrl).toHaveBeenCalledWith('/terrain', expect.anything())
    expect(TerrainService.getTerrainProvider()).toBe(terrain)
    TerrainService.clearTerrainProvider()
    expect(TerrainService.getTerrainProvider()).toBeNull()
  })

  it('refuses an empty URL', async () => {
    await expect(TerrainService.initializeLocalTerrain(' ')).rejects.toThrow('Invalid baseUrl')
  })

  it('passes on a failed load', async () => {
    vi.spyOn(Cesium.CesiumTerrainProvider, 'fromUrl').mockRejectedValue(new Error('no layer.json'))
    await expect(TerrainService.initializeLocalTerrain('/terrain')).rejects.toThrow('no layer.json')
  })

  it('has a flat fallback on the Moon', () => {
    expect(TerrainService.createEllipsoidTerrain().tilingScheme.ellipsoid).toBe(Cesium.Ellipsoid.MOON)
  })
})

describe('sampleTerrainHeight', () => {
  it('reads the height at a position', async () => {
    await useProvider(provider())
    await expect(TerrainService.sampleTerrainHeight(onTile(3))).resolves.toBe(2 ** LEVEL + 3)
  })

  it('has no height without terrain tiles or after an error', async () => {
    await expect(TerrainService.sampleTerrainHeight(onTile(0))).resolves.toBeUndefined()
    await useProvider(TerrainService.createEllipsoidTerrain())
    await expect(TerrainService.sampleTerrainHeight(onTile(0))).resolves.toBeUndefined()
    await useProvider(provider())
    requestTileGeometry.mockImplementation(() => { throw new Error('broken') })
    await expect(TerrainService.sampleTerrainHeight(onTile(0))).resolves.toBeUndefined()
  })
})

describe('sampleTerrainHeights', () => {
  it('requests the tiles of many positions over several tasks', async () => {
    await useProvider(provider())
    const positions = Array.from({ length: 20 }, (_, i) => onTile(i))

    const sampled = TerrainService.sampleTerrainHeights(positions)
    expect(requestTileGeometry).toHaveBeenCalledTimes(8)

    await expect(sampled).resolves.toBe(positions)
    expect(requestTileGeometry).toHaveBeenCalledTimes(20)
    expect(positions.map(p => p.height)).toEqual(positions.map((_, i) => 2 ** LEVEL + i))
  })

  it('requests a tile once for all positions on it, whatever their order', async () => {
    await useProvider(provider())
    const positions = [0.2, 0.4, 0.6].flatMap(share => Array.from({ length: 10 }, (_, i) => onTile(i, share)))

    await TerrainService.sampleTerrainHeights(positions)

    expect(requestTileGeometry).toHaveBeenCalledTimes(10)
    expect(positions.map(p => p.height)).toEqual(positions.map((_, i) => 2 ** LEVEL + (i % 10)))
  })

  it('returns the positions as given without terrain tiles or after an error', async () => {
    const positions = [onTile(0)]
    await expect(TerrainService.sampleTerrainHeights(positions)).resolves.toBe(positions)
    await useProvider(TerrainService.createEllipsoidTerrain())
    await expect(TerrainService.sampleTerrainHeights(positions)).resolves.toBe(positions)
    await useProvider(provider())
    requestTileGeometry.mockImplementation(() => { throw new Error('broken') })
    await expect(TerrainService.sampleTerrainHeights(positions)).resolves.toBe(positions)
    expect(positions[0].height).toBe(0)
  })
})
