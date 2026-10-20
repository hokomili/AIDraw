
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
import { applyTransaction, createId, createPixelDocument, createPixelSprite, createPixelTilemap, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type MapObject, type PixelDocument, type PixelTilemap, type TilemapLayer } from '@aidraw/core';
import { prepareMapObjectKeyboardNudge } from '../../src/renderer/map-object-keyboard-nudge';
import { pixelSelectionNudgeOffset, shortcutSections } from '../../src/renderer/shortcuts';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { createSpriteFrameActionGuard } from '../../src/renderer/sprite-frame-action';

const subject = process.env.AIDRAW_MAP_OBJECT_CANVAS_NUDGE_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted map-object canvas nudge subject is required.');
const finalSubject = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions = new Map<string, string>(); let framePredicate = '';
function locate(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) expressions.set(node.name.text, node.initializer.getText(tree));
  if (ts.isCallExpression(node) && node.expression.getText(tree) === 'createSpriteFrameActionGuard') framePredicate = node.arguments[0].getText(tree);
  ts.forEachChild(node, locate);
}
locate(tree);
function evaluate(expression: string, context: Record<string, any>): any {
  const code = ts.transpileModule('const actual = (' + expression + ');', { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText;
  return runInNewContext('(() => {' + code + ';return actual;})()', context);
}
function callback(name: string, context: Record<string, any>, required = true): any {
  const expression = expressions.get(name);
  if (!expression) { if (required) throw new Error('Missing actual canvas callback ' + name); return undefined; }
  return evaluate(expression, context);
}
const kinds = ['rectangle', 'ellipse', 'polygon', 'polyline', 'tile'] as const;
type Kind = typeof kinds[number];
const orientations = ['orthogonal', 'isometric'] as const;
const directions = [
  { key: 'ArrowLeft', shift: false, x: -1, y: 0 }, { key: 'ArrowRight', shift: false, x: 1, y: 0 },
  { key: 'ArrowUp', shift: false, x: 0, y: -1 }, { key: 'ArrowDown', shift: false, x: 0, y: 1 },
  { key: 'ArrowLeft', shift: true, x: -10, y: 0 }, { key: 'ArrowRight', shift: true, x: 10, y: 0 },
  { key: 'ArrowUp', shift: true, x: 0, y: -10 }, { key: 'ArrowDown', shift: true, x: 0, y: 10 },
];
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function fixture(kind: Kind = 'rectangle', orientation: PixelTilemap['orientation'] = 'orthogonal') {
  const document = createPixelDocument('tilemap'), map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  map.orientation = orientation;
  const ground = map.layers[map.layerIds[0]], properties = { name: 'Marker', flag: false, n: 0 };
  const base = { id: 'target', x: 2.25, y: -3.5, properties };
  const object: MapObject = kind === 'tile'
    ? { ...base, type: 'tile', gid: 0xa0000001, width: 16, height: 16, rotation: 17, name: 'Tile', className: 'Marker' }
    : kind === 'rectangle' || kind === 'ellipse' ? { ...base, type: kind, width: 8, height: 10 }
    : { ...base, type: kind, points: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 10 }] };
  const sibling: MapObject = { id: 'sibling', type: 'ellipse', x: -10, y: 7, width: 4, height: 6, properties: { untouched: true } };
  const layer: TilemapLayer = { ...structuredClone(ground), id: 'objects', name: 'Objects', type: 'object', objects: [object, sibling], offsetX: 7, offsetY: -5 };
  delete layer.chunks;
  const group: TilemapLayer = { ...structuredClone(ground), id: 'group', name: 'Group', type: 'group', childIds: [layer.id], offsetX: 11, offsetY: -7, parallaxX: 0.5, parallaxY: 0.75 };
  delete group.chunks; layer.parentId = group.id;
  map.layers[layer.id] = layer; map.layers[group.id] = group; map.layerIds = [ground.id, group.id];
  const sprite = createPixelSprite('Source', 16, 16), tileset = createPixelTileset('Tiles', sprite.id, 16, 16, 1, 1);
  document.assetIds.push(sprite.id, tileset.id); document.pixelAssets[sprite.id] = sprite; document.pixelAssets[tileset.id] = tileset; map.tilesetIds = [tileset.id];
  const state = { document: document as PixelDocument | undefined, entity: object.id as string | undefined, tool: 'select' };
  const selection: { x: number; y: number }[] = [], selectionRef = { current: selection }, epoch = { current: 0 }, mountedRef = { current: true };
  const dom: Record<string, any> = { body: {}, activeElement: undefined, hasFocus: vi.fn(() => true) }, canvas: Record<string, any> = { isConnected: true, ownerDocument: dom };
  dom.activeElement = canvas; const canvasRef = { current: canvas as Record<string, any> | null }, pendingRef = { current: undefined as object | undefined };
  const startRef = { current: undefined as object | undefined }, mapObjectGestureRef = { current: undefined }, lockPromiseRef = { current: undefined }, selectionOffsetRef = { current: undefined };
  const cancelGesture = vi.fn(async () => { epoch.current++; startRef.current = undefined; });
  const acquire = vi.fn(async (): Promise<{ acquired: boolean; lockId?: string; reason?: string }> => ({ acquired: true, lockId: 'owned' }));
  const release = vi.fn(async (): Promise<void> => undefined), notify = vi.fn(), transformSelection = vi.fn(async (): Promise<void> => undefined);
  let applied: ReturnType<typeof applyTransaction> | undefined;
  const apply = vi.fn(async (label: string, operations: CanvasOperation[], expectedDocumentRevision: number): Promise<boolean> => {
    applied = applyTransaction(state.document!, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations, expectedDocumentRevision });
    state.document = applied.document as PixelDocument; return true;
  });
  const context: Record<string, any> = {
    document, tilemap: map, sprite: undefined, tool: 'select', selectedEntityId: object.id, activeFrameId: undefined, selection, selectionRef, gestureEpochRef: epoch,
    globalThis: { document: dom }, canvasRef, mountedRef, hasTimeline: false, startRef, mapObjectGestureRef, lockPromiseRef, selectionOffsetRef, selectionNudgePendingRef: pendingRef,
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: state.document }, selectedEntityId: state.entity, selectedTool: state.tool }) },
    cancelGesture, pauseFramePlayback: vi.fn(), pixelSelectionActionMatches, pixelSelectionNudgeOffset, transformSelection, notify, prepareMapObjectKeyboardNudge, applyGuarded: apply,
    window: { aidraw: { acquireHumanLock: acquire, releaseHumanLock: release } },
  };
  const frameActions = createSpriteFrameActionGuard(evaluate(framePredicate, context)); frameActions.attach(); context.frameActions = frameActions;
  context.readGestureContext = callback('readGestureContext', context);
  context.selectionActionCurrent = callback('selectionActionCurrent', context);
  context.beginSelectionAction = callback('beginSelectionAction', context);
  const prepare = vi.fn(callback('prepareMapObjectNudge', context, finalSubject) ?? (() => undefined)); context.prepareMapObjectNudge = prepare;
  const run = callback('onCanvasKeyDown', context);
  const event = (key = 'ArrowRight', shift = false): Record<string, any> => {
    const value: Record<string, any> = { key, shiftKey: shift, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, currentTarget: canvas, target: canvas,
      nativeEvent: { key, shiftKey: shift, altKey: false, ctrlKey: false, metaKey: false, isComposing: false, defaultPrevented: false }, stopPropagation: vi.fn() };
    value.preventDefault = vi.fn(() => { value.defaultPrevented = true; value.nativeEvent.defaultPrevented = true; }); return value;
  };
  const liveMap = () => state.document!.pixelAssets[map.id] as PixelTilemap;
  const undo = () => applyTransaction(state.document!, applied!.inverse).document as PixelDocument;
  return { document, map, ground, group, layer, object, sprite, state, context, selectionRef, epoch, mountedRef, dom, canvas, canvasRef, pendingRef, startRef, frameActions, acquire, release, apply, notify, cancelGesture, transformSelection, prepare, run, event, liveMap, undo };
}
type Fixture = ReturnType<typeof fixture>;
const retirements: { name: string; change: (f: Fixture) => void }[] = [
  { name: 'document revision', change: f => { const next = structuredClone(f.document); next.revision++; f.state.document = next; } },
  { name: 'selected entity', change: f => { f.state.entity = 'sibling'; } },
  { name: 'selected tool', change: f => { f.state.tool = 'pencil'; } },
  { name: 'selection array', change: f => { f.selectionRef.current = []; } },
  { name: 'unmounted canvas', change: f => { f.mountedRef.current = false; } },
  { name: 'detached frame owner', change: f => { f.frameActions.detach(); } },
  { name: 'other document', change: f => { f.state.document = createPixelDocument('sprite'); } },
  { name: 'other asset', change: f => { const next = structuredClone(f.document), map = createPixelTilemap('Other'); next.assetIds.push(map.id); next.pixelAssets[map.id] = map; next.activeAssetId = map.id; f.state.document = next; } },
];
const ownership: { name: string; change: (f: Fixture) => void }[] = [
  { name: 'body focus', change: f => { f.dom.activeElement = f.dom.body; } },
  { name: 'other control', change: f => { f.dom.activeElement = {}; } },
  { name: 'background window', change: f => { f.dom.hasFocus.mockReturnValue(false); } },
  { name: 'replaced canvas', change: f => { f.canvasRef.current = { isConnected: true, ownerDocument: f.dom }; } },
  { name: 'unregistered canvas', change: f => { f.canvasRef.current = null; } },
  { name: 'foreign owner document', change: f => { f.canvas.ownerDocument = { activeElement: f.canvas, hasFocus: () => true }; } },
];
const blocked: { name: string; change: (f: Fixture) => void }[] = [
  { name: 'locked object layer', change: f => { f.layer.locked = true; } },
  { name: 'hidden object layer', change: f => { f.layer.visible = false; } },
  { name: 'locked parent group', change: f => { f.group.locked = true; } },
  { name: 'hidden parent group', change: f => { f.group.visible = false; } },
  { name: 'missing parent group', change: f => { f.layer.parentId = 'missing'; } },
  { name: 'non-group parent', change: f => { f.layer.parentId = f.ground.id; } },
  { name: 'cyclic ancestry', change: f => { f.group.parentId = f.group.id; } },
  { name: 'unattached root', change: f => { f.map.layerIds = [f.ground.id]; } },
  { name: 'duplicate across object layers', change: f => { const next = structuredClone(f.layer); next.id = 'other-objects'; delete next.parentId; f.map.layers[next.id] = next; f.map.layerIds.push(next.id); } },
  { name: 'duplicate inside object layer', change: f => { f.layer.objects!.push(structuredClone(f.object)); } },
  { name: 'layer and object ID collision', change: f => { const next = structuredClone(f.ground); next.id = f.object.id; f.map.layers[next.id] = next; f.map.layerIds.push(next.id); } },
];
describe('selected map-object movement through actual canvas source and canonical transactions', () => {
  for (const orientation of orientations) for (const kind of kinds) for (const direction of directions) it('[change] ' + orientation + ' ' + kind + ' ' + (direction.shift ? 'Shift ' : '') + direction.key, async () => {
    const f = fixture(kind, orientation), before = structuredClone(f.layer.objects!), group = structuredClone(f.group), source = structuredClone(f.document), event = f.event(direction.key, direction.shift);
    f.run(event); await flush();
    expect(event.preventDefault).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(event.stopPropagation).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    expect(f.acquire).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.release).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    expect(f.transformSelection).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled(); expect(f.document).toEqual(source);
    if (finalSubject) {
      const expected = structuredClone(before); expected[0].x += direction.x; expected[0].y += direction.y;
      expect(f.liveMap().layers[f.layer.id].objects).toEqual(expected); expect(f.liveMap().layers[f.group.id]).toEqual(group);
      expect(f.liveMap().layers[f.ground.id].chunks).toEqual(f.ground.chunks); expect(f.state.document!.pixelAssets[f.sprite.id]).toEqual(f.sprite);
      expect(f.acquire).toHaveBeenCalledWith({ documentId: f.document.id, objectIds: [f.map.id] }); expect(f.release).toHaveBeenCalledWith('owned');
      expect(f.apply.mock.calls[0]).toEqual(['Move map object', [{ kind: 'pixel.tilemap.objects.replace', mapId: f.map.id, layerId: f.layer.id, objects: expected, expectedRevision: f.map.revision }], f.document.revision]);
      expect((f.undo().pixelAssets[f.map.id] as PixelTilemap).layers[f.layer.id].objects).toEqual(before);
    }
    expect(f.pendingRef.current).toBeUndefined();
  });
  for (const spec of ownership) it('leaves ' + spec.name + ' with the current key owner', async () => {
    const f = fixture(); spec.change(f); const before = structuredClone(f.state.document), event = f.event(); f.run(event); await flush();
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.prepare).not.toHaveBeenCalled(); expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(f.state.document).toEqual(before);
  });
  for (const name of ['handled', 'composing', 'nested target', 'disconnected', 'Alt', 'Control', 'Meta', 'unknown key', 'PageDown', 'idle Escape']) it('preserves ' + name + ' input', async () => {
    const f = fixture(), event = f.event();
    if (name === 'handled') event.defaultPrevented = true;
    if (name === 'composing') event.nativeEvent.isComposing = true;
    if (name === 'nested target') event.target = {};
    if (name === 'disconnected') f.canvas.isConnected = false;
    if (name === 'Alt') event.altKey = event.nativeEvent.altKey = true;
    if (name === 'Control') event.ctrlKey = event.nativeEvent.ctrlKey = true;
    if (name === 'Meta') event.metaKey = event.nativeEvent.metaKey = true;
    if (name === 'unknown key') event.key = event.nativeEvent.key = 'F12';
    if (name === 'PageDown') event.key = event.nativeEvent.key = 'PageDown';
    if (name === 'idle Escape') event.key = event.nativeEvent.key = 'Escape';
    f.run(event); await flush(); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  for (const tool of ['pencil', 'hand', 'tile-object']) it('keeps ' + tool + ' outside the object movement route', async () => {
    const f = fixture(); f.context.tool = f.state.tool = tool; const event = f.event(); f.run(event); await flush();
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  for (const spec of retirements) it('refuses ' + spec.name + ' before beginning or canceling a gesture', async () => {
    const f = fixture(); spec.change(f); const before = structuredClone(f.state.document), event = f.event(); f.run(event); await flush();
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(f.state.document).toEqual(before);
  });
  for (const selection of ['none', 'layer', 'missing']) it('leaves ' + selection + ' selection unclaimed', async () => {
    const f = fixture(); f.context.selectedEntityId = f.state.entity = selection === 'none' ? undefined : selection === 'layer' ? f.ground.id : 'missing'; const event = f.event(); f.run(event); await flush();
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled();
  });
  for (const spec of blocked) it('[change] refuses ' + spec.name + ' without locks or gesture cancellation', async () => {
    const f = fixture(); spec.change(f); const before = structuredClone(f.document), event = f.event(); f.run(event); await flush();
    expect(event.preventDefault).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.notify).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(f.document).toEqual(before);
  });
  it('[change] holds one pending slot across repeated arrows', async () => {
    const f = fixture(), lock = deferred<{ acquired: boolean; lockId?: string }>(); f.acquire.mockImplementation(() => lock.promise);
    const first = f.event(), second = f.event('ArrowDown'); f.run(first); f.run(second);
    expect(f.acquire).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.cancelGesture).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    lock.resolve({ acquired: true, lockId: 'owned' }); await flush();
    expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.liveMap().layers[f.layer.id].objects![0].x).toBe(finalSubject ? 3.25 : 2.25); expect(f.liveMap().layers[f.layer.id].objects![0].y).toBe(-3.5); expect(f.pendingRef.current).toBeUndefined();
  });
  it('[change] Escape retires an admitted move before its lock resolves', async () => {
    const f = fixture(), lock = deferred<{ acquired: boolean; lockId?: string }>(); f.acquire.mockImplementation(() => lock.promise);
    f.run(f.event()); const escape = f.event('Escape'); f.run(escape); lock.resolve({ acquired: true, lockId: 'owned' }); await flush();
    expect(escape.preventDefault).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.cancelGesture).toHaveBeenCalledTimes(finalSubject ? 2 : 0);
    expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.liveMap().layers[f.layer.id].objects).toEqual(f.layer.objects); expect(f.pendingRef.current).toBeUndefined();
  });
  it('[change] keeps already admitted work after blur and refuses a new blurred key', async () => {
    const f = fixture(), lock = deferred<{ acquired: boolean; lockId?: string }>(); f.acquire.mockImplementation(() => lock.promise);
    f.run(f.event()); f.dom.activeElement = f.dom.body; lock.resolve({ acquired: true, lockId: 'owned' }); await flush();
    const next = f.event(); f.run(next); await flush(); expect(next.preventDefault).not.toHaveBeenCalled();
    expect(f.acquire).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.liveMap().layers[f.layer.id].objects![0].x).toBe(finalSubject ? 3.25 : 2.25);
  });
  for (const spec of retirements) it('[change] releases the owned lock after waiting across ' + spec.name, async () => {
    const f = fixture(), lock = deferred<{ acquired: boolean; lockId?: string }>(); f.acquire.mockImplementation(() => lock.promise);
    f.run(f.event()); spec.change(f); const before = structuredClone(f.state.document); lock.resolve({ acquired: true, lockId: 'owned' }); await flush();
    expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.state.document).toEqual(before); expect(f.pendingRef.current).toBeUndefined();
  });
  for (const failure of ['denied lock', 'acquire rejection', 'apply rejection', 'rejection after commit', 'release rejection']) it('[change] contains ' + failure + ' without replay', async () => {
    const f = fixture(), original = f.apply.getMockImplementation()!;
    if (failure === 'denied lock') f.acquire.mockResolvedValue({ acquired: false, reason: 'Busy' });
    if (failure === 'acquire rejection') f.acquire.mockRejectedValue(new Error('Acquire transport failure'));
    if (failure === 'apply rejection') f.apply.mockRejectedValue(new Error('Apply transport failure'));
    if (failure === 'rejection after commit') f.apply.mockImplementation(async (...args) => { await original(...args); throw new Error('Uncertain completion'); });
    if (failure === 'release rejection') f.release.mockRejectedValue(new Error('Release transport failure'));
    f.run(f.event()); await flush();
    const dispatched = finalSubject && !['denied lock', 'acquire rejection'].includes(failure), committed = finalSubject && ['rejection after commit', 'release rejection'].includes(failure);
    expect(f.acquire).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.apply).toHaveBeenCalledTimes(dispatched ? 1 : 0); expect(f.release).toHaveBeenCalledTimes(dispatched ? 1 : 0);
    expect(f.notify).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.liveMap().layers[f.layer.id].objects![0].x).toBe(committed ? 3.25 : 2.25); expect(f.pendingRef.current).toBeUndefined();
  });
  it('[change] preserves legacy missing dimensions through the exact asset inverse', async () => {
    const f = fixture(); delete f.object.width; delete f.object.height; const before = structuredClone(f.layer.objects); f.run(f.event()); await flush();
    expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    if (finalSubject) { expect(f.apply.mock.calls[0][1][0].kind).toBe('pixel.asset.replace'); expect(f.liveMap().layers[f.layer.id].objects![0].width).toBeUndefined(); expect((f.undo().pixelAssets[f.map.id] as PixelTilemap).layers[f.layer.id].objects).toEqual(before); }
  });
  for (const orientation of orientations) it('[change] preserves signed sparse ' + orientation + ' coordinates and raw GID flags', async () => {
    const f = fixture('tile', orientation); f.map.infinite = true; f.object.x = -2048.25; f.object.y = 1024.5; f.run(f.event('ArrowLeft', true)); await flush();
    const object = f.liveMap().layers[f.layer.id].objects![0]; expect(object.x).toBe(finalSubject ? -2058.25 : -2048.25); expect(object.y).toBe(1024.5); expect(object.type === 'tile' && object.gid).toBe(0xa0000001);
  });
  it('[change] treats a prototype-named object ID as an own array value', async () => {
    const f = fixture(); f.object.id = '__proto__'; f.context.selectedEntityId = f.state.entity = '__proto__'; f.run(f.event()); await flush();
    expect(f.liveMap().layers[f.layer.id].objects![0].id).toBe('__proto__'); expect(f.liveMap().layers[f.layer.id].objects![0].x).toBe(finalSubject ? 3.25 : 2.25);
  });
  it('[change] moves the explicitly selected object before an older tile selection', async () => {
    const f = fixture(), points = [{ x: 1, y: 1 }]; f.context.selection = points; f.selectionRef.current = points;
    f.run(f.event()); await flush();
    expect(f.transformSelection).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    expect(f.liveMap().layers[f.layer.id].objects![0].x).toBe(finalSubject ? 3.25 : 2.25);
  });
  it('preserves the existing pixel/tile shortcut description', () => {
    expect(shortcutSections('pixel').flatMap(section => section.entries).find(item => item.id === 'move-pixel-selection')?.keys).toEqual(['Arrow keys', 'Shift + Arrow keys']);
  });
});
