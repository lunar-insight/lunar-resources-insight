import * as Cesium from 'cesium';

/**
 * The shortest rotation around the globe's center that takes the direction of `from` to
 * the direction of `to`. Applied to several points, it keeps the distances between them.
 * Undefined for two opposite points, which no single view shows.
 */
export const globeRotation = (from: Cesium.Cartesian3, to: Cesium.Cartesian3): ((point: Cesium.Cartesian3) => Cesium.Cartesian3) => {
  const { add, dot, multiplyByScalar, normalize, subtract } = Cesium.Cartesian3;
  const start = normalize(from, new Cesium.Cartesian3());
  const end = normalize(to, new Cesium.Cartesian3());
  const sum = add(start, end, new Cesium.Cartesian3());
  const sumFactor = 1 / (1 + dot(start, end));

  // Rodrigues' formula without the axis, which has no direction when `from` and `to` are the same.
  return point => {
    const alongSum = multiplyByScalar(sum, dot(sum, point) * sumFactor, new Cesium.Cartesian3());
    const alongEnd = multiplyByScalar(end, 2 * dot(start, point), new Cesium.Cartesian3());
    return add(subtract(point, alongSum, alongSum), alongEnd, alongEnd);
  };
};
