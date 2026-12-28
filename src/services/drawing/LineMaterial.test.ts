import * as Cesium from 'cesium'
import { LineMaterial } from './LineMaterial'

it('gives Cesium a new color without a new definition', () => {
  const now = Cesium.JulianDate.now()
  const material = new LineMaterial(Cesium.Color.CYAN)
  const changed = vi.fn()
  material.definitionChanged.addEventListener(changed)
  expect(material.isConstant).toBe(false)
  expect(material.getValue(now).color).toEqual(Cesium.Color.CYAN)

  material.lineColor = Cesium.Color.RED
  expect(material.getValue(now).color).toEqual(Cesium.Color.RED)
  expect(changed).not.toHaveBeenCalled()
})
