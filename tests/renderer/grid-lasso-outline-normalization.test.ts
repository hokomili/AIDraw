import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createElement, Fragment, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { parsePixelStampAnchor } from '../../src/common/pixel-stamp-placement';
import { MAX_GRID_LASSO_VERTICES, rasterizeGridLasso } from '../../src/common/grid-selection';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';

const source = readFileSync('src/renderer/canvas/PixelCanvas.tsx', 'utf8');
const ast = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, ts.VariableStatement>();
const visit = (node: ts.Node) => {
  if (ts.isVariableStatement(node)) for (const entry of node.declarationList.declarations) if (ts.isIdentifier(entry.name)) declarations.set(entry.name.text, node);
  ts.forEachChild(node, visit);
}; visit(ast);
const nodes = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
function fixture(kind: 'pixel' | 'tile' = 'pixel', infinite = false) {
  const names = ['lassoSelectionPoints', 'rectangleSelectionPoints', 'previewRectangleSelection'];
  const body = names.map(name => { expect(declarations.has(name), 'actual Canvas ' + name).toBe(true); return declarations.get(name)!.getText(ast); }).join('\n') + '\n({plan: rectangleSelectionPoints, preview: previewRectangleSelection});';
  const route = runInNewContext(ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement, Fragment }, parsePixelStampAnchor, MAX_GRID_LASSO_VERTICES, rasterizeGridLasso, pixelSelectionBounds });
  const opening: any = { kind, infinite, lasso: true, size: { width: 4, height: 4 } };
  const preview = (raw: string) => route.preview(opening, raw);
  return { route, opening, preview, outline: (raw: string) => nodes(preview(raw)).find(node => node.type === 'polygon')?.props.points };
}

describe('lasso outline uses the rasterizer polygon', () => {
  it.each([
    ['interior repeated vertex', '0,0;2,0;2,2;0,0;0,2', '0.5,0.5 2.5,0.5 2.5,2.5 0.5,2.5', 9, 'pixel', false],
    ['repeated closing vertex', '0,0;2,0;0,2;0,0', '0.5,0.5 2.5,0.5 0.5,2.5', 6, 'pixel', false],
    ['multiple repeats in a crossing polygon', '0,0;2,2;0,2;0,0;2,0;2,2', '0.5,0.5 2.5,2.5 0.5,2.5 2.5,0.5', 7, 'tile', false],
    ['negative infinite-map vertices', '-2,-3;-1,-3;-1,-2;-2,-3;-2,-2', '-1.5,-2.5 -0.5,-2.5 -0.5,-1.5 -1.5,-1.5', 4, 'tile', true],
    ['signed-zero coordinate identity', '-0,0;1,0;0,1;0,-0', '0.5,0.5 1.5,0.5 0.5,1.5', 3, 'pixel', false],
    ['first encounter order', '2,2;0,2;2,0;0,2', '2.5,2.5 0.5,2.5 2.5,0.5', 6, 'pixel', false],
    ['exact raw vertex ceiling', Array.from({ length: MAX_GRID_LASSO_VERTICES }, (_, i) => ['0,0', '1,0', '0,1'][i % 3]).join(';'), '0.5,0.5 1.5,0.5 0.5,1.5', 3, 'pixel', false],
  ] as const)('normalizes %s without changing selected cells', (_name, raw, outline, count, kind, infinite) => {
    const f = fixture(kind, infinite), points = f.route.plan(f.opening, raw);
    expect(points).toHaveLength(count);
    expect(f.outline(raw)).toBe(outline);
    expect(f.opening.cached.points).toBe(points);
    expect(text(f.preview(raw))).toContain(`${raw.split(';').length} polygon vertices`);
  });
});

describe('unchanged authored lasso and selection controls', () => {
  it('retains the outline of a polygon without duplicate vertices', () => {
    const f = fixture(); expect(f.outline('0,0;1,0;0,1')).toBe('0.5,0.5 1.5,0.5 0.5,1.5');
  });
  it('retains the actual selected square for an interior repeat', () => {
    const f = fixture(); expect(f.route.plan(f.opening, '0,0;2,0;2,2;0,0;0,2').map((point: any) => `${point.x},${point.y}`).sort()).toEqual(['0,0', '0,1', '0,2', '1,0', '1,1', '1,2', '2,0', '2,1', '2,2']);
  });
  it('preserves authored vertices and the exact accepted cache during preview', () => {
    const f = fixture(), raw = '0,0;2,0;2,2;0,0;0,2', points = f.route.plan(f.opening, raw), vertices = f.opening.lassoVertices, before = JSON.stringify(vertices), cached = f.opening.cached;
    f.preview(raw);
    expect(f.opening.lassoVertices).toBe(vertices);
    expect(JSON.stringify(vertices)).toBe(before);
    expect(f.opening.cached).toBe(cached);
    expect(f.opening.cached).toEqual({ value: raw, points });
  });
});
