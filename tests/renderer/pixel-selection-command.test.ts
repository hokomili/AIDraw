
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    setSelectedMapObject: (owner: { objectId: string }) => { (context.setSelected ?? context.setSelectedEntity)?.(owner.objectId); },
    mapObjectSelectionLayer, resolveMapObjectSelection,
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  if (!('selectedMapObject' in context)) Object.defineProperty(context, 'selectedMapObject', { configurable: true,
    get: () => context.tilemap ? resolveMapObjectSelection(context.document?.id ?? '', context.tilemap, context.selectedEntityId, context.selectedMapObjectOwner) : undefined });
  return runMapSelectionOriginalContext(code, context, options);
}
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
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
  const context: Record<string, unknown> = { active: true, document: { id: 'document', revision: 0, activeAssetId: 'asset' }, sprite: kind === 'infinite' ? undefined : { id: 'asset', width: kind === 'oversized' ? 1001 : 3, height: kind === 'oversized' ? 1000 : 2 },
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

type SelectionListenerScope = 'sprite' | 'finite-map' | 'infinite-map';
function selectionListenerFixture() {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes("window.addEventListener('aidraw:pixel-selection-command'")) expression = node.arguments[0].getText(parsed); ts.forEachChild(node, visit); };
  visit(parsed); if (!expression) throw new Error('Missing selection command effect');
  const listeners = new Set<(event: unknown) => void>(), calls: unknown[][] = [];
  const state = { selection: [{ x: 9, y: 9 }], offset: { x: 1, y: 1 } as { x: number; y: number } | undefined, lasso: [{ x: 2, y: 2 }], epoch: 4 }, draft = { current: { held: true } as unknown };
  const data = () => structuredClone({ ...state, draft: draft.current });
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); };
  const install = (scope: SelectionListenerScope) => {
    const setup = runInNewContext(`(() => { ${ts.transpileModule(`const setup = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return setup; })()`, {
      sprite: scope === 'sprite' ? { width: 3, height: 2 } : undefined, tilemap: scope === 'sprite' ? undefined : { width: 3, height: 2, infinite: scope === 'infinite-map' },
      beginSelectionAction: () => { calls.push(['begin']); state.epoch += 1; }, runSelectionCommand: (work: () => unknown) => { calls.push(['run']); return work(); },
      copyLocalSelection: record('copy'), cutLocalSelection: record('cut'), pasteLocalSelection: record('paste'), deleteSelection: record('delete'), notify: record('notify'), lassoDraftRef: draft,
      setSelection: (value: typeof state.selection) => { calls.push(['selection', value]); state.selection = value; },
      setSelectionOffset: (value: typeof state.offset) => { calls.push(['offset', value]); state.offset = value; }, setLassoPath: (value: typeof state.lasso) => { calls.push(['lasso', value]); state.lasso = value; },
      window: { addEventListener: (_name: string, listener: (event: unknown) => void) => listeners.add(listener), removeEventListener: (_name: string, listener: (event: unknown) => void) => listeners.delete(listener) },
    }) as () => () => void;
    const cleanup = setup(), saved = [...listeners].at(-1)!; return { cleanup, saved };
  };
  return { listeners, calls, state, draft, data, install, dispatch: (command: string) => { for (const listener of listeners) listener({ detail: command }); } };
}
const selectionListenerScenes = (['sprite', 'finite-map', 'infinite-map'] as const).flatMap(scope => (['copy', 'cut', 'paste', 'delete', 'clear', 'select-all'] as const).map(command => ({ scope, command })));
describe('pixel installed selection listener lifetime', () => {
  it.each(selectionListenerScenes.flatMap(scene => (['replacement', 'unmount'] as const).map(retirement => ({ ...scene, retirement }))))('retires $scope $command after $retirement', ({ scope, command, retirement }) => {
    const f = selectionListenerFixture(), previous = f.install(scope); previous.cleanup(); const current = retirement === 'replacement' ? f.install(scope) : undefined, expected = f.data(); previous.saved({ detail: command });
    expect(f.listeners.has(previous.saved)).toBe(false); expect(f.listeners.size).toBe(current ? 1 : 0); if (current) expect(f.listeners.has(current.saved)).toBe(true);
    expect(f.calls).toEqual([]); expect(f.data()).toEqual(expected); current?.cleanup();
  });
  it.each(selectionListenerScenes)('keeps current $scope $command available after replacement', ({ scope, command }) => {
    const f = selectionListenerFixture(), previous = f.install(scope); previous.cleanup(); const current = f.install(scope), expected = f.data(); f.dispatch(command);
    expect(f.listeners.has(previous.saved)).toBe(false); expect(f.listeners.has(current.saved)).toBe(true); expect(f.listeners.size).toBe(1);
    if (command === 'clear') {
      expect(f.calls).toEqual([['begin'], ['selection', []], ['offset', undefined], ['lasso', []]]);
      expect(f.data()).toEqual({ selection: [], offset: undefined, lasso: [], epoch: 5, draft: undefined });
    } else if (command === 'select-all') {
      const selected = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }];
      expect(f.calls).toEqual(scope === 'infinite-map' ? [['begin'], ['notify', 'Select All is not finite on an infinite map; drag a bounded selection instead.', 'warning']] : [['begin'], ['selection', selected]]);
      expect(f.data()).toEqual({ ...expected, epoch: 5, ...(scope === 'infinite-map' ? {} : { selection: selected }) });
    } else { expect(f.calls).toEqual([['run'], [command]]); expect(f.data()).toEqual(expected); }
    current.cleanup();
  });
});
