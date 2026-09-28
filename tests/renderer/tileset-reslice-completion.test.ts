import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!;
function expression(name: string) {
  let value = ''; const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) value = node.initializer!.getText(parsed);
    if (name === 'commit' && ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'TilesetSliceEditor') {
      const attribute = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onCommit');
      if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer)) value = attribute.initializer.expression!.getText(parsed);
    } ts.forEachChild(node, visit);
  }; visit(panel); return value;
}
function callback(name: string, context: Record<string, unknown>) {
  const code = expression(name); if (!code) return undefined;
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${code};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function fixture() {
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const replace = vi.fn(() => new Promise<boolean>((done, fail) => { resolve = done; reject = fail; }));
  const document = { kind: 'pixel', id: 'project', activeAssetId: 'atlas', revision: 4 }; let active = document;
  const listeners = new Set<() => void>(); const scope = { mounted: true, pending: false, choice: 0, retire: undefined as (() => void) | undefined };
  const context: Record<string, any> = { document, tileset: { id: 'atlas' }, replace, tilesetActionLifetime: { current: scope }, notify: vi.fn(), setTilesetActionPending: vi.fn(), setSelectedTileId: vi.fn(), setSelectedCollisionIds: vi.fn(), useEditorStore: { getState: () => ({ snapshot: { activeDocument: active }, selectedTool: 'select' }), subscribe: (listen: () => void) => { listeners.add(listen); return () => listeners.delete(listen); } } };
  context.runTilesetAction = callback('runTilesetAction', context);
  const run = () => callback('commit', context)!({ id: 'atlas', revision: 0 }, 2, { droppedMetadataTiles: 1, droppedAnimationFrames: 0, droppedCollisionShapes: 1, droppedCustomProperties: 0, droppedWangColors: 0, droppedWangTiles: 0 });
  return { context, scope, replace, run, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')), listeners, leave: () => { active = { ...document, id: 'other' }; for (const listen of listeners) listen(); active = document; for (const listen of listeners) listen(); } };
}
describe('tileset re-slice completion ownership', () => {
  it('does not announce or select a re-slice until confirmed', async () => {
    const f = fixture(); f.run(); expect(f.context.notify).not.toHaveBeenCalled(); expect(f.context.setSelectedTileId).not.toHaveBeenCalled(); expect(f.context.setSelectedCollisionIds).not.toHaveBeenCalled();
    f.resolve(false); await flush(); expect(f.context.notify).not.toHaveBeenCalled(); expect(f.context.setSelectedTileId).not.toHaveBeenCalled();
  });
  it('preserves a newer tile or collision choice even when it returns to the same value', async () => {
    const f = fixture(); f.run(); f.scope.choice += 2; f.resolve(true); await flush(); expect(f.context.setSelectedTileId).not.toHaveBeenCalled(); expect(f.context.setSelectedCollisionIds).not.toHaveBeenCalled(); expect(f.context.notify).not.toHaveBeenCalled();
  });
  it('retires completion after leaving the document and returning', async () => {
    const f = fixture(); f.run(); f.leave(); f.resolve(true); await flush(); expect(f.context.setSelectedTileId).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it('commits once while pending and applies the reviewed selection and loss notice on confirmation', async () => {
    const f = fixture(); f.run(); f.run(); expect(f.replace).toHaveBeenCalledOnce(); f.resolve(true); await flush();
    expect(f.context.setSelectedTileId).toHaveBeenCalledExactlyOnceWith(2); expect(f.context.setSelectedCollisionIds).toHaveBeenCalledExactlyOnceWith([]); expect(f.context.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Re-sliced after explicit review'), 'warning'); expect(f.listeners.size).toBe(0);
  });
  it('contains uncertain completion, preserves selection and allows an explicit retry', async () => {
    const f = fixture(); f.run(); f.reject(); await flush(); expect(f.context.setSelectedTileId).not.toHaveBeenCalled(); expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning');
    f.run(); f.resolve(true); await flush(); expect(f.replace).toHaveBeenCalledTimes(2); expect(f.context.setSelectedTileId).toHaveBeenCalledOnce();
  });
  it('retires on real tile/collision setters and unmount cleanup without leaking subscriptions', async () => {
    const f = fixture(); f.context.updateSelectedTileId = vi.fn(); f.context.updateSelectedCollisionIds = vi.fn(); f.run();
    callback('setSelectedTileId', f.context)!(3); callback('setSelectedTileId', f.context)!(0); callback('setSelectedCollisionIds', f.context)!(['new-collision']);
    f.resolve(true); await flush(); expect(f.context.setSelectedTileId).not.toHaveBeenCalled(); expect(f.scope.choice).toBe(3); expect(f.listeners.size).toBe(0);
    const other = fixture(); other.run(); other.scope.mounted = false; other.scope.retire?.(); expect(other.listeners.size).toBe(0); other.resolve(true); await flush(); expect(other.context.notify).not.toHaveBeenCalled();
  });
});
