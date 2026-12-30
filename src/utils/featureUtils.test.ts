// @vitest-environment node
import * as Cesium from 'cesium'
import type { Feature } from 'components/navigation/FeaturesSection/types'
import { flyToFeature } from './featureUtils'

const { MOON } = Cesium.Ellipsoid
const deg = (lon: number, lat: number, height = 0) => Cesium.Cartographic.fromDegrees(lon, lat, height)

const feature = (type: Feature['type'], metadata: Partial<Feature['metadata']>): Feature => ({
  id: 'f', type, name: 'F', entity: {} as Cesium.Entity, color: '#fff',
  metadata: { createdAt: new Date(0), ...metadata }, inspectorOpen: false, visible: true,
})

const FOV = Cesium.Math.toRadians(60)

/** The flight to a feature: the camera's place in degrees, its height in meters and the options given to Cesium. */
function flight(shape: Feature, frustum: object = new Cesium.PerspectiveFrustum({ fov: FOV, aspectRatio: 1.5 }), duration?: number) {
  const flyTo = vi.fn()
  flyToFeature({ camera: { frustum, flyTo } } as unknown as Cesium.CesiumWidget, shape, duration)
  if (!flyTo.mock.calls.length) return null
  const [options] = flyTo.mock.calls[0]
  const { longitude, latitude, height } = MOON.cartesianToCartographic(options.destination)
  return { lon: Cesium.Math.toDegrees(longitude), lat: Cesium.Math.toDegrees(latitude), height, options }
}

/** The largest angle between straight down and a vertex, seen from the camera. */
const widestAngle = (camera: Cesium.Cartesian3, positions: Cesium.Cartographic[]) =>
  Math.max(...positions.map(position => Cesium.Cartesian3.angleBetween(
    Cesium.Cartesian3.negate(camera, new Cesium.Cartesian3()),
    Cesium.Cartesian3.subtract(MOON.cartographicToCartesian(position), camera, new Cesium.Cartesian3()))))

it('flies to a point, looking down with north up', () => {
  const { lon, lat, height, options } = flight(feature('point', { position: deg(12, -34, 2500) }))!
  expect([lon, lat]).toEqual([expect.closeTo(12), expect.closeTo(-34)])
  expect(height).toBeCloseTo(3500, 3)
  expect(options).toMatchObject({ orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 }, duration: 1 })
})

it('flies for the duration it is given', () => {
  expect(flight(feature('point', { position: deg(0, 0) }), undefined, 3)!.options.duration).toBe(3)
})

it.each<[string, Feature['type'], 'center' | 'centerPosition']>([
  ['a circle never moved', 'circle', 'centerPosition'],
  ['a moved circle', 'circle', 'center'],
  ['a two-point circle', 'two-point-circle', 'centerPosition'],
  ['a three-point circle', 'three-point-circle', 'centerPosition'],
])('flies to %s', (_, type, key) => {
  const { lon, lat, height } = flight(feature(type, { [key]: deg(170, 88), radius: 50_000 }))!
  expect([lon, lat]).toEqual([expect.closeTo(170), expect.closeTo(88)])
  expect(height).toBeCloseTo((2 * Math.SQRT2 * 50_000) / Math.tan(FOV / 2), 0)
})

it('flies to where a circle was moved', () => {
  const { lon } = flight(feature('circle', { center: deg(20, 0), centerPosition: deg(5, 0), radius: 1000 }))!
  expect(lon).toBeCloseTo(20)
})

it.each<[string, Feature['type'], Cesium.Cartographic[], number, number]>([
  ['a line', 'line', [deg(10, 0), deg(20, 0)], 15, 0],
  ['a line across 180 degrees', 'line', [deg(175, 0), deg(-175, 0)], 180, 0],
  ['a polygon across 180 degrees', 'polygon', [deg(170, -5), deg(-170, -5), deg(-170, 5), deg(170, 5)], 180, 0],
])('flies to the middle of %s and shows all of it', (_, type, positions, middleLon, middleLat) => {
  const { lon, lat, options } = flight(feature(type, { positions }))!
  // -180 and 180 are the same place.
  expect(Cesium.Math.toDegrees(Cesium.Math.negativePiToPi(Cesium.Math.toRadians(lon - middleLon)))).toBeCloseTo(0)
  expect(lat).toBeCloseTo(middleLat)
  expect(widestAngle(options.destination, positions)).toBeLessThan(FOV / 2)
})

it('flies to the pole inside a polygon and shows all of it', () => {
  const positions = [deg(0, -82), deg(90, -82), deg(180, -82), deg(-90, -82)]
  const { lat, options } = flight(feature('polygon', { positions }))!
  expect(lat).toBeCloseTo(-90)
  expect(widestAngle(options.destination, positions)).toBeLessThan(FOV / 2)
})

it('starts from the mean height of the vertices', () => {
  const { height } = flight(feature('line', { positions: [deg(10, 0, 4000), deg(10, 0, 6000)] }))!
  // Each vertex is 1 km from the middle.
  expect(height).toBeCloseTo(5000 + 2000 / Math.tan(FOV / 2), 0)
})

it('takes a view of 60 degrees for a camera that gives none', () => {
  const circle = feature('circle', { center: deg(0, 0), radius: 50_000 })
  expect(flight(circle, new Cesium.OrthographicFrustum())!.height).toBeCloseTo(flight(circle)!.height, 3)
})

it('stays in place without a viewer or a position', () => {
  expect(() => flyToFeature(null, feature('point', { position: deg(0, 0) }))).not.toThrow()
  expect(flight(feature('polygon', {}))).toBeNull()
  expect(flight(feature('circle', { radius: 1000 }))).toBeNull()
})
