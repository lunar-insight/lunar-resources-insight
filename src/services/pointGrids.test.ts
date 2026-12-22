vi.mock('../geoConfigExporter', () => ({
  pointIndexValuesUrl: (assetKey: string) => `http://example.test/values/${assetKey}`,
}))

import { PointGrids, type PointGrid } from './pointGrids'

// 3 x 2 cells of 10 x 5 degrees, from 20 W, 30 N to 10 E, 20 N.
const GRID: PointGrid = { width: 3, height: 2, west: -20, north: 30, cellWidth: 10, cellHeight: 5, nodata: -9999 }
const CELLS = [1, -9999, 3, 4, NaN, 6]

const answer = (cells: number[]) =>
  Promise.resolve({ ok: true, status: 200, arrayBuffer: async () => new Float32Array(cells).buffer })

async function loadedGrids(grid: Partial<PointGrid> = {}, cells = CELLS) {
  vi.stubGlobal('fetch', vi.fn(() => answer(cells)))
  const grids = new PointGrids()
  grids.setGrids({ iron: { ...GRID, ...grid } })
  await grids.load('iron')
  return grids
}

afterEach(() => { vi.restoreAllMocks() })

describe('PointGrids: values', () => {
  it.each([
    ['the first cell', -15, 28, 1],
    ['the last cell of the first row', 5, 28, 3],
    ['the first cell of the second row', -15, 22, 4],
    ['the last cell', 9.99, 20.01, 6],
    ['the east and south cells on an edge between cells', 0, 25, 6],
    ['no value on nodata', -5, 28, null],
    ['no value on NaN', -5, 22, null],
    ['no value west of the grid', -20.1, 28, null],
    ['no value on the west edge', -20, 28, null],
    ['no value on the east edge', 10, 28, null],
    ['no value on the north edge', -15, 30, null],
    ['no value on the south edge', -15, 20, null],
  ])('reads %s', async (_label, lon, lat, expected) => {
    expect((await loadedGrids()).valueAt('iron', lon, lat)).toBe(expected)
  })

  it('reads every number where the raster has no nodata value', async () => {
    expect((await loadedGrids({ nodata: null })).valueAt('iron', -5, 28)).toBe(-9999)
  })
})

describe('PointGrids: loading', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })

  it('has no value before the file is loaded', () => {
    const grids = new PointGrids()
    grids.setGrids({ iron: GRID })
    expect(grids.valueAt('iron', -15, 28)).toBeUndefined()
  })

  it('requests nothing for a raster without a value file', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const grids = new PointGrids()

    await grids.load('north_pole')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(grids.valueAt('north_pole', -15, 28)).toBeUndefined()
  })

  it('loads a file once', async () => {
    const grids = await loadedGrids()
    await Promise.all([grids.load('iron'), grids.load('iron')])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith('http://example.test/values/iron')
  })

  it.each([
    ['the server refuses it', () => Promise.resolve({ ok: false, status: 404, statusText: 'Not Found' }), 'HTTP 404: Not Found'],
    ['it does not fill the grid', () => answer([1, 2]), '8 bytes, 24 expected'],
  ])('forgets a load when %s, and tries again', async (_label, response, message) => {
    vi.stubGlobal('fetch', vi.fn().mockImplementationOnce(response).mockImplementation(() => answer(CELLS)))
    const grids = new PointGrids()
    grids.setGrids({ iron: GRID })

    await grids.load('iron')
    expect(grids.valueAt('iron', -15, 28)).toBeUndefined()
    expect(console.warn).toHaveBeenCalledWith('Failed to load the values of iron:', new Error(message))

    await grids.load('iron')
    expect(grids.valueAt('iron', -15, 28)).toBe(1)
  })
})
