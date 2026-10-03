import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction, createId, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, type ShapeObject } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { createIllustrationClipboardActions } from '../../src/renderer/illustration-clipboard';
import type { ApplyTransactionResponse, WorkspaceSnapshot } from '../../src/common/contracts';

type ClipboardState = ReturnType<Parameters<typeof createIllustrationClipboardActions>[0]['getState']>;

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function keyHandler(context: Record<string, unknown>): (event: unknown) => void {
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'onKey' && node.initializer?.getText(parsed).includes('aidraw:pixel-selection-command')) expression = node.initializer.getText(parsed);
    ts.forEachChild(node, visit);
  };
  visit(parsed); if (!expression) throw new Error('Missing production application keyboard handler');
  return runInNewContext(`(() => { ${ts.transpileModule(`const callback = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return callback; })()`, context);
}
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
function fixture() {
  const document = createIllustrationDocument('Cut source');
  const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!;
  const time = nowIso();
  const object: ShapeObject = { id: 'cut-shape', type: 'shape', shape: 'rectangle', name: 'Keep me until copied', layerId: layer.id, revision: 0, createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM }, width: 4, height: 3, fill: { kind: 'solid', color: '#123456' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
  document.objects[object.id] = object; layer.objectIds!.push(object.id);
  const copy = deferred<{ copied: boolean; kind?: string }>();
  const apply = vi.fn<ClipboardState['apply']>(async () => true);
  const state: ClipboardState = { snapshot: { activeDocumentId: document.id, activeDocument: document } as WorkspaceSnapshot, selectedEntityIds: [object.id], selectedTool: 'select', apply, setSelectedEntities: vi.fn(), notify: vi.fn() };
  const listeners = new Set<(state: ClipboardState) => void>();
  const update = (values: Partial<ClipboardState>) => { Object.assign(state, values); listeners.forEach((listener) => listener(state)); };
  const copySelection = vi.fn(() => copy.promise);
  const paste = deferred<ApplyTransactionResponse>(); const pasteClipboard = vi.fn(() => paste.promise);
  const actions = createIllustrationClipboardActions({ getState: () => state, subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, copySelection, pasteClipboard });
  class Element {}
  const run = keyHandler({ active: true, deleteActions: { cancel: vi.fn() }, clipboardActions: actions, window: { aidraw: { copySelection } }, document: { querySelector: () => null }, useEditorStore: { getState: () => state }, HTMLInputElement: Element, HTMLTextAreaElement: Element, HTMLSelectElement: Element, HTMLElement: Element, shortcutActionForEvent: () => undefined });
  const key = (key: string, repeat = false) => run({ key, repeat, ctrlKey: key !== 'Escape', metaKey: false, shiftKey: false, target: {}, preventDefault: vi.fn() });
  const cut = () => key('x');
  return { state, copy, copySelection, cut, key, document, actions, apply, update, listeners, paste, pasteClipboard };
}

describe('illustration Cut keyboard ownership (source callbacks)', () => {
  it('waits for clipboard success before removing any artwork', async () => {
    const f = fixture(); f.cut();
    expect(f.state.apply).not.toHaveBeenCalled(); expect(f.state.setSelectedEntities).not.toHaveBeenCalled();
    f.copy.resolve({ copied: true, kind: 'illustration-objects' }); await flush();
    expect(f.state.apply).toHaveBeenCalledExactlyOnceWith('Cut objects', [{ kind: 'illustration.object.delete', objectId: 'cut-shape', expectedRevision: 0 }], f.document.id, f.document.revision);
    expect(f.copySelection).toHaveBeenCalledExactlyOnceWith(['cut-shape'], { documentId: f.document.id, revision: f.document.revision });
  });
  it('preserves artwork and selection when the clipboard reports no copy', async () => {
    const f = fixture(); f.cut(); f.copy.resolve({ copied: false }); await flush();
    expect(f.state.apply).not.toHaveBeenCalled(); expect(f.state.setSelectedEntities).not.toHaveBeenCalled();
  });

  it('keeps artwork on a rejected clipboard write and permits an explicit later retry', async () => {
    const f = fixture(); f.cut(); f.copy.reject(new Error('Clipboard busy')); await flush();
    expect(f.apply).not.toHaveBeenCalled(); expect(f.state.setSelectedEntities).not.toHaveBeenCalled(); expect(f.state.notify).toHaveBeenCalledWith('The selection could not be copied. Nothing was cut.', 'warning'); expect(f.listeners.size).toBe(0);
    f.copySelection.mockResolvedValueOnce({ copied: true }); f.cut(); await flush(); expect(f.apply).toHaveBeenCalledOnce();
  });

  it.each(['selection', 'tool', 'document', 'revision', 'escape', 'dispose'] as const)('retires delayed deletion after %s changes, even when old state returns', async (change) => {
    const f = fixture(); const before = { ...f.state }; f.cut();
    if (change === 'selection') f.update({ selectedEntityIds: ['new-selection'] });
    if (change === 'tool') f.update({ selectedTool: 'brush' });
    if (change === 'document') f.update({ snapshot: { ...f.state.snapshot!, activeDocumentId: 'other', activeDocument: { ...f.document, id: 'other' } } });
    if (change === 'revision') f.update({ snapshot: { ...f.state.snapshot!, activeDocument: { ...f.document, revision: f.document.revision + 1 } } });
    if (change === 'escape') f.key('Escape');
    if (change === 'dispose') f.actions.dispose();
    f.update(before); f.copy.resolve({ copied: true }); await flush();
    expect(f.apply).not.toHaveBeenCalled(); expect(f.state.setSelectedEntities).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });

  it('consumes held-key repeats and excludes a second transfer until the first finishes', async () => {
    const f = fixture(); f.cut(); f.key('x', true); expect(f.copySelection).toHaveBeenCalledOnce();
    f.key('c'); expect(f.copySelection).toHaveBeenCalledOnce(); f.copy.resolve({ copied: true }); await flush(); expect(f.apply).not.toHaveBeenCalled();
    f.copySelection.mockResolvedValueOnce({ copied: true }); f.cut(); await flush(); expect(f.apply).toHaveBeenCalledOnce();
  });

  it.each(['refused', 'uncertain', 'new-selection', 'later-revision'] as const)('preserves selection when deletion is %s', async (outcome) => {
    const f = fixture(); const commit = deferred<boolean>(); f.apply.mockImplementationOnce(() => commit.promise);
    f.cut(); f.copy.resolve({ copied: true }); await flush(); expect(f.apply).toHaveBeenCalledOnce();
    if (outcome === 'new-selection') f.update({ selectedEntityIds: ['new-selection'] });
    if (outcome === 'later-revision') f.update({ snapshot: { ...f.state.snapshot!, activeDocument: { ...f.document, revision: f.document.revision + 2 } } });
    if (outcome === 'uncertain') commit.reject(new Error('Reply lost')); else commit.resolve(outcome !== 'refused');
    await flush(); expect(f.state.setSelectedEntities).not.toHaveBeenCalled(); expect(f.copySelection).toHaveBeenCalledOnce(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.listeners.size).toBe(0);
    if (outcome === 'uncertain') expect(f.state.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning');
  });

  it('copies without deletion and rejects an empty object selection before copying', async () => {
    const f = fixture(); f.key('c'); f.copy.resolve({ copied: true }); await flush(); expect(f.apply).not.toHaveBeenCalled();
    f.update({ selectedEntityIds: [] }); f.cut(); await flush(); expect(f.copySelection).toHaveBeenCalledOnce(); expect(f.apply).not.toHaveBeenCalled();
  });

  it('cuts through a revision-bound canonical transaction and restores exact artwork through Undo', async () => {
    const f = fixture(); const before = structuredClone(f.document); let result: ReturnType<typeof applyTransaction> | undefined;
    f.apply.mockImplementationOnce(async (label, operations, documentId, revision) => {
      result = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('human-op'), documentId: documentId!, expectedDocumentRevision: revision, label, operations, actor: HUMAN_ACTOR, createdAt: nowIso() });
      f.update({ snapshot: { ...f.state.snapshot!, activeDocument: result.document } }); return true;
    });
    f.cut(); f.copy.resolve({ copied: true }); await flush();
    expect(result!.document.kind).toBe('illustration'); expect(Object.keys((result!.document as typeof f.document).objects)).toEqual([]); expect(f.state.setSelectedEntities).toHaveBeenCalledExactlyOnceWith([]);
    const undone = applyTransaction(result!.document, result!.inverse).document as typeof f.document;
    expect(undone.objects).toEqual(before.objects);
    const layer = undone.layers[before.layerIds[0]]; const originalLayer = before.layers[before.layerIds[0]];
    if (layer.type !== 'vector' || originalLayer.type !== 'vector') throw new Error('Expected vector layers');
    expect(layer.objectIds).toEqual(originalLayer.objectIds);
  });

  it('binds Paste to the displayed document, excludes held repeats and reports confirmed success', async () => {
    const f = fixture(); f.key('v'); f.key('v', true); expect(f.pasteClipboard).toHaveBeenCalledExactlyOnceWith({ documentId: f.document.id, revision: f.document.revision });
    expect(f.state.notify).not.toHaveBeenCalled(); f.paste.resolve({ status: 'committed' }); await flush(); expect(f.state.notify).toHaveBeenCalledWith('Pasted editable artwork.', 'success'); expect(f.apply).not.toHaveBeenCalled();
  });

  it('retires pending Cut before Paste and waits for the previous clipboard transfer to finish', async () => {
    const f = fixture(); f.cut(); f.key('v'); expect(f.pasteClipboard).not.toHaveBeenCalled(); f.copy.resolve({ copied: true }); await flush(); expect(f.apply).not.toHaveBeenCalled();
    f.key('v'); expect(f.pasteClipboard).toHaveBeenCalledOnce(); f.key('c'); expect(f.copySelection).toHaveBeenCalledOnce(); f.paste.resolve({ status: 'committed' }); await flush();
  });

  it('reports an uncertain Paste reply without replay, then permits explicit retry', async () => {
    const f = fixture(); f.key('v'); f.paste.reject(new Error('Reply lost')); await flush(); expect(f.state.notify).toHaveBeenCalledWith(expect.stringContaining('Paste completion could not be confirmed'), 'warning'); expect(f.pasteClipboard).toHaveBeenCalledOnce();
    f.pasteClipboard.mockResolvedValueOnce({ status: 'conflict', message: 'Changed document' }); f.key('v'); await flush(); expect(f.pasteClipboard).toHaveBeenCalledTimes(2); expect(f.state.notify).toHaveBeenCalledWith('Changed document', 'warning');
  });

  it.each(['document', 'dispose'] as const)('suppresses a successful Paste notice after %s changes', async (change) => {
    const f = fixture(); f.key('v');
    if (change === 'document') f.update({ snapshot: { ...f.state.snapshot!, activeDocumentId: 'other', activeDocument: { ...f.document, id: 'other' } } }); else f.actions.dispose();
    f.paste.resolve({ status: 'committed' }); await flush(); expect(f.state.notify).not.toHaveBeenCalled();
  });
});
