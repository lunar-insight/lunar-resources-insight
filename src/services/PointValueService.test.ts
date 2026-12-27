vi.mock('../geoConfigExporter', () => ({
  layersConfig: {
    layers: {
      layer_a: { filename: 'a.tif', category: 'chemical', element: 'iron', units: 'wt%' },
      layer_b: { filename: 'b.tif', category: 'chemical', element: 'thorium', units: 'ppm' },
    },
  },
  pointIndexAssetKey: (filename: string) => filename.replace(/\.[^.]*$/, ''),
  pointIndexAssetsUrl: 'http://example.test/point-index/assets.json',
  pointIndexValuesUrl: (assetKey: string) => `http://example.test/point-index/values/${assetKey}`,
  MOON_GEOGRAPHIC_CRS: 'GEOGCS["Moon"]',
  getBatchedPointValueUrl: vi.fn(() => 'http://example.test/stac/point'),
  getPointServiceUrl: vi.fn((assetKeys: string[]) => `http://example.test/points?${assetKeys}`),
}))

vi.mock('../components/viewer/ScanIndicator/ScanIndicator', () => ({
  ScanIndicator: vi.fn(function (this: any) {
    this.setViewer = vi.fn();
    this.hide = vi.fn();
    this.updatePosition = vi.fn();
    this.showAt = vi.fn();
  }),
}))

// Input actions set by the service, by event type, for tests that fire them.
const inputActions: Record<string, (event: unknown) => void> = {}
// The input handlers created, the current one last.
const inputHandlers: { destroy: ReturnType<typeof vi.fn> }[] = []

vi.mock('cesium', () => ({
  Math: { toDegrees: (rad: number) => rad },
  ScreenSpaceEventHandler: class {
    destroy = vi.fn()
    constructor() { inputHandlers.push(this) }
    setInputAction(action: (event: unknown) => void, type: string) { inputActions[type] = action }
  },
  ScreenSpaceEventType: { LEFT_DOWN: 'LEFT_DOWN', LEFT_UP: 'LEFT_UP', MOUSE_MOVE: 'MOUSE_MOVE' },
  Cartographic: { fromDegrees: (lon: number, lat: number) => ({ lon, lat }) },
  Rectangle: {
    fromDegrees: (west: number, south: number, east: number, north: number) => ({ west, south, east, north }),
    contains: (r: { west: number; south: number; east: number; north: number }, c: { lon: number; lat: number }) =>
      c.lon >= r.west && c.lon <= r.east && c.lat >= r.south && c.lat <= r.north,
  },
}))

import { PointValueService, type PointValueCallbackData } from './PointValueService'
import { getBatchedPointValueUrl, getPointServiceUrl } from '../geoConfigExporter'

function makeFakeViewer() {
  return {
    scene: {
      globe: {
        ellipsoid: {
          // Screen position carries through to coordinates so distinct cursor
          // positions resolve to distinct points, which the service's
          // same-point dedupe depends on. Cesium.Math.toDegrees is mocked as
          // identity, so lon/lat come out as the screen x/y.
          cartesianToCartographic: (cartesian: { x: number; y: number }) => ({
            longitude: cartesian.x,
            latitude: cartesian.y,
          }),
        },
      },
    },
    camera: {
      // No terrain answers, so picking falls back to the ellipsoid. A
      // negative x is off the Moon.
      getPickRay: (): undefined => undefined,
      pickEllipsoid: (position: { x: number; y: number }) =>
        position.x < 0 ? undefined : { x: position.x, y: position.y, z: 0 },
    },
  }
}

// One /stac/point response: one value per asset, with the asset names in
// band_descriptions.
function resolvedFetch(values: (number | null)[], assetKeys: string[] = ['a']) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: async () => ({
      coordinates: [0, 0],
      values,
      band_names: assetKeys.map((_, index) => `b${index + 1}`),
      band_descriptions: assetKeys,
    }),
  })
}

function failedFetch(status: number) {
  return Promise.resolve({
    ok: false,
    status,
    statusText: 'Bad Gateway',
    json: async () => ({}),
  })
}

// A fetch that answers when the test says so, and rejects on abort the way
// a real fetch does.
function controlledFetch() {
  const answers: Array<(value: unknown) => void> = []
  const signals: AbortSignal[] = []
  const fetchMock = vi.fn((_url: string, init?: { signal?: AbortSignal }) =>
    new Promise((resolve, reject) => {
      answers.push(resolve)
      if (init?.signal) {
        signals.push(init.signal)
        init.signal.addEventListener('abort', () => reject(new Error('AbortError')))
      }
    })
  )
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, answers, signals }
}

const move = (x: number, y: number) => inputActions.MOUSE_MOVE({ endPosition: { x, y } })

// The service exposes disable/enable and the values-update subscription
// publicly; fetchPointValues/viewer/currentMousePosition/selectedLayers are
// private implementation details reached here through an `any` cast so the
// race can be reproduced without standing up Cesium's full mouse-move
// event pipeline.

describe('PointValueService: one reading at a time', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(getBatchedPointValueUrl).mockClear()
  })
  afterEach(() => { vi.useRealTimers() })

  const requestedPoints = () =>
    vi.mocked(getBatchedPointValueUrl).mock.calls.map(([, lon, lat]) => [lon, lat])

  function activeService() {
    const service = new PointValueService() as any
    service.setViewer(makeFakeViewer())
    service.isActive = true
    service.selectedLayers = ['layer_a']
    return service
  }

  it('waits for the answer before reading where the cursor moved', async () => {
    const service = activeService()
    const { answers } = controlledFetch()
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    move(10, 10)
    await vi.advanceTimersByTimeAsync(50)
    move(20, 20)
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toEqual([[10, 10]])

    answers[0](await resolvedFetch([7.6]))
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([{ values: { layer_a: 7.6 }, unavailableLayerIds: [], isPaused: false }])
    expect(requestedPoints()).toEqual([[10, 10], [20, 20]])
  })

  it('sends the global rasters\' CRS as the coordinates\' CRS', () => {
    activeService()
    controlledFetch()

    move(10, 10)

    expect(vi.mocked(getBatchedPointValueUrl).mock.calls[0][3]).toEqual({ coord_crs: 'GEOGCS["Moon"]' })
  })

  it('reads only the latest position of the moves made while waiting', async () => {
    activeService()
    const { answers } = controlledFetch()

    move(10, 10)
    move(20, 20)
    move(30, 30)
    await vi.advanceTimersByTimeAsync(200)
    answers[0](await resolvedFetch([7.6]))
    await vi.advanceTimersByTimeAsync(0)

    expect(requestedPoints()).toEqual([[10, 10], [30, 30]])
  })

  it('keeps 100 ms between two readings sent for the cursor', async () => {
    activeService()
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([7.6])))

    move(10, 10)
    await vi.advanceTimersByTimeAsync(10)
    move(20, 20)
    move(30, 30)
    await vi.advanceTimersByTimeAsync(89)
    expect(requestedPoints()).toEqual([[10, 10]])

    await vi.advanceTimersByTimeAsync(1)
    expect(requestedPoints()).toEqual([[10, 10], [30, 30]])
  })

  it('sends nothing once the cursor is still', async () => {
    activeService()
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([7.6])))

    move(10, 10)
    await vi.advanceTimersByTimeAsync(10)
    move(20, 20)
    await vi.advanceTimersByTimeAsync(5000)
    expect(requestedPoints()).toEqual([[10, 10], [20, 20]])

    await vi.advanceTimersByTimeAsync(5000)
    expect(requestedPoints()).toEqual([[10, 10], [20, 20]])
  })

  it('does not send the waiting reading once tracking is disabled', async () => {
    const service = activeService()
    const { answers, signals } = controlledFetch()

    move(10, 10)
    move(20, 20)
    service.disableMouseTracking()
    expect(signals[0].aborted).toBe(true)

    answers[0](await resolvedFetch([7.6]))
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toEqual([[10, 10]])
  })

  it('drops a reading waiting for its turn once tracking is disabled', async () => {
    const service = activeService()
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([7.6])))

    move(10, 10)
    await vi.advanceTimersByTimeAsync(10)
    move(20, 20)
    service.disableMouseTracking()
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toEqual([[10, 10]])
  })

  it('ignores an aborted reading instead of reporting its layers unavailable', async () => {
    const service = activeService()
    const { answers } = controlledFetch()
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    move(10, 10)
    service.setSelectedLayers(['layer_a'])
    answers[1](await resolvedFetch([2.2]))
    await vi.advanceTimersByTimeAsync(500)

    // The aborted layer is not listed as unavailable, which would render as a
    // failed reading.
    expect(updates).toEqual([{ values: { layer_a: 2.2 }, unavailableLayerIds: [], isPaused: false }])
  })

  it('reads a new selection at once and aborts the running reading', async () => {
    const service = activeService()
    const { answers, signals } = controlledFetch()

    move(10, 10)
    move(20, 20)
    service.setSelectedLayers(['layer_a', 'layer_b'])

    expect(signals[0].aborted).toBe(true)
    expect(vi.mocked(getBatchedPointValueUrl).mock.calls.map(([assets, lon]) => [assets, lon]))
      .toEqual([[['a'], 10], [['a', 'b'], 20]])

    // The new reading is at the latest position, so nothing follows it.
    answers[1](await resolvedFetch([7.6, 2.2], ['a', 'b']))
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toHaveLength(2)
  })

  it('aborts the running reading on a change of selection with nothing to read', async () => {
    const service = activeService()
    const { signals } = controlledFetch()

    move(10, 10)
    service.setSelectedLayers([])

    expect(signals[0].aborted).toBe(true)
    expect(requestedPoints()).toEqual([[10, 10]])
  })

  it('reads a held spot at once and aborts the running reading', async () => {
    const service = activeService()
    const { answers, signals } = controlledFetch()

    move(10, 10)
    move(20, 20)
    service.holdAt({ x: 5, y: 6, z: 0 })

    expect(signals[0].aborted).toBe(true)
    expect(requestedPoints()).toEqual([[10, 10], [5, 6]])
    answers[1](await resolvedFetch([4.2]))
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toEqual([[10, 10], [5, 6]])
  })

  it('reads at the cursor at once when a hold is released', async () => {
    const service = activeService()
    const { signals } = controlledFetch()

    move(10, 10)
    const token = service.holdAt({ x: 5, y: 6, z: 0 })
    service.releaseHold(token)

    expect(signals[1].aborted).toBe(true)
    expect(requestedPoints()).toEqual([[10, 10], [5, 6], [10, 10]])
  })

  it('reads again after a failed reading when the cursor moved', async () => {
    activeService()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { answers } = controlledFetch()

    move(10, 10)
    move(20, 20)
    answers[0](await failedFetch(404))
    await vi.advanceTimersByTimeAsync(500)

    expect(requestedPoints()).toEqual([[10, 10], [20, 20]])
  })
})

describe('PointValueService: time limit and retry', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(getBatchedPointValueUrl).mockClear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const requestedPoints = () =>
    vi.mocked(getBatchedPointValueUrl).mock.calls.map(([, lon, lat]) => [lon, lat])

  function activeService() {
    const service = new PointValueService() as any
    service.setViewer(makeFakeViewer())
    service.isActive = true
    service.selectedLayers = ['layer_a']
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))
    return { service, updates }
  }

  const unavailable = { values: {}, unavailableLayerIds: ['layer_a'], isPaused: false }

  it('reports a request past 5 s unavailable and reads where the cursor moved', async () => {
    const { updates } = activeService()
    const { signals } = controlledFetch()

    move(10, 10)
    move(20, 20)
    await vi.advanceTimersByTimeAsync(4999)
    expect(signals[0].aborted).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    expect(signals[0].aborted).toBe(true)
    expect(updates).toEqual([unavailable])
    expect(requestedPoints()).toEqual([[10, 10], [20, 20]])
    expect(console.error).toHaveBeenCalledWith(
      'Error fetching lunar point values:',
      new Error('no answer within 5000 ms'),
    )
  })

  it('retries a request past the time limit while the cursor is still', async () => {
    const { updates } = activeService()
    const { answers, fetchMock } = controlledFetch()

    move(10, 10)
    await vi.advanceTimersByTimeAsync(5000 + 150)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(requestedPoints()).toEqual([[10, 10]])

    answers[1](await resolvedFetch([7.6]))
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([{ values: { layer_a: 7.6 }, unavailableLayerIds: [], isPaused: false }])
  })

  it('does not retry a failed request once the cursor has moved', async () => {
    const { updates } = activeService()
    const { answers, fetchMock } = controlledFetch()

    move(10, 10)
    move(20, 20)
    answers[0](await failedFetch(502))
    await vi.advanceTimersByTimeAsync(0)

    expect(updates).toEqual([unavailable])
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toEqual([[10, 10], [20, 20]])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry when the cursor moves while the retry waits', async () => {
    const { updates } = activeService()
    const { answers, fetchMock } = controlledFetch()

    move(10, 10)
    answers[0](await failedFetch(502))
    await vi.advanceTimersByTimeAsync(100)
    expect(updates).toEqual([])
    move(20, 20)
    await vi.advanceTimersByTimeAsync(0)

    // The move ends the wait.
    expect(updates).toEqual([unavailable])
    expect(requestedPoints()).toEqual([[10, 10], [20, 20]])
    await vi.advanceTimersByTimeAsync(500)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries a failed request during a hold whatever the cursor does', async () => {
    const { service, updates } = activeService()
    const { answers, fetchMock } = controlledFetch()

    service.holdAt({ x: 5, y: 6, z: 0 })
    move(20, 20)
    answers[0](await failedFetch(502))
    await vi.advanceTimersByTimeAsync(150)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(requestedPoints()).toEqual([[5, 6]])

    answers[1](await resolvedFetch([4.2]))
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([{ values: { layer_a: 4.2 }, unavailableLayerIds: [], isPaused: false }])
  })

  it('sends no retry once a newer action aborted the reading', async () => {
    const { service, updates } = activeService()
    const { answers, fetchMock } = controlledFetch()

    move(10, 10)
    answers[0](await failedFetch(502))
    await vi.advanceTimersByTimeAsync(100)
    service.holdAt({ x: 5, y: 6, z: 0 })
    await vi.advanceTimersByTimeAsync(500)

    expect(requestedPoints()).toEqual([[10, 10], [5, 6]])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(updates).toEqual([])
  })
})

describe('PointValueService: answers dropped after the cursor leaves', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(getBatchedPointValueUrl).mockClear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const requestedPoints = () =>
    vi.mocked(getBatchedPointValueUrl).mock.calls.map(([, lon, lat]) => [lon, lat])

  function activeService() {
    const service = new PointValueService() as any
    service.setViewer(makeFakeViewer())
    service.isActive = true
    service.selectedLayers = ['layer_a']
    service.layerBounds.set('layer_a', { west: 0, south: 0, east: 15, north: 15 })
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))
    return { service, updates }
  }

  it.each([
    ['answers', () => resolvedFetch([7.6])],
    ['fails', () => failedFetch(502)],
  ])('drops a reading that %s after the cursor left the Moon', async (_label, response) => {
    const { service, updates } = activeService()
    const { answers } = controlledFetch()

    move(10, 10)
    move(-5, 10)
    expect(service.scanIndicator.hide).not.toHaveBeenCalled()
    answers[0](await response())
    await vi.advanceTimersByTimeAsync(500)

    expect(updates).toEqual([])
    expect(service.scanIndicator.hide).toHaveBeenCalled()
    expect(requestedPoints()).toEqual([[10, 10]])
  })

  it('drops a reading that answers after the cursor left every layer', async () => {
    const { updates } = activeService()
    const { answers } = controlledFetch()

    move(10, 10)
    move(40, 40)
    answers[0](await resolvedFetch([7.6]))
    await vi.advanceTimersByTimeAsync(500)

    expect(updates).toEqual([{ values: {}, unavailableLayerIds: [], isPaused: false }])
    expect(requestedPoints()).toEqual([[10, 10]])
  })

  it('shows a reading that answers after the cursor moved within a layer', async () => {
    const { updates } = activeService()
    const { answers } = controlledFetch()

    move(10, 10)
    move(12, 12)
    answers[0](await resolvedFetch([7.6]))
    await vi.advanceTimersByTimeAsync(500)

    expect(updates).toEqual([{ values: { layer_a: 7.6 }, unavailableLayerIds: [], isPaused: false }])
    expect(requestedPoints()).toEqual([[10, 10], [12, 12]])
  })
})

describe('PointValueService: pausing while a fetch is in flight', () => {
  it('does not let a stale successful fetch overwrite the paused notification', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a']

    let resolveFetch: (value: unknown) => void = () => {}
    const pendingFetch = new Promise(resolve => { resolveFetch = resolve })
    vi.stubGlobal('fetch', vi.fn(() => pendingFetch))

    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    const fetchCall = service.fetchPointValues()

    // Mirrors DraggableBoxContentContainer's hover behavior: synchronously
    // notifies isPaused=true while the request above is still in flight.
    service.disableMouseTracking()

    resolveFetch(resolvedFetch([7.6]))
    await fetchCall

    expect(updates).toHaveLength(1)
    expect(updates[0]).toEqual({ values: {}, unavailableLayerIds: [], isPaused: true })
  })

  it('still notifies normally when tracking stays enabled for the whole fetch', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a']

    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([7.6])))

    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    await service.fetchPointValues()

    expect(updates).toHaveLength(1)
    expect(updates[0]).toEqual({
      values: { layer_a: 7.6 },
      unavailableLayerIds: [],
      isPaused: false,
    })
  })
})

describe('PointValueService: failure is distinct from no data', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('reports a layer as unavailable when its request keeps failing', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a']

    vi.stubGlobal('fetch', vi.fn(() => failedFetch(502)))

    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    const fetchCall = service.fetchPointValues()
    await vi.advanceTimersByTimeAsync(1000)
    await fetchCall

    expect(updates).toHaveLength(1)
    expect(updates[0]).toEqual({
      values: {},
      unavailableLayerIds: ['layer_a'],
      isPaused: false,
    })
  })

  it('reports no data when an asset returns null', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a']

    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([null])))

    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    await service.fetchPointValues()

    expect(updates[0]).toEqual({ values: {}, unavailableLayerIds: [], isPaused: false })
  })

  it('reports unavailable without retrying when the index does not hold an asset', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a']

    const fetchMock = vi.fn(() => failedFetch(404))
    vi.stubGlobal('fetch', fetchMock)

    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    await service.fetchPointValues()

    expect(updates[0]).toEqual({
      values: {},
      unavailableLayerIds: ['layer_a'],
      isPaused: false,
    })
    // A retry returns the same 404.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries a failing request once and reports the value when the retry succeeds', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a']

    const fetchMock = vi.fn()
      .mockReturnValueOnce(failedFetch(502))
      .mockReturnValue(resolvedFetch([7.6]))
    vi.stubGlobal('fetch', fetchMock)

    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    const fetchCall = service.fetchPointValues()
    await vi.advanceTimersByTimeAsync(1000)
    await fetchCall

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(updates[0]).toEqual({
      values: { layer_a: 7.6 },
      unavailableLayerIds: [],
      isPaused: false,
    })
  })
})

describe('PointValueService: one request across the selection', () => {
  it('reads every selected layer in a single request', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a', 'layer_b']

    const fetchMock = vi.fn(() => resolvedFetch([7.6, 2.2], ['a', 'b']))
    vi.stubGlobal('fetch', fetchMock)

    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    await service.fetchPointValues()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(updates[0]).toEqual({
      values: { layer_a: 7.6, layer_b: 2.2 },
      unavailableLayerIds: [],
      isPaused: false,
    })
  })

  it('maps values by asset name and not by request order', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a', 'layer_b']

    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([2.2, 7.6], ['b', 'a'])))

    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    await service.fetchPointValues()

    expect(updates[0].values).toEqual({ layer_a: 7.6, layer_b: 2.2 })
  })

  it('reads the asset names from band_names when the tiler gives no descriptions', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a']

    vi.stubGlobal('fetch', vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, json: async () => ({ values: [7.6], band_names: ['a'] }) })
    ))

    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    await service.fetchPointValues()

    expect(updates[0].values).toEqual({ layer_a: 7.6 })
  })

  it('drops a layer the index does not hold and scans for the rest', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a', 'layer_b']

    const fetchMock = vi.fn((url: string) =>
      url.includes('assets.json')
        ? Promise.resolve({ ok: true, status: 200, json: async () => ({ assets: ['a'] }) })
        : resolvedFetch([7.6], ['a'])
    )
    vi.stubGlobal('fetch', fetchMock)

    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    await service.loadIndexAssetKeys()
    await service.fetchPointValues()

    expect(updates[0]).toEqual({
      values: { layer_a: 7.6 },
      unavailableLayerIds: ['layer_b'],
      isPaused: false,
    })
  })

  it('issues no request when the index holds none of the selected layers', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_b']

    const fetchMock = vi.fn((url: string) =>
      url.includes('assets.json')
        ? Promise.resolve({ ok: true, status: 200, json: async () => ({ assets: ['a'] }) })
        : resolvedFetch([7.6], ['a'])
    )
    vi.stubGlobal('fetch', fetchMock)

    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    await service.loadIndexAssetKeys()
    await service.fetchPointValues()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(updates[0]).toEqual({
      values: {},
      unavailableLayerIds: ['layer_b'],
      isPaused: false,
    })
  })
})

describe('PointValueService: same-point dedupe', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('does not refetch a point already sampled', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.selectedLayers = ['layer_a']

    const fetchMock = vi.fn(() => resolvedFetch([7.6]))
    vi.stubGlobal('fetch', fetchMock)

    service.currentMousePosition = { x: 10, y: 10 }
    await service.fetchPointValues()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await service.fetchPointValues()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    service.currentMousePosition = { x: 11, y: 10 }
    await service.fetchPointValues()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('resamples the current point when the selection changes', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.isActive = true
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a']

    const fetchMock = vi.fn(() => resolvedFetch([7.6, 2.2], ['a', 'b']))
    vi.stubGlobal('fetch', fetchMock)

    await service.fetchPointValues()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Opening a scanner window adds its layers while the cursor is stationary.
    service.setSelectedLayers(['layer_a', 'layer_b'])
    await vi.advanceTimersByTimeAsync(200)

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('resamples a point whose previous batch had a failure', async () => {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.currentMousePosition = { x: 10, y: 10 }
    service.selectedLayers = ['layer_a']

    const fetchMock = vi.fn(() => failedFetch(502))
    vi.stubGlobal('fetch', fetchMock)

    const firstCall = service.fetchPointValues()
    await vi.advanceTimersByTimeAsync(1000)
    await firstCall
    const afterFirst = fetchMock.mock.calls.length

    const secondCall = service.fetchPointValues()
    await vi.advanceTimersByTimeAsync(1000)
    await secondCall

    expect(fetchMock.mock.calls.length).toBeGreaterThan(afterFirst)
  })
})

describe('PointValueService: holding on a spot', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  function activeService() {
    const service = new PointValueService() as any
    service.viewer = makeFakeViewer()
    service.isActive = true
    service.selectedLayers = ['layer_a']
    return service
  }

  // The batched URL mock records the requested lon and lat.
  const requestedPoints = () =>
    vi.mocked(getBatchedPointValueUrl).mock.calls.map(([, lon, lat]) => [lon, lat])

  beforeEach(() => { vi.mocked(getBatchedPointValueUrl).mockClear() })

  it('reads the held spot and keeps it while the cursor moves', async () => {
    const service = activeService()
    service.setViewer(service.viewer)
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([4.2])))
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    service.holdAt({ x: 5, y: 6, z: 0 })
    await vi.advanceTimersByTimeAsync(10)
    expect(service.scanIndicator.showAt).toHaveBeenCalledWith({ x: 5, y: 6, z: 0 })
    expect(requestedPoints()).toEqual([[5, 6]])
    expect(updates.at(-1)).toEqual({ values: { layer_a: 4.2 }, unavailableLayerIds: [], isPaused: false })

    inputActions.MOUSE_MOVE({ endPosition: { x: 30, y: 40 } })
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toEqual([[5, 6]])
    expect(service.scanIndicator.updatePosition).not.toHaveBeenCalled()
    expect(service.currentMousePosition).toEqual({ x: 30, y: 40 })
  })

  it('keeps the held values while mouse tracking is disabled', async () => {
    const service = activeService()
    let resolveFetch: (value: unknown) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { resolveFetch = resolve })))
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    service.holdAt({ x: 5, y: 6, z: 0 })
    // The cursor moves onto the menu, off the canvas.
    service.disableMouseTracking()
    expect(service.scanIndicator.hide).not.toHaveBeenCalled()

    resolveFetch(await resolvedFetch([4.2]))
    await vi.advanceTimersByTimeAsync(10)
    expect(updates).toEqual([{ values: { layer_a: 4.2 }, unavailableLayerIds: [], isPaused: false }])

    // Tracking coming back does not move the reading to the cursor.
    service.currentMousePosition = { x: 30, y: 40 }
    service.enableMouseTracking()
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toEqual([[5, 6]])
  })

  it('samples the held spot again when the selection changes', async () => {
    const service = activeService()
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([4.2])))

    service.holdAt({ x: 5, y: 6, z: 0 })
    service.disableMouseTracking()
    await vi.advanceTimersByTimeAsync(10)
    service.setSelectedLayers(['layer_a', 'layer_b'])
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toEqual([[5, 6], [5, 6]])
  })

  it('resumes at the cursor once released', async () => {
    const service = activeService()
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([4.2])))
    service.currentMousePosition = { x: 30, y: 40 }

    const token = service.holdAt({ x: 5, y: 6, z: 0 })
    service.releaseHold(token)
    await vi.advanceTimersByTimeAsync(500)

    expect(service.scanIndicator.updatePosition).toHaveBeenCalledWith({ x: 30, y: 40 })
    expect(requestedPoints()).toEqual([[5, 6], [30, 40]])
  })

  it('pauses on release when the cursor is off the canvas', async () => {
    const service = activeService()
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([4.2])))
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))

    const token = service.holdAt({ x: 5, y: 6, z: 0 })
    service.disableMouseTracking()
    service.releaseHold(token)
    await vi.advanceTimersByTimeAsync(500)

    expect(service.scanIndicator.hide).toHaveBeenCalled()
    expect(updates).toEqual([{ values: {}, unavailableLayerIds: [], isPaused: true }])
  })

  it('hides the indicator on release when the cursor never moved', () => {
    const service = activeService()
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([4.2])))

    service.releaseHold(service.holdAt({ x: 5, y: 6, z: 0 }))
    expect(service.scanIndicator.hide).toHaveBeenCalled()
  })

  it('ignores the token of an earlier hold', async () => {
    const service = activeService()
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([4.2])))

    const first = service.holdAt({ x: 5, y: 6, z: 0 })
    service.holdAt({ x: 7, y: 8, z: 0 })
    service.releaseHold(first)
    expect(service.heldPosition).toEqual({ lon: 7, lat: 8 })
  })

  it('holds without sampling while no scanner is open', async () => {
    const service = activeService()
    service.isActive = false
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([4.2])))

    const token = service.holdAt({ x: 5, y: 6, z: 0 })
    expect(service.heldPosition).toEqual({ lon: 5, lat: 6 })
    service.releaseHold(token)
    await vi.advanceTimersByTimeAsync(500)

    expect(service.heldPosition).toBeNull()
    expect(requestedPoints()).toEqual([])
    expect(service.scanIndicator.showAt).not.toHaveBeenCalled()
  })

  it('does not hold without a viewer', () => {
    const service = new PointValueService() as any
    const token = service.holdAt({ x: 5, y: 6, z: 0 })
    expect(service.heldPosition).toBeNull()
    expect(() => service.releaseHold(token)).not.toThrow()
  })
})

describe('PointValueService: following the cursor', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(getBatchedPointValueUrl).mockClear()
  })
  afterEach(() => { vi.useRealTimers() })

  const requestedPoints = () =>
    vi.mocked(getBatchedPointValueUrl).mock.calls.map(([, lon, lat]) => [lon, lat])

  function activeService() {
    const service = new PointValueService() as any
    service.setViewer(makeFakeViewer())
    service.isActive = true
    service.selectedLayers = ['layer_a']
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([4.2])))
    return service
  }

  it('moves the indicator with the cursor and reads under it', async () => {
    const service = activeService()
    inputActions.MOUSE_MOVE({ endPosition: { x: 30, y: 40 } })
    await vi.advanceTimersByTimeAsync(10)
    expect(service.scanIndicator.updatePosition).toHaveBeenCalledWith({ x: 30, y: 40 })
    expect(requestedPoints()).toEqual([[30, 40]])
  })

  it('reads under the cursor again when tracking comes back', async () => {
    const service = activeService()
    service.currentMousePosition = { x: 30, y: 40 }
    service.disableMouseTracking()
    service.enableMouseTracking()
    await vi.advanceTimersByTimeAsync(10)
    expect(requestedPoints()).toEqual([[30, 40]])
  })

  it('cancels a waiting fetch for the cursor when a hold starts', async () => {
    const service = activeService()
    inputActions.MOUSE_MOVE({ endPosition: { x: 30, y: 40 } })
    await vi.advanceTimersByTimeAsync(10)
    // Within the send interval, so this reading waits for its turn.
    inputActions.MOUSE_MOVE({ endPosition: { x: 31, y: 41 } })
    service.holdAt({ x: 5, y: 6, z: 0 })
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toEqual([[30, 40], [5, 6]])
  })

  it('reads nothing for an empty selection while held', async () => {
    const service = activeService()
    service.holdAt({ x: 5, y: 6, z: 0 })
    await vi.advanceTimersByTimeAsync(10)
    service.setSelectedLayers([])
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toEqual([[5, 6]])
  })

  it('drops a waiting fetch once the scanner stops', async () => {
    const service = activeService()
    inputActions.MOUSE_MOVE({ endPosition: { x: 30, y: 40 } })
    await vi.advanceTimersByTimeAsync(10)
    inputActions.MOUSE_MOVE({ endPosition: { x: 31, y: 41 } })
    service.stop()
    await vi.advanceTimersByTimeAsync(500)
    expect(requestedPoints()).toEqual([[30, 40]])
  })

  it('reports a pause when asked to read with nothing to read', async () => {
    const service = activeService()
    service.isMouseTrackingEnabled = false
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))
    await service.fetchPointValues()
    expect(updates).toEqual([{ values: {}, unavailableLayerIds: [], isPaused: true }])
  })

  it('reports a pause when asked to read with no layer selected', async () => {
    const service = activeService()
    service.selectedLayers = []
    service.currentMousePosition = { x: 30, y: 40 }
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))
    await service.fetchPointValues()
    expect(updates).toEqual([{ values: {}, unavailableLayerIds: [], isPaused: true }])
    expect(requestedPoints()).toEqual([])
  })

  it.each([
    ['answers', () => resolvedFetch([4.2])],
    ['fails', () => failedFetch(502)],
  ])('discards a batch that %s after sampling stopped', async (_label, response) => {
    const service = activeService()
    vi.stubGlobal('fetch', vi.fn(response))
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    service.currentMousePosition = { x: 30, y: 40 }
    const fetching = service.fetchPointValues()
    service.isMouseTrackingEnabled = false
    await vi.advanceTimersByTimeAsync(500)
    await fetching
    expect(updates).toEqual([])
  })
})

describe('PointValueService: small layers read in the app', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(getBatchedPointValueUrl).mockClear()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // One cell over x and y from 0 to 40, and none beyond.
  const GRID = { width: 1, height: 1, west: 0, north: 40, cellWidth: 40, cellHeight: 40, nodata: -9999 }
  const requestedAssets = () => vi.mocked(getBatchedPointValueUrl).mock.calls.map(([assets]) => assets)
  const valueFileLoads = () =>
    vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter(url => url.includes('/values/'))

  // A started service whose index gives a value file to the assets of `cells`.
  // A null cell is a file the server does not have. `point` answers the tiler's.
  async function startedService(
    selected: string[], cells: Record<string, number | null>, point: () => Promise<unknown> = () => resolvedFetch([2.2], ['b'])
  ) {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('assets.json')) {
        const grids = Object.fromEntries(Object.keys(cells).map(key => [key, GRID]))
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ assets: ['a', 'b', 'a_variant'], grids }) })
      }
      if (url.includes('/values/')) {
        const cell = cells[url.slice(url.lastIndexOf('/') + 1)]
        return Promise.resolve(cell === null
          ? { ok: false, status: 404, statusText: 'Not Found' }
          : { ok: true, status: 200, arrayBuffer: async () => new Float32Array([cell]).buffer })
      }
      return point()
    }))
    const service = new PointValueService() as any
    service.setViewer(makeFakeViewer())
    service.setSelectedLayers(selected)
    service.start()
    await vi.advanceTimersByTimeAsync(0)
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))
    return { service, updates }
  }

  it('sends no request when it holds every selected layer', async () => {
    const { updates } = await startedService(['layer_a', 'layer_b'], { a: 7.5, b: 2.5 })

    move(10, 10)
    await vi.advanceTimersByTimeAsync(0)

    expect(updates).toEqual([{ values: { layer_a: 7.5, layer_b: 2.5 }, unavailableLayerIds: [], isPaused: false }])
    expect(requestedAssets()).toEqual([])
  })

  it('reads a point once', async () => {
    const { updates } = await startedService(['layer_a'], { a: 7.5 })

    move(10, 10)
    await vi.advanceTimersByTimeAsync(200)
    move(10, 10)
    await vi.advanceTimersByTimeAsync(200)

    expect(updates).toHaveLength(1)
  })

  it('keeps 100 ms between two readings', async () => {
    const { updates } = await startedService(['layer_a'], { a: 7.5 })

    move(10, 10)
    await vi.advanceTimersByTimeAsync(10)
    move(20, 20)
    await vi.advanceTimersByTimeAsync(89)
    expect(updates).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(updates).toHaveLength(2)
  })

  it('shows no value on nodata and outside the raster', async () => {
    const { updates } = await startedService(['layer_a', 'layer_b'], { a: -9999, b: 2.5 })

    move(10, 10)
    await vi.advanceTimersByTimeAsync(200)
    move(50, 10)
    await vi.advanceTimersByTimeAsync(200)

    expect(updates.map(update => update.values)).toEqual([{ layer_b: 2.5 }, {}])
    expect(updates.map(update => update.unavailableLayerIds)).toEqual([[], []])
  })

  it('requests only the other layers and shows every value when they answer', async () => {
    let answerPoint: (value: unknown) => void = () => {}
    const { updates } = await startedService(['layer_a', 'layer_b'], { a: 7.5 },
      () => new Promise(resolve => { answerPoint = resolve }))

    move(10, 10)
    await vi.advanceTimersByTimeAsync(50)
    expect(requestedAssets()).toEqual([['b']])
    expect(updates).toEqual([])

    answerPoint(await resolvedFetch([2.2], ['b']))
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([{ values: { layer_a: 7.5, layer_b: 2.2 }, unavailableLayerIds: [], isPaused: false }])
  })

  it('shows the values it holds when the request for the others fails', async () => {
    const { updates } = await startedService(['layer_a', 'layer_b'], { a: 7.5 }, () => failedFetch(404))

    move(10, 10)
    await vi.advanceTimersByTimeAsync(0)

    expect(updates).toEqual([{ values: { layer_a: 7.5 }, unavailableLayerIds: ['layer_b'], isPaused: false }])
  })

  it('shows the values it holds next to a layer the index does not hold', async () => {
    const { service, updates } = await startedService(['layer_a', 'layer_b'], { a: 7.5 })
    service.updateActiveFilename('layer_b', 'absent.tif')

    move(10, 10)
    await vi.advanceTimersByTimeAsync(0)

    expect(updates).toEqual([{ values: { layer_a: 7.5 }, unavailableLayerIds: ['layer_b'], isPaused: false }])
    expect(requestedAssets()).toEqual([])
  })

  it('asks the tiler for a layer whose file does not load, and tries the file at the next selection', async () => {
    const { service, updates } = await startedService(['layer_b'], { b: null })
    expect(valueFileLoads()).toHaveLength(1)

    move(10, 10)
    await vi.advanceTimersByTimeAsync(200)
    move(20, 20)
    await vi.advanceTimersByTimeAsync(200)
    expect(updates.map(update => update.values)).toEqual([{ layer_b: 2.2 }, { layer_b: 2.2 }])
    expect(valueFileLoads()).toHaveLength(1)

    service.setSelectedLayers(['layer_b'])
    expect(valueFileLoads()).toHaveLength(2)
  })

  // The scanner's window renews its subscription after it sets the selection.
  it('delivers the values of a new selection to a callback added right after it', async () => {
    const { service } = await startedService(['layer_a'], { a: 7.5 })
    move(10, 10)
    await vi.advanceTimersByTimeAsync(200)

    service.setSelectedLayers(['layer_a'])
    const late: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => late.push(data))
    await vi.advanceTimersByTimeAsync(0)

    expect(late).toEqual([{ values: { layer_a: 7.5 }, unavailableLayerIds: [], isPaused: false }])
  })

  it('drops a reading when tracking is disabled right after it', async () => {
    const { service, updates } = await startedService(['layer_a'], { a: 7.5 })

    move(10, 10)
    service.disableMouseTracking()
    await vi.advanceTimersByTimeAsync(200)

    expect(updates).toEqual([{ values: {}, unavailableLayerIds: [], isPaused: true }])
  })

  it('loads the file of a variant only for a selected layer', async () => {
    const { service, updates } = await startedService(['layer_a'], { a: 7.5, a_variant: 9.5 })
    service.updateActiveFilename('layer_b', 'a_variant.tif')
    expect(valueFileLoads()).toEqual(['http://example.test/point-index/values/a'])

    service.updateActiveFilename('layer_a', 'a_variant.tif')
    await vi.advanceTimersByTimeAsync(0)
    move(10, 10)
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.map(update => update.values)).toEqual([{ layer_a: 9.5 }])
  })

  it('ignores a selected layer without a file', async () => {
    const { updates } = await startedService(['layer_a', 'unknown'], { a: 7.5 })

    move(10, 10)
    await vi.advanceTimersByTimeAsync(0)

    expect(updates).toEqual([{ values: { layer_a: 7.5 }, unavailableLayerIds: ['unknown'], isPaused: false }])
  })
})

describe('PointValueService: large layers read by the point service', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(getBatchedPointValueUrl).mockClear()
    vi.mocked(getPointServiceUrl).mockClear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const serviceAnswer = (values: Record<string, number | null>, unavailable: string[] = []) =>
    Promise.resolve({ ok: true, status: 200, json: async () => ({ values, unavailable }) })

  // A started service with both layers selected, of which the point service
  // reads layer_a and the tiler layer_b. Each answers when the test says so.
  async function startedService() {
    const requests: Array<{ to: 'service' | 'tiler'; answer: (value: unknown) => void; signal: AbortSignal }> = []
    vi.stubGlobal('fetch', vi.fn((url: string, init?: { signal: AbortSignal }) => {
      if (url.endsWith('assets.json')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ assets: ['a', 'b'], pointService: ['a'] }) })
      }
      return new Promise((resolve, reject) => {
        requests.push({ to: url.includes('/points') ? 'service' : 'tiler', answer: resolve, signal: init!.signal })
        init!.signal.addEventListener('abort', () => reject(new Error('AbortError')))
      })
    }))
    const service = new PointValueService() as any
    service.setViewer(makeFakeViewer())
    service.setSelectedLayers(['layer_a', 'layer_b'])
    service.start()
    await vi.advanceTimersByTimeAsync(0)
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate((data: PointValueCallbackData) => updates.push(data))
    return { service, updates, requests, sentTo: () => requests.map(({ to }) => to) }
  }

  it('asks each for its own layers and shows every value once both have answered', async () => {
    const { updates, requests, sentTo } = await startedService()

    move(10, 20)
    expect(sentTo()).toEqual(['service', 'tiler'])
    expect(vi.mocked(getPointServiceUrl).mock.calls).toEqual([[['a'], 10, 20]])
    expect(vi.mocked(getBatchedPointValueUrl).mock.calls[0].slice(0, 3)).toEqual([['b'], 10, 20])

    requests[0].answer(await serviceAnswer({ a: 7.6 }))
    await vi.advanceTimersByTimeAsync(50)
    expect(updates).toEqual([])

    requests[1].answer(await resolvedFetch([2.2], ['b']))
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([{ values: { layer_a: 7.6, layer_b: 2.2 }, unavailableLayerIds: [], isPaused: false }])
  })

  it('sends one request for layers of the point service only', async () => {
    const { service, updates, requests, sentTo } = await startedService()
    service.setSelectedLayers(['layer_a'])

    move(10, 20)
    expect(sentTo()).toEqual(['service'])
    requests[0].answer(await serviceAnswer({ a: null }))
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([{ values: {}, unavailableLayerIds: [], isPaused: false }])
  })

  it('asks once more for a layer the point service could not read, then reports it unavailable', async () => {
    const { updates, requests, sentTo } = await startedService()

    move(10, 20)
    requests[0].answer(await serviceAnswer({}, ['a']))
    requests[1].answer(await resolvedFetch([2.2], ['b']))
    await vi.advanceTimersByTimeAsync(149)
    expect(sentTo()).toEqual(['service', 'tiler'])
    await vi.advanceTimersByTimeAsync(1)
    expect(sentTo()).toEqual(['service', 'tiler', 'service'])
    expect(updates).toEqual([])

    requests[2].answer(await serviceAnswer({}, ['a']))
    await vi.advanceTimersByTimeAsync(5000)
    expect(updates).toEqual([{ values: { layer_b: 2.2 }, unavailableLayerIds: ['layer_a'], isPaused: false }])
    expect(sentTo()).toHaveLength(3)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('shows a layer the point service reads at the second request', async () => {
    const { updates, requests } = await startedService()

    move(10, 20)
    requests[0].answer(await serviceAnswer({}, ['a']))
    requests[1].answer(await resolvedFetch([2.2], ['b']))
    await vi.advanceTimersByTimeAsync(150)
    requests[2].answer(await serviceAnswer({ a: 7.6 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([{ values: { layer_a: 7.6, layer_b: 2.2 }, unavailableLayerIds: [], isPaused: false }])
  })

  it('does not ask again for an unavailable layer once the cursor has moved', async () => {
    const { updates, requests, sentTo } = await startedService()

    move(10, 20)
    move(30, 20)
    requests[0].answer(await serviceAnswer({}, ['a']))
    requests[1].answer(await resolvedFetch([2.2], ['b']))
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([{ values: { layer_b: 2.2 }, unavailableLayerIds: ['layer_a'], isPaused: false }])
    expect(sentTo().slice(0, 2)).toEqual(['service', 'tiler'])
  })

  it('shows the other values as soon as the cursor moves while an unavailable layer waits', async () => {
    const { updates, requests, sentTo } = await startedService()

    move(10, 20)
    requests[0].answer(await serviceAnswer({}, ['a']))
    requests[1].answer(await resolvedFetch([2.2], ['b']))
    await vi.advanceTimersByTimeAsync(100)
    expect(updates).toEqual([])
    move(30, 20)
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([{ values: { layer_b: 2.2 }, unavailableLayerIds: ['layer_a'], isPaused: false }])
    expect(sentTo()).toEqual(['service', 'tiler', 'service', 'tiler'])
    expect(vi.mocked(getPointServiceUrl).mock.lastCall).toEqual([['a'], 30, 20])
  })

  it('keeps the values of the first answer when the second request fails', async () => {
    const { service, updates, requests } = await startedService()
    service.pointServiceKeys = new Set(['a', 'b'])
    service.setSelectedLayers(['layer_a', 'layer_b'])

    move(10, 20)
    const [first] = requests.slice(-1)
    first.answer(await serviceAnswer({ b: 2.2 }, ['a']))
    await vi.advanceTimersByTimeAsync(150)
    requests.at(-1)!.answer(await failedFetch(502))
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([{ values: { layer_b: 2.2 }, unavailableLayerIds: ['layer_a'], isPaused: false }])
  })

  it('keeps the tiler\'s values when the point service fails, and does not ask the tiler for its layers', async () => {
    const { updates, requests, sentTo } = await startedService()

    move(10, 20)
    requests[0].answer(await failedFetch(502))
    requests[1].answer(await resolvedFetch([2.2], ['b']))
    await vi.advanceTimersByTimeAsync(150)
    expect(sentTo()).toEqual(['service', 'tiler', 'service'])

    requests[2].answer(await failedFetch(502))
    await vi.advanceTimersByTimeAsync(5000)
    expect(updates).toEqual([{ values: { layer_b: 2.2 }, unavailableLayerIds: ['layer_a'], isPaused: false }])
    expect(sentTo()).toHaveLength(3)
  })

  it('keeps the point service\'s values when the tiler gives no answer within 5 s', async () => {
    const { updates, requests } = await startedService()

    move(10, 20)
    move(30, 20)
    requests[0].answer(await serviceAnswer({ a: 7.6 }))
    await vi.advanceTimersByTimeAsync(5000)
    expect(updates).toEqual([{ values: { layer_a: 7.6 }, unavailableLayerIds: ['layer_b'], isPaused: false }])
  })

  it('counts an answer without values as a failure', async () => {
    const { updates, requests } = await startedService()

    move(10, 20)
    move(30, 20)
    requests[0].answer({ ok: true, status: 200, json: async () => ({}) })
    requests[1].answer(await resolvedFetch([2.2], ['b']))
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([{ values: { layer_b: 2.2 }, unavailableLayerIds: ['layer_a'], isPaused: false }])
  })

  it('aborts both requests for a new selection, with no error', async () => {
    const { service, updates, requests } = await startedService()

    move(10, 20)
    service.setSelectedLayers(['layer_a'])
    expect(requests.map(({ signal }) => signal.aborted)).toEqual([true, true, false])
    requests[2].answer(await serviceAnswer({ a: 7.6 }))
    await vi.advanceTimersByTimeAsync(500)
    expect(updates).toEqual([{ values: { layer_a: 7.6 }, unavailableLayerIds: [], isPaused: false }])
    expect(console.error).not.toHaveBeenCalled()
  })
})

describe('PointValueService: use by the app', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(getBatchedPointValueUrl).mockClear()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    inputHandlers.length = 0
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const VALUES: Record<string, number> = { a: 1.5, b: 2.5, a_variant: 3.5 }
  const requested = () =>
    vi.mocked(getBatchedPointValueUrl).mock.calls.map(([assetKeys, lon, lat]) => [assetKeys, lon, lat])
  const assetListLoads = () =>
    vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('assets.json')).length
  const settle = () => vi.advanceTimersByTimeAsync(500)

  // Answers the asset list, unless it fails, and a value for each asset requested.
  function stubServer({ assetList = true } = {}) {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('assets.json')) {
        return assetList
          ? Promise.resolve({ ok: true, status: 200, json: async () => ({ assets: Object.keys(VALUES) }) })
          : failedFetch(502)
      }
      const [assetKeys] = vi.mocked(getBatchedPointValueUrl).mock.lastCall!
      return resolvedFetch(assetKeys.map(key => VALUES[key]), assetKeys)
    }))
  }

  function newService() {
    const service = new PointValueService()
    const updates: PointValueCallbackData[] = []
    service.onValuesUpdate(data => updates.push(data))
    return { service, updates, indicator: (service as any).scanIndicator }
  }

  // A service reading the given layers, on a globe the cursor has not entered.
  async function startedService(layers: string[]) {
    stubServer()
    const context = newService()
    context.service.setViewer(makeFakeViewer() as any)
    context.service.start()
    context.service.setSelectedLayers(layers)
    await settle()
    return context
  }

  describe('subscriptions', () => {
    it('stop alone, even when ended twice', async () => {
      const { service, updates } = await startedService(['layer_a'])
      const removed = vi.fn()
      const end = service.onValuesUpdate(removed)
      end()
      end()
      move(10, 10)
      await settle()
      expect(removed).not.toHaveBeenCalled()
      expect(updates).toEqual([{ values: { layer_a: 1.5 }, unavailableLayerIds: [], isPaused: false }])
    })

    it('receive the values when another one throws', async () => {
      stubServer()
      const service = new PointValueService()
      service.setViewer(makeFakeViewer() as any)
      service.start()
      service.setSelectedLayers(['layer_a'])
      const failure = new Error('failed subscriber')
      service.onValuesUpdate(() => { throw failure })
      const updates: PointValueCallbackData[] = []
      service.onValuesUpdate(data => updates.push(data))

      move(10, 10)
      await settle()
      expect(updates).toEqual([{ values: { layer_a: 1.5 }, unavailableLayerIds: [], isPaused: false }])
      expect(console.error).toHaveBeenCalledExactlyOnceWith('Error in values update callback:', failure)
    })
  })

  describe('viewer', () => {
    it('is needed to start', async () => {
      stubServer()
      const { service } = newService()
      service.setViewer(null)
      service.start()
      expect(fetch).not.toHaveBeenCalled()

      service.setViewer(makeFakeViewer() as any)
      service.start()
      service.setSelectedLayers(['layer_a'])
      move(10, 10)
      await settle()
      expect(requested()).toEqual([[['a'], 10, 10]])
    })

    it('replaces the one before, whose input is no longer followed', async () => {
      const { service } = await startedService(['layer_a'])
      service.setViewer(makeFakeViewer() as any)
      expect(inputHandlers).toHaveLength(2)
      expect(inputHandlers[0].destroy).toHaveBeenCalledOnce()
      expect(inputHandlers[1].destroy).not.toHaveBeenCalled()
    })

    it('leaves nothing to read once removed', async () => {
      const { service, indicator } = await startedService(['layer_a'])
      move(10, 10)
      await settle()
      service.setViewer(null)
      indicator.hide.mockClear()
      service.setSelectedLayers(['layer_a', 'layer_b'])
      await settle()
      expect(requested()).toEqual([[['a'], 10, 10]])
      expect(indicator.hide).toHaveBeenCalled()
    })
  })

  describe('start and stop', () => {
    it('load the asset list once for two starts', async () => {
      const { service } = await startedService(['layer_a'])
      service.start()
      await settle()
      expect(assetListLoads()).toBe(1)
    })

    it('read nothing before the start and after the stop', async () => {
      stubServer()
      const { service, indicator } = newService()
      service.setViewer(makeFakeViewer() as any)
      service.setSelectedLayers(['layer_a'])
      move(10, 10)
      await settle()
      expect(requested()).toEqual([])
      expect(indicator.updatePosition).not.toHaveBeenCalled()

      service.start()
      service.stop()
      move(20, 20)
      await settle()
      expect(requested()).toEqual([])
      expect(indicator.updatePosition).not.toHaveBeenCalled()
    })

    it('hide the indicator once for two stops', async () => {
      const { service, indicator } = await startedService(['layer_a'])
      service.stop()
      service.stop()
      expect(indicator.hide).toHaveBeenCalledOnce()
    })

    it('read every layer without the asset list, and ask for it again at the next start', async () => {
      stubServer({ assetList: false })
      const { service, updates } = newService()
      service.setViewer(makeFakeViewer() as any)
      service.start()
      service.setSelectedLayers(['layer_a', 'layer_b'])
      await settle()
      expect(console.warn).toHaveBeenCalledExactlyOnceWith(
        'Failed to load the point index asset list:', new Error('HTTP 502: Bad Gateway')
      )
      move(10, 10)
      await settle()
      expect(updates).toEqual([{ values: { layer_a: 1.5, layer_b: 2.5 }, unavailableLayerIds: [], isPaused: false }])

      service.stop()
      service.start()
      expect(assetListLoads()).toBe(2)
    })
  })

  it('reads nothing while the globe is dragged', async () => {
    const { indicator } = await startedService(['layer_a'])
    inputActions.LEFT_DOWN({})
    expect(indicator.hide).toHaveBeenCalledOnce()
    move(10, 10)
    await settle()
    expect(requested()).toEqual([])
    expect(indicator.updatePosition).not.toHaveBeenCalled()

    inputActions.LEFT_UP({})
    move(20, 20)
    await settle()
    expect(requested()).toEqual([[['a'], 20, 20]])
    expect(indicator.updatePosition).toHaveBeenCalledExactlyOnceWith({ x: 20, y: 20 })
  })

  describe('mouse tracking', () => {
    const paused = { values: {}, unavailableLayerIds: [] as string[], isPaused: true }

    it('reports one pause when disabled twice', async () => {
      const { service, updates } = await startedService(['layer_a'])
      service.disableMouseTracking()
      service.disableMouseTracking()
      expect(updates).toEqual([paused])
    })

    it('does not read the same point again when enabled twice', async () => {
      const { service } = await startedService(['layer_a'])
      move(10, 10)
      await settle()
      service.enableMouseTracking()
      await settle()
      expect(requested()).toEqual([[['a'], 10, 10]])
    })

    it('reads nothing when it comes back before the cursor entered the globe', async () => {
      const { service, updates } = await startedService(['layer_a'])
      service.disableMouseTracking()
      service.enableMouseTracking()
      await settle()
      expect(requested()).toEqual([])
      expect(updates).toEqual([paused])
    })
  })

  it('requests a layer inside its bounds alone', async () => {
    const { service, updates } = await startedService(['layer_a', 'layer_b'])
    await service.setLayerBounds('layer_a', [0, 5, 15, 20])

    move(10, 10)
    await settle()
    move(10, 3)
    await settle()
    move(17, 10)
    await settle()
    expect(requested()).toEqual([[['a', 'b'], 10, 10], [['b'], 10, 3], [['b'], 17, 10]])
    expect(updates.at(-1)).toEqual({ values: { layer_b: 2.5 }, unavailableLayerIds: [], isPaused: false })
  })

  describe('file of a layer', () => {
    it('is requested once for two layers, which share its value', async () => {
      const { service, updates } = await startedService(['layer_a', 'layer_b'])
      service.updateActiveFilename('layer_b', 'a.tif')
      move(10, 10)
      await settle()
      expect(requested()).toEqual([[['a'], 10, 10]])
      expect(updates).toEqual([{ values: { layer_a: 1.5, layer_b: 1.5 }, unavailableLayerIds: [], isPaused: false }])
    })

    it('leaves both layers unavailable when it fails', async () => {
      const { service, updates } = await startedService(['layer_a', 'layer_b'])
      service.updateActiveFilename('layer_b', 'a.tif')
      vi.stubGlobal('fetch', vi.fn(() => failedFetch(404)))
      move(10, 10)
      await settle()
      expect(updates).toEqual([{ values: {}, unavailableLayerIds: ['layer_a', 'layer_b'], isPaused: false }])
    })

    it('is its default one again once the variant is cleared', async () => {
      const { service } = await startedService(['layer_a'])
      service.updateActiveFilename('layer_a', 'a_variant.tif')
      move(10, 10)
      await settle()
      service.clearActiveFilename('layer_a')
      move(20, 20)
      await settle()
      expect(requested()).toEqual([[['a_variant'], 10, 10], [['a'], 20, 20]])
    })
  })
})

describe('the globe while a scanner is open', () => {
  it('stays free to idle, since the indicator requests its own renders', () => {
    vi.stubGlobal('fetch', vi.fn(() => resolvedFetch([1])))
    const viewer = makeFakeViewer()
    const scene = { ...viewer.scene, requestRenderMode: true }
    const service = new PointValueService() as any
    service.setViewer({ ...viewer, scene })
    service.start()
    expect(scene.requestRenderMode).toBe(true)
    service.stop()
    expect(scene.requestRenderMode).toBe(true)
  })
})
