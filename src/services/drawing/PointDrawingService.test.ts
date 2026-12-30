import { fakeGlobe, pixel } from '../globeTestUtils'
import { PointDrawingService } from './PointDrawingService'

it('tells whether a click saved a point', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const service = new PointDrawingService()
  expect(service.handleClick(pixel(10, 0))).toBe(false)

  const { viewer } = fakeGlobe()
  service.setViewer(viewer)
  viewer.scene.pickPosition.mockReturnValueOnce(undefined)
  expect(service.handleClick(pixel(10, 0))).toBe(false)
  expect(viewer.entities.values).toHaveLength(0)

  expect(service.handleClick(pixel(10, 0))).toBe(true)
  const created = vi.fn()
  service.setCallback(created)
  expect(service.handleClick(pixel(20, 0))).toBe(true)
  expect(created).toHaveBeenCalledOnce()
  expect(viewer.entities.values).toHaveLength(2)
  warn.mockRestore()
})
