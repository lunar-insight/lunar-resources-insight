import * as Cesium from 'cesium'
import { at } from '../services/globeTestUtils'
import { applyLunarTerrainBounds, LUNAR_MAX_TERRAIN_HEIGHT } from './lunarTerrainBounds'

it('gives every tile bounds covering the whole Moon', async () => {
  applyLunarTerrainBounds()
  const table = (Cesium as any).ApproximateTerrainHeights
  await table.initialize()

  // The Earth table puts this spot between -114 and 1,703 m, missing the Moon's -956 m.
  const rectangle = Cesium.Rectangle.fromDegrees(-50.55, 22.53, -50.45, 22.63)
  const { minimumTerrainHeight, maximumTerrainHeight } = table.getMinimumMaximumHeights(rectangle, Cesium.Ellipsoid.MOON)
  expect(minimumTerrainHeight).toBeLessThanOrEqual(-10_000)
  expect(maximumTerrainHeight).toBe(LUNAR_MAX_TERRAIN_HEIGHT)
  expect(table.initialized).toBe(true)
})

it('builds the ground lines on the main thread, where these bounds apply', () => {
  applyLunarTerrainBounds()
  // Applied again with each new viewer.
  applyLunarTerrainBounds()
  const line = new Cesium.GroundPolylinePrimitive()
  expect(line.asynchronous).toBe(true)
  ;(line as any).update({})
  expect(line.asynchronous).toBe(false)
})

it('leaves out a line that Cesium cannot build, without an error in the render', () => {
  applyLunarTerrainBounds()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const line = new Cesium.GroundPolylinePrimitive({
    // Two opposite points, which many shortest paths join.
    geometryInstances: new Cesium.GeometryInstance({
      geometry: new Cesium.GroundPolylineGeometry({ positions: [at(0, -90), at(0, 90)] }),
    }),
    appearance: new Cesium.PolylineMaterialAppearance(),
  }) as any
  const frame = { mapProjection: new Cesium.GeographicProjection(Cesium.Ellipsoid.MOON), context: {} }
  expect(() => line.update(frame)).not.toThrow()
  expect(warn).toHaveBeenCalledTimes(1)

  line.update(frame)
  expect(warn).toHaveBeenCalledTimes(1)
  warn.mockRestore()
})
