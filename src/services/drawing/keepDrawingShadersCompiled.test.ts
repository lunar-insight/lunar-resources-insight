import * as Cesium from 'cesium'
import { keepDrawingShadersCompiled } from './keepDrawingShadersCompiled'
import { at, fakeGlobe } from '../globeTestUtils'

const { idle } = vi.hoisted(() => ({ idle: { tasks: [] as (() => void)[] } }))
vi.mock('utils/idle', () => ({
  runWhenIdle: (task: () => void) => {
    idle.tasks.push(task)
    return () => { idle.tasks = idle.tasks.filter(other => other !== task) }
  },
}))

// The renders after which a primitive that is never ready is given up.
const MAX_RENDERS = 120
const STEP_COUNT = 9

function globe() {
  const { viewer, groundPrimitives } = fakeGlobe()
  const labels: Cesium.LabelCollection[] = []
  Object.assign(viewer.scene, {
    canvas: viewer.canvas,
    primitives: { add: (collection: Cesium.LabelCollection) => { labels.push(collection); return collection } },
    getHeight: (): number => 0,
    updateHeight: () => () => {},
    frameState: { mode: Cesium.SceneMode.SCENE3D },
  })
  viewer.camera.pickEllipsoid.mockReturnValue(at(10, 20))
  const moveEnd = new Cesium.Event()
  Object.assign(viewer.camera, { moveEnd })
  const added = () => [...labels, ...groundPrimitives] as { show: boolean }[]
  /** Runs the steps due in idle time, each until it is drawn. */
  const runIdle = (steps = 1) => {
    for (let i = 0; i < steps; i++) {
      idle.tasks.shift()?.()
      for (let render = 0; render < MAX_RENDERS; render++) viewer.scene.postRender.raiseEvent()
    }
  }
  return { viewer, groundPrimitives, labels, added, runIdle, moveEnd }
}

beforeEach(() => { idle.tasks = [] })

it('draws one thing per idle period, and hides it before the next', () => {
  const { viewer, added, runIdle } = globe()
  keepDrawingShadersCompiled(viewer)
  expect(added()).toHaveLength(0)
  for (let step = 1; step <= STEP_COUNT; step++) {
    expect(idle.tasks).toHaveLength(1)
    runIdle()
    expect(added()).toHaveLength(step)
    expect(added().every(primitive => !primitive.show)).toBe(true)
  }
  expect(idle.tasks).toHaveLength(0)
  expect(viewer.scene.postRender.numberOfListeners).toBe(0)
})

it('draws what the app and Cesium draw for a shape, unseen', () => {
  const { viewer, groundPrimitives, labels, runIdle } = globe()
  keepDrawingShadersCompiled(viewer)
  runIdle(STEP_COUNT)

  const [label] = labels.map(collection => collection.get(0))
  expect([label.fillColor.alpha, label.outlineColor.alpha]).toEqual([0, 0])
  expect(label.style).toBe(Cesium.LabelStyle.FILL_AND_OUTLINE)
  expect(label.heightReference).toBe(Cesium.HeightReference.CLAMP_TO_GROUND)

  const own = ['color']
  const ofEntity = ['show', 'distanceDisplayCondition', 'color']
  const all = [...groundPrimitives] as any[]
  expect(all.every(({ geometryInstances }) => geometryInstances.attributes.color.value[3] === 0)).toBe(true)
  const describe = ({ geometryInstances, allowPicking }: any) => [Object.keys(geometryInstances.attributes), allowPicking]
  const lines = all.filter(primitive => primitive instanceof Cesium.GroundPolylinePrimitive)
  expect(lines.map(describe)).toEqual([[own, false], [ofEntity, true]])
  const fills = all.filter(primitive => primitive instanceof Cesium.GroundPrimitive) as any[]
  expect(fills.map(fill => [fill.geometryInstances.geometry._semiMajorAxis, fill.appearance.flat, ...describe(fill)])).toEqual(
    [1_000, 300_000].flatMap(radius => [
      [radius, false, ofEntity, true],
      [radius, true, own, false],
      [radius, true, ofEntity, true],
    ]))
})

it('stops, and goes on from there at the next call', () => {
  const { viewer, added, runIdle } = globe()
  const stop = keepDrawingShadersCompiled(viewer)
  runIdle(2)
  stop()
  expect(idle.tasks).toHaveLength(0)

  keepDrawingShadersCompiled(viewer)
  // The steps already done draw nothing.
  runIdle(2)
  expect(added()).toHaveLength(2)
  runIdle(STEP_COUNT - 2)
  expect(added()).toHaveLength(STEP_COUNT)
})

it('stops after the step being drawn', () => {
  const { viewer, added, runIdle } = globe()
  const stop = keepDrawingShadersCompiled(viewer)
  idle.tasks.shift()()
  stop()
  runIdle()
  expect(idle.tasks).toHaveLength(0)
  expect(added()).toHaveLength(1)
})

it('waits for the camera to stop with the globe in the center, then goes on', () => {
  const { viewer, added, runIdle, moveEnd } = globe()
  keepDrawingShadersCompiled(viewer)
  runIdle(2)

  viewer.camera.pickEllipsoid.mockReturnValue(undefined)
  runIdle()
  moveEnd.raiseEvent()
  runIdle()
  expect(added()).toHaveLength(2)
  expect(idle.tasks).toHaveLength(0)
  expect(moveEnd.numberOfListeners).toBe(1)

  viewer.camera.pickEllipsoid.mockReturnValue(at(10, 20))
  moveEnd.raiseEvent()
  // Still in idle time, so a new camera move is not held up.
  expect(added()).toHaveLength(2)
  runIdle(STEP_COUNT - 2)
  expect(added()).toHaveLength(STEP_COUNT)
  expect(moveEnd.numberOfListeners).toBe(0)
})

it('stops while it waits for the globe', () => {
  const { viewer, runIdle, moveEnd } = globe()
  viewer.camera.pickEllipsoid.mockReturnValue(undefined)
  const stop = keepDrawingShadersCompiled(viewer)
  runIdle()
  stop()
  expect(moveEnd.numberOfListeners).toBe(0)
  expect(idle.tasks).toHaveLength(0)
})
