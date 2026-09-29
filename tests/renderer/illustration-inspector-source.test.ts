import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, IDENTITY_TRANSFORM, applyTransaction, createId, createIllustrationDocument, generatedEntityName, nowIso, type CanvasTransaction, type IllustrationDocument, type ShapeObject } from '@aidraw/core';
import { useEditorStore } from '../../src/renderer/store';
import type { AIDrawDesktopAPI, WorkspaceSnapshot } from '../../src/common/contracts';
import { applyIllustrationSelectionEdit } from '../../src/renderer/illustration-selection-edit';
import { layerSiblingMoveIndex } from '../../src/common/layer-tree';
import { planIllustrationObjectDuplicate } from '@common/illustration-duplicate';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const components = ['IllustrationLayers', 'ObjectInspector', 'ArtboardInspector'] as const;
function callback(component: string, name: string, context: Record<string, unknown>) {
  const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === component)!; let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function snapshot(document: IllustrationDocument): WorkspaceSnapshot { return { workspaceRevision: 1, activeDocumentId: document.id, activeDocument: document, documents: [], jobs: [], canUndo: false, canRedo: false, agentHistories: [], checkpoints: [], mcp: { running: true, sessions: [] } }; }
function fixture(component: typeof components[number]) {
  const document = createIllustrationDocument(); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const time = nowIso();
  const object: ShapeObject = { id: 'shape', type: 'shape', shape: 'rectangle', cornerRadius: 0, name: 'Shape', layerId: layer.id, revision: 0, createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM }, width: 4, height: 3, fill: { kind: 'solid', color: '#abcdef' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
  document.objects[object.id] = object; layer.objectIds.push(object.id);
  let live = structuredClone(document); let inverse!: CanvasTransaction;
  const request = vi.fn<AIDrawDesktopAPI['applyTransaction']>(async (transaction) => { try { const result = applyTransaction(live, transaction); live = result.document as IllustrationDocument; inverse = result.inverse; return { status: 'committed' }; } catch { return { status: 'conflict', message: 'Source changed' }; } });
  const selection = [object.id];
  vi.stubGlobal('window', { aidraw: { applyTransaction: request }, setTimeout: vi.fn() }); useEditorStore.setState({ snapshot: snapshot(live), selectedEntityIds: selection, selectedEntityId: object.id, selectedTool: 'select' });
  const lifetime = { mounted: true, pending: false }; const setSelectedObjects = vi.fn(useEditorStore.getState().setSelectedEntities);
  const context: Record<string, unknown> = { document, selected: object.id, selectedObjects: selection, applyTransaction: useEditorStore.getState().apply, useEditorStore: (select: (state: unknown) => unknown) => select(useEditorStore.getState()), snapSettings: document.snapSettings, setSelectedObjects, setSelected: vi.fn(useEditorStore.getState().setSelectedEntity), structuredClone, nowIso, createId, generatedEntityName, planIllustrationObjectDuplicate, HUMAN_ACTOR, notify: vi.fn(), applySelection: (label: string, operations: CanvasTransaction['operations'], onConfirmed: () => void) => applyIllustrationSelectionEdit(useEditorStore, lifetime, document, selection, label, operations, onConfirmed) };
  context.apply = callback(component, 'apply', context);
  const run = () => component === 'ArtboardInspector' ? callback(component, 'replaceSnapping', context)({ grid: true }) : callback(component, 'replace', context)({ ...(component === 'IllustrationLayers' ? layer : object), name: 'Edited' }, 'Rename');
  return { document, layer, object, request, run, setSelectedObjects, moveLayerBy: (direction: -1 | 1) => callback(component, 'moveSelectedLayerBy', { ...context, selectedLayer: layer, layerSiblingMoveIndex })(direction), rename: () => callback(component, 'replaceObject', context)({ ...object, name: 'Renamed object' }, 'Rename object'), action: (name: string) => callback(component, name, context)(name === 'remove' ? layer : object), current: () => live, inverse: () => inverse, setLive(next: IllustrationDocument) { live = next; useEditorStore.setState({ snapshot: snapshot(live) }); } };
}
const flush = async () => { for (let index = 0; index < 6; index++) await Promise.resolve(); };
afterEach(() => vi.unstubAllGlobals());
describe('illustration inspector source ownership', () => {
  it.each(components)('%s cannot edit a different document with cloned IDs', async (component) => {
    const f = fixture(component); const other = structuredClone(f.document); other.id = 'other'; f.setLive(other); const result = await f.run(); expect(result).toBe(false); expect(f.request).not.toHaveBeenCalled(); expect(f.current()).toEqual(other);
  });
  it.each(components)('%s refuses an old plan after a document-level change', async (component) => {
    const f = fixture(component); const changed = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Newer document', operations: [{ kind: 'document.rename', name: 'Newer' }] }).document as IllustrationDocument;
    f.setLive(changed); await f.run(); expect(f.current()).toEqual(changed);
  });
  it.each(components)('%s retains a valid authored edit and exact Undo', async (component) => {
    const f = fixture(component); const result = await f.run(); expect(result).toBe(true); expect(f.request).toHaveBeenCalledOnce(); expect(f.current().revision).toBe(1); expect(f.request.mock.calls[0][0].expectedDocumentRevision).toBe(0);
    const restored = applyTransaction(f.current(), f.inverse()).document as IllustrationDocument;
    for (const collection of ['objects', 'layers'] as const) {
      expect(Object.keys(restored[collection])).toEqual(Object.keys(f.document[collection]));
      for (const [id, entry] of Object.entries(restored[collection])) expect(entry).toEqual({ ...f.document[collection][id], revision: entry.revision, updatedAt: entry.updatedAt });
    }
    expect(restored.snapSettings).toEqual(f.document.snapSettings);
  });
});

describe('illustration outliner selection completion', () => {
  it('moves a selected illustration layer one sibling step and restores its order with Undo', async () => {
    const f = fixture('IllustrationLayers'); const index = f.document.layerIds.indexOf(f.layer.id); const direction = index > 0 ? -1 : 1;
    expect(await f.moveLayerBy(direction)).toBe(true);
    const expected = f.document.layerIds.filter((id) => id !== f.layer.id); expected.splice(index + direction, 0, f.layer.id);
    expect(f.current().layerIds).toEqual(expected); expect(f.current().layers[f.layer.id].parentId).toBe(f.layer.parentId); expect(f.current().objects).toEqual(f.document.objects);
    const restored = applyTransaction(f.current(), f.inverse()).document as IllustrationDocument; expect(restored.layerIds).toEqual(f.document.layerIds); expect(restored.objects).toEqual(f.document.objects);
  });
  it('leaves the sibling boundary and stale reviewed illustration order unchanged', async () => {
    const f = fixture('IllustrationLayers'); const index = f.document.layerIds.indexOf(f.layer.id); const boundary = index === 0 ? -1 : 1;
    await f.moveLayerBy(boundary); expect(f.request).not.toHaveBeenCalled();
    const changed = structuredClone(f.document); changed.revision++; f.setLive(changed);
    expect(await f.moveLayerBy(boundary === 1 ? -1 : 1)).toBe(false); expect(f.current()).toEqual(changed); expect(f.request.mock.calls[0][0].expectedDocumentRevision).toBe(f.document.revision);
  });
  it('exposes the illustration layer order as focusable native buttons', () => {
    const start = source.indexOf('<div className="layer-order-controls"', source.indexOf('function IllustrationLayers'));
    const controls = source.slice(start, source.indexOf('</div>', start));
    expect(controls).toContain('layerSiblingMoveIndex(document.layers, document.layerIds'); expect(controls.match(/type="button" aria-disabled=/g)).toHaveLength(2);
    expect(controls).toContain('moveSelectedLayerBy(1)'); expect(controls).toContain('moveSelectedLayerBy(-1)'); expect(controls).not.toMatch(/\sdisabled=/);
  });
  it('confirms an exact object rename and retains its canonical Undo', async () => {
    const f = fixture('IllustrationLayers'); expect(await f.rename()).toBe(true);
    expect(f.current().objects[f.object.id].name).toBe('Renamed object');
    const restored = applyTransaction(f.current(), f.inverse()).document as IllustrationDocument;
    expect(restored.objects[f.object.id].name).toBe(f.object.name);
    expect(f.request.mock.calls[0][0].expectedDocumentRevision).toBe(f.document.revision);
  });
  it('refuses a rename captured before a concurrent object change', async () => {
    const f = fixture('IllustrationLayers'); const changed = structuredClone(f.document); changed.revision++; changed.objects[f.object.id].revision++; changed.objects[f.object.id].name = 'Concurrent'; f.setLive(changed);
    expect(await f.rename()).toBe(false); expect(f.request).toHaveBeenCalledOnce(); expect(f.request.mock.calls[0][0].expectedDocumentRevision).toBe(f.document.revision); expect(f.current()).toEqual(changed);
  });
  it('keeps object selection while deletion is pending and after refusal', async () => {
    const f = fixture('IllustrationLayers'); let resolve!: (value: { status: 'conflict' }) => void;
    f.request.mockImplementationOnce(() => new Promise((done) => { resolve = done; })); f.action('deleteObject'); expect(f.setSelectedObjects).not.toHaveBeenCalled();
    resolve({ status: 'conflict' }); await flush(); expect(f.setSelectedObjects).not.toHaveBeenCalled();
  });
  it('clears a selected object only after its vector layer deletion is confirmed', async () => {
    const f = fixture('IllustrationLayers'); let resolve!: (value: { status: 'committed' }) => void;
    f.request.mockImplementationOnce(() => new Promise((done) => { resolve = done; })); f.action('remove'); expect(f.setSelectedObjects).not.toHaveBeenCalled();
    resolve({ status: 'committed' }); await flush(); expect(f.setSelectedObjects).toHaveBeenCalledExactlyOnceWith([]);
  });
  it('does not select a duplicate after a newer selection', async () => {
    const f = fixture('IllustrationLayers'); let resolve!: (value: { status: 'committed' }) => void;
    f.request.mockImplementationOnce(() => new Promise((done) => { resolve = done; })); f.action('duplicateObject'); useEditorStore.getState().setSelectedEntities(['newer']);
    resolve({ status: 'committed' }); await flush(); expect(f.setSelectedObjects).not.toHaveBeenCalled();
  });
  it('keeps valid duplicate artwork, selects its new identity and excludes overlapping deletion', async () => {
    const f = fixture('IllustrationLayers'); f.action('duplicateObject'); f.action('deleteObject'); await flush(); expect(f.request).toHaveBeenCalledOnce();
    const copy = Object.values(f.current().objects).find((entry) => entry.id !== f.object.id)!; expect(copy).toMatchObject({ name: 'Shape copy', type: 'shape', width: 4, height: 3 }); expect(f.setSelectedObjects).toHaveBeenCalledExactlyOnceWith([copy.id]);
  });
  it('deletes a vector layer with its selected artwork and restores both through canonical Undo', async () => {
    const f = fixture('IllustrationLayers'); f.action('remove'); await flush();
    expect(f.current().objects[f.object.id]).toBeUndefined(); expect(f.current().layers[f.layer.id]).toBeUndefined(); expect(f.setSelectedObjects).toHaveBeenCalledExactlyOnceWith([]);
    const restored = applyTransaction(f.current(), f.inverse()).document as IllustrationDocument;
    expect(restored.objects).toEqual(f.document.objects); expect(restored.layerIds).toEqual(f.document.layerIds);
    expect(restored.layers[f.layer.id]).toEqual({ ...f.layer, revision: restored.layers[f.layer.id].revision, updatedAt: restored.layers[f.layer.id].updatedAt });
  });
});
