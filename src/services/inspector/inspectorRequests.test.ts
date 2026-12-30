import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as Cesium from 'cesium'

const terrain = vi.hoisted(() => ({
  provider: null as unknown,
  sampleTerrainHeights: vi.fn(),
}))

vi.mock('services/TerrainService', () => ({
  TerrainService: {
    getTerrainProvider: () => terrain.provider,
    sampleTerrainHeights: terrain.sampleTerrainHeights,
  },
}))

const stac = vi.hoisted(() => ({ fetchStacItem: vi.fn() }))
vi.mock('services/StacService', () => ({ stacService: stac }))

// The real functions, with their calls counted
vi.mock('./featureGeometry', { spy: true })

import {
  fetchClippedRange,
  fetchFilePixelKm,
  fetchPicture,
  fetchPointValues,
  fetchResolutionKm,
  fetchShapeStatistics,
  resetInspectorRequestCaches,
  sampleElevation,
  PointRequestError,
  type Schedule,
  type ScheduleOptions,
} from './inspectorRequests'
import { MOON_GEOGRAPHIC_CRS } from 'geoConfigExporter'
import { circleRing, localShape, shapeStrips, type FileGrid, type LonLat } from './featureGeometry'
import { CanceledError, RequestQueue } from './RequestQueue'
import { localCrs } from './pictureGeometry'

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, statusText: String(status), json: async () => body }) as Response

const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>()

beforeEach(() => {
  resetInspectorRequestCaches()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchFilePixelKm', () => {
  const KM_PER_DEGREE = (Math.PI * 1737400) / 180 / 1000

  it('converts degrees on a geographic file, once per file', async () => {
    fetchMock.mockResolvedValue(json({ bounds: [-180, -65, 180, 65], width: 184320, crs: 'GEOGCS["Moon"]' }))
    await expect(fetchFilePixelKm('a.tif')).resolves.toBeCloseTo((360 / 184320) * KM_PER_DEGREE, 8)
    await fetchFilePixelKm('a.tif')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('converts meters on a projected file', async () => {
    fetchMock.mockResolvedValue(json({ bounds: [-1267472, -1267472, 1267472, 1267472], width: 2529, crs: 'PROJCS["Moon"]' }))
    await expect(fetchFilePixelKm('polar.tif')).resolves.toBeCloseTo(1.0024, 3)
  })

  it('asks again after a failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockResolvedValueOnce(json({}, 500))
    await expect(fetchFilePixelKm('a.tif')).rejects.toThrow()
    fetchMock.mockResolvedValueOnce(json({ bounds: [0, 0, 1, 1], width: 1, crs: 'GEOGCS["Moon"]' }))
    await expect(fetchFilePixelKm('a.tif')).resolves.toBeCloseTo(KM_PER_DEGREE, 6)
  })
})

describe('fetchPicture', () => {
  const part = (x0: number, x1: number, width: number) => ({ x0, y0: -10, x1, y1: 10, width, height: 300 })
  const center = { lon: 50.27, lat: -64.25 }
  const whole = { center, x0: -20, y0: -10, x1: 20, y1: 10, parts: [part(-20, 20, 422)] }
  const split = {
    center: { lon: 180, lat: 2 },
    x0: -100, y0: -10, x1: 100, y1: 10,
    parts: [part(-100, -5, 200), part(5, 100, 222)],
  }

  // Each decoded image is filled with its width as gray, and half its width as alpha
  beforeEach(() => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close: vi.fn() })))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      const { width, height } = this
      return {
        drawImage: vi.fn(),
        getImageData: () => {
          const data = new Uint8ClampedArray(width * height * 4)
          for (let i = 0; i < width * height; i++) {
            data[i * 4] = width % 256
            data[i * 4 + 3] = (width / 2) % 256
          }
          return { data }
        },
      } as unknown as CanvasRenderingContext2D
    } as unknown as typeof HTMLCanvasElement.prototype.getContext)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const png = () => ({ ok: true, status: 200, blob: async () => new Blob() }) as Response

  it('asks for the box in a local projection, with the rescale', async () => {
    fetchMock.mockResolvedValue(png())
    await fetchPicture('compounds/feo.tif', whole, [0, 24])

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const url = fetchMock.mock.calls[0][0]
    expect(url).toContain('/cog/bbox/-20,-10,20,10/422x300.png?')
    const params = new URL(url, 'http://x').searchParams
    expect(params.get('url')).toBe('/data/compounds/feo.tif')
    expect(params.get('bidx')).toBe('1')
    expect(params.get('rescale')).toBe('0,24')
    expect(params.get('coord_crs')).toBe(localCrs(center))
    expect(params.get('dst_crs')).toBe(localCrs(center))
    // The + of the projection text reaches the tiler as a plus, not as a space
    expect(url).toContain('coord_crs=%2Bproj%3Dlaea')
  })

  it('decodes with no color conversion and no premultiplied alpha', async () => {
    fetchMock.mockResolvedValue(png())
    await fetchPicture('a.tif', whole, [0, 24])
    expect(createImageBitmap).toHaveBeenCalledWith(expect.any(Blob), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  })

  it('sends no rescale without a range', async () => {
    fetchMock.mockResolvedValue(png())
    await fetchPicture('a.tif', whole, null)
    expect(fetchMock.mock.calls[0][0]).not.toContain('rescale')
  })

  it('gives one part as 422 × 300 gray and alpha', async () => {
    fetchMock.mockResolvedValue(png())
    const { gray, alpha } = await fetchPicture('a.tif', whole, [0, 24])
    expect(gray).toHaveLength(422 * 300)
    expect(gray.every(value => value === 422 % 256)).toBe(true)
    expect(alpha.every(value => value === 211)).toBe(true)
  })

  it('composes two parts side by side, with their own widths', async () => {
    fetchMock.mockResolvedValue(png())
    const { gray, alpha } = await fetchPicture('a.tif', split, [0, 24])

    expect(fetchMock.mock.calls.map(call => call[0].split('?')[0])).toEqual([
      '/cog/bbox/-100,-10,-5,10/200x300.png',
      '/cog/bbox/5,-10,100,10/222x300.png',
    ])
    for (const row of [0, 150, 299]) {
      expect(gray[row * 422]).toBe(200)
      expect(gray[row * 422 + 199]).toBe(200)
      expect(gray[row * 422 + 200]).toBe(222)
      expect(gray[row * 422 + 421]).toBe(222)
      expect(alpha[row * 422 + 199]).toBe(100)
      expect(alpha[row * 422 + 200]).toBe(111)
    }
  })

  it('retries a failed request once', async () => {
    fetchMock.mockResolvedValueOnce(json({}, 500)).mockResolvedValueOnce(png())
    await fetchPicture('a.tif', whole, [0, 24])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('fails after its retry', async () => {
    fetchMock.mockResolvedValue(json({}, 500))
    await expect(fetchPicture('a.tif', whole, [0, 24])).rejects.toThrow('HTTP 500')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry once aborted', async () => {
    const controller = new AbortController()
    fetchMock.mockImplementation(async () => {
      controller.abort()
      throw new Error('aborted')
    })
    await expect(fetchPicture('a.tif', whole, [0, 24], controller.signal)).rejects.toThrow('aborted')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('fetchPointValues', () => {
  it('reads every file in one request and maps values back by asset', async () => {
    fetchMock.mockImplementation(async url => {
      if (url.includes('assets.json')) return json({ assets: ['iron5d', 'feo_clementine'] })
      return json({ band_descriptions: ['iron5d', 'feo_clementine'], values: [6.2, null] })
    })

    const values = await fetchPointValues(['a/iron5d_COG.tif', 'b/feo_clementine_COG.tif', 'a/iron5d_COG.tif'], { lon: 3, lat: 26 })

    expect(values).toEqual(new Map([['a/iron5d_COG.tif', 6.2], ['b/feo_clementine_COG.tif', null]]))
    const pointCall = fetchMock.mock.calls.find(([url]) => url.includes('/stac/point/'))![0]
    expect(pointCall).toContain('/stac/point/3,26')
    expect(pointCall).toContain('assets=iron5d&assets=feo_clementine')
    expect(new URL(pointCall, 'http://host').searchParams.get('coord_crs')).toBe(MOON_GEOGRAPHIC_CRS)
  })

  it('sends no request for no files', async () => {
    expect(await fetchPointValues([], { lon: 0, lat: 0 })).toEqual(new Map())
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails every file when the asset list names no assets', async () => {
    fetchMock.mockResolvedValue(json({}))
    await expect(fetchPointValues(['a/iron5d_COG.tif'], { lon: 0, lat: 0 })).rejects.toThrow('does not hold a/iron5d_COG.tif')
  })

  it('fails on a file the index does not hold', async () => {
    fetchMock.mockResolvedValue(json({ assets: ['iron5d'] }))
    await expect(fetchPointValues(['x/other.tif'], { lon: 0, lat: 0 })).rejects.toBeInstanceOf(PointRequestError)
  })

  it('retries a failed request once', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let pointCalls = 0
    fetchMock.mockImplementation(async url => {
      if (url.includes('assets.json')) return json({}, 500)
      return ++pointCalls === 1 ? json({}, 502) : json({ band_names: ['iron5d'], values: [1] })
    })
    expect(await fetchPointValues(['iron5d.tif'], { lon: 0, lat: 0 })).toEqual(new Map([['iron5d.tif', 1]]))
    expect(pointCalls).toBe(2)
  })

  it('fails after the retry fails too', async () => {
    fetchMock.mockImplementation(async url => (url.includes('assets.json') ? json({ assets: ['iron5d'] }) : json({}, 502)))
    await expect(fetchPointValues(['iron5d.tif'], { lon: 0, lat: 0 })).rejects.toThrow('HTTP 502')
  })

  it('reads no data for every file when the response names no bands', async () => {
    fetchMock.mockImplementation(async url => (url.includes('assets.json') ? json({ assets: ['iron5d', 'feo'] }) : json({})))
    expect(await fetchPointValues(['iron5d.tif', 'feo.tif'], { lon: 0, lat: 0 }))
      .toEqual(new Map([['iron5d.tif', null], ['feo.tif', null]]))
  })
})

describe('fetchShapeStatistics', () => {
  const ring = [{ lon: 10, lat: 10 }, { lon: 11, lat: 10 }, { lon: 11, lat: 11 }, { lon: 10, lat: 11 }]
  const COARSE = { bounds: [-180, -90, 180, 90], width: 1000, height: 2000, crs: 'GEOGCS["Moon"]' }
  const WIDE = { bounds: [-180, -65, 180, 65], width: 184320, height: 66560, crs: 'GEOGCS["Moon"]' }
  const POLAR = { bounds: [-1267472, -1267472, 1267472, 1267472], width: 25290, height: 25290, crs: 'PROJCS["Moon"]' }
  const GRID: FileGrid = { west: -180, north: 65, pixelWidth: 1 / 512, pixelHeight: 1 / 512, width: 184320, height: 66560 }
  const NO_DATA = { mean: null as number | null, count: 0, valid_percent: 0 }
  const b1 = (mean: number, over: Record<string, unknown> = {}) => ({
    mean, median: mean, std: 1, min: 2, max: 8, count: 100, valid_percent: 100, percentile_15: 2, percentile_85: 8,
    histogram: [[1, 1], [2, 5, 8]], ...over,
  })
  const feature = (stats: unknown) => ({ properties: { statistics: { b1: stats } } })

  type Body = { type: string; features: unknown[] }
  /** The file info, then every statistics request answered by `answer`, with its body and parameters. */
  const tiler = (info: unknown, answer: (body: Body, params: URLSearchParams) => Promise<Response> | Response) =>
    fetchMock.mockImplementation(async (url, init) => (url.includes('/cog/info')
      ? json(info)
      : answer(JSON.parse(init?.body as string), new URL(url, 'http://host').searchParams)))
  const statisticsCalls = () => fetchMock.mock.calls.filter(([url]) => url.includes('/cog/statistics'))
  const search = (call: number) => new URL(statisticsCalls()[call][0], 'http://host').searchParams
  const body = (call: number) => JSON.parse(statisticsCalls()[call][1]?.body as string)
  /** Every strip answered with the same statistics. */
  const everyStrip = (stats: unknown) => (sent: Body) => json({ type: 'FeatureCollection', features: sent.features.map(() => feature(stats)) })
  const box = (west: number, south: number, east: number, north: number): LonLat[] =>
    [[west, south], [east, south], [east, north], [west, north]].map(([lon, lat]) => ({ lon, lat }))

  describe('in a local projection', () => {
    it('posts the shape in its local projection, with the read cap and two percentiles', async () => {
      tiler(COARSE, () => json(feature({
        mean: 4.75, median: 4.8, std: 0.44, min: 3.6, max: 7.2, count: 576,
        valid_percent: 100, percentile_15: 4.4, percentile_85: 5,
        histogram: [[400, 176], [3.6, 5.4, 7.2]],
      })))

      const stats = await fetchShapeStatistics('chemical_elements/th.tif', ring)

      expect(stats).toEqual({
        mean: 4.75, median: 4.8, std: 0.44, min: 3.6, max: 7.2, p15: 4.4, p85: 5, count: 576, coverage: 100,
        histogram: { counts: [400, 176], edges: [3.6, 5.4, 7.2] },
      })
      const [url, init] = statisticsCalls()[0]
      expect(init?.method).toBe('POST')
      const { crs, geojson } = localShape(ring)
      expect(JSON.parse(init?.body as string)).toEqual(geojson)
      const params = new URL(url, 'http://host').searchParams
      expect(params.get('coord_crs')).toBe(crs)
      expect(params.get('dst_crs')).toBe(crs)
      expect(params.get('max_size')).toBe('1024')
      expect(params.getAll('p')).toEqual(['15', '85'])
      expect(params.get('histogram_bins')).toBe('12')
      expect(params.has('cover_scale')).toBe(false)
      expect(params.get('url')).toMatch(/chemical_elements\/th\.tif$/)
    })

    it('drops a histogram that is not counts and one more edge', async () => {
      for (const histogram of [[[1, 2], [3, 7]], [[1, 'x'], [3, 5, 7]], [[], [3]], 'none', [[1, 2]]]) {
        tiler(COARSE, () => json(feature(b1(5, { histogram }))))
        expect(await fetchShapeStatistics('f.tif', ring)).not.toHaveProperty('histogram')
      }
    })

    it('returns null for a shape holding no data', async () => {
      tiler(COARSE, () => json(feature(NO_DATA)))
      expect(await fetchShapeStatistics('f.tif', ring)).toBeNull()
    })

    it('retries a failed request once', async () => {
      let calls = 0
      tiler(COARSE, () => (++calls === 1 ? json({}, 502) : json(feature(b1(5)))))
      expect(await fetchShapeStatistics('f.tif', ring)).toMatchObject({ mean: 5, coverage: 100 })
      expect(statisticsCalls()).toHaveLength(2)
    })

    it('fails after the retry fails too', async () => {
      tiler(COARSE, () => json({}, 502))
      await expect(fetchShapeStatistics('f.tif', ring)).rejects.toThrow('HTTP 502')
      expect(statisticsCalls()).toHaveLength(2)
    })

    it('marks the file information request and leaves the read undeferred', async () => {
      tiler(COARSE, () => json(feature(b1(5))))
      const options: (ScheduleOptions | undefined)[] = []
      const schedule: Schedule = (task, taskOptions) => {
        options.push(taskOptions)
        return task(new AbortController().signal)
      }
      await fetchShapeStatistics('f.tif', ring, schedule)
      expect(options).toEqual([{ fileInfo: true }, undefined])
    })

    it('does not retry an aborted request', async () => {
      const controller = new AbortController()
      const schedule: Schedule = task => task(controller.signal)
      tiler(COARSE, async () => {
        controller.abort()
        throw new DOMException('aborted', 'AbortError')
      })
      await expect(fetchShapeStatistics('f.tif', ring, schedule)).rejects.toThrow('aborted')
      expect(statisticsCalls()).toHaveLength(1)
    })

    it('reads a projected file this way', async () => {
      tiler(POLAR, () => json(feature(b1(4))))
      expect(await fetchShapeStatistics('polar.tif', ring)).toMatchObject({ mean: 4 })
      expect(search(0).get('dst_crs')).toBe(localShape(ring).crs)
    })

    it('reads a shape holding a pole this way without asking for the file', async () => {
      const aroundPole = circleRing({ lon: 0, lat: -89 }, 300_000)
      tiler(WIDE, () => json(feature(b1(4))))
      expect(await fetchShapeStatistics('wide-pole.tif', aroundPole)).toMatchObject({ mean: 4 })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(search(0).get('dst_crs')).toBe(localShape(aroundPole).crs)
    })

    it('reads a shape crossing itself this way on a wide file, as strips cannot weigh its lobes', async () => {
      const bowTie = [{ lon: 10, lat: 10 }, { lon: 11, lat: 11 }, { lon: 11, lat: 10 }, { lon: 10, lat: 11 }]
      tiler(WIDE, () => json(feature(b1(4))))
      expect(await fetchShapeStatistics('wide-bow.tif', bowTie)).toMatchObject({ mean: 4 })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(search(0).get('dst_crs')).toBe(localShape(bowTie).crs)
    })

    it('reads this way when the file information fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      fetchMock.mockImplementation(async url => (url.includes('/cog/info') ? json({}, 502) : json(feature(b1(4)))))
      expect(await fetchShapeStatistics('no-info.tif', ring)).toMatchObject({ mean: 4 })
      expect(search(0).get('dst_crs')).toBe(localShape(ring).crs)
    })

    it('stops when the file information is canceled', async () => {
      const schedule: Schedule = () => Promise.reject(new CanceledError())
      await expect(fetchShapeStatistics('canceled.tif', ring, schedule)).rejects.toBeInstanceOf(CanceledError)
      expect(statisticsCalls()).toHaveLength(0)
    })

    it('reads a file once for all shapes', async () => {
      tiler(COARSE, () => json(feature(b1(4))))
      await fetchShapeStatistics('once.tif', ring)
      await fetchShapeStatistics('once.tif', ring)
      expect(fetchMock.mock.calls.filter(([url]) => url.includes('/cog/info'))).toHaveLength(1)
    })
  })

  describe('in strips on a wide file', () => {
    const small = box(10.01, 10.01, 10.2, 10.3)

    it('cuts a shape once for all files on one grid', async () => {
      const LOWER = { ...WIDE, bounds: [-180, -50, 180, 50], height: 51200 }
      fetchMock.mockImplementation(async (url, init) => (url.includes('/cog/info')
        ? json(url.includes('lower') ? LOWER : WIDE)
        : everyStrip(b1(5))(JSON.parse(init?.body as string))))
      vi.mocked(shapeStrips).mockClear()

      const ring = box(10.01, 10.01, 10.2, 10.3)
      const files = ['grid-a.tif', 'grid-b.tif', 'grid-lower-a.tif', 'grid-lower-b.tif']
      const stats = await Promise.all(files.map(file => fetchShapeStatistics(file, ring)))

      expect(stats.map(s => s!.mean)).toEqual([5, 5, 5, 5])
      expect(vi.mocked(shapeStrips).mock.calls.map(([, grid]) => grid.north)).toEqual([65, 50])

      await fetchShapeStatistics('grid-a.tif', box(20, 10, 20.2, 10.3))
      expect(shapeStrips).toHaveBeenCalledTimes(3)
    })

    it('posts the strips of the file grid in degrees with no warp, and merges them', async () => {
      tiler(WIDE, everyStrip(b1(5)))

      const stats = await fetchShapeStatistics('wide.tif', small)

      const shape = shapeStrips(small, GRID)
      expect(shape.strips).toHaveLength(3)
      expect(stats).toMatchObject({ mean: 5, min: 2, max: 8, count: 300, fullResolution: true })
      expect(stats!.coverage).toBeCloseTo(100, 9)
      expect(stats!.histogram!.counts).toHaveLength(12)
      expect(stats!.median).toBeCloseTo(5, 6)
      expect(statisticsCalls()).toHaveLength(3)
      expect(statisticsCalls().map((_, call) => body(call))).toEqual(shape.strips.map(strip => ({
        type: 'FeatureCollection', features: [strip.geojson],
      })))
      const params = search(0)
      expect(params.get('coord_crs')).toBe(MOON_GEOGRAPHIC_CRS)
      expect(params.has('dst_crs')).toBe(false)
      expect(params.get('max_size')).toBe('4098')
      expect(params.get('cover_scale')).toBe('10')
      expect(params.get('histogram_bins')).toBe('300')
      expect(params.has('histogram_range')).toBe(false)
      expect(params.getAll('p')).toEqual(['15', '85'])
    })

    it('sends up to 32 strips a request, spread over 4 requests when there are fewer, and counts whole touched pixels on a large shape', async () => {
      tiler(WIDE, everyStrip(b1(5)))
      const large = box(0, 10, 40, 15)
      await fetchShapeStatistics('wide-large.tif', large)
      const strips = shapeStrips(large, GRID).strips.length
      expect(strips).toBeGreaterThan(128)
      const sizes = statisticsCalls().map((_, call) => body(call).features.length)
      expect(sizes.reduce((a: number, b: number) => a + b, 0)).toBe(strips)
      expect(sizes.slice(0, -1).every((size: number) => size === 32)).toBe(true)
      expect(search(0).get('cover_scale')).toBe('1')

      fetchMock.mockClear()
      const medium = box(10, 10, 11, 11)
      await fetchShapeStatistics('wide-large.tif', medium)
      const count = shapeStrips(medium, GRID).strips.length
      expect(statisticsCalls().map((_, call) => body(call).features.length))
        .toEqual(Array.from({ length: 4 }, (_, i) => Math.min(Math.ceil(count / 4), count - i * Math.ceil(count / 4))).filter(n => n > 0))
    })

    it('tells the strips to read once they are queued, then the strips read as each request returns', async () => {
      tiler(WIDE, everyStrip(b1(5)))
      const progress: [number, number][] = []
      await fetchShapeStatistics('wide-progress.tif', small, undefined, (read, total) => progress.push([read, total]))
      expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]])
    })

    it('defers the strip requests and marks the file information request', async () => {
      tiler(WIDE, everyStrip(b1(5)))
      const options: (ScheduleOptions | undefined)[] = []
      const schedule: Schedule = (task, taskOptions) => {
        options.push(taskOptions)
        return task(new AbortController().signal)
      }
      await fetchShapeStatistics('wide-deferred.tif', small, schedule)
      expect(options).toEqual([{ fileInfo: true }, { deferred: true }, { deferred: true }, { deferred: true }])
    })

    it('splits a shape at 180° into strips on both sides', async () => {
      tiler(WIDE, everyStrip(b1(5)))
      await fetchShapeStatistics('wide-180.tif', box(179.9, 0.01, -179.9, 0.1))
      const lons = statisticsCalls().flatMap((_, call) =>
        body(call).features.flatMap((f: { geometry: { coordinates: number[][][] } }) => f.geometry.coordinates[0].map(p => p[0])))
      expect(Math.max(...lons)).toBeCloseTo(180, 4)
      expect(Math.min(...lons)).toBeCloseTo(-180, 4)
    })

    it('reads a shape too thin for strips across 180° from its widened strips, not in its local projection', async () => {
      // Its edges bow 3e-6° from 2°N; a local read there takes the file's whole width
      const flat = [{ lon: 179.9, lat: 2 }, { lon: -179.95, lat: 2 }, { lon: -179.9, lat: 2 }]
      tiler(WIDE, everyStrip(b1(4)))
      expect(await fetchShapeStatistics('wide-flat.tif', flat)).toMatchObject({ mean: 4, fullResolution: true })
      expect(statisticsCalls()).toHaveLength(2)
      statisticsCalls().forEach((_, call) => expect(search(call).has('dst_crs')).toBe(false))
    })

    it('weights strips by the ground holding data, and skips strips holding none', async () => {
      tiler(WIDE, sent => json({ type: 'FeatureCollection', features: sent.features.map(() => feature(NO_DATA)) }))
      expect(await fetchShapeStatistics('wide-empty.tif', small)).toBeNull()

      let call = 0
      tiler(WIDE, sent => json({
        type: 'FeatureCollection',
        features: sent.features.map(() => feature(call++ === 0 ? b1(4, { valid_percent: 50 }) : NO_DATA)),
      }))
      const stats = await fetchShapeStatistics('wide-one.tif', small)
      const shape = shapeStrips(small, GRID)
      expect(stats).toMatchObject({ mean: 4, count: 100 })
      expect(stats!.coverage).toBeCloseTo((50 * shape.strips[0].areaKm2) / shape.areaKm2, 9)
    })

    it('takes a strip answered without statistics as holding no data', async () => {
      let call = 0
      tiler(WIDE, sent => json({
        type: 'FeatureCollection',
        features: sent.features.map(() => (call++ === 0 ? feature(b1(4)) : {})),
      }))
      expect(await fetchShapeStatistics('wide-bare.tif', small)).toMatchObject({ mean: 4, count: 100 })
    })

    it('reads a shape wholly outside the file in its local projection, as it has no strip there', async () => {
      tiler(WIDE, () => json(feature(NO_DATA)))
      expect(await fetchShapeStatistics('wide-outside.tif', box(0, 70, 1, 71))).toBeNull()
      expect(search(0).get('max_size')).toBe('1024')
    })

    it('reads a shape reaching past the file in strips of the part inside', async () => {
      tiler(WIDE, everyStrip(b1(5)))
      const stats = await fetchShapeStatistics('wide-edge.tif', box(0, -64.95, 0.5, -65.05))
      expect(stats!.coverage).toBeCloseTo(50, 0)
    })

    it('fails when a strip has no histogram', async () => {
      tiler(WIDE, everyStrip(b1(5, { histogram: 'none' })))
      await expect(fetchShapeStatistics('wide-nohist.tif', small)).rejects.toThrow('No histogram')
    })

    it('fails when the tiler answers for fewer strips than sent', async () => {
      tiler(WIDE, () => json({ type: 'FeatureCollection', features: [] }))
      await expect(fetchShapeStatistics('wide-short.tif', small)).rejects.toThrow('Statistics for 0 of 1 strips')
      tiler(WIDE, () => json({}))
      await expect(fetchShapeStatistics('wide-none.tif', small)).rejects.toThrow('Statistics for 0 of 1 strips')
    })

    it('sends no further request of a line once one has failed', async () => {
      const queue = new RequestQueue(1)
      const schedule: Schedule = task => queue.run('line', task)
      tiler(WIDE, () => json({}, 502))
      await expect(fetchShapeStatistics('wide-fail.tif', small, schedule)).rejects.toThrow('HTTP 502')
      // The first request and its retry, then nothing
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(statisticsCalls()).toHaveLength(2)
    })

    it('tells no progress once a request has failed', async () => {
      let release: (response: Response) => void = () => {}
      let call = 0
      tiler(WIDE, sent => {
        call++
        if (call === 2) return new Promise<Response>(resolve => { release = resolve })
        return call === 1 || call === 4 ? json({}, 502) : everyStrip(b1(5))(sent)
      })
      const onProgress = vi.fn()
      await expect(fetchShapeStatistics('wide-late.tif', small, undefined, onProgress)).rejects.toThrow('HTTP 502')
      release(everyStrip(b1(5))({ type: 'FeatureCollection', features: [{}] }))
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(onProgress.mock.calls).toEqual([[0, 3], [1, 3]])
    })
  })
})

describe('fetchResolutionKm', () => {
  it('reads lri:resolution_km from the catalog item', async () => {
    stac.fetchStacItem.mockResolvedValueOnce({ properties: { 'lri:resolution_km': 45 } })
    expect(await fetchResolutionKm('item.json')).toBe(45)
    stac.fetchStacItem.mockResolvedValueOnce(null)
    expect(await fetchResolutionKm('missing.json')).toBeUndefined()
    expect(await fetchResolutionKm(undefined)).toBeUndefined()
  })
})

describe('fetchClippedRange', () => {
  it('reads the clipped range, longitudes and notes from the catalog item', async () => {
    stac.fetchStacItem.mockResolvedValueOnce({ properties: {
      'lri:clipped_range': [0, 24],
      'lri:clipped_longitudes': [-180, 60],
      'lri:clipped_notes': { high: 'Artifacts.' },
    } })
    expect(await fetchClippedRange('feo.json')).toEqual({ range: [0, 24], longitudes: [-180, 60], notes: { high: 'Artifacts.' } })
  })

  it('reads a range alone', async () => {
    stac.fetchStacItem.mockResolvedValueOnce({ properties: { 'lri:clipped_range': [5, 33] } })
    expect(await fetchClippedRange('al2o3.json')).toEqual({ range: [5, 33] })
  })

  it('drops malformed longitudes and notes but keeps the range', async () => {
    stac.fetchStacItem.mockResolvedValueOnce({ properties: {
      'lri:clipped_range': [0, 24],
      'lri:clipped_longitudes': [-180, '60'],
      'lri:clipped_notes': 'Artifacts.',
    } })
    expect(await fetchClippedRange('a.json')).toEqual({ range: [0, 24] })

    stac.fetchStacItem.mockResolvedValueOnce({ properties: {
      'lri:clipped_range': [0, 24],
      'lri:clipped_longitudes': [-180, 0, 60],
      'lri:clipped_notes': { low: 3, high: 'Artifacts.' },
    } })
    expect(await fetchClippedRange('b.json')).toEqual({ range: [0, 24], notes: { low: undefined, high: 'Artifacts.' } })

    stac.fetchStacItem.mockResolvedValueOnce({ properties: { 'lri:clipped_range': [0, 24], 'lri:clipped_notes': null } })
    expect(await fetchClippedRange('c.json')).toEqual({ range: [0, 24] })
  })

  it('has no clipping without a valid range', async () => {
    stac.fetchStacItem.mockResolvedValueOnce({ properties: { 'lri:clipped_range': [0] } })
    expect(await fetchClippedRange('bad.json')).toBeUndefined()
    stac.fetchStacItem.mockResolvedValueOnce({ properties: {} })
    expect(await fetchClippedRange('plain.json')).toBeUndefined()
    stac.fetchStacItem.mockResolvedValueOnce(null)
    expect(await fetchClippedRange('missing.json')).toBeUndefined()
    expect(await fetchClippedRange(undefined)).toBeUndefined()
  })
})

describe('sampleElevation', () => {
  it('has no elevation without terrain tiles', async () => {
    terrain.provider = null
    expect(await sampleElevation([{ lon: 0, lat: 0 }])).toBeNull()
  })

  it('averages sampled heights', async () => {
    terrain.provider = Object.create(Cesium.CesiumTerrainProvider.prototype)
    terrain.sampleTerrainHeights.mockImplementation(async (positions: Cesium.Cartographic[]) =>
      positions.map((p, i) => {
        const sampled = new Cesium.Cartographic(p.longitude, p.latitude)
        sampled.height = [-300, 100, undefined as unknown as number][i]
        return sampled
      }))
    expect(await sampleElevation([{ lon: 0, lat: 0 }, { lon: 1, lat: 0 }, { lon: 2, lat: 0 }]))
      .toEqual({ value: -100, lowest: -300, highest: 100 })
    expect(await sampleElevation([])).toBeNull()
  })

  describe('with an outline', () => {
    const heightsInOrder = (heights: number[]) => {
      terrain.provider = Object.create(Cesium.CesiumTerrainProvider.prototype)
      terrain.sampleTerrainHeights.mockImplementation(async (positions: Cesium.Cartographic[]) =>
        positions.map((p, i) => {
          const sampled = new Cesium.Cartographic(p.longitude, p.latitude)
          sampled.height = heights[i]
          return sampled
        }))
    }
    const place = (lon: number) => ({ lon, lat: 0 })

    it('averages the points spread over the ground, with extremes from the outline too', async () => {
      heightsInOrder([10, 20, 900, -900])
      expect(await sampleElevation([place(0), place(1)], [place(2), place(3)]))
        .toEqual({ value: 15, lowest: -900, highest: 900 })
    })

    it('averages the outline when no point fell inside the shape', async () => {
      heightsInOrder([4, 8])
      expect(await sampleElevation([], [place(2), place(3)])).toEqual({ value: 6, lowest: 4, highest: 8 })
    })

    it('averages the outline when no point inside has a height', async () => {
      heightsInOrder([NaN, 4, 8])
      expect(await sampleElevation([place(0)], [place(2), place(3)])).toEqual({ value: 6, lowest: 4, highest: 8 })
    })
  })

  it('has no elevation when no height was sampled', async () => {
    terrain.provider = Object.create(Cesium.CesiumTerrainProvider.prototype)
    terrain.sampleTerrainHeights.mockImplementation(async (positions: Cesium.Cartographic[]) =>
      positions.map(p => new Cesium.Cartographic(p.longitude, p.latitude, NaN)))
    expect(await sampleElevation([{ lon: 0, lat: 0 }])).toBeNull()
  })
})
