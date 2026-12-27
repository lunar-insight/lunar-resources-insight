import * as Cesium from 'cesium';

// Cesium queues the image of a new point or label, copies it to the GPU, then
// draws it. Each step takes a render, and it does not request them all.
const RENDERS = 3;
const pending = new WeakMap<Cesium.Scene, number>();

/** Renders until a point or label just added shows. */
export function requestRenders(scene: Cesium.Scene): void {
  const isRunning = pending.has(scene);
  pending.set(scene, RENDERS);
  scene.requestRender();
  if (isRunning) return;

  const removePostRender = scene.postRender.addEventListener(() => {
    const left = pending.get(scene) - 1;
    if (left > 0) {
      pending.set(scene, left);
      scene.requestRender();
      return;
    }
    pending.delete(scene);
    removePostRender();
  });
}
