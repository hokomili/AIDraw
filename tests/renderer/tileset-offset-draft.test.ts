import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!;
function expression(name: string) {
  let value = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) value = node.initializer!.getText(parsed);
    if (name === 'change' && ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'input' && node.getText(parsed).includes('Tileset drawing offset')) {
      const attribute = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onChange');
      if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer)) value = attribute.initializer.expression!.getText(parsed);
    }
    ts.forEachChild(node, visit);
  }; visit(panel); return value;
}
function evaluate(name: string, context: Record<string, any>) {
  const value = expression(name); if (!value) return undefined;
  return runInNewContext(`(() => { ${ts.transpileModule(`const value = ${value};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return value; })()`, context);
}
function fixture() {
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const replace = vi.fn(() => new Promise<boolean>((yes, no) => { resolve = yes; reject = no; }));
  const draft = { tilesetId: 'atlas', revision: 2, x: '04', y: '-3' };
  const context: Record<string, any> = {
    tileset: { id: 'atlas', revision: 2, tileOffset: { x: 0, y: 0 } }, drawingOffsetDraft: draft,
    drawingOffsetDraftRef: { current: draft }, drawingOffsetPendingRef: { current: false }, tilesetActionLifetime: { current: { mounted: true } },
    MAX_TILESET_DRAWING_OFFSET: 100_000, replace, notify: vi.fn(), axis: 'x', ownsDrawingOffsetField: () => !context.drawingOffsetPendingRef.current,
  };
  context.setDrawingOffsetDraft = vi.fn((next) => {
    const value = typeof next === 'function' ? next(context.drawingOffsetDraftRef.current) : next;
    context.drawingOffsetDraftRef.current = value; context.drawingOffsetDraft = value;
  });
  context.setDrawingOffsetPending = vi.fn((value) => { context.drawingOffsetPendingRef.current = value; });
  const render = () => {
    for (const name of ['getDrawingOffsetDraft', 'parseDrawingOffsetDraft', 'currentDrawingOffsetDraft', 'parsedDrawingOffset', 'drawingOffsetDraftIsValid', 'drawingOffsetDraftIsStale', 'drawingOffsetDraftMatchesTileset']) {
      context[name] = evaluate(name, context);
    }
    return evaluate('applyDrawingOffset', context);
  };
  const run = render();
  const change = (axis: string, value: string) => { context.axis = axis; evaluate('change', context)({ currentTarget: { value } }); };
  return { context, draft, run, render, change, replace, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

describe('tileset drawing-offset draft completion', () => {
  it('retains submitted values through pending and refusal, including input before repaint', async () => {
    const f = fixture(); const attempt = f.run(); expect(f.context.drawingOffsetDraft).toEqual(f.draft); f.run(); f.change('x', '9');
    expect(f.context.drawingOffsetDraft).toEqual(f.draft); expect(f.replace).toHaveBeenCalledOnce();
    f.resolve(false); await attempt; await flush(); expect(f.context.drawingOffsetDraft).toEqual(f.draft);
    const retry = f.render()(); f.resolve(true); await retry; expect(f.context.drawingOffsetDraft).toBeUndefined();
  });

  it('submits both latest field values even before a repaint', async () => {
    const f = fixture(); f.change('x', '12'); f.change('y', '-8'); const attempt = f.run();
    expect(f.replace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tileOffset: { x: 12, y: -8 } }), 'Change tileset drawing offset');
    f.resolve(false); await attempt; expect(f.context.drawingOffsetDraft).toMatchObject({ x: '12', y: '-8' });
  });

  it('retains an externally stale draft until explicit reset instead of overwriting newer values', async () => {
    const f = fixture(); f.context.tileset = { ...f.context.tileset, revision: 3, tileOffset: { x: 7, y: 6 } };
    const run = f.render(); expect(f.context.currentDrawingOffsetDraft).toEqual(f.draft); await run();
    expect(f.replace).not.toHaveBeenCalled(); expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('Reset'), 'warning');
  });

  it('reports uncertainty without clearing, retrying or rolling back the submitted draft', async () => {
    const f = fixture(); const attempt = f.run(); f.reject(); await attempt;
    expect(f.context.drawingOffsetDraft).toEqual(f.draft); expect(f.replace).toHaveBeenCalledOnce();
    expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning');
    expect(f.context.drawingOffsetPendingRef.current).toBe(false);
  });

  it('leaves a newer draft and an unmounted editor alone after confirmation', async () => {
    const f = fixture(); const attempt = f.run(); const newer = { ...f.draft, x: '21' };
    f.context.drawingOffsetDraftRef.current = newer; f.context.drawingOffsetDraft = newer;
    f.resolve(true); await attempt; expect(f.context.drawingOffsetDraft).toEqual(newer);
    const next = fixture(); const leaving = next.run(); next.context.tilesetActionLifetime.current.mounted = false;
    const updates = next.context.setDrawingOffsetPending.mock.calls.length; next.reject(); await leaving;
    expect(next.context.setDrawingOffsetPending).toHaveBeenCalledTimes(updates); expect(next.context.notify).not.toHaveBeenCalled();
  });

  it('refuses blank/fractional/out-of-range input and clears a normalized no-op without history', async () => {
    const f = fixture();
    for (const value of ['', '1.5', '100001']) { f.change('x', value); await f.render()(); expect(f.replace).not.toHaveBeenCalled(); }
    f.change('x', '-0'); f.change('y', '0.0'); await f.render()();
    expect(f.replace).not.toHaveBeenCalled(); expect(f.context.drawingOffsetDraft).toBeUndefined();
  });
});
