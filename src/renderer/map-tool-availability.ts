const MAP_CANVAS_TOOLS = new Set([
  'select', 'lasso', 'hand', 'zoom', 'pencil', 'eraser', 'line', 'rectangle', 'ellipse',
  'stamp', 'terrain', 'tile-object',
]);

/** Sprite-only tools have no tilemap operation and must never become tile paint. */
export function isMapCanvasTool(tool: string): boolean {
  return MAP_CANVAS_TOOLS.has(tool);
}
