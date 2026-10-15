import type { PointSample } from '@aidraw/core';

export type IllustrationShapeTool = 'line' | 'rectangle' | 'ellipse' | 'polygon' | 'star';
export interface IllustrationShapeCoordinates {
  start: PointSample;
  end: PointSample;
  x: number;
  y: number;
  width: number;
  height: number;
}
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** The canonical shape producer keeps its existing geometry and size contract. */
export function parseIllustrationShapeCoordinates(value: string, tool: IllustrationShapeTool): IllustrationShapeCoordinates {
  if (value.length > 96) throw new Error('Use at most 96 characters for the coordinates.');
  const pairs = value.split(';');
  const points = pairs.map(pair => pair.split(',').map(part => part.trim()));
  if (points.length !== 2 || points.some(point => point.length !== 2 || point.some(part => !decimal.test(part)))) {
    throw new Error('Enter start X, Y; end X, Y as decimal artboard coordinates.');
  }
  const values = points.flat().map(Number);
  if (values.some(number => !Number.isFinite(number))) throw new Error('Choose finite artboard coordinates.');
  const [startX, startY, endX, endY] = values;
  const width = Math.abs(endX - startX), height = Math.abs(endY - startY);
  const x = tool === 'line' ? startX : Math.min(startX, endX);
  const y = tool === 'line' ? startY : Math.min(startY, endY);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width > 1_000_000 || height > 1_000_000 || Math.abs(x) > 1_000_000 || Math.abs(y) > 1_000_000) {
    throw new Error('Keep the shape origin within ±1,000,000 and each span at most 1,000,000 artboard units.');
  }
  if (width < 1 && height < 1) throw new Error('Separate the endpoints by at least one artboard unit on either axis.');
  return { start: { x: startX, y: startY, pressure: 0.5, time: 0 }, end: { x: endX, y: endY, pressure: 0.5, time: 1 }, x, y, width, height };
}
