import { act, renderHook } from '@testing-library/react'
import * as Cesium from 'cesium'
import { ViewerProvider, useViewer } from './ViewerContext'
import { FeaturesProvider, useFeaturesContext } from './FeaturesContext'
import { LineMaterial } from 'services/drawing/LineMaterial'
import { Feature } from 'components/navigation/FeaturesSection/types'
import { at, circleEntity, fakeGlobe, polygonEntity } from '../../services/globeTestUtils'
import { formatCoordinateFeatureName } from 'utils/featurePointNaming'

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <ViewerProvider>
    <FeaturesProvider>{children}</FeaturesProvider>
  </ViewerProvider>
)

const makeFeature = (overrides: Partial<Feature>): Feature => ({
  id: 'feature-1',
  type: 'point',
  name: 'unnamed',
  entity: {} as Cesium.Entity,
  color: '#00FFFFFF',
  metadata: { createdAt: new Date() },
  inspectorOpen: false,
  visible: true,
  ...overrides,
})

describe('addFeature', () => {
  it('ignores a feature whose id is already listed', () => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })
    const line = makeFeature({ id: 'line-1', type: 'line', name: 'Line 1' })

    act(() => result.current.addFeature(line))
    act(() => result.current.addFeature({ ...line, name: 'Line 2' }))

    expect(result.current.features).toHaveLength(1)
    expect(result.current.features[0].name).toBe('Line 1')
  })

  it('keeps the first of two adds in one batch', () => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })
    const line = makeFeature({ id: 'line-1', type: 'line' })

    act(() => {
      result.current.addFeature(line)
      result.current.addFeature(line)
    })

    expect(result.current.features).toHaveLength(1)
  })

  it('adds features with different ids', () => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })

    act(() => {
      result.current.addFeature(makeFeature({ id: 'a' }))
      result.current.addFeature(makeFeature({ id: 'b' }))
    })

    expect(result.current.features.map(f => f.id)).toEqual(['a', 'b'])
  })
})

describe('updateFeaturePosition', () => {
  it('renames a coordinate-origin point to match its new position, when still auto-named', () => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })

    act(() => result.current.addFeature(makeFeature({
      name: formatCoordinateFeatureName(-11.36, -43.31),
      metadata: { createdAt: new Date(), sourceId: 'coordinate--43.310000--11.360000', autoNamedFromCoordinate: true },
    })))

    const newPosition = Cesium.Cartographic.fromDegrees(12.5, 34.25)
    act(() => result.current.updateFeaturePosition('feature-1', newPosition))

    expect(result.current.features[0].name).toBe(formatCoordinateFeatureName(12.5, 34.25))
  })

  it('clears the sourceId link so the search dropdown offers to save it again', () => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })

    act(() => result.current.addFeature(makeFeature({
      name: formatCoordinateFeatureName(-11.36, -43.31),
      metadata: { createdAt: new Date(), sourceId: 'coordinate--43.310000--11.360000', autoNamedFromCoordinate: true },
    })))

    act(() => result.current.updateFeaturePosition('feature-1', Cesium.Cartographic.fromDegrees(12.5, 34.25)))

    expect(result.current.features[0].metadata.sourceId).toBeUndefined()
  })

  it('does not rename a point saved from a named nomenclature feature', () => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })

    act(() => result.current.addFeature(makeFeature({
      name: 'Tycho',
      metadata: { createdAt: new Date(), sourceId: 'Tycho--11.36--43.31' },
    })))

    act(() => result.current.updateFeaturePosition('feature-1', Cesium.Cartographic.fromDegrees(12.5, 34.25)))

    expect(result.current.features[0].name).toBe('Tycho')
  })

  it('does not overwrite a name the user manually changed', () => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })

    act(() => result.current.addFeature(makeFeature({
      name: formatCoordinateFeatureName(-11.36, -43.31),
      metadata: { createdAt: new Date(), sourceId: 'coordinate--43.310000--11.360000', autoNamedFromCoordinate: true },
    })))
    act(() => result.current.renameFeature('feature-1', 'Landing Site A'))

    act(() => result.current.updateFeaturePosition('feature-1', Cesium.Cartographic.fromDegrees(12.5, 34.25)))

    expect(result.current.features[0].name).toBe('Landing Site A')
  })

  it('keeps renaming on the second and later drags, not just the first', () => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })

    act(() => result.current.addFeature(makeFeature({
      name: formatCoordinateFeatureName(-11.36, -43.31),
      metadata: { createdAt: new Date(), sourceId: 'coordinate--43.310000--11.360000', autoNamedFromCoordinate: true },
    })))

    act(() => result.current.updateFeaturePosition('feature-1', Cesium.Cartographic.fromDegrees(12.5, 34.25)))
    expect(result.current.features[0].name).toBe(formatCoordinateFeatureName(12.5, 34.25))

    act(() => result.current.updateFeaturePosition('feature-1', Cesium.Cartographic.fromDegrees(20, -5)))
    expect(result.current.features[0].name).toBe(formatCoordinateFeatureName(20, -5))
  })
})

describe('Inspector open state', () => {
  it('toggles the Inspector of one feature', () => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })
    act(() => result.current.addFeature(makeFeature({})))

    act(() => result.current.toggleFeatureInspector('feature-1'))
    expect(result.current.features[0].inspectorOpen).toBe(true)

    act(() => result.current.toggleFeatureInspector('feature-1'))
    expect(result.current.features[0].inspectorOpen).toBe(false)
  })

  it('opens the Inspector and keeps an open one open', () => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })
    act(() => result.current.addFeature(makeFeature({})))

    act(() => result.current.openFeatureInspector('feature-1'))
    act(() => result.current.openFeatureInspector('feature-1'))
    expect(result.current.features[0].inspectorOpen).toBe(true)
  })
})

describe('an edited circle', () => {
  const cartographic = (lon: number, lat: number) => Cesium.Cartographic.fromDegrees(lon, lat)
  const [center, newCenter] = [cartographic(0, 0), cartographic(170, 85)]
  const createdAt = new Date(0)
  type Context = ReturnType<typeof useFeaturesContext>

  const edited = (type: Feature['type'], metadata: Partial<Feature['metadata']>, change: (context: Context) => void) => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })
    const other = makeFeature({ id: 'other', type })
    act(() => {
      result.current.addFeature(makeFeature({ type, metadata: { createdAt, radius: 1000, ...metadata } }))
      result.current.addFeature(other)
    })
    act(() => change(result.current))
    expect(result.current.features[1]).toBe(other)
    return result.current.features[0]
  }

  describe.each<[Feature['type'], Partial<Feature['metadata']>]>([
    ['circle', { centerPosition: center }],
    ['circle', { center }],
    ['two-point-circle', { centerPosition: center, diameterEndpoints: [cartographic(4, 0), cartographic(-4, 0)] }],
    ['three-point-circle', { centerPosition: center, circumferencePoints: [cartographic(0, 4), cartographic(4, 0), cartographic(0, -4)] }],
  ])('drawn as a %s', (type, metadata) => {
    it('is a center and a radius once moved', () => {
      const { type: newType, metadata: saved } = edited(type, metadata, context => context.updateCircleCenter('feature-1', newCenter))
      expect(newType).toBe('circle')
      expect(saved).toStrictEqual({ createdAt, center: newCenter, radius: 1000 })
    })

    it('is a center and a radius once resized', () => {
      const { type: newType, metadata: saved } = edited(type, metadata, context => context.updateCircleRadius('feature-1', 2000))
      expect(newType).toBe('circle')
      expect(saved).toStrictEqual({ createdAt, center, radius: 2000 })
    })
  })

  it('takes its new radius on the globe, and its axes stay the same objects otherwise', () => {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })
    const entity = circleEntity(at(0, 0), 1000)
    const axes = () => [entity.ellipse.semiMajorAxis, entity.ellipse.semiMinorAxis]
    act(() => result.current.addFeature(makeFeature({ type: 'circle', entity, metadata: { createdAt, center, radius: 1000 } })))
    const before = axes()
    act(() => result.current.renameFeature('feature-1', 'Basin'))
    axes().forEach((axis, i) => expect(axis).toBe(before[i]))

    act(() => result.current.updateCircleRadius('feature-1', 2000))
    expect(axes().map(axis => axis.getValue(Cesium.JulianDate.now()))).toEqual([2000, 2000])
  })
})

describe('edit mode', () => {
  function editing() {
    const { result } = renderHook(() => useFeaturesContext(), { wrapper })
    act(() => {
      result.current.addFeature(makeFeature({ id: 'a', type: 'polygon' }))
      result.current.addFeature(makeFeature({ id: 'b', type: 'circle' }))
      result.current.toggleFeatureEditing('a')
    })
    expect(result.current.editedFeatureId).toBe('a')
    return result
  }

  it('holds one feature at a time', () => {
    const result = editing()
    act(() => result.current.toggleFeatureEditing('b'))
    expect(result.current.editedFeatureId).toBe('b')
    act(() => result.current.toggleFeatureEditing('b'))
    expect(result.current.editedFeatureId).toBeNull()
  })

  it.each<[string, (context: ReturnType<typeof useFeaturesContext>) => void]>([
    ['it is stopped', context => context.stopFeatureEditing()],
    ['the feature is removed', context => context.removeFeature('a')],
    ['the feature is hidden', context => context.toggleFeatureVisible('a')],
    ['every feature is hidden', context => context.toggleFeatureVisibility()],
    ['a drawing tool starts', context => context.setActiveDrawingTool('line')],
  ])('ends when %s', (_, change) => {
    const result = editing()
    act(() => change(result.current))
    expect(result.current.editedFeatureId).toBeNull()
  })

  it('stays on when another feature changes or a tool stops', () => {
    const result = editing()
    act(() => {
      result.current.toggleFeatureVisible('b')
      result.current.removeFeature('b')
      result.current.setActiveDrawingTool(null)
    })
    expect(result.current.editedFeatureId).toBe('a')
  })
})

it('gives a polygon its color, half transparent inside the outline, and hides both', () => {
  const { result } = renderHook(() => ({ ...useFeaturesContext(), ...useViewer() }), { wrapper })
  const entity = polygonEntity([at(10, 0), at(20, 0), at(20, 5)])
  act(() => {
    result.current.setViewer(fakeGlobe().viewer)
    result.current.addFeature(makeFeature({ id: 'a', type: 'polygon', entity }))
  })
  act(() => result.current.updateFeatureColor('a', '#FF0000FF'))

  const now = Cesium.JulianDate.now()
  expect(entity.polygon.material.getValue(now).color).toEqual(Cesium.Color.RED.withAlpha(0.5))
  expect(entity.polyline.material.getValue(now).color).toEqual(Cesium.Color.RED)

  act(() => result.current.toggleFeatureVisible('a'))
  expect(entity.polygon.show.getValue(now)).toBe(false)
  expect(entity.polyline.show.getValue(now)).toBe(false)
})

describe('entity properties', () => {
  // A feature with every graphic the context sets, and the changes Cesium is told of.
  function drawn(id: string) {
    const entity = new Cesium.Entity({
      id,
      point: { show: true, color: Cesium.Color.CYAN },
      polyline: { show: true, material: new LineMaterial(Cesium.Color.CYAN) },
      polygon: { show: true, material: Cesium.Color.CYAN.withAlpha(0.5) },
      ellipse: { show: true, material: Cesium.Color.CYAN.withAlpha(0.5), outlineColor: Cesium.Color.CYAN },
      label: { show: true, text: id },
    })
    const changes: string[] = []
    for (const graphic of ['point', 'polyline', 'polygon', 'ellipse', 'label'] as const) {
      const changed = entity[graphic].definitionChanged as Cesium.Event
      changed.addEventListener((_: unknown, property: string) => { changes.push(`${graphic}.${property}`) })
    }
    return { entity, changes, feature: makeFeature({ id, name: id, entity }) }
  }

  function globe() {
    const { result } = renderHook(() => ({ ...useFeaturesContext(), ...useViewer() }), { wrapper })
    const [a, b] = [drawn('a'), drawn('b')]
    act(() => {
      result.current.setViewer(fakeGlobe().viewer)
      result.current.addFeature(a.feature)
    })
    act(() => result.current.addFeature(b.feature))
    return { result, a, b }
  }

  const shows = ['point.show', 'polyline.show', 'polygon.show', 'ellipse.show', 'label.show']

  it('stay as they are when a feature is added or its Inspector opens', () => {
    const { result, a, b } = globe()
    act(() => result.current.openFeatureInspector('a'))
    expect(a.changes).toEqual([])
    expect(b.changes).toEqual([])
  })

  it.each<[string, (context: ReturnType<typeof useFeaturesContext>) => void, string[]]>([
    ['hidden', context => context.toggleFeatureVisible('a'), shows],
    ['renamed', context => context.renameFeature('a', 'Rima'), ['label.text']],
    ['recolored', context => context.updateFeatureColor('a', '#FF0000FF'),
      ['point.color', 'polygon.material', 'ellipse.material', 'ellipse.outlineColor']],
  ])('change only where they differ when a feature is %s', (_, change, expected) => {
    const { result, a, b } = globe()
    act(() => change(result.current))
    expect(a.changes).toEqual(expected)
    expect(b.changes).toEqual([])
  })

  it('take a new line color in place, and draw it', () => {
    const { result, a } = globe()
    const { requestRender } = result.current.viewer.scene
    vi.mocked(requestRender).mockClear()
    act(() => result.current.renameFeature('a', 'Rima'))
    expect(requestRender).not.toHaveBeenCalled()
    act(() => result.current.updateFeatureColor('a', '#FF0000FF'))
    expect(requestRender).toHaveBeenCalledOnce()
    expect(a.entity.polyline.material.getValue(Cesium.JulianDate.now()).color).toEqual(Cesium.Color.RED)
  })

  it('change on every feature when the labels or the features are hidden', () => {
    const { result, a, b } = globe()
    act(() => result.current.toggleLabelVisibility())
    expect([a.changes, b.changes]).toEqual([['label.show'], ['label.show']])
    act(() => result.current.toggleFeatureVisibility())
    expect(a.changes).toEqual(['label.show', ...shows.slice(0, 4)])
  })

  it('go back to the state of the feature after a drag has set them', () => {
    const { result, a } = globe()
    // A drag hides the shape, and shows it again when hiding the feature ends the drag.
    a.entity.polygon.show = new Cesium.ConstantProperty(false)
    act(() => {
      a.entity.polygon.show = new Cesium.ConstantProperty(true)
      result.current.toggleFeatureVisible('a')
    })
    expect(a.entity.polygon.show.getValue(Cesium.JulianDate.now())).toBe(false)

    act(() => result.current.toggleFeatureVisible('a'))
    a.entity.polygon.show = new Cesium.ConstantProperty(false)
    act(() => result.current.renameFeature('a', 'Rima'))
    expect(a.entity.polygon.show.getValue(Cesium.JulianDate.now())).toBe(true)
  })
})
