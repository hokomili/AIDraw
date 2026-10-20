import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, CanvasOperationSchema, createId, createPixelDocument, HUMAN_ACTOR, MapObjectsInputSchema, nowIso, type CanvasOperation, type MapObject, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import { mapObjectSelectionLayer, resolveMapObjectSelection, mapObjectSelectionRemovedByDeletion, sameMapObjectSelection, type MapObjectSelection } from '../../src/common/map-object-selection';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { mapObjectReplacementOperation } from '../../src/common/map-object-replacement';
import { prepareMapObjectKeyboardNudge } from '../../src/renderer/map-object-keyboard-nudge';
import { applyPixelDeletionSelection } from '../../src/renderer/pixel-deletion-selection';
import { createSelectedMapObject } from '../../src/renderer/map-object-creation';
import { menuTypeahead } from '../../src/renderer/popover-navigation';

const subject = process.env.AIDRAW_MAP_OBJECT_SELECTION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted map-object selection subject is required.');
const finalSubject = subject === 'final';
const kinds = ['rectangle', 'ellipse', 'polygon', 'polyline', 'tile'] as const;
function object(type: MapObject['type'], id = 'shared'): MapObject {
  const base = { id, type, x: -3.5, y: 7.25, width: 12, height: 9, properties: { authored: 'retained' } };
  if (type === 'tile') return { ...base, type, gid: 0x80000001, rotation: 30, name: 'Named', className: 'Class' };
  return { ...base, type, ...(type === 'polygon' || type === 'polyline' ? { points: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 5, y: 9 }] } : {}) };
}
function expressions(path: string, component?: string): Map<string, string> {
  const source = readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = new Map<string, string>();
  const root = component ? tree.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === component)! : tree;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (node.name.text !== 'selected' || node.initializer.getText(tree).includes('object.id'))) found.set(node.name.text, node.initializer.getText(tree));
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) found.set(node.name.text, node.initializer.getText(tree));
    if (ts.isFunctionDeclaration(node) && node.name) found.set(node.name.text, node.getText(tree).replace(/^export\s+/, ''));
    ts.forEachChild(node, visit);
  }
  visit(root); return found;
}
const panel = expressions('src/renderer/App.tsx', 'PixelLayers');
const store = expressions('src/renderer/store.ts');
const canvas = expressions('src/renderer/canvas/PixelCanvas.tsx');
function evaluate<T = any>(text: string, context: Record<string, any>): T {
  const code = ts.transpileModule('const actual = (' + text + ');', { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText;
  return runInNewContext('(() => {' + code + ';return actual;})()', context);
}
function fixture(type: MapObject['type'] = 'rectangle', orientation: PixelTilemap['orientation'] = 'orthogonal') {
  const document = createPixelDocument('tilemap'), map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  map.orientation = orientation;
  const base = map.layers[map.layerIds[0]];
  const a = { ...base, id: 'object-a', type: 'object' as const, objects: [object(type), object('rectangle', 'tail-a')] }; delete a.chunks;
  const b = { ...base, id: 'object-b', type: 'object' as const, objects: [object(type), object('rectangle', 'tail-b')] }; delete b.chunks;
  map.layers[a.id] = a; map.layers[b.id] = b; map.layerIds.push(a.id, b.id);
  const listeners = new Set<(value: any) => void>();
  const state: any = { snapshot: { workspaceRevision: 1, activeDocumentId: document.id, activeDocument: document }, selectedEntityId: undefined, selectedEntityIds: [], selectedTool: 'select', brushSize: 1, zoom: 1, notify: vi.fn() };
  const get = () => state;
  const set = (patch: any) => { Object.assign(state, typeof patch === 'function' ? patch(state) : patch); for (const listener of listeners) listener(state); };
  const context = { set, get, sameMapObjectSelection, createId };
  for (const name of ['setSelectedEntity', 'setSelectedEntities', 'toggleSelectedEntity', 'setSelectedMapObject', 'revealEntity']) if (store.has(name)) state[name] = vi.fn(evaluate(store.get(name)!, context));
  const owner = (layerId: string, objectId = 'shared'): MapObjectSelection => ({ documentId: document.id, mapId: map.id, layerId, objectId });
  const select = (layerId: string, objectId = 'shared') => state.setSelectedMapObject ? state.setSelectedMapObject(owner(layerId, objectId)) : state.setSelectedEntity(objectId);
  const host = { getState: get, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, isCurrent: () => true };
  const layer = () => evaluate(panel.get('selectedLayer')!, { asset: map, document, layers: Object.values(map.layers), selected: state.selectedEntityId, selectedMapObjectOwner: state.selectedMapObjectOwner, mapObjectSelectionLayer });
  const frame = (layerId: string) => {
    state.setSelectedEntity(layerId);
    const selectedLayer = layer();
    const context: any = { asset: map, document, selectedLayer, selectedMapObjectOwner: state.selectedMapObjectOwner, setSelected: state.setSelectedEntity, setSelectedMapObject: state.setSelectedMapObject,
      useEditorStore: host, deletionLifetime: { current: { mounted: true, pending: false } }, setDeletionPending: vi.fn(), mapObjectSearch: { current: { query: '', at: 0 } }, menuTypeahead,
      mapObjectButtons: { current: new Map<string, any>() }, applyPixelDeletionSelection, resolveMapObjectSelection, mapObjectSelectionRemovedByDeletion };
    return context;
  };
  return { document, map, a, b, state, get, set, host, owner, select, layer, frame, listeners };
}
function apply(document: PixelDocument, operations: CanvasOperation[]) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Scoped object selection', operations, expectedDocumentRevision: document.revision });
}

describe('map-object layer identity', () => {
  it.each(kinds)('preserves the canonical layer-local %s namespace and exact replacement Undo', type => {
    const f = fixture(type);
    expect(CanvasOperationSchema.safeParse({ kind: 'pixel.asset.replace', asset: f.map, expectedRevision: f.map.revision }).success).toBe(true);
    expect(MapObjectsInputSchema.safeParse([f.a.objects[0], f.b.objects[0]]).success).toBe(false);
    const result = apply(f.document, [mapObjectReplacementOperation(f.map, f.b.id, [object(type), object('ellipse', 'new-b')])]);
    const next = (result.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap;
    expect(next.layers[f.a.id]).toEqual(f.a); expect(next.layers[f.b.id].objects?.[1].id).toBe('new-b');
    const undone = applyTransaction(result.document, result.inverse);
    expect(((undone.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap).layers).toEqual(f.map.layers);
  });
  it.each(kinds.flatMap(type => ['object-a', 'object-b'].map(layerId => [type, layerId] as const)))('actual sidebar selects the exact %s owner on %s', (type, layerId) => {
    const f = fixture(type), context = f.frame(layerId);
    evaluate(panel.get('selectMapObject')!, context)('shared');
    expect(f.state.selectedEntityId).toBe('shared');
    expect(f.layer()?.id).toBe(finalSubject ? layerId : f.a.id);
    expect(f.state.selectedMapObjectOwner).toEqual(finalSubject ? f.owner(layerId) : undefined);
  });
  it.each(['selectMapObject', 'navigateMapObject'])('retires retained %s after a same-ID layer change', name => {
    const f = fixture(); f.select(f.a.id);
    const row = { isConnected: true }, destination = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    const context = { ...f.frame(f.a.id), selectedLayer: f.a, selectedMapObjectOwner: undefined as MapObjectSelection | undefined };
    f.select(f.a.id); context.selectedMapObjectOwner = f.state.selectedMapObjectOwner;
    context.mapObjectButtons.current.set('shared', row); context.mapObjectButtons.current.set('tail-a', destination);
    const callback = evaluate(panel.get(name)!, context);
    f.select(f.b.id);
    if (name === 'selectMapObject') callback('tail-a');
    else callback({ key: 'ArrowDown', timeStamp: 100, defaultPrevented: false, nativeEvent: { isComposing: false }, target: row, currentTarget: row, preventDefault: vi.fn(), stopPropagation: vi.fn() }, 'shared');
    expect(f.state.selectedEntityId).toBe(finalSubject ? 'shared' : 'tail-a');
    if (name === 'navigateMapObject') expect(destination.focus).toHaveBeenCalledTimes(finalSubject ? 0 : 1);
  });
  it('keeps legacy duplicate IDs unresolved while preserving direct layer selection', () => {
    const f = fixture(); expect(resolveMapObjectSelection(f.document.id, f.map, 'shared')).toBeUndefined();
    expect(mapObjectSelectionLayer(f.document.id, f.map, f.a.id)?.id).toBe(f.a.id);
    expect(resolveMapObjectSelection(f.document.id, f.map, 'tail-b')?.layerId).toBe(f.b.id);
  });
  it.each(['documentId', 'mapId', 'layerId', 'objectId'] as const)('refuses an invalid explicit %s without falling back to another owner', field => {
    const f = fixture(); const owner = { ...f.owner(f.b.id), [field]: 'missing' };
    expect(resolveMapObjectSelection(f.document.id, f.map, 'shared', owner)).toBeUndefined();
  });
  it('does not reinterpret an object whose ID also names a layer', () => {
    const f = fixture(); f.b.objects[0].id = f.a.id;
    expect(resolveMapObjectSelection(f.document.id, f.map, f.a.id)).toBeUndefined();
    expect(resolveMapObjectSelection(f.document.id, f.map, f.a.id, f.owner(f.b.id, f.a.id))?.layerId).toBe(f.b.id);
    expect(mapObjectSelectionLayer(f.document.id, f.map, f.a.id, f.owner(f.b.id, f.a.id))?.id).toBe(f.b.id);
  });
  it('rejects repeated IDs within the explicitly selected layer', () => {
    const f = fixture(); f.b.objects.push(object('ellipse'));
    expect(resolveMapObjectSelection(f.document.id, f.map, 'shared', f.owner(f.b.id))).toBeUndefined();
  });
  it('keeps one visit for repeated selection and retires a departed visit', () => {
    const f = fixture(); f.select(f.a.id); const first = f.state.selectedMapObjectOwner;
    f.select(f.a.id); expect(f.state.selectedMapObjectOwner).toBe(first);
    f.select(f.b.id); const second = f.state.selectedMapObjectOwner;
    expect(second === first).toBe(!finalSubject);
    f.select(f.a.id); expect(f.state.selectedMapObjectOwner === first).toBe(!finalSubject);
    expect(f.state.selectedMapObjectOwner).toEqual(finalSubject ? f.owner(f.a.id) : undefined);
  });
  it.each(['setSelectedEntity', 'setSelectedEntities', 'toggleSelectedEntity', 'revealEntity'])('%s clears map-object ownership even for the same raw ID', name => {
    const f = fixture(); f.select(f.b.id);
    f.state[name](name === 'setSelectedEntities' ? ['shared'] : 'shared');
    expect(f.state.selectedMapObjectOwner).toBeUndefined();
  });
  it.each(['asset', 'document'])('snapshot reconciliation retires an owner after a %s visit changes', scope => {
    const f = fixture(); f.select(f.b.id); const next = structuredClone(f.state.snapshot);
    next.workspaceRevision++; if (scope === 'asset') next.activeDocument.activeAssetId = f.a.id; else { next.activeDocument.id = 'other-document'; next.activeDocumentId = 'other-document'; }
    const patch = evaluate(store.get('reconcileWorkspaceSnapshot')!, {})(f.state, next);
    f.set(patch);
    expect(f.state.selectedMapObjectOwner).toBeUndefined();
    expect(f.state.selectedEntityId).toBe(finalSubject || scope === 'document' ? undefined : 'shared');
    expect(f.state.selectedEntityIds).toEqual(finalSubject || scope === 'document' ? [] : ['shared']);
  });
  it.each(kinds)('only the exact %s layer receives a selected overlay', type => {
    const f = fixture(type); const selectedMapObject = resolveMapObjectSelection(f.document.id, f.map, 'shared', f.owner(f.b.id))!;
    const selectedExpression = canvas.get('selected')!;
    const observations = [f.a, f.b].map(layer => evaluate(selectedExpression, { selectedEntityId: 'shared', selectedMapObject, layer, object: layer.objects[0] }));
    expect(observations).toEqual(finalSubject ? [false, true] : [true, true]);
  });
});

describe('map-object actions retain their selection visit', () => {
  const movements = kinds.flatMap(type => (['orthogonal', 'isometric'] as const).flatMap(orientation => [{ x: 1, y: 0 }, { x: -10, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -10 }].map(offset => [type, orientation, offset] as const)));
  it.each(movements)('nudges only an owned %s in %s by %j with exact inverse', async (type, orientation, offset) => {
    const f = fixture(type, orientation); const before = structuredClone(f.map); let result: ReturnType<typeof applyTransaction> | undefined;
    const release = vi.fn(async () => undefined), notify = vi.fn(), acquire = vi.fn(async () => ({ acquired: true, lockId: 'exact-map' }));
    const run = prepareMapObjectKeyboardNudge({ map: f.map, tool: 'select', selectedEntityId: 'shared', documentId: f.document.id, selectionOwner: f.owner(f.b.id),
      sourceCurrent: () => true, beginAction: () => ({ context: { documentId: f.document.id, documentRevision: f.document.revision, activeAssetId: f.map.id, assetId: f.map.id, entityId: 'shared', tool: 'select' }, selection: [], epoch: 0 }),
      isCurrent: () => true, acquireLock: acquire, releaseLock: release, notify,
      apply: async (operation: CanvasOperation) => { result = apply(f.document, [operation]); return true; } } as any, offset);
    expect(run).toBeTypeOf('function'); await run!();
    expect(acquire).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    if (!finalSubject) { expect(notify).toHaveBeenCalledOnce(); expect(result).toBeUndefined(); return; }
    const next = (result!.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap;
    expect(next.layers[f.a.id]).toEqual(before.layers[f.a.id]);
    expect(next.layers[f.b.id].objects?.[0]).toEqual({ ...before.layers[f.b.id].objects![0], x: before.layers[f.b.id].objects![0].x + offset.x, y: before.layers[f.b.id].objects![0].y + offset.y });
    expect(next.layers[f.b.id].objects?.[1]).toEqual(before.layers[f.b.id].objects![1]);
    expect(release).toHaveBeenCalledExactlyOnceWith('exact-map');
    const undone = applyTransaction(result!.document, result!.inverse);
    expect(((undone.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap).layers).toEqual(before.layers);
  });
  it('retires a pixel action after leaving and returning to the same owner', () => {
    const f = fixture(); const first = f.owner(f.a.id), next = { ...first };
    const context = { documentId: f.document.id, documentRevision: f.document.revision, activeAssetId: f.map.id, assetId: f.map.id, entityId: 'shared', mapObjectSelection: first, tool: 'select' };
    expect(pixelGestureContextMatches(context, { ...context, mapObjectSelection: next })).toBe(!finalSubject);
    expect(pixelGestureContextMatches(context, context)).toBe(true);
  });
  it.each(kinds)('deleting another layer-local %s ID keeps the selected owner', async type => {
    const f = fixture(type); f.select(f.a.id);
    const context = { ...f.frame(f.a.id), selectedMapObjectOwner: undefined as MapObjectSelection | undefined };
    f.select(f.a.id); context.selectedMapObjectOwner = f.state.selectedMapObjectOwner;
    f.state.apply = vi.fn(async () => true);
    const next = structuredClone(f.map); next.layers[f.b.id].objects = [];
    const completion = vi.fn(); const remove = evaluate(panel.get('deleteAssetSelection')!, context);
    await expect(remove(next, 'Delete other object', new Set(['shared']), f.b.id, [mapObjectReplacementOperation(f.map, f.b.id, [])], completion)).resolves.toBe(true);
    expect(f.state.selectedEntityId).toBe(finalSubject ? 'shared' : f.b.id);
    expect(f.state.selectedMapObjectOwner).toEqual(finalSubject ? f.owner(f.a.id) : undefined);
    expect(completion).toHaveBeenCalledOnce();
  });
  it('deleting the owned map clears its object selection by map identity', async () => {
    const f = fixture(); const context = f.frame(f.a.id);
    f.select(f.a.id); context.selectedMapObjectOwner = f.state.selectedMapObjectOwner;
    f.state.apply = vi.fn(async () => true);
    const remove = evaluate(panel.get('deleteAssetSelection')!, context);
    await expect(remove(f.map, 'Delete map', new Set([f.map.id]), 'next-asset', [{ kind: 'pixel.asset.delete', assetId: f.map.id, expectedRevision: f.map.revision }])).resolves.toBe(true);
    expect(f.state.selectedEntityId).toBe(finalSubject ? 'next-asset' : 'shared');
    expect(f.state.selectedMapObjectOwner).toBeUndefined();
  });
  it.each(['object-a', 'object-b'] as const)('compact deletion follows %s ownership even with the original asset argument', async layerId => {
    const f = fixture(); const context = f.frame(layerId); f.select(layerId); context.selectedMapObjectOwner = f.state.selectedMapObjectOwner;
    let result: ReturnType<typeof applyTransaction> | undefined;
    f.state.apply = vi.fn(async (_label: string, operations: CanvasOperation[]) => {
      result = apply(f.document, operations); f.set({ snapshot: { ...f.state.snapshot, activeDocument: result.document } }); return true;
    });
    const operations = [mapObjectReplacementOperation(f.map, f.b.id, f.b.objects.filter(object => object.id !== 'shared'))];
    await expect(evaluate(panel.get('deleteAssetSelection')!, context)(f.map, 'Delete compact object', new Set(['shared']), f.b.id, operations)).resolves.toBe(true);
    expect(f.state.selectedEntityId).toBe(finalSubject && layerId === f.a.id ? 'shared' : f.b.id);
    expect(f.state.selectedMapObjectOwner).toEqual(finalSubject && layerId === f.a.id ? f.owner(f.a.id) : undefined);
    const next = (result!.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap;
    expect(next.layers[f.a.id]).toEqual(f.a); expect(next.layers[f.b.id].objects?.map(object => object.id)).toEqual(['tail-b']);
    const undone = applyTransaction(result!.document, result!.inverse);
    expect(((undone.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap).layers).toEqual(f.map.layers);
  });
  it('does not clear a newer same-ID owner when a deletion settles', async () => {
    const f = fixture(); let done!: (value: boolean) => void;
    f.state.selectedEntityId = 'shared'; f.state.selectedMapObjectOwner = f.owner(f.a.id);
    f.state.apply = vi.fn(() => new Promise<boolean>(resolve => { done = resolve; }));
    const completion = vi.fn(), pending = applyPixelDeletionSelection({ ...f.host, onCurrentCommit: completion }, f.document, 'Delete object', [], new Set(['shared']), f.a.id);
    f.set({ selectedMapObjectOwner: f.owner(f.b.id) }); done(true); await pending;
    expect(f.state.selectedEntityId).toBe(finalSubject ? 'shared' : f.a.id);
    expect(completion).toHaveBeenCalledTimes(finalSubject ? 0 : 1);
  });
  it.each(['rectangle', 'ellipse', 'polygon', 'polyline'] as const)('new %s selection retains its exact layer before its snapshot arrives', async type => {
    const f = fixture(); f.select(f.b.id); f.state.apply = vi.fn(async () => true);
    const lifetime = { mounted: true, pending: false };
    await expect(createSelectedMapObject(f.host as any, lifetime, f.document, f.map, f.b.id, type)).resolves.toBe(true);
    const operation = f.state.apply.mock.calls[0][1][0], created = operation.objects.at(-1);
    expect(created.type).toBe(type);
    expect(f.state.selectedEntityId).toBe(created.id);
    expect(f.state.selectedMapObjectOwner).toEqual(finalSubject ? f.owner(f.b.id, created.id) : undefined);
    expect(f.listeners.size).toBe(0);
  });
});
