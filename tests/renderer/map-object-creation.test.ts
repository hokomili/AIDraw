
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
import { applyTransaction, CanvasTransactionSchema, createId, createPixelDocument, HUMAN_ACTOR, migrateDocument, nowIso, type CollisionShape, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { createSelectedMapObject, type MapObjectCreationLifetime } from '../../src/renderer/map-object-creation';

function fixture() {
  const document = createPixelDocument('tilemap'); const map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  const layer = map.layers[map.layerIds[0]]; layer.type = 'object'; delete layer.chunks;
  const existing: CollisionShape = { id: 'existing', type: 'rectangle', x: 2, y: 4, width: 3, height: 5, properties: { exact: true } }; layer.objects = [existing];
  const group = { ...layer, id: 'group', type: 'group' as const, childIds: [layer.id] }; delete group.objects; layer.parentId = group.id; map.layers[group.id] = group; map.layerIds = [group.id];
  const lifetime: MapObjectCreationLifetime = { mounted: true, pending: false };
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const apply = vi.fn<(label: string, operations: any[], documentId: string, expectedDocumentRevision: number) => Promise<boolean>>(() => new Promise((done, fail) => { resolve = done; reject = fail; }));
  const state = { snapshot: { activeDocument: document, activeDocumentId: document.id }, selectedEntityIds: [layer.id], selectedTool: 'select' as const, apply, notify: vi.fn(), setSelectedEntity: vi.fn() };
  Object.assign(state, { setSelectedMapObject: (owner: { objectId: string }) => { state.setSelectedEntity(owner.objectId); } });
  const listeners = new Set<(value: typeof state) => void>(); const unsubscribe = vi.fn();
  const host = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return () => { listeners.delete(listener); unsubscribe(); }; } };
  const emit = () => { for (const listener of listeners) listener(state); };
  const run = (type: CollisionShape['type'] = 'polygon', completion?: (id: string) => void) => createSelectedMapObject(host as any, lifetime, document, map, layer.id, type, completion);
  return { document, map, layer, group, existing, lifetime, state, host, listeners, unsubscribe, apply, emit, run, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}

describe('map object creation and selection ownership', () => {
  it.each(['rectangle', 'ellipse', 'polygon', 'polyline'] as const)('creates and selects one %s after confirmation with exact Undo/Redo', async (type) => {
    const f = fixture(); const before = structuredClone(f.document); const pending = f.run(type);
    expect(f.lifetime.pending).toBe(true); expect(f.state.setSelectedEntity).not.toHaveBeenCalled();
    const [label, operations, documentId, expectedDocumentRevision] = f.apply.mock.calls[0];
    const result = applyTransaction(f.document, CanvasTransactionSchema.parse({ id: createId('tx'), clientOperationId: createId('op'), label, operations, documentId, expectedDocumentRevision, actor: HUMAN_ACTOR, createdAt: nowIso() }));
    const after = result.document as PixelDocument; migrateDocument(after); const map = after.pixelAssets[f.map.id] as PixelTilemap; const created = map.layers[f.layer.id].objects![1];
    expect(created).toMatchObject({ type, x: 0, y: 0, width: f.map.tileWidth, height: f.map.tileHeight, properties: {} }); expect(created.id).not.toBe(f.existing.id);
    expect(created.type !== 'tile' && created.points).toEqual(type === 'polygon' || type === 'polyline' ? [{ x: 0, y: 0 }, { x: f.map.tileWidth, y: 0 }, { x: f.map.tileWidth, y: f.map.tileHeight }, { x: 0, y: f.map.tileHeight }] : undefined);
    expect(map.layers[f.layer.id].objects![0]).toEqual(f.existing); expect(map.layers[f.group.id]).toEqual(f.group); expect(f.document).toEqual(before);
    f.state.snapshot = { activeDocument: after, activeDocumentId: after.id }; f.emit(); f.resolve(true); await expect(pending).resolves.toBe(true); expect(f.state.setSelectedEntity).toHaveBeenCalledExactlyOnceWith(created.id); expect(f.listeners.size).toBe(0);
    const undone = applyTransaction(after, result.inverse); expect(((undone.document as PixelDocument).pixelAssets[map.id] as PixelTilemap).layers).toEqual(f.map.layers);
    expect(((applyTransaction(undone.document, undone.inverse).document as PixelDocument).pixelAssets[map.id] as PixelTilemap).layers).toEqual(map.layers);
  });
  it('selects a confirmed object even when its snapshot notification follows the reply', async () => {
    const f = fixture(); const pending = f.run(); const id = f.apply.mock.calls[0][1][0].objects[1].id;
    f.resolve(true); await pending; expect(f.state.setSelectedEntity).toHaveBeenCalledExactlyOnceWith(id); expect(f.state.snapshot.activeDocument).toBe(f.document);
  });
  it.each(['selection', 'selection round trip', 'tool', 'frame', 'frame round trip', 'document', 'asset', 'later revision', 'unmount'])('preserves newer UI intent after %s', async (condition) => {
    const f = fixture(); const completion = vi.fn(); const pending = f.run('polygon', completion); const selection = f.state.selectedEntityIds;
    if (condition.startsWith('selection')) { f.state.selectedEntityIds = [f.existing.id]; f.emit(); if (condition.endsWith('round trip')) f.state.selectedEntityIds = selection; }
    if (condition === 'tool') Object.assign(f.state, { selectedTool: 'pencil' });
    if (condition.startsWith('frame')) { Object.assign(f.state, { canvasAnimation: { activeFrameId: 'other' } }); f.emit(); if (condition.endsWith('round trip')) Object.assign(f.state, { canvasAnimation: undefined }); }
    if (condition === 'document') f.state.snapshot = { activeDocument: { ...f.document, id: 'another' }, activeDocumentId: 'another' };
    if (condition === 'asset') f.state.snapshot.activeDocument = { ...f.document, activeAssetId: 'another' };
    if (condition === 'later revision') f.state.snapshot.activeDocument = { ...f.document, revision: f.document.revision + 2 };
    if (condition === 'unmount') { f.lifetime.mounted = false; f.lifetime.retire?.(); expect(f.listeners.size).toBe(0); }
    f.emit(); f.resolve(true); await expect(pending).resolves.toBe(true); expect(f.state.setSelectedEntity).not.toHaveBeenCalled(); expect(completion).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0); expect(f.lifetime.pending).toBe(false);
  });
  it.each(['refusal', 'exception'])('retains selection after %s and does not replay', async (condition) => {
    const f = fixture(); const pending = f.run(); if (condition === 'refusal') f.resolve(false); else f.reject();
    await expect(pending).resolves.toBe(false); expect(f.state.setSelectedEntity).not.toHaveBeenCalled(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.lifetime.pending).toBe(false); expect(f.listeners.size).toBe(0);
    expect(f.state.notify).toHaveBeenCalledTimes(condition === 'exception' ? 1 : 0);
  });
  it('serializes creation and refuses controls from an unmounted panel', async () => {
    const f = fixture(); const pending = f.run(); await expect(f.run()).resolves.toBe(false); expect(f.apply).toHaveBeenCalledOnce(); f.resolve(true); await pending;
    f.lifetime.mounted = false; await expect(f.run()).resolves.toBe(false); expect(f.apply).toHaveBeenCalledOnce();
  });
  it.each(['layer locked', 'layer hidden', 'group locked', 'group hidden', 'wrong layer', 'document revision', 'map revision', 'wrong document', 'wrong asset', 'wrong selection', 'no selection'])('refuses %s before dispatch', async (condition) => {
    const f = fixture(); const target = condition.startsWith('group') ? f.group : f.layer;
    if (condition.endsWith('locked')) target.locked = true;
    if (condition.endsWith('hidden')) target.visible = false;
    if (condition === 'wrong layer') target.type = 'tile';
    const live = structuredClone(f.document);
    if (condition === 'document revision') live.revision++;
    if (condition === 'map revision') live.pixelAssets[f.map.id].revision++;
    if (condition === 'wrong document') live.id = 'other';
    if (condition === 'wrong asset') live.activeAssetId = 'other';
    if (condition === 'wrong selection') f.state.selectedEntityIds = ['other-layer'];
    if (condition === 'no selection') f.state.selectedEntityIds = [];
    f.state.snapshot = { activeDocument: live, activeDocumentId: live.id };
    await expect(f.run()).resolves.toBe(false); expect(f.apply).not.toHaveBeenCalled(); expect(f.state.setSelectedEntity).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it('allows creation from a selected existing object in the same layer', async () => {
    const f = fixture(); f.state.selectedEntityIds = [f.existing.id]; const pending = f.run(); expect(f.apply).toHaveBeenCalledOnce(); f.resolve(true); await pending; expect(f.state.setSelectedEntity).toHaveBeenCalledOnce();
  });
  it('notifies current confirmation after its own selection transition exactly once', async () => {
    const f = fixture(); const completion = vi.fn((id: string) => expect(f.state.setSelectedEntity).toHaveBeenCalledExactlyOnceWith(id)); const pending = f.run('rectangle', completion); const id = f.apply.mock.calls[0][1][0].objects[1].id;
    f.resolve(true); await pending; expect(completion).toHaveBeenCalledExactlyOnceWith(id); expect(f.listeners.size).toBe(0);
  });
  it.each(['refusal', 'exception'])('does not invoke current confirmation after %s', async (condition) => {
    const f = fixture(); const completion = vi.fn(); const pending = f.run('rectangle', completion); if (condition === 'refusal') f.resolve(false); else f.reject(); await pending; expect(completion).not.toHaveBeenCalled();
  });
});

const app = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
let creation = ''; let click = '';
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'addMapObject') creation = node.initializer!.getText(parsed);
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(parsed) === 'button' && node.children.some((child) => ts.isJsxText(child) && child.text.trim() === '+ Object')) {
    const attr = node.openingElement.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onClick') as ts.JsxAttribute;
    click = (attr.initializer as ts.JsxExpression).expression!.getText(parsed);
  }
  ts.forEachChild(node, visit);
}; visit(panel);
function renderer(f: ReturnType<typeof fixture>) {
  expect(creation).not.toBe(''); expect(click).not.toBe(''); const setPending = vi.fn();
  const completion = Object.assign(vi.fn(), { dispose: vi.fn() }); const prepare = vi.fn(() => completion); const button = { isConnected: true, disabled: false }; const creationLease = {};
  const context = { objectCreationLifetime: { current: f.lifetime }, mapObjectCreationButton: { current: button }, mapObjectCreationLeaseRef: { current: creationLease }, mapObjectCreationLease: creationLease, asset: f.map, selectedLayer: f.layer, document: f.document, mapObjectType: 'polygon', setObjectCreationPending: setPending, createSelectedMapObject, useEditorStore: f.host, prepareMapObjectCreationFocus: prepare };
  const addMapObject = runInNewContext(ts.transpileModule(`(${creation})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  const activate = runInNewContext(ts.transpileModule(`(${click})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { addMapObject });
  return { run: () => addMapObject(button), click: () => activate({ currentTarget: button }), setPending, completion, prepare, button };
}
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
describe('map object Add renderer callback', () => {
  it('wires Add through the serialized creation action and keeps pending presentation until completion', async () => {
    const f = fixture(); const view = renderer(f); view.click(); view.click(); expect(f.apply).toHaveBeenCalledOnce(); expect(view.setPending.mock.calls).toEqual([[true]]);
    f.resolve(true); await settle(); expect(view.setPending.mock.calls).toEqual([[true], [false]]); expect(f.state.setSelectedEntity).toHaveBeenCalledOnce(); expect(view.prepare).toHaveBeenCalledExactlyOnceWith(f.layer.id, view.button); expect(view.completion).toHaveBeenCalledOnce(); expect(view.completion.dispose).toHaveBeenCalledOnce();
  });
  it('clears busy presentation after a refused source and retains selection', async () => {
    const f = fixture(); f.state.selectedEntityIds = ['another-layer']; const view = renderer(f); await view.run(); expect(f.apply).not.toHaveBeenCalled(); expect(view.setPending.mock.calls).toEqual([[true], [false]]);
  });
  it('does not restore presentation after a pending panel is unmounted or invoke retired controls', async () => {
    const f = fixture(); const view = renderer(f); const pending = view.run(); f.lifetime.mounted = false; f.lifetime.retire?.(); f.resolve(true); await pending; await view.run();
    expect(view.setPending.mock.calls).toEqual([[true]]); expect(f.apply).toHaveBeenCalledOnce(); expect(f.state.setSelectedEntity).not.toHaveBeenCalled();
  });
});
