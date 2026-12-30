import * as Cesium from 'cesium';
import { keepCompiled, PREPARED_RADII, type Prepared } from 'components/viewer/groundDisc';
import { runWhenIdle } from 'utils/idle';
import { createGroundLine } from './GroundLine';
import { createStandIn } from './showUntilBuilt';

type Create = (viewer: Cesium.CesiumWidget, center: Cesium.Cartesian3) => Prepared;

const INVISIBLE = Cesium.Color.CYAN.withAlpha(0);
const LINE_LENGTH_M = 100_000;

// A shader depends on the attributes of what it draws and on picking. These are the
// ones Cesium gives to the shapes of entities.
const entityInstance = (geometry: Cesium.Geometry | Cesium.GroundPolylineGeometry) => new Cesium.GeometryInstance({
  geometry: geometry as Cesium.Geometry,
  attributes: {
    show: new Cesium.ShowGeometryInstanceAttribute(true),
    distanceDisplayCondition: new Cesium.DistanceDisplayConditionGeometryInstanceAttribute(),
    color: Cesium.ColorGeometryInstanceAttribute.fromColor(INVISIBLE),
  },
});

const label: Create = ({ scene }, center) => {
  const labels = scene.primitives.add(new Cesium.LabelCollection({ scene }));
  labels.add({
    position: center,
    text: 'A',
    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
    fillColor: INVISIBLE,
    outlineColor: INVISIBLE,
    heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
  });
  // Left out of Cesium's types.
  return labels as Cesium.LabelCollection & { ready: boolean };
};

const linePositions = ({ scene }: Cesium.CesiumWidget, center: Cesium.Cartesian3) => {
  const localFrame = Cesium.Transforms.eastNorthUpToFixedFrame(center, scene.globe.ellipsoid);
  return [center, Cesium.Matrix4.multiplyByPoint(localFrame, new Cesium.Cartesian3(LINE_LENGTH_M, 0, 0), new Cesium.Cartesian3())];
};

const previewLine: Create = (viewer, center) =>
  viewer.scene.groundPrimitives.add(createGroundLine(linePositions(viewer, center), INVISIBLE));

const savedLine: Create = (viewer, center) => viewer.scene.groundPrimitives.add(new Cesium.GroundPolylinePrimitive({
  geometryInstances: entityInstance(new Cesium.GroundPolylineGeometry({ positions: linePositions(viewer, center), width: 3 })),
  appearance: new Cesium.PolylineColorAppearance(),
  asynchronous: false,
}));

const disc = ({ scene }: Cesium.CesiumWidget, center: Cesium.Cartesian3, radius: number) =>
  new Cesium.EllipseGeometry({ center, semiMajorAxis: radius, semiMinorAxis: radius, ellipsoid: scene.globe.ellipsoid });

const standIn = (radius: number): Create => (viewer, center) =>
  viewer.scene.groundPrimitives.add(createStandIn(disc(viewer, center, radius), INVISIBLE));

/** The fill of an entity: flat once saved, and lit while it is the preview of a circle. */
const entityFill = (radius: number, flat: boolean): Create => (viewer, center) => viewer.scene.groundPrimitives.add(new Cesium.GroundPrimitive({
  geometryInstances: entityInstance(disc(viewer, center, radius) as unknown as Cesium.Geometry),
  appearance: new Cesium.PerInstanceColorAppearance({ flat }),
  asynchronous: false,
}));

// The label first: its shaders take the longest.
const STEPS: [key: string, create: Create][] = [
  ['label', label],
  ['preview-line', previewLine],
  ['saved-line', savedLine],
  ...PREPARED_RADII.flatMap((radius): [string, Create][] => [
    [`circle-preview-${radius}`, entityFill(radius, false)],
    [`stand-in-${radius}`, standIn(radius)],
    [`saved-fill-${radius}`, entityFill(radius, true)],
  ]),
];

/**
 * Compiles the shaders of the drawing tools ahead of the first shape, which would
 * otherwise stop the globe for up to a second. Each step waits for the browser to be
 * idle, since it blocks for 0.1 to 0.4 s. With the globe out of the view's center, it
 * waits for the camera to stop somewhere else. Returns a function that stops after the
 * current step; a later call goes on from there.
 */
export function keepDrawingShadersCompiled(viewer: Cesium.CesiumWidget): () => void {
  let isStopped = false;
  let cancelWait: () => void;
  const prepare = (index: number) => {
    if (isStopped || index === STEPS.length) return;
    const [key, create] = STEPS[index];
    cancelWait = runWhenIdle(() => {
      if (keepCompiled(viewer, `drawing-${key}`, center => [create(viewer, center)], () => prepare(index + 1))) return;
      cancelWait = viewer.camera.moveEnd.addEventListener(() => {
        cancelWait();
        prepare(index);
      });
    });
  };
  prepare(0);
  return () => {
    isStopped = true;
    cancelWait();
  };
}
