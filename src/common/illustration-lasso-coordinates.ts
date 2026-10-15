import type { LassoPoint } from './lasso';

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const samePoint = (left: LassoPoint, right: LassoPoint) => Math.abs(left.x - right.x) <= 1e-7 && Math.abs(left.y - right.y) <= 1e-7;

/** Bounded typed vertices for the existing illustration lasso geometry. */
export function parseIllustrationLassoCoordinates(value: string): LassoPoint[] {
  if (value.length > 2048) throw new Error('Use at most 2,048 characters for the lasso vertices.');
  const pairs = value.split(';').map(pair => pair.split(',').map(part => part.trim()));
  if (pairs.length < 3 || pairs.length > 33 || pairs.some(pair => pair.length !== 2 || pair.some(part => !decimal.test(part)))) {
    throw new Error('Enter 3–32 polygon vertices as X, Y; X, Y; X, Y using decimal artboard coordinates.');
  }
  const entered = pairs.map(pair => ({ x: Number(pair[0]), y: Number(pair[1]) }));
  if (entered.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y) || Math.abs(point.x) > 1_000_000 || Math.abs(point.y) > 1_000_000)) {
    throw new Error('Keep every lasso coordinate finite and within ±1,000,000 artboard units.');
  }
  const points = entered.filter((point, index) => !index || !samePoint(point, entered[index - 1]));
  if (points.length > 1 && samePoint(points[0], points[points.length - 1])) points.pop();
  const distinct: LassoPoint[] = [];
  for (const point of points) if (!distinct.some(previous => samePoint(previous, point))) distinct.push(point);
  if (points.length > 32 || distinct.length < 3) throw new Error('Use 3–32 polygon vertices with at least three distinct points. The first vertex may be repeated at the end.');
  return points;
}
