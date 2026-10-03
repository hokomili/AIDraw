import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction, createId, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, type ShapeObject } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { createIllustrationDeleteActions } from '../../src/renderer/illustration-delete';
import type { WorkspaceSnapshot } from '../../src/common/contracts';

type DeleteState = ReturnType<Parameters<typeof createIllustrationDeleteActions>[0]['getState']>;

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function keyboard(context: Record<string, unknown>) {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'onKey' && node.initializer?.getText(parsed).includes('aidraw:pixel-selection-command')) expression = node.initializer.getText(parsed); ts.forEachChild(node, visit); };
  visit(parsed); if (!expression) throw new Error('Missing application keyboard handler');
  return runInNewContext(`(() => { ${ts.transpileModule(`const callback = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return callback; })()`, context);
}
const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
function fixture() {
  const document = createIllustrationDocument('Deletion'); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const time = nowIso();
  const object: ShapeObject = { id: 'delete-shape', type: 'shape', shape: 'rectangle', name: 'Selected shape', layerId: layer.id, revision: 0, createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM }, width: 4, height: 3, fill: { kind: 'solid', color: '#abcdef' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
  document.objects[object.id] = object; layer.objectIds.push(object.id);
  let resolve!: (committed: boolean) => void; let reject!: (error: Error) => void; const promise = new Promise<boolean>((done, fail) => { resolve = done; reject = fail; });
  const apply = vi.fn<DeleteState['apply']>(() => promise);
  const state: DeleteState = { snapshot: { activeDocumentId: document.id, activeDocument: document } as WorkspaceSnapshot, selectedEntityIds: [object.id], selectedTool: 'select', apply, setSelectedEntities: vi.fn(), notify: vi.fn() };
  const listeners = new Set<(state: DeleteState) => void>();
  const update = (values: Partial<DeleteState>) => { Object.assign(state, values); listeners.forEach((listener) => listener(state)); };
  const actions = createIllustrationDeleteActions({ getState: () => state, subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; } });
  class Element {}
  const run = keyboard({ active: true, deleteActions: actions, document: { querySelector: () => null }, useEditorStore: { getState: () => state }, clipboardActions: { cancel: vi.fn() }, shortcutActionForEvent: () => undefined, HTMLInputElement: Element, HTMLTextAreaElement: Element, HTMLSelectElement: Element, HTMLElement: Element });
  const press = (key = 'Delete') => run({ key, preventDefault: vi.fn() });
  return { state, press, resolve, reject, document, actions, apply, update, listeners };
}

describe('illustration Delete completion (source callbacks)', () => {
  it('keeps selection while the delete request is pending', async () => {
    const f = fixture(); f.press(); expect(f.state.apply).toHaveBeenCalledOnce(); expect(f.state.setSelectedEntities).not.toHaveBeenCalled();
    f.resolve(true); await flush(); expect(f.state.setSelectedEntities).toHaveBeenCalledExactlyOnceWith([]);
  });
  it('retains selection when the transaction refuses deletion', async () => {
    const f = fixture(); f.press(); f.resolve(false); await flush(); expect(f.state.setSelectedEntities).not.toHaveBeenCalled();
  });

  it.each(['selection', 'tool', 'document', 'later-revision', 'escape', 'dispose'] as const)('keeps newer UI intent after %s changes while deletion is pending', async (change) => {
    const f = fixture(); const before = { ...f.state }; f.press();
    if (change === 'selection') f.update({ selectedEntityIds: ['new-selection'] });
    if (change === 'tool') f.update({ selectedTool: 'brush' });
    if (change === 'document') f.update({ snapshot: { ...f.state.snapshot!, activeDocumentId: 'other', activeDocument: { ...f.document, id: 'other' } } });
    if (change === 'later-revision') f.update({ snapshot: { ...f.state.snapshot!, activeDocument: { ...f.document, revision: f.document.revision + 2 } } });
    if (change === 'escape') f.press('Escape');
    if (change === 'dispose') f.actions.dispose();
    f.update(before); f.resolve(true); await flush(); expect(f.state.setSelectedEntities).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });

  it('holds one request across repeats, reports an uncertain reply, then permits explicit retry', async () => {
    const f = fixture(); f.press(); f.press(); expect(f.apply).toHaveBeenCalledOnce(); f.reject(new Error('Reply lost')); await flush();
    expect(f.state.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning'); expect(f.state.setSelectedEntities).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
    f.apply.mockResolvedValueOnce(true); f.press(); await flush(); expect(f.apply).toHaveBeenCalledTimes(2); expect(f.state.setSelectedEntities).toHaveBeenCalledExactlyOnceWith([]);
  });

  it('does not clear a layer-only or empty selection with no object deletion', async () => {
    const f = fixture(); f.update({ selectedEntityIds: [f.document.layerIds[0]] }); f.press(); await flush(); expect(f.apply).not.toHaveBeenCalled(); expect(f.state.setSelectedEntities).not.toHaveBeenCalled();
    f.update({ selectedEntityIds: [] }); f.press(); await flush(); expect(f.apply).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });

  it('binds document/object revisions and clears selection after exact deletion with canonical Undo', async () => {
    const f = fixture(); const before = structuredClone(f.document); let result: ReturnType<typeof applyTransaction> | undefined;
    f.apply.mockImplementationOnce(async (label, operations, documentId, revision) => {
      result = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('human-op'), documentId: documentId!, expectedDocumentRevision: revision, label, operations, actor: HUMAN_ACTOR, createdAt: nowIso() });
      f.update({ snapshot: { ...f.state.snapshot!, activeDocument: result.document } }); return true;
    });
    f.press('Backspace'); await flush(); expect(f.apply).toHaveBeenCalledExactlyOnceWith('Delete objects', [{ kind: 'illustration.object.delete', objectId: 'delete-shape', expectedRevision: 0 }], f.document.id, f.document.revision);
    expect(Object.keys((result!.document as typeof f.document).objects)).toEqual([]); expect(f.state.setSelectedEntities).toHaveBeenCalledExactlyOnceWith([]);
    const undone = applyTransaction(result!.document, result!.inverse).document as typeof f.document;
    expect(undone.objects).toEqual(before.objects);
    const layer = undone.layers[before.layerIds[0]]; const originalLayer = before.layers[before.layerIds[0]];
    if (layer.type !== 'vector' || originalLayer.type !== 'vector') throw new Error('Expected vector layers');
    expect(layer.objectIds).toEqual(originalLayer.objectIds);
  });
});
