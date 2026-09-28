import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { cancelPixelGesture } from '../../src/common/pixel-gesture';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name: string, context: Record<string, unknown>): (...args: any[]) => any {
  let expression: string | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed);
    if (name === 'toolbar-clear' && ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button') {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      const title = attributes.find((entry) => entry.name.getText(parsed) === 'title')?.initializer;
      const click = attributes.find((entry) => entry.name.getText(parsed) === 'onClick')?.initializer;
      if (title && ts.isStringLiteral(title) && title.text === 'Clear selection' && click && ts.isJsxExpression(click)) expression = click.expression?.getText(parsed);
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed); if (!expression) throw new Error('Missing production callback ' + name);
  const code = ts.transpileModule(`const callback = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return runInNewContext(`(() => { ${code}; return callback; })()`, context);
}
function fixture(kind: 'finite' | 'infinite' | 'oversized' = 'finite') {
  const previous = [{ x: 1, y: 1 }]; const selectionRef = { current: previous }; const gestureEpochRef = { current: 4 };
  const gestureContextRef = { current: {} as object | undefined }; const previewRef = { current: [{ x: 2, y: 2 }] };
  let resolve!: (value: { acquired: boolean; lockId: string }) => void; const pending = new Promise<{ acquired: boolean; lockId: string }>((yes) => { resolve = yes; });
  const release = vi.fn(async () => undefined);
  const cancelGesture = vi.fn(() => cancelPixelGesture(() => { gestureEpochRef.current += 1; gestureContextRef.current = undefined; previewRef.current = []; }, [pending], release));
  const setSelection = vi.fn((value) => { selectionRef.current = value; }); const pauseFramePlayback = vi.fn(); const supersede = vi.fn(); const notify = vi.fn();
  const context: Record<string, unknown> = { document: { id: 'document', revision: 0, activeAssetId: 'asset' }, sprite: kind === 'infinite' ? undefined : { id: 'asset', width: kind === 'oversized' ? 1001 : 3, height: kind === 'oversized' ? 1000 : 2 },
    tilemap: kind === 'infinite' ? { id: 'asset', infinite: true, width: 3, height: 2 } : undefined, activeFrameId: 'frame', selectedEntityId: 'layer', tool: 'pencil', selection: previous,
    selectionRef, gestureEpochRef, gestureContextRef, cancelGesture, pauseFramePlayback, frameActions: { supersede }, setSelection, lassoDraftRef: {}, setSelectionOffset: vi.fn(), setLassoPath: vi.fn(), notify,
  };
  context.beginSelectionAction = handler('beginSelectionAction', context);
  return { context, previous, selectionRef, gestureEpochRef, gestureContextRef, previewRef, cancelGesture, pauseFramePlayback, supersede, notify, setSelection, resolve, release };
}
async function expectRetired(f: ReturnType<typeof fixture>) {
  expect(f.cancelGesture).toHaveBeenCalledOnce(); expect(f.gestureEpochRef.current).toBe(5); expect(f.gestureContextRef.current).toBeUndefined(); expect(f.previewRef.current).toEqual([]);
  expect(f.pauseFramePlayback).toHaveBeenCalledOnce(); expect(f.supersede).toHaveBeenCalledOnce(); expect(f.release).not.toHaveBeenCalled();
  f.resolve({ acquired: true, lockId: 'pending-draw' }); await f.cancelGesture.mock.results[0].value;
  expect(f.release).toHaveBeenCalledExactlyOnceWith('pending-draw');
}

describe('new selection commands retire pending drawing intent', () => {
  it.each(['clear', 'select-all'] as const)('applies %s after cancelling a held or waiting drawing gesture', async (command) => {
    const f = fixture(); handler('onSelectionCommand', f.context)({ detail: command }); await expectRetired(f);
    expect(f.selectionRef.current).toEqual(command === 'clear' ? [] : [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }]);
    expect(f.notify).not.toHaveBeenCalled();
  });

  it.each(['infinite', 'oversized'] as const)('preserves selection but still retires the old gesture when Select All is refused on an %s canvas', async (kind) => {
    const f = fixture(kind); handler('onSelectionCommand', f.context)({ detail: 'select-all' }); await expectRetired(f);
    expect(f.selectionRef.current).toBe(f.previous); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.notify).toHaveBeenCalledOnce();
  });

  it('gives toolbar Clear the same ownership over pending drawing', async () => {
    const f = fixture(); handler('toolbar-clear', f.context)(); await expectRetired(f); expect(f.selectionRef.current).toEqual([]);
  });
});
