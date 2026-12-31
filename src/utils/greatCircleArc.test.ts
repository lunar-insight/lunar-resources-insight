import * as Cesium from 'cesium'
import { greatCircleArc } from './greatCircleArc'

const at = (lon: number, lat: number) => Cesium.Cartesian3.fromDegrees(lon, lat, 0, Cesium.Ellipsoid.MOON)
const degreesOf = (direction: Cesium.Cartesian3) => {
  const { longitude, latitude } = Cesium.Cartographic.fromCartesian(
    Cesium.Cartesian3.multiplyByScalar(direction, 1737400, new Cesium.Cartesian3()), Cesium.Ellipsoid.MOON)
  return [longitude, latitude].map(Cesium.Math.toDegrees)
}
const nearest = (start: Cesium.Cartesian3, end: Cesium.Cartesian3, target: Cesium.Cartesian3) => {
  const arc = greatCircleArc(start, end)
  return degreesOf(arc.directionAt(arc.nearestTo(target)))
}

it('goes from one position to the other', () => {
  const arc = greatCircleArc(at(10, 0), at(40, 0))
  expect(Cesium.Math.toDegrees(arc.length)).toBeCloseTo(30, 9)
  expect(degreesOf(arc.directionAt(0))[0]).toBeCloseTo(10, 9)
  expect(degreesOf(arc.directionAt(arc.length))[0]).toBeCloseTo(40, 9)
})

it.each([
  ['beside the arc', [20, 5], [20, 0]],
  ['before its start', [5, 3], [10, 0]],
  ['past its end', [50, -3], [40, 0]],
])('finds the nearest point to a position %s', (_, [lon, lat], [nearLon, nearLat]) => {
  const place = nearest(at(10, 0), at(40, 0), at(lon, lat))
  expect(place[0]).toBeCloseTo(nearLon, 9)
  expect(place[1]).toBeCloseTo(nearLat, 9)
})

it('follows the shortest path across 180 degrees and over a pole', () => {
  expect(Math.abs(nearest(at(170, 0), at(-170, 0), at(180, 4))[0])).toBeCloseTo(180, 9)
  expect(nearest(at(0, 80), at(180, 80), at(90, 89))[1]).toBeCloseTo(90, 5)
})

it('stays on two equal positions', () => {
  const arc = greatCircleArc(at(10, 0), at(10, 0))
  expect(arc.length).toBe(0)
  expect(arc.nearestTo(at(30, 5))).toBe(0)
})
