import * as Cesium from 'cesium'
import { FeatureDrawingService } from './FeatureDrawingService'

describe('the hover cursor', () => {
  function hoverOver(picked: unknown): string {
    const service = new FeatureDrawingService() as any
    const canvas = document.createElement('canvas')
    service.viewer = { canvas, scene: { pick: () => picked } }
    service.lineVertexEditingService.handleHover = () => ({ cursor: 'default', handled: false })
    service.handleHover(new Cesium.Cartesian2(1, 1))
    return canvas.style.cursor
  }

  const entity = (options: Cesium.Entity.ConstructorOptions) => ({ id: new Cesium.Entity(options) })
  const position = Cesium.Cartesian3.fromDegrees(10, 20, 0, Cesium.Ellipsoid.MOON)

  it('offers to grab a polygon or a circle', () => {
    expect(hoverOver(entity({ polygon: { hierarchy: new Cesium.PolygonHierarchy([position, position, position]) } }))).toBe('grab')
    expect(hoverOver(entity({ position, ellipse: { semiMajorAxis: 10, semiMinorAxis: 10 } }))).toBe('grab')
  })

  it('keeps the default cursor elsewhere', () => {
    expect(hoverOver(entity({ position }))).toBe('default')
    expect(hoverOver(undefined)).toBe('default')
  })
})

describe('renders of what is drawn', () => {
  const { LEFT_CLICK, MOUSE_MOVE } = Cesium.ScreenSpaceEventType
  const cursor = new Cesium.Cartesian2(1, 1)
  const at = (lon: number, lat: number) => Cesium.Cartesian3.fromDegrees(lon, lat, 0, Cesium.Ellipsoid.MOON)

  function drawing(tool: string) {
    const service = new FeatureDrawingService() as any
    const requestRender = vi.fn()
    service.setViewer({
      canvas: document.createElement('canvas'),
      entities: new Cesium.EntityCollection(),
      scene: { requestRender, pickPosition: () => at(10, 20), globe: { ellipsoid: Cesium.Ellipsoid.MOON } },
    })
    service.startDrawing(tool)
    return { service, requestRender }
  }

  it('renders the preview on a click and on each move of the cursor', () => {
    const { service, requestRender } = drawing('circle')
    service.handler.getInputAction(LEFT_CLICK)({ position: cursor })
    expect(requestRender).toHaveBeenCalledTimes(1)
    service.handler.getInputAction(MOUSE_MOVE)({ endPosition: cursor })
    expect(requestRender).toHaveBeenCalledTimes(2)
  })

  it('renders once the drawing is cancelled, so its preview goes', () => {
    const { service, requestRender } = drawing('circle')
    service.cancelDrawing()
    expect(requestRender).toHaveBeenCalledTimes(1)
  })

  it('closes without a globe', () => {
    expect(() => new FeatureDrawingService().destroy()).not.toThrow()
  })

  it('renders the outline of a polygon as it is moved', () => {
    const { service, requestRender } = drawing('circle')
    service.lineVertexEditingService.handleMouseMove = () => false
    const corners = [at(10, 20), at(11, 20), at(11, 21)]
    const outline = { positions: [] as Cesium.Cartesian3[] }
    Object.assign(service, {
      draggedShapeEntity: new Cesium.Entity(), draggedShapeType: 'polygon',
      initialShapePositions: corners, dragStartPosition: at(9, 20), dragPolyline: outline,
    })
    service.handleMouseMove(cursor)
    expect(outline.positions.length).toBeGreaterThan(corners.length)
    expect(requestRender).toHaveBeenCalledTimes(1)
  })
})
