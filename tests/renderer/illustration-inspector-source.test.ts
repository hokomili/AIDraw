import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasTransactionSchema, HUMAN_ACTOR, IDENTITY_TRANSFORM, applyTransaction, createId, createIllustrationDocument, generatedEntityName, migrateDocument, nowIso, type CanvasTransaction, type GroupObject, type IllustrationDocument, type ShapeObject } from '@aidraw/core';
import { useEditorStore } from '../../src/renderer/store';
import type { AIDrawDesktopAPI, WorkspaceSnapshot } from '../../src/common/contracts';
import { applyIllustrationSelectionEdit } from '../../src/renderer/illustration-selection-edit';
import { layerSiblingMoveIndex } from '../../src/common/layer-tree';
import { planIllustrationObjectDuplicate } from '@common/illustration-duplicate';
import { illustrationObjectDeletionOrder } from '@common/illustration-deletion';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const components = ['IllustrationLayers', 'ObjectInspector', 'ArtboardInspector'] as const;
function callback(component: string, name: string, context: Record<string, unknown>) {
  const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === component)!; let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function layerDeleteDisabled(document: IllustrationDocument, layer: IllustrationDocument['layers'][string]): boolean {
  const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'IllustrationLayers')!; let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.attributes.properties.some((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'title' && entry.initializer?.getText(parsed) === '"Delete layer"')) {
      const attribute = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'disabled') as ts.JsxAttribute;
      expression = (attribute.initializer as ts.JsxExpression).expression!.getText(parsed);
    }
    ts.forEachChild(node, visit);
  }; visit(panel); expect(expression).not.toBe('');
  return runInNewContext(`(${expression})`, { document, layer });
}
function snapshot(document: IllustrationDocument): WorkspaceSnapshot { return { workspaceRevision: 1, activeDocumentId: document.id, activeDocument: document, documents: [], jobs: [], canUndo: false, canRedo: false, agentHistories: [], checkpoints: [], mcp: { running: true, sessions: [] } }; }
function fixture(component: typeof components[number]) {
  const document = createIllustrationDocument(); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const time = nowIso();
  const object: ShapeObject = { id: 'shape', type: 'shape', shape: 'rectangle', cornerRadius: 0, name: 'Shape', layerId: layer.id, revision: 0, createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM }, width: 4, height: 3, fill: { kind: 'solid', color: '#abcdef' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
  document.objects[object.id] = object; layer.objectIds.push(object.id);
  let live = structuredClone(document); let inverse!: CanvasTransaction;
  const request = vi.fn<AIDrawDesktopAPI['applyTransaction']>(async (transaction) => { try { const result = applyTransaction(live, CanvasTransactionSchema.parse(transaction)); live = result.document as IllustrationDocument; inverse = result.inverse; return { status: 'committed' }; } catch { return { status: 'conflict', message: 'Source changed' }; } });
  const selection = [object.id];
  vi.stubGlobal('window', { aidraw: { applyTransaction: request }, setTimeout: vi.fn() }); useEditorStore.setState({ snapshot: snapshot(live), selectedEntityIds: selection, selectedEntityId: object.id, selectedTool: 'select' });
  const lifetime = { mounted: true, pending: false }; const setSelectedObjects = vi.fn(useEditorStore.getState().setSelectedEntities);
  const context: Record<string, unknown> = { document, object, selected: object.id, selectedObjects: selection, applyTransaction: useEditorStore.getState().apply, useEditorStore: Object.assign((select: (state: unknown) => unknown) => select(useEditorStore.getState()), { getState: useEditorStore.getState }), snapSettings: document.snapSettings, setSelectedObjects, setSelected: vi.fn(useEditorStore.getState().setSelectedEntity), structuredClone, nowIso, createId, generatedEntityName, planIllustrationObjectDuplicate, illustrationObjectDeletionOrder, HUMAN_ACTOR, notify: vi.fn(), applySelection: (label: string, operations: CanvasTransaction['operations'], onConfirmed: () => void) => applyIllustrationSelectionEdit(useEditorStore, lifetime, document, selection, label, operations, onConfirmed) };
  context.apply = callback(component, 'apply', context);
  const run = () => component === 'ArtboardInspector' ? callback(component, 'replaceSnapping', context)({ grid: true }) : callback(component, 'replace', context)({ ...(component === 'IllustrationLayers' ? layer : object), name: 'Edited' }, 'Rename');
  return { document, layer, object, request, run, setSelectedObjects, notify: context.notify, moveLayerBy: (direction: -1 | 1) => callback(component, 'moveSelectedLayerBy', { ...context, selectedLayer: layer, layerSiblingMoveIndex })(direction), rename: () => callback(component, 'replaceObject', context)({ ...object, name: 'Renamed object' }, 'Rename object'), action: (name: string) => callback(component, name, context)(name === 'remove' ? layer : object), current: () => live, inverse: () => inverse, setLive(next: IllustrationDocument) { live = next; useEditorStore.setState({ snapshot: snapshot(live) }); } };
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
  it.each([false, true])('deletes a child of the sole root group while retaining that group (sibling: %s)', async (withSibling) => {
    const f = fixture('IllustrationLayers'); const childIds = withSibling ? [...f.document.layerIds] : [f.layer.id];
    const parent = { ...structuredClone(f.layer), id: 'only-root', name: 'Root group', type: 'group' as const, childIds };
    delete (parent as { objectIds?: string[] }).objectIds;
    if (!withSibling) f.document.layers = { [f.layer.id]: f.layer };
    for (const id of childIds) f.document.layers[id].parentId = parent.id;
    f.document.layers[parent.id] = parent; f.document.layerIds = [parent.id];
    migrateDocument(structuredClone(f.document)); const before = structuredClone(f.document); f.setLive(structuredClone(f.document));
    expect(layerDeleteDisabled(f.document, f.layer)).toBe(false);
    f.action('remove'); await flush();
    expect(f.notify).not.toHaveBeenCalled(); expect(f.current().layers[f.layer.id]).toBeUndefined(); expect(f.current().layerIds).toEqual([parent.id]);
    expect(f.current().layers[parent.id]).toMatchObject({ type: 'group', childIds: childIds.filter((id) => id !== f.layer.id) });
    expect(f.setSelectedObjects).toHaveBeenCalledExactlyOnceWith([]); expect(f.document).toEqual(before);
    const restored = applyTransaction(f.current(), CanvasTransactionSchema.parse(f.inverse())).document as IllustrationDocument;
    migrateDocument(structuredClone(restored)); expect(restored.objects).toEqual(before.objects); expect(restored.layerIds).toEqual(before.layerIds);
    expect(restored.layers[parent.id]).toMatchObject({ childIds }); expect(restored.layers[f.layer.id]).toMatchObject({ parentId: parent.id, type: 'vector', objectIds: f.layer.objectIds });
  });

  it('still refuses to delete the final root layer', async () => {
    const f = fixture('IllustrationLayers'); f.document.layers = { [f.layer.id]: f.layer }; f.document.layerIds = [f.layer.id];
    expect(layerDeleteDisabled(f.document, f.layer)).toBe(true);
    const before = structuredClone(f.document); f.setLive(structuredClone(f.document)); f.action('remove'); await flush();
    expect(f.request).not.toHaveBeenCalled(); expect(f.setSelectedObjects).not.toHaveBeenCalled(); expect(f.current()).toEqual(before); expect(f.notify).toHaveBeenCalledExactlyOnceWith('An illustration must keep at least one layer.', 'warning');
  });

  it('deletes exactly 255 objects plus their vector layer in one undoable transaction', async () => {
    const f = fixture('IllustrationLayers'); const objects = Array.from({ length: 255 }, (_, index) => ({ ...structuredClone(f.object), id: index ? `object-${index}` : f.object.id }));
    f.document.objects = Object.fromEntries(objects.map((object) => [object.id, object])); f.layer.objectIds = objects.map((object) => object.id);
    const before = structuredClone(f.document); f.setLive(structuredClone(f.document)); f.action('remove'); await flush();
    expect(f.request).toHaveBeenCalledOnce(); expect(f.request.mock.calls[0][0].operations).toHaveLength(256); expect(f.current().objects).toEqual({}); expect(f.current().layers[f.layer.id]).toBeUndefined();
    const restored = applyTransaction(f.current(), CanvasTransactionSchema.parse(f.inverse())).document as IllustrationDocument;
    const originalLayer = before.layers[f.layer.id]; if (originalLayer.type !== 'vector') throw new Error('Expected original vector layer');
    expect(restored.objects).toEqual(before.objects); expect(restored.layerIds).toEqual(before.layerIds); expect((restored.layers[f.layer.id] as typeof f.layer).objectIds).toEqual(originalLayer.objectIds);
  });

  it.each(['too-large', 'mask-cycle'])('refuses %s layer deletion before dispatch or selection changes', async (mode) => {
    const f = fixture('IllustrationLayers'); const objects = Array.from({ length: mode === 'too-large' ? 256 : 2 }, (_, index) => ({ ...structuredClone(f.object), id: index ? `object-${index}` : f.object.id }));
    if (mode === 'mask-cycle') { objects[0].maskObjectId = objects[1].id; objects[1].maskObjectId = objects[0].id; }
    f.document.objects = Object.fromEntries(objects.map((object) => [object.id, object])); f.layer.objectIds = objects.map((object) => object.id);
    const before = structuredClone(f.document); f.setLive(structuredClone(f.document)); f.action('remove'); await flush();
    expect(f.request).not.toHaveBeenCalled(); expect(f.setSelectedObjects).not.toHaveBeenCalled(); expect(f.current()).toEqual(before); expect(f.notify).toHaveBeenCalledWith(expect.stringMatching(mode === 'too-large' ? /255/ : /cyclic mask/), 'error');
  });

  it.each(['mask-first', 'owner-first', 'shared-mask', 'masked-group', 'mask-chain'])('removes a vector layer with %s dependencies and restores all artwork with Undo', async (mode) => {
    const f = fixture('IllustrationLayers'); const mask = f.object;
    const owner: ShapeObject = { ...structuredClone(mask), id: 'owner', name: 'Owner', maskObjectId: mask.id };
    f.document.objects[owner.id] = owner; f.layer.objectIds = mode === 'owner-first' ? [owner.id, mask.id] : [mask.id, owner.id];
    if (mode === 'shared-mask' || mode === 'mask-chain') {
      const second = { ...structuredClone(owner), id: 'second-owner', name: 'Second', maskObjectId: mode === 'mask-chain' ? owner.id : mask.id };
      f.document.objects[second.id] = second; f.layer.objectIds.push(second.id);
    } else if (mode === 'masked-group') {
      delete owner.maskObjectId;
      const group: GroupObject = { id: 'masked-group', revision: 0, name: 'Masked group', createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, layerId: f.layer.id, visible: true, locked: false, opacity: 0.7, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM, x: 20 }, type: 'group', childIds: [owner.id], maskObjectId: mask.id };
      f.document.objects[group.id] = group; f.layer.objectIds.push(group.id);
    }
    migrateDocument(structuredClone(f.document)); const before = structuredClone(f.document); f.setLive(structuredClone(f.document));
    f.action('remove'); await flush();
    expect(f.current().layers[f.layer.id]).toBeUndefined(); expect(f.current().objects).toEqual({}); expect(f.setSelectedObjects).toHaveBeenCalledExactlyOnceWith([]); expect(f.document).toEqual(before);
    const restored = applyTransaction(f.current(), CanvasTransactionSchema.parse(f.inverse())).document as IllustrationDocument;
    migrateDocument(structuredClone(restored)); expect(restored.layerIds).toEqual(before.layerIds);
    expect(Object.keys(restored.objects).sort()).toEqual(Object.keys(before.objects).sort());
    for (const [id, object] of Object.entries(restored.objects)) expect(object).toEqual({ ...before.objects[id], revision: object.revision, updatedAt: object.updatedAt });
    expect(restored.layers[f.layer.id]).toEqual({ ...before.layers[f.layer.id], revision: restored.layers[f.layer.id].revision, updatedAt: restored.layers[f.layer.id].updatedAt });
  });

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
