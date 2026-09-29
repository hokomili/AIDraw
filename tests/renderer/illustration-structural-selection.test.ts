import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, IDENTITY_TRANSFORM, createId, createIllustrationDocument, generatedEntityName, nowIso, type IllustrationObject } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { applyIllustrationSelectionEdit } from '../../src/renderer/illustration-selection-edit';
import { buildPolishedGoldMaterial } from '../../src/common/material-presets';
import { splitPathAtNode } from '../../src/common/path-nodes';
import { joinPathObjects } from '../../src/common/path-topology';
import { createEditableBooleanPath } from '../../src/common/path-boolean';
import type { WorkspaceSnapshot } from '../../src/common/contracts';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'ObjectInspector')!;
type State = ReturnType<Parameters<typeof applyIllustrationSelectionEdit>[0]['getState']>;
const routes = ['boolean', 'applyPolishedGold', 'groupSelected', 'splitSelectedPath', 'joinSelectedPaths', 'delete', 'mask'] as const;
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function fixture(route: typeof routes[number]) {
  const document = createIllustrationDocument(); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const timestamp = nowIso();
  const path = route === 'splitSelectedPath' || route === 'joinSelectedPaths';
  const count = route === 'splitSelectedPath' || route === 'applyPolishedGold' ? 1 : 2;
  const objects: IllustrationObject[] = Array.from({ length: count }, (_, index) => {
    const common = { id: `object-${index}`, name: `Object ${index}`, revision: 0, layerId: layer.id, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal' as const, transform: { ...IDENTITY_TRANSFORM }, fill: { kind: 'solid' as const, color: '#abcdef' }, stroke: { paint: { kind: 'none' as const }, width: 0, opacity: 1, lineCap: 'round' as const, lineJoin: 'round' as const, dash: [] } };
    return path ? { ...common, type: 'path', pathData: index ? 'M4 4L8 4L8 8' : 'M0 0L4 0L4 4', closed: false, fillRule: 'nonzero' } : { ...common, type: 'shape', shape: 'rectangle', width: 8, height: 8, cornerRadius: 0 };
  });
  for (const object of objects) { layer.objectIds.push(object.id); document.objects[object.id] = object; }
  const selection = objects.map((object) => object.id); let resolve!: (value: boolean) => void;
  const apply = vi.fn<State['apply']>(() => new Promise<boolean>((done) => { resolve = done; }));
  const setSelected = vi.fn(); const state: State = { snapshot: { activeDocument: document } as WorkspaceSnapshot, selectedEntityIds: selection, selectedTool: 'select', apply, notify: vi.fn() };
  const listeners = new Set<(state: State) => void>(); const host = { getState: () => state, subscribe: (listener: (state: State) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } }; const lifetime = { mounted: true, pending: false };
  const applySelection = (label: string, operations: Parameters<State['apply']>[1], onConfirmed: () => void) => applyIllustrationSelectionEdit(host, lifetime, document, selection, label, operations, onConfirmed);
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === route) expression = node.initializer!.getText(parsed);
    if ((route === 'delete' || route === 'mask') && ts.isJsxAttribute(node) && node.name.getText(parsed) === 'onClick' && node.initializer && ts.isJsxExpression(node.initializer)) {
      const value = node.initializer.expression?.getText(parsed); if (value?.includes(route === 'delete' ? '"Delete objects"' : '"Mask selected objects"')) expression = value;
    }
    ts.forEachChild(node, visit);
  }; visit(component); expect(expression).not.toBe('');
  const run = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText}; return action; })()`, { document, objects, object: objects.at(-1), pathObjects: objects, pathSplitMinimum: 1, pathSplitMaximum: 1, selectedSplitNode: 1, parentGroup: undefined, selectionMask: objects.at(-1), apply, applySelection, setSelected, notify: state.notify, buildPolishedGoldMaterial, splitPathAtNode, joinPathObjects, createId, generatedEntityName, nowIso, HUMAN_ACTOR, IDENTITY_TRANSFORM, structuredClone, Error, require: (name: string) => { if (name !== '../common/path-boolean') throw new Error('Unexpected import'); return { createEditableBooleanPath }; } });
  return { apply, setSelected, state, run: () => run('union'), resolve: (value: boolean) => resolve(value), changeSelection: () => { state.selectedEntityIds = ['newer']; for (const listen of listeners) listen(state); }, listeners };
}
describe('object-inspector structural selection ownership', () => {
  it.each(routes)('%s does not replace newer selection after a delayed reply', async (route) => {
    const f = fixture(route); const pending = f.run(); await flush(); expect(f.apply).toHaveBeenCalledOnce(); f.changeSelection(); f.resolve(true); await pending; await flush(); expect(f.setSelected).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it.each(routes)('%s retains a confirmed selection change and keeps refusal inert', async (route) => {
    const f = fixture(route); const pending = f.run(); await flush(); expect(f.setSelected).not.toHaveBeenCalled(); f.resolve(false); await pending; await flush(); expect(f.setSelected).not.toHaveBeenCalled();
    const retry = f.run(); await flush(); f.resolve(true); await retry; await flush(); expect(f.setSelected).toHaveBeenCalledOnce(); expect(f.listeners.size).toBe(0);
  });
});
