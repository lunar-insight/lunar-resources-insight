import { act } from '@testing-library/react'

/* Stand-ins for Cesium's imagery layers and for the tiler, for tests that draw layers. */

/** Cesium's imagery layers, the bottom one first. */
export const imageryLayers = {
  order: [] as any[],
  reset() { this.order = [] },
  add(layer: any, index?: number) { this.order.splice(index ?? this.order.length, 0, layer) },
  remove(layer: any, destroy: boolean) {
    this.order = this.order.filter(other => other !== layer)
    if (destroy) layer.destroyed = true
  },
  indexOf(layer: any) { return this.order.indexOf(layer) },
}

export const cesiumMock = {
  ImageryLayer: class {
    constructor(public imageryProvider: any, options: object) { Object.assign(this, options) }
  },
  UrlTemplateImageryProvider: class {
    constructor(options: object) { Object.assign(this, options) }
  },
  GeographicTilingScheme: class {},
  Rectangle: { fromDegrees: (...degrees: number[]) => degrees },
}

interface BoundsRequest {
  resolve: (bounds: number[]) => void
  reject: (error: Error) => void
}

/** The last bounds request of each file. A test answers them in the order it needs. */
export const requests = new Map<string, BoundsRequest>()

export const tilerMock = {
  buildCogTileUrl: (filename: string, options: object) => `${filename}?${JSON.stringify(options)}`,
  fetchLayerBounds: (filename: string) =>
    new Promise<number[]>((resolve, reject) => { requests.set(filename, { resolve, reject }) }),
}

export const flushPromises = () => act(() => new Promise<void>(resolve => { setTimeout(resolve, 0) }))
