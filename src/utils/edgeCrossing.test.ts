import * as Cesium from 'cesium'
import { edgeCrossesPath, ringCrosses } from './edgeCrossing'

type Place = [lon: number, lat: number]
const at = ([lon, lat]: Place, height = 0) => Cesium.Cartesian3.fromDegrees(lon, lat, height, Cesium.Ellipsoid.MOON)
const crossesPath = (path: Place[], next: Place) => edgeCrossesPath(path.map(place => at(place)), at(next))
const crosses = (ring: Place[]) => ringCrosses(ring.map(place => at(place)))

/** Every vertex order that draws the same ring. */
const sameRings = (ring: Place[]) => ring.flatMap((_, i) => {
  const turned = [...ring.slice(i), ...ring.slice(0, i)]
  return [turned, [...turned].reverse()]
})

describe('a new edge', () => {
  const hook: Place[] = [[10, 0], [20, 0], [20, 5]]

  it.each<[string, Place[], Place, boolean]>([
    ['crosses an earlier edge', hook, [15, -5], true],
    ['stays on one side of the earlier edges', hook, [15, 3], false],
    ['stops just before an earlier edge', hook, [15, 0.001], false],
    ['goes straight on from the last edge', hook, [20, 8], false],
    ['goes back along the last edge', hook, [20, 3], true],
    ['goes back past the start of the last edge', [[10, 0], [20, 0]], [5, 0], true],
    ['ends on an earlier edge', hook, [15, 0], true],
    ['ends on a slanted earlier edge', [[10, 0], [-10, 0], [-10, 20]], [0, 0], true],
    ['ends on the first vertex', hook, [10, 0], true],
    ['passes through the first vertex', hook, [0, -4.965], false],
    ['crosses over 180 degrees', [[175, 0], [-175, 0], [-175, 5]], [179, -5], true],
    ['stays clear over 180 degrees', [[175, 0], [-175, 0], [-175, 5]], [179, 5], false],
    ['passes over a pole and crosses', [[0, 80], [180, 80], [-90, 70]], [90, 80], true],
    ['passes beside a pole', [[0, 80], [90, 80], [180, 80]], [-90, 80], false],
    ['lies where the great circles cross on the other side of the globe', [[-10, 0], [10, 0], [170, -10]], [170, 10], false],
  ])('that %s', (_, path, next, expected) => {
    expect(crossesPath(path, next)).toBe(expected)
  })

  it('crosses nothing as the first one', () => {
    expect(crossesPath([], [10, 0])).toBe(false)
    expect(crossesPath([[10, 0]], [20, 0])).toBe(false)
  })

  it('cannot end a millimeter from its start', () => {
    const millimeter = 3.3e-8
    expect(crossesPath([[10, 0]], [10 + millimeter, 0])).toBe(true)
    expect(crossesPath([[10, 0], [20, 0]], [20 + millimeter, 0])).toBe(true)
  })

  it('ends on an edge that it meets halfway, off the equator', () => {
    const path = [at([10, 20]), at([40, 50]), at([60, 10])]
    const middle = Cesium.Cartesian3.midpoint(
      Cesium.Cartesian3.normalize(path[0], new Cesium.Cartesian3()), Cesium.Cartesian3.normalize(path[1], new Cesium.Cartesian3()), new Cesium.Cartesian3())
    expect(edgeCrossesPath(path, middle)).toBe(true)
  })
})

describe('a ring', () => {
  it.each<[string, Place[], boolean]>([
    ['a triangle', [[10, 0], [20, 0], [20, 5]], false],
    ['a square', [[10, 0], [20, 0], [20, 10], [10, 10]], false],
    ['a square with a vertex halfway along an edge', [[10, 0], [15, 0], [20, 0], [20, 10], [10, 10]], false],
    ['a notch', [[10, 0], [20, 0], [20, 10], [15, 3], [10, 10]], false],
    ['a figure eight', [[10, 0], [20, 0], [10, 10], [20, 10]], true],
    ['a star', [[0, 10], [6, -8], [-9.5, 3], [9.5, 3], [-6, -8]], true],
    ['a vertex on another edge', [[10, 0], [20, 0], [20, 10], [15, 0], [10, 10]], true],
    ['two vertices at one place', [[10, 0], [15, 5], [20, 0], [20, 10], [15, 5], [10, 10]], true],
    ['a ring around a pole', [[0, 80], [90, 75], [180, 80], [-90, 60]], false],
    ['a ring around a pole with two vertices swapped', [[0, 80], [180, 80], [90, 75], [-90, 60]], true],
    ['a square over 180 degrees', [[170, -5], [-170, -5], [-170, 5], [170, 5]], false],
    ['a figure eight over 180 degrees', [[170, -5], [-170, -5], [170, 5], [-170, 5]], true],
    ['a square wider than half the globe', [[0, -30], [90, -30], [180, -30], [-90, -30]], false],
    ['a figure eight 160 degrees wide', [[-80, -20], [80, -20], [-80, 20], [80, 20]], true],
    ['nothing', [], false],
  ])('tells whether %s crosses itself, from every vertex and in both directions', (_, ring, expected) => {
    expect([ring, ...sameRings(ring)].map(crosses)).toEqual(Array(2 * ring.length + 1).fill(expected))
  })

  it('is checked down to a few centimeters', () => {
    const tiny = (ring: Place[]) => ring.map(([x, y]): Place => [23.47 + x * 1e-6, 41.2 + y * 1e-6])
    expect(crosses(tiny([[0, 0], [2, 0], [2, 2], [0, 2]]))).toBe(false)
    expect(crosses(tiny([[0, 0], [2, 0], [0, 2], [2, 2]]))).toBe(true)
  })

  it('is checked on the ground, whatever the height of the terrain', () => {
    const heights = [0, 5000, -4000, 8000]
    const rise = (ring: Place[]) => ring.map((place, i) => at(place, heights[i]))
    expect(ringCrosses(rise([[10, 0], [20, 0], [20, 10], [10, 10]]))).toBe(false)
    expect(ringCrosses(rise([[10, 0], [20, 0], [10, 10], [20, 10]]))).toBe(true)
  })
})
