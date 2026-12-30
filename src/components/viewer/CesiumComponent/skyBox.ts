import * as Cesium from 'cesium';
import positiveX from 'assets/images/skybox/px.jpg';
import negativeX from 'assets/images/skybox/nx.jpg';
import positiveY from 'assets/images/skybox/py.jpg';
import negativeY from 'assets/images/skybox/ny.jpg';
import positiveZ from 'assets/images/skybox/pz.jpg';
import negativeZ from 'assets/images/skybox/nz.jpg';

const FACES = { positiveX, negativeX, positiveY, negativeY, positiveZ, negativeZ };

/**
 * Loads the stars around the globe and draws them. The images are loaded here
 * because Cesium requests no render once a sky box it loads itself is ready.
 */
export async function loadSkyBox(viewer: Cesium.CesiumWidget): Promise<void> {
  try {
    const images = await Promise.all(Object.values(FACES).map(url =>
      Cesium.Resource.fetchImage({ url, flipY: true, preferImageBitmap: true })
    ));
    viewer.scene.skyBox = new Cesium.SkyBox({
      sources: Object.fromEntries(Object.keys(FACES).map((face, index) => [face, images[index]])),
    });

    // The first render above ground copies the images to the GPU. Decoded, they
    // take about 400 MB. A browser without ImageBitmap options gives image
    // elements, which it frees by itself.
    const removePostRender = viewer.scene.postRender.addEventListener(() => {
      if (viewer.scene.cameraUnderground) return;
      removePostRender();
      images.forEach(image => { if ('close' in image) image.close(); });
    });
    viewer.scene.requestRender();
  } catch (error) {
    console.error('Failed to load the sky box:', error);
  }
}
