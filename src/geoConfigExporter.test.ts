import { vi, describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'

const fetchStacItem = vi.fn()

vi.mock('./services/StacService', () => ({
  stacService: { fetchStacItem: (path: string) => fetchStacItem(path) },
}))

const GEOGRAPHIC_WKT = 'GEOGCS["Moon (2015) - Sphere / Ocentric",AUTHORITY["IAU","30100"]]'
// The tiler's form for a global raster whose CRS names are renamed.
const GEOGRAPHIC_URI = 'http://www.opengis.net/def/crs/IAU/2015/30100'
const POLAR_WKT = 'PROJCS["Moon (2015) - Sphere - Ocentric / North Polar",AUTHORITY["IAU","30130"]]'

const fetchMock = vi.fn()

const answer = (body: object) => ({ ok: true, json: async () => body })

function mockInfo(body: object) {
  fetchMock.mockResolvedValue(answer(body))
}

let fetchCogInfo: typeof import('./geoConfigExporter').fetchCogInfo
let fetchLayerBounds: typeof import('./geoConfigExporter').fetchLayerBounds
let resetCogInfoCache: typeof import('./geoConfigExporter').resetCogInfoCache

beforeAll(async () => {
  vi.stubEnv('VITE_SERVER_URL', '')
  vi.stubEnv('VITE_WORKSPACE_PATH', '/data')
  ;({ fetchCogInfo, fetchLayerBounds, resetCogInfoCache } = await import('./geoConfigExporter'))
})

beforeEach(() => {
  fetchStacItem.mockReset()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  resetCogInfoCache()
})

describe('terrainUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.stubEnv('VITE_SERVER_URL', '')
    vi.stubEnv('VITE_WORKSPACE_PATH', '/data')
  })

  it.each([
    ['the configured address', '/relief', '/relief'],
    ['the proxy route when none is configured', '', '/terrain'],
  ])('is %s', async (_, configured, expected) => {
    vi.stubEnv('VITE_TERRAIN_URL', configured)
    vi.resetModules()

    await expect(import('./geoConfigExporter')).resolves.toHaveProperty('terrainUrl', expected)
  })
})

describe('fetchCogInfo', () => {
  const INFO = { bounds: [-180, -50, 180, 50], crs: GEOGRAPHIC_URI, width: 3600, height: 1000 }

  it('returns the bounds, CRS and size the tiler reports', async () => {
    mockInfo({ ...INFO, dtype: 'float32' })

    await expect(fetchCogInfo('chemical_elements/a_COG.tif')).resolves.toEqual(INFO)
    expect(fetchMock).toHaveBeenCalledWith('/cog/info?url=%2Fdata%2Fchemical_elements%2Fa_COG.tif')
  })

  it('returns global bounds when the tiler reports none', async () => {
    mockInfo({ width: 10, height: 5 })

    await expect(fetchCogInfo('a_COG.tif')).resolves.toMatchObject({ bounds: [-180, -90, 180, 90], width: 10 })
  })

  it('sends one request for calls at the same time and for later ones', async () => {
    mockInfo(INFO)

    await Promise.all([fetchCogInfo('a_COG.tif'), fetchCogInfo('a_COG.tif')])
    await fetchCogInfo('a_COG.tif')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shares its request with fetchLayerBounds', async () => {
    mockInfo(INFO)

    await expect(fetchLayerBounds('a_COG.tif')).resolves.toEqual(INFO.bounds)
    await expect(fetchCogInfo('a_COG.tif')).resolves.toEqual(INFO)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps each file apart', async () => {
    fetchMock.mockResolvedValueOnce(answer(INFO)).mockResolvedValueOnce(answer({ ...INFO, width: 7200 }))

    await expect(fetchCogInfo('a_COG.tif')).resolves.toMatchObject({ width: 3600 })
    await expect(fetchCogInfo('b_COG.tif')).resolves.toMatchObject({ width: 7200 })
  })

  it('asks again after a failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockResolvedValueOnce({ ok: false, statusText: 'Bad Gateway' }).mockResolvedValueOnce(answer(INFO))

    await expect(fetchCogInfo('a_COG.tif')).rejects.toThrow('Bad Gateway')
    await expect(fetchCogInfo('a_COG.tif')).resolves.toEqual(INFO)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('fetchLayerBounds', () => {
  it.each([GEOGRAPHIC_WKT, GEOGRAPHIC_URI])('returns the tiler bounds of a geographic raster (%s)', async crs => {
    mockInfo({ bounds: [-180, -50, 180, 50], crs })

    await expect(fetchLayerBounds('a_COG.tif', 'a.json')).resolves.toEqual([-180, -50, 180, 50])
    expect(fetchStacItem).not.toHaveBeenCalled()
  })

  it('returns the catalog bbox of a projected raster', async () => {
    mockInfo({ bounds: [-1267472, -1267472, 1267472, 1267472], crs: POLAR_WKT })
    fetchStacItem.mockResolvedValue({ bbox: [-180, 49.8, 180, 90], properties: {} })

    await expect(fetchLayerBounds('north_COG.tif', 'north.json')).resolves.toEqual([-180, 49.8, 180, 90])
    expect(fetchStacItem).toHaveBeenCalledWith('north.json')
  })

  it('returns global bounds for a projected raster with no catalog bbox', async () => {
    mockInfo({ bounds: [-1267472, -1267472, 1267472, 1267472], crs: POLAR_WKT })
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(fetchLayerBounds('north_COG.tif')).resolves.toEqual([-180, -90, 180, 90])
  })
})

describe('pointIndexValuesUrl', () => {
  it('names the value file of an asset under the point index', async () => {
    const { pointIndexValuesUrl } = await import('./geoConfigExporter')
    expect(pointIndexValuesUrl('iron5d')).toBe('/point-index/values/iron5d.f32.gz')
    expect(pointIndexValuesUrl('a b#1')).toBe('/point-index/values/a%20b%231.f32.gz')
  })
})

describe('getPointServiceUrl', () => {
  it('names the position and every asset', async () => {
    const { getPointServiceUrl } = await import('./geoConfigExporter')

    expect(getPointServiceUrl(['tio2_kaguya', 'a b'], -12.5, 1e-7)).toBe('/points/-12.5,1e-7?assets=tio2_kaguya&assets=a%20b')
  })
})

describe('fetchStoredStatistics', () => {
  it('returns the statistics by filename, with a time limit on the request', async () => {
    const { fetchStoredStatistics } = await import('./geoConfigExporter')
    const files = { 'a_COG.tif': { b1: { min: 0 } } }
    fetchMock.mockResolvedValue(answer({ files }))

    await expect(fetchStoredStatistics()).resolves.toEqual(files)
    expect(fetchMock).toHaveBeenCalledWith('/point-index/statistics.json', { signal: expect.any(AbortSignal) })
  })

  it('rejects when the file is missing or holds no statistics', async () => {
    const { fetchStoredStatistics } = await import('./geoConfigExporter')
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404, statusText: 'Not Found' }).mockResolvedValueOnce(answer({}))

    await expect(fetchStoredStatistics()).rejects.toThrow('HTTP 404: Not Found')
    await expect(fetchStoredStatistics()).rejects.toThrow('No files in /point-index/statistics.json')
  })
})

describe('fetchCogStatistics', () => {
  it('asks the tiler for the first band and the percentiles of the classes', async () => {
    const { fetchCogStatistics } = await import('./geoConfigExporter')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    fetchMock.mockResolvedValue(answer({ b1: { min: 0 } }))

    await expect(fetchCogStatistics('iron/a_COG.tif')).resolves.toEqual({ b1: { min: 0 } })
    expect(fetchMock).toHaveBeenCalledWith(
      '/cog/statistics?url=%2Fdata%2Firon%2Fa_COG.tif&bidx=1&p=2&p=15&p=85&p=95&p=98',
    )
  })
})
