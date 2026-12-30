import * as Cesium from 'cesium'
import { at, degreesOf } from '../services/globeTestUtils'
import { globeRotation } from './globeRotation'

it('takes the first point to the second', () => {
  expect(degreesOf(globeRotation(at(10, 20), at(-120, -60))(at(10, 20)))).toEqual([-120, -60])
})

it('turns around the axis at right angles to both points', () => {
  const alongEquator = globeRotation(at(0, 0), at(40, 0))
  expect(degreesOf(alongEquator(at(5, 30)))).toEqual([45, 30])
  expect(degreesOf(alongEquator(at(0, 90)))[1]).toBe(90)
})

it('keeps the points in place between a point and itself', () => {
  const moved = globeRotation(at(10, 20), at(10, 20))(at(12, 25))
  expect(Cesium.Cartesian3.distance(moved, at(12, 25))).toBeLessThan(0.001)
})

it('keeps the distances and the heights, and uses only the directions of the two points', () => {
  const high = Cesium.Cartesian3.fromDegrees(3, 4, 5000, Cesium.Ellipsoid.MOON)
  const rotate = globeRotation(Cesium.Cartesian3.fromDegrees(0, 0, -3000, Cesium.Ellipsoid.MOON), at(100, 70))
  expect(Cesium.Ellipsoid.MOON.cartesianToCartographic(rotate(high)).height).toBeCloseTo(5000, 3)
  expect(Cesium.Cartesian3.distance(rotate(high), rotate(at(-3, 8)))).toBeCloseTo(Cesium.Cartesian3.distance(high, at(-3, 8)), 3)
})
