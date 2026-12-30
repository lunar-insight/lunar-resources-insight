import * as Cesium from 'cesium'
import { showUntilBuilt } from './showUntilBuilt'
import { at, BoundingSphereState, circleEntity, degreesOf, fakeGlobe, polygonEntity, standInsOf } from '../globeTestUtils'

const { PENDING, DONE } = BoundingSphereState
const CORNERS = [at(10, 0), at(20, 0), at(20, 5)]
const CYAN = [0, 255, 255, 128]
const RED = [255, 0, 0, 128]

const fill = (color: Cesium.Color) => new Cesium.ColorMaterialProperty(color.withAlpha(0.5))
const instanceOf = (standIn: Cesium.GroundPrimitive) => standIn.geometryInstances as any

function shown(shape: Cesium.Entity) {
  const globe = fakeGlobe()
  ;(shape.polygon ?? shape.ellipse).material = fill(Cesium.Color.CYAN)
  globe.viewer.entities.add(shape)
  showUntilBuilt(globe.viewer, shape)
  const render = () => globe.viewer.scene.postRender.raiseEvent()
  return { ...globe, shape, render, standIns: () => standInsOf(globe.groundPrimitives) }
}

afterEach(() => { vi.restoreAllMocks() })

it('has the shape and the color of a polygon', () => {
  const [standIn] = shown(polygonEntity(CORNERS)).standIns()
  const { geometry, attributes } = instanceOf(standIn)
  expect(geometry._polygonHierarchy.positions.map(degreesOf)).toEqual([[10, 0], [20, 0], [20, 5]])
  expect([...attributes.color.value]).toEqual(CYAN)
  // Coarser than Cesium's 1 degree, for a polygon over most of the near side.
  expect(Cesium.Math.toDegrees(geometry._granularity)).toBeCloseTo(4)
  // Built during the render, and left out of picking.
  expect(standIn.asynchronous).toBe(false)
  expect(standIn.allowPicking).toBe(false)
})

it('has the center and the radius of a circle', () => {
  const [standIn] = shown(circleEntity(at(10, 0), 30000)).standIns()
  const { geometry } = instanceOf(standIn)
  expect(degreesOf(geometry._center)).toEqual([10, 0])
  expect([geometry._semiMajorAxis, geometry._semiMinorAxis]).toEqual([30000, 30000])
})

it('stays until the fill is built', () => {
  const { shape, viewer, fillState, render, standIns } = shown(polygonEntity(CORNERS))
  const [standIn] = standIns()
  render()
  render()
  expect(standIns()).toEqual([standIn])
  expect(fillState).toHaveBeenLastCalledWith(shape, expect.any(Cesium.BoundingSphere))
  expect(viewer.scene.requestRender).not.toHaveBeenCalled()

  fillState.mockReturnValue(DONE)
  render()
  expect(standIns()).toEqual([])
  expect(viewer.scene.requestRender).toHaveBeenCalledOnce()
  expect(viewer.scene.postRender.numberOfListeners).toBe(0)
})

it('goes away with a shape removed before its fill is built', () => {
  const { shape, viewer, fillState, render, standIns } = shown(polygonEntity(CORNERS))
  viewer.entities.remove(shape)
  render()
  expect(standIns()).toEqual([])
  expect(fillState(shape)).toBe(PENDING)
})

it('takes the new color of the shape', () => {
  const attributes = { color: new Uint8Array(CYAN) }
  vi.spyOn(Cesium.GroundPrimitive.prototype, 'getGeometryInstanceAttributes').mockReturnValue(attributes)
  const { shape, viewer, render } = shown(polygonEntity(CORNERS))
  shape.polygon.material = fill(Cesium.Color.RED)
  render()
  render()
  expect([...attributes.color]).toEqual(RED)
  expect(viewer.scene.requestRender).toHaveBeenCalledOnce()
})
