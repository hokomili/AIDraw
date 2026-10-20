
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
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, createId, createPixelDocument, createPixelTilemap, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { planTileObjectCreation, requireTileObjectPlacementTileset } from '../../src/common/tile-object-authoring';
import { composedVisibleTilemapLayers, tilemapLayerScreenTranslation } from '../../src/common/tilemap-layer-composition';
import { clientPointToTilemapObjectAnchor } from '../../src/renderer/canvas/pixel-coordinates';
import { pixelSelectionActionMatches, type PixelSelectionAction } from '../../src/common/pixel-selection-action';
import { createSpriteFrameActionGuard } from '../../src/renderer/sprite-frame-action';
import { DocumentService } from '../../src/main/document-service';
import { RecoveryJournal } from '../../src/main/journal';
import { TransactionTraceStore } from '../../src/main/trace-store';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let expression: string | undefined;
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'placeTileObject' && node.initializer) expression = node.initializer.getText(parsed);
  ts.forEachChild(node, visit);
}
visit(parsed);
if (!expression) throw new Error('Missing production tile placement handler');
const code = ts.transpileModule(`const handler = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const ownerPredicates: string[] = [];
const visitOwner = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'createSpriteFrameActionGuard') ownerPredicates.push(node.arguments[0].getText(parsed)); ts.forEachChild(node, visitOwner); };
visitOwner(parsed); if (ownerPredicates.length !== 1) throw new Error('Expected one pixel frame owner predicate');
const compiledOwner = ts.transpileModule(`(${ownerPredicates[0]})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }

function fixture(large = false, nested = false) {
  const document = createPixelDocument('project');
  const tileset = createPixelTileset('Actors', document.activeAssetId, 16, 16, 2, 2);
  const tilemap = createPixelTilemap('Map'); tilemap.tilesetIds = [tileset.id];
  const layer = tilemap.layers[tilemap.layerIds[0]]; layer.type = 'object'; delete layer.chunks; layer.objects = [];
  const tileLayer = { ...structuredClone(layer), id: 'tiles', type: 'tile' as const, chunks: {} as typeof tilemap.layers[string]['chunks'] }; delete tileLayer.objects; tilemap.layers[tileLayer.id] = tileLayer; tilemap.layerIds.push(tileLayer.id);
  if (nested) { const group = { ...structuredClone(layer), id: 'group', type: 'group' as const, childIds: [layer.id] }; delete group.objects; layer.parentId = group.id; tilemap.layers[group.id] = group; tilemap.layerIds = [group.id, tileLayer.id]; }
  if (large) { tilemap.width = 704; tilemap.height = 704; const bytes = Buffer.alloc(4096); for (let i = 0; i < 1024; i++) bytes.writeUInt32LE(1, i * 4); const data = bytes.toString('base64'); for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) tileLayer.chunks![`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  document.pixelAssets[tileset.id] = tileset; document.pixelAssets[tilemap.id] = tilemap; document.assetIds.push(tileset.id, tilemap.id); document.activeAssetId = tilemap.id;
  let live: PixelDocument = document; const mountedRef = { current: true };
  const current = { context: { documentId: document.id, documentRevision: document.revision, activeAssetId: tilemap.id, assetId: tilemap.id, entityId: layer.id, tool: 'tile-object' }, selection: [] as { x: number; y: number }[], epoch: 1 };
  const beginSelectionAction = () => ({ context: { ...current.context }, selection: current.selection, epoch: current.epoch });
  const selectionActionCurrent = (action: PixelSelectionAction, committed = false) => pixelSelectionActionMatches(action, current, committed);
  const lock = deferred<{ acquired: boolean; lockId?: string; reason?: string }>();
  const completion = deferred<boolean>(); const dispatched = deferred<void>();
  const releaseHumanLock = vi.fn(async () => undefined);
  const apply = vi.fn<(label: string, operations: CanvasOperation[], revision?: number) => Promise<boolean>>(async () => { dispatched.resolve(); return completion.promise; });
  const setSelectedEntity = vi.fn(); const setTool = vi.fn(); const setRightPanel = vi.fn(); const notify = vi.fn();
  const environment: Record<string, unknown> = { document, tilemap, sprite: undefined, mountedRef, selectedEntityId: layer.id, tileObjectTilesetId: tileset.id, tileObjectTileset: tileset, tileObjectPlacementTileId: 1, activeTileTransforms: { hFlip: false, vFlip: false, diagonal: false },
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) },
    composedVisibleTilemapLayers, requireTileObjectPlacementTileset, tilemapLayerScreenTranslation, clientPointToTilemapObjectAnchor, planTileObjectCreation, createId,
    pan: { x: 0, y: 0 }, view: { offsetX: 0, offsetY: 0, scale: 16 }, size: { width: 320, height: 320 },
    window: { aidraw: { acquireHumanLock: () => lock.promise, releaseHumanLock } }, apply, applyGuarded: apply,
    beginSelectionAction, selectionActionCurrent, setSelectedEntity, setTool, setRightPanel, notify,
  };
  const frameActions = createSpriteFrameActionGuard(runInNewContext(compiledOwner, environment) as () => boolean); frameActions.attach(); environment.frameActions = frameActions;
  const handler: (event: unknown) => Promise<void> = runInNewContext(`(() => { ${code}; return handler; })()`, environment);
  const start = () => handler({ button: 0, clientX: 32, clientY: 48, currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 320 }) } });
  return { document, tilemap, layer, current, mountedRef, frameActions, lock, completion, dispatched, apply, setSelectedEntity, setTool, setRightPanel, releaseHumanLock, notify, start, setLive: (value: PixelDocument) => { live = value; } };
}

describe('production tile placement callback ownership (source, not native dispatch)', () => {
  it.each(['tileset revision', 'map revision', 'document identity', 'detached tileset'])('refuses a changed %s after its lock wait without dispatching', async (condition) => {
    const f = fixture(); f.completion.resolve(true); const pending = f.start(); const live = structuredClone(f.document);
    if (condition === 'tileset revision') live.pixelAssets[f.tilemap.tilesetIds[0]].revision++;
    if (condition === 'map revision') live.pixelAssets[f.tilemap.id].revision++;
    if (condition === 'document identity') live.id = 'other';
    if (condition === 'detached tileset') { const map = live.pixelAssets[f.tilemap.id]; if (map.type !== 'tilemap') throw new Error('Expected map'); map.tilesetIds = []; }
    f.setLive(live); f.lock.resolve({ acquired: true, lockId: 'owned' }); await pending; expect(f.apply).not.toHaveBeenCalled(); expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned');
  });
  for (const large of [true, false]) it.each([false, true])(`atlas tile-object ${large ? 'large capacity' : 'small control'} on grouped=%s keeps exact service history without surviving artwork`, async (nested) => {
    const f = fixture(large, nested); const pending = f.start(); f.lock.resolve({ acquired: true, lockId: 'owned' }); await f.dispatched.promise;
    const [label, operations, expectedDocumentRevision] = f.apply.mock.calls[0]; const root = await mkdtemp(join(tmpdir(), 'aidraw-native-atlas-object-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces); service.addDocument(f.document);
    try {
      const request = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, operations, expectedDocumentRevision, createdAt: nowIso() };
      const reply = await service.apply(request); f.completion.resolve(reply.status === 'committed'); await pending; expect(reply, JSON.stringify({ reply, bytes: Buffer.byteLength(JSON.stringify(operations)) })).toMatchObject({ status: 'committed' });
      const observed = () => { const document = service.getDocument(f.document.id)!; if (document.kind !== 'pixel') throw new Error('Expected pixel'); const map = document.pixelAssets[f.tilemap.id]; if (map.type !== 'tilemap') throw new Error('Expected map'); return map; }; const changed = observed(); const object = changed.layers[f.layer.id].objects![0];
      expect(changed.layers).toEqual({ ...f.tilemap.layers, [f.layer.id]: { ...f.layer, objects: [object] } }); expect(f.setSelectedEntity).toHaveBeenCalledExactlyOnceWith(object.id); expect(f.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned');
      expect((await service.undo(f.document.id)).status).toBe('committed'); expect(observed().layers).toEqual(f.tilemap.layers); expect((await service.redo(f.document.id)).status).toBe('committed'); expect(observed().layers).toEqual(changed.layers);
      const trace = await traces.list(f.document.id); expect(trace).toHaveLength(3); if (large) expect(trace.every((entry) => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
    } finally { f.completion.resolve(false); await pending; await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
  it.each(['entity', 'tool', 'epoch'] as const)('retires a waiting placement after a newer %s choice', async (change) => {
    const f = fixture(); f.completion.resolve(true); const result = f.start();
    if (change === 'entity') f.current.context.entityId = 'another-layer';
    if (change === 'tool') f.current.context.tool = 'select';
    if (change === 'epoch') f.current.epoch += 2;
    f.lock.resolve({ acquired: true, lockId: 'owned' }); await result;
    expect(f.apply).not.toHaveBeenCalled(); expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.setTool).not.toHaveBeenCalled();
    expect(f.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned');
  });

  it('does not replace selection or tools after a dispatched transaction completes for an older intent', async () => {
    const f = fixture(); const result = f.start(); f.lock.resolve({ acquired: true, lockId: 'owned' }); await f.dispatched.promise;
    f.current.context.tool = 'eraser'; f.current.context.entityId = 'new-layer'; f.completion.resolve(true); await result;
    expect(f.apply).toHaveBeenCalledOnce(); expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.setTool).not.toHaveBeenCalled(); expect(f.setRightPanel).not.toHaveBeenCalled();
    expect(f.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned');
  });

  it('retains denied-lock state without submitting or changing selection', async () => {
    const f = fixture(); const result = f.start(); f.lock.resolve({ acquired: false }); await result;
    expect(f.apply.mock.calls.length).toBe(0); expect(f.releaseHumanLock).not.toHaveBeenCalled(); expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.notify).toHaveBeenCalledOnce();
  });

  it.each(['acquire', 'commit'] as const)('reports an uncertain %s failure without retrying or selecting an object', async (phase) => {
    const f = fixture(); const result = f.start();
    if (phase === 'acquire') f.lock.reject(new Error('Disconnected'));
    else { f.lock.resolve({ acquired: true, lockId: 'owned' }); await f.dispatched.promise; f.completion.reject(new Error('Disconnected')); }
    await result;
    expect(f.apply.mock.calls.length).toBe(phase === 'acquire' ? 0 : 1); expect(f.releaseHumanLock).toHaveBeenCalledTimes(phase === 'acquire' ? 0 : 1);
    expect(f.notify).toHaveBeenCalledExactlyOnceWith('Could not confirm tile-object placement. Check the map before trying again.', 'warning'); expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.setTool).not.toHaveBeenCalled();
  });

  it.each(['before', 'after'] as const)('guards atlas placement and retains exact Undo with reply %s the committed snapshot', async (timing) => {
    const f = fixture(); const result = f.start(); f.lock.resolve({ acquired: true, lockId: 'owned' }); await f.dispatched.promise;
    if (timing === 'after') f.current.context.documentRevision += 1;
    f.completion.resolve(true); await result;
    const [label, operations, expectedDocumentRevision] = f.apply.mock.calls[0];
    expect(expectedDocumentRevision).toBe(f.document.revision);
    const tx = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, operations, expectedDocumentRevision, createdAt: nowIso() };
    const switched = applyTransaction(f.document, { ...tx, operations: [{ kind: 'pixel.active-asset.set', assetId: f.document.assetIds[0] }] }).document;
    expect(() => applyTransaction(switched, tx)).toThrow(/Document revision changed/);
    const applied = applyTransaction(f.document, tx); const map = (applied.document as PixelDocument).pixelAssets[f.tilemap.id]; if (map.type !== 'tilemap') throw new Error('Expected map');
    expect(map.layers[f.layer.id].objects).toHaveLength(1);
    expect(f.setSelectedEntity).toHaveBeenCalledExactlyOnceWith(map.layers[f.layer.id].objects![0].id); expect(f.setTool).toHaveBeenCalledExactlyOnceWith('select');
    const undone = applyTransaction(applied.document, applied.inverse); const restored = (undone.document as PixelDocument).pixelAssets[f.tilemap.id]; if (restored.type !== 'tilemap') throw new Error('Expected map');
    expect(restored.layers[f.layer.id].objects).toEqual([]);
  });
});

const placementRetirements = ['unmounted', 'detached', 'other-document', 'other-asset'] as const;
type PlacementRetirement = typeof placementRetirements[number];
function retirePlacement(f: ReturnType<typeof fixture>, reason: PlacementRetirement | 'entity' | 'tool' | 'epoch' | 'revision') {
  if (reason === 'unmounted') f.mountedRef.current = false;
  else if (reason === 'detached') f.frameActions.detach();
  else if (reason === 'other-document') f.setLive(createPixelDocument('sprite'));
  else if (reason === 'other-asset') f.setLive({ ...f.document, activeAssetId: f.document.assetIds[0] });
  else if (reason === 'entity') f.current.context.entityId = 'new-layer';
  else if (reason === 'tool') f.current.context.tool = 'select';
  else if (reason === 'epoch') f.current.epoch += 1;
  else f.current.context.documentRevision += 1;
}
describe('tile placement failure source ownership', () => {
  it.each([...placementRetirements, 'entity', 'tool', 'epoch', 'revision'] as const)('keeps a delayed lock refusal quiet after %s', async (reason) => {
    const f = fixture(), before = structuredClone(f.document), pending = f.start(); retirePlacement(f, reason); f.lock.resolve({ acquired: false, reason: 'Old placement is busy' }); await pending;
    expect(f.notify).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(f.releaseHumanLock).not.toHaveBeenCalled(); expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.setTool).not.toHaveBeenCalled(); expect(f.setRightPanel).not.toHaveBeenCalled(); expect(f.document).toEqual(before);
  });
  it.each(placementRetirements.flatMap(reason => (['acquire', 'commit', 'release'] as const).map(phase => ({ reason, phase }))))('keeps retired $phase uncertainty quiet after $reason', async ({ reason, phase }) => {
    const f = fixture(), before = structuredClone(f.document), pending = f.start();
    if (phase !== 'acquire') { f.lock.resolve({ acquired: true, lockId: 'owned' }); await f.dispatched.promise; }
    retirePlacement(f, reason); expect(f.frameActions.isCurrent()).toBe(false);
    if (phase === 'acquire') f.lock.reject(new Error('Lost lock reply'));
    else if (phase === 'commit') f.completion.reject(new Error('Lost commit reply'));
    else { f.releaseHumanLock.mockRejectedValueOnce(new Error('Lost release reply')); f.completion.resolve(false); }
    await pending; expect(f.notify).not.toHaveBeenCalled(); expect(f.apply).toHaveBeenCalledTimes(phase === 'acquire' ? 0 : 1); expect(f.releaseHumanLock).toHaveBeenCalledTimes(phase === 'acquire' ? 0 : 1);
    if (phase !== 'acquire') expect(f.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned');
    expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.setTool).not.toHaveBeenCalled(); expect(f.setRightPanel).not.toHaveBeenCalled(); expect(f.document).toEqual(before);
  });
  it.each(['current-choice', 'new-choice'] as const)('retains %s uncertainty after a committed placement loses its release reply', async (choice) => {
    const f = fixture(), pending = f.start(); f.lock.resolve({ acquired: true, lockId: 'owned' }); await f.dispatched.promise;
    const [label, operations, expectedDocumentRevision] = f.apply.mock.calls[0];
    const applied = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, operations, expectedDocumentRevision, createdAt: nowIso() });
    const committed = applied.document as PixelDocument; f.setLive(committed); f.current.context.documentRevision = committed.revision;
    if (choice === 'new-choice') { f.current.context.tool = 'eraser'; f.current.context.entityId = 'new-layer'; }
    f.releaseHumanLock.mockRejectedValueOnce(new Error('Lost release reply')); f.completion.resolve(true); await pending;
    expect(f.frameActions.isCurrent()).toBe(true); expect(f.notify).toHaveBeenCalledExactlyOnceWith('Could not confirm tile-object placement. Check the map before trying again.', 'warning'); expect(f.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned'); expect(f.apply).toHaveBeenCalledOnce();
    const map = committed.pixelAssets[f.tilemap.id]; if (map.type !== 'tilemap') throw new Error('Expected map'); expect(map.layers[f.layer.id].objects).toHaveLength(1); expect(committed.revision).toBe(f.document.revision + 1);
    expect(f.setSelectedEntity).toHaveBeenCalledTimes(choice === 'current-choice' ? 1 : 0); expect(f.setTool).toHaveBeenCalledTimes(choice === 'current-choice' ? 1 : 0); expect(f.setRightPanel).toHaveBeenCalledTimes(choice === 'current-choice' ? 1 : 0);
    expect(f.notify.mock.calls.every(([message]) => !String(message).includes('No tile object was created'))).toBe(true);
  });
  it('retains the current refusal reason without dispatching or cleanup', async () => {
    const f = fixture(), pending = f.start(); f.lock.resolve({ acquired: false, reason: 'Current map is busy' }); await pending;
    expect(f.notify).toHaveBeenCalledExactlyOnceWith('Current map is busy', 'warning'); expect(f.apply).not.toHaveBeenCalled(); expect(f.releaseHumanLock).not.toHaveBeenCalled(); expect(f.setSelectedEntity).not.toHaveBeenCalled();
  });
});
