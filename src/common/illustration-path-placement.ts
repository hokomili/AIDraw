import type { PointSample } from '@aidraw/core';

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Typed through-points for the existing open Bézier producer. */
export function parseIllustrationPathCoordinates(value: string): PointSample[] {
  if (value.length > 2048) throw new Error('Use at most 2,048 characters for the path points.');
  const pairs = value.split(';').map(pair => pair.split(',').map(part => part.trim()));
  if (pairs.length < 2 || pairs.length > 32 || pairs.some(pair => pair.length !== 2 || pair.some(part => !decimal.test(part)))) {
    throw new Error('Enter 2–32 points as X, Y; X, Y; … using decimal artboard coordinates.');
  }
  const points = pairs.map((pair, index) => ({ x: Number(pair[0]), y: Number(pair[1]), pressure: 0.5, time: index }));
  if (points.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y) || Math.abs(point.x) > 1_000_000 || Math.abs(point.y) > 1_000_000)) {
    throw new Error('Keep every path coordinate finite and within ±1,000,000 artboard units.');
  }
  if (points.some((point, index) => index > 0 && Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) <= 0.1)) {
    throw new Error('Separate each consecutive path point by more than 0.1 artboard units.');
  }
  return points;
}
