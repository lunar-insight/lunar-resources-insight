import * as Cesium from 'cesium';

/**
 * A disc on the ground drawn with a material: a GroundPrimitive draped on the
 * terrain, left out of picking. Built on its first frame, not in a worker, so
 * it shows on the frame it is needed.
 */
export function createGroundDisc(
  viewer: Cesium.CesiumWidget,
  center: Cesium.Cartesian3,
  radius: number,
  material: Cesium.Material
): Cesium.GroundPrimitive {
  return new Cesium.GroundPrimitive({
    geometryInstances: new Cesium.GeometryInstance({
      geometry: new Cesium.EllipseGeometry({
        center,
        semiMajorAxis: radius,
        semiMinorAxis: radius,
        ellipsoid: viewer.scene.globe.ellipsoid,
      }),
    }),
    appearance: new Cesium.MaterialAppearance({ material, flat: true }),
    asynchronous: false,
    allowPicking: false,
  });
}

/** Something drawn once to have its shaders compiled, then kept hidden. */
export interface Prepared {
  readonly ready: boolean;
  show: boolean;
}

/** One radius on each side of the size above which ground primitives take a different shader. */
export const PREPARED_RADII = [1_000, 300_000];

// The most renders the primitives get to be built and drawn.
const MAX_PREPARE_RENDERS = 120;
const prepared = new WeakMap<Cesium.CesiumWidget, Set<string>>();

/**
 * Keeps the shaders of some primitives compiled. Cesium compiles a shader on its
 * first draw, only for what is in view, and destroys it once no primitive uses it,
 * so the frame a primitive first shows on would otherwise stall, every time it comes
 * back. `create` adds the primitives to the scene at the view's center. They are
 * drawn once, then stay in the scene, hidden. `key` names them: they are prepared
 * once per viewer. `onDone` runs after they are drawn, or at once when they were
 * prepared before. With the globe out of the view's center, nothing happens and the
 * result is false.
 */
export function keepCompiled(
  viewer: Cesium.CesiumWidget,
  key: string,
  create: (center: Cesium.Cartesian3) => Prepared[],
  onDone?: () => void
): boolean {
  const keys = prepared.get(viewer) ?? new Set<string>();
  if (keys.has(key)) {
    onDone?.();
    return true;
  }
  const canvas = viewer.scene.canvas;
  const center = viewer.camera.pickEllipsoid(
    new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2),
    viewer.scene.globe.ellipsoid
  );
  if (!center) return false;
  keys.add(key);
  prepared.set(viewer, keys);

  const primitives = create(center);

  // A primitive is drawn in the frame it becomes ready.
  let renders = 0;
  const removePostRender = viewer.scene.postRender.addEventListener(() => {
    renders += 1;
    if (!primitives.every(primitive => primitive.ready) && renders < MAX_PREPARE_RENDERS) {
      viewer.scene.requestRender();
      return;
    }
    removePostRender();
    primitives.forEach(primitive => { primitive.show = false; });
    onDone?.();
  });
  viewer.scene.requestRender();
  return true;
}

/** Keeps the shaders of a ground disc's material compiled, for a small and a large disc. */
export function keepShadersCompiled(viewer: Cesium.CesiumWidget, key: string, createMaterial: () => Cesium.Material): void {
  keepCompiled(viewer, key, center => PREPARED_RADII.map(radius =>
    viewer.scene.groundPrimitives.add(createGroundDisc(viewer, center, radius, createMaterial())) as Cesium.GroundPrimitive
  ));
}
