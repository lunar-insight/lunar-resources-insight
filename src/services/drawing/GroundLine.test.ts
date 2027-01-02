import * as Cesium from 'cesium'
import { GroundLine } from './GroundLine'
import { at, fakeGlobe, groundLines, lineColors } from '../globeTestUtils'

it('draws one line on the ground, replaced at each move', () => {
  const { viewer, groundPrimitives } = fakeGlobe()
  const line = new GroundLine(viewer.scene)
  expect(groundPrimitives.size).toBe(0)

  line.moveTo([at(10, 0), at(20, 0)])
  line.moveTo([at(10, 0), at(25, 5), at(30, 0)])
  expect(groundLines(groundPrimitives)).toEqual([[[10, 0], [25, 5], [30, 0]]])
  expect(viewer.scene.requestRender).toHaveBeenCalledTimes(2)

  line.remove()
  expect(groundPrimitives.size).toBe(0)
  expect(viewer.scene.requestRender).toHaveBeenCalledTimes(3)
})

it('stays until the line of a new entity is drawn, then goes', () => {
  const { viewer, groundPrimitives } = fakeGlobe()
  const { postRender } = viewer.scene
  const line = new GroundLine(viewer.scene)
  line.moveTo([at(10, 0), at(20, 0)])
  line.removeOnceReplaced()

  postRender.raiseEvent()
  expect(groundPrimitives.size).toBe(1)
  postRender.raiseEvent()
  expect(groundPrimitives.size).toBe(0)
  expect(postRender.numberOfListeners).toBe(0)
})

it('draws nothing through one point', () => {
  const { viewer, groundPrimitives } = fakeGlobe()
  new GroundLine(viewer.scene).moveTo([at(10, 0)])
  expect(groundPrimitives.size).toBe(0)
})

it('is built on its first frame, in its color, and is not picked', () => {
  const { viewer, groundPrimitives } = fakeGlobe()
  const groundLine = new GroundLine(viewer.scene, Cesium.Color.RED)
  groundLine.moveTo([at(10, 0), at(20, 0)])
  const [line] = groundPrimitives as Set<Cesium.GroundPolylinePrimitive>
  expect(line.asynchronous).toBe(false)
  expect(line.allowPicking).toBe(false)
  expect([...(line.geometryInstances as Cesium.GeometryInstance).attributes.color.value]).toEqual([255, 0, 0, 255])

  const colorNow = () => [...lineColors(groundPrimitives)]
  groundLine.moveTo([at(10, 0), at(20, 0)], Cesium.Color.BLUE)
  expect(colorNow()).toEqual(['#0000ff'])
  groundLine.moveTo([at(10, 0), at(20, 0)])
  expect(colorNow()).toEqual(['#ff0000'])
})
