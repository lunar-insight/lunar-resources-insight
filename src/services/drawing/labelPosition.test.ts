import * as Cesium from 'cesium'
import { DrawingUtils } from './DrawingUtils'
import { lineLabelPosition, polygonLabelPosition } from './labelPosition'
import { at, degreesOf } from '../globeTestUtils'

const { MOON } = Cesium.Ellipsoid
type Corners = [number, number][]
const positions = (corners: Corners) => corners.map(corner => at(...corner))
const angleBetween = (a: Cesium.Cartesian3, b: Cesium.Cartesian3) => Cesium.Math.toDegrees(Cesium.Cartesian3.angleBetween(a, b))

describe('the label of a polygon', () => {
  it.each<[string, Corners, [number, number]]>([
    ['a square', [[10, -2], [14, -2], [14, 2], [10, 2]], [12, 0]],
    ['a square with most of its corners on one side', [[10, -2], [14, -2], [14, -1], [14, 0], [14, 1], [14, 2], [10, 2]], [12, 0]],
    ['a square drawn clockwise', [[10, 2], [14, 2], [14, -2], [10, -2]], [12, 0]],
    ['a square over 180 degrees', [[178, -2], [-178, -2], [-178, 2], [178, 2]], [180, 0]],
    ['a square around the north pole', [[0, 85], [90, 85], [180, 85], [-90, 85]], [0, 90]],
  ])('is at the center of %s', (_, corners, center) => {
    expect(angleBetween(polygonLabelPosition(positions(corners)), at(...center))).toBeLessThan(0.01)
  })

  it.each<[string, Corners]>([
    ['a U', [[0, 0], [10, 0], [10, 10], [8, 10], [8, 1], [3, 1], [3, 10], [0, 10]]],
    ['a U whose right arm is the widest', [[0, 0], [10, 0], [10, 10], [7, 10], [7, 1], [2, 1], [2, 10], [0, 10]]],
    ['a C', [[0, 0], [10, 0], [10, 2], [1, 2], [1, 8], [10, 8], [10, 10], [0, 10]]],
    ['a C over 180 degrees', [[175, 0], [-175, 0], [-175, 2], [176, 2], [176, 8], [-175, 8], [-175, 10], [175, 10]]],
    ['a crescent', [[0, 0], [5, 4], [10, 0], [5, 5]]],
    ['two parts that cross, one larger than the other', [[0, 0], [10, 10], [10, 0], [0, 12]]],
  ])('is inside %s', (_, corners) => {
    const polygon = positions(corners)
    expect(DrawingUtils.isInside(polygonLabelPosition(polygon), polygon, MOON)).toBe(true)
  })

  it('is in the middle of the widest arm of a U', () => {
    const widestOnTheLeft = polygonLabelPosition(positions([[0, 0], [10, 0], [10, 10], [8, 10], [8, 1], [3, 1], [3, 10], [0, 10]]))
    const widestOnTheRight = polygonLabelPosition(positions([[0, 0], [10, 0], [10, 10], [7, 10], [7, 1], [2, 1], [2, 10], [0, 10]]))
    expect(degreesOf(widestOnTheLeft)[0]).toBeCloseTo(1.5, 1)
    expect(degreesOf(widestOnTheRight)[0]).toBeCloseTo(8.5, 1)
  })

  it('is at the center of a polygon a few meters wide', () => {
    const label = polygonLabelPosition(positions([[10, 0], [10.0001, 0], [10.0001, 0.0001], [10, 0.0001]]))
    expect(Cesium.Cartesian3.distance(label, at(10.00005, 0.00005))).toBeLessThan(0.01)
  })

  it('is on the ellipsoid, whatever the height of the corners', () => {
    const corners = [[10, 0], [20, 0], [20, 5]].map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat, 5000, MOON))
    expect(MOON.cartesianToCartographic(polygonLabelPosition(corners)).height).toBeCloseTo(0, 3)
  })
})

describe('the label of a line', () => {
  it.each<[string, Corners, [number, number]]>([
    ['one segment', [[10, 0], [20, 0]], [15, 0]],
    ['a short segment and a long one', [[0, 0], [2, 0], [10, 0]], [5, 0]],
    ['a bent line', [[0, 0], [10, 0], [10, 4]], [7, 0]],
    ['two equal segments', [[0, 0], [10, 0], [10, 10]], [10, 0]],
    ['a line over 180 degrees', [[170, 0], [-170, 0]], [180, 0]],
    ['a line over the north pole', [[0, 80], [180, 80]], [0, 90]],
    ['a line whose points are at one place', [[10, 0], [10, 0]], [10, 0]],
  ])('is halfway along %s', (_, vertices, middle) => {
    expect(angleBetween(lineLabelPosition(positions(vertices)), at(...middle))).toBeLessThan(1e-5)
  })

  it('is on the ellipsoid, whatever the height of the vertices', () => {
    const vertices = [10, 20].map(lon => Cesium.Cartesian3.fromDegrees(lon, 0, 5000, MOON))
    expect(MOON.cartesianToCartographic(lineLabelPosition(vertices)).height).toBeCloseTo(0, 3)
  })
})
