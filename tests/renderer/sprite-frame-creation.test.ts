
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
import { CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, duplicatePixelFrame, nowIso, pixelCelName, pixelRawCelForFrame, reorderPixelFrame, pixelFramePaletteOverride, setPixelFramePaletteOverride, pixelAnimationFrames, setPixelCelLinked, type CanvasOperation, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { pixelSelectionNudgeOffset, shortcutSections } from '../../src/renderer/shortcuts';
import { animationAdvisoryDirection } from '../../src/renderer/animation-tag-timeline';
import { isWritableSpriteLayer } from '../../src/common/sprite-layer-access';
import { planSpriteCelExposureLink, planSpriteFrameCelLink } from '../../src/common/sprite-frame-cel-link';
import { paletteColorWithRgb } from '../../src/common/palette-color';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

function canvasKeyboardFixtureContext<T extends (...args:any[])=>any>(callback:T,context:Record<string,any>,enabled:boolean):T {
  if(!enabled)return callback;
  context.prepareMapObjectNudge ??= () => undefined;
  const syntheticRef=context.canvasRef===undefined,syntheticGlobal=context.globalThis===undefined;
  const reference=syntheticRef?{current:undefined as any}:context.canvasRef;
  if(syntheticRef)context.canvasRef=reference;
  return ((event:any,...args:any[])=>{
    const source=event?.currentTarget;
    if(syntheticRef)reference.current=source;
    if(source&&source.ownerDocument===undefined)source.ownerDocument={body:{},activeElement:source,hasFocus:()=>true};
    if(syntheticGlobal)context.globalThis={document:source?.ownerDocument};
    return callback(event,...args);
  }) as T;
}

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions = new Map<string, string>();
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) expressions.set(node.name.getText(parsed), node.initializer.getText(parsed));
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(name: string, context: Record<string, any>): any {
  const expression = expressions.get(name);
  if (!expression) throw new Error(`Missing source callback ${name}`);
  return canvasKeyboardFixtureContext(runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return action; })()`, context), context, name === 'onCanvasKeyDown');
}
type Action = 'add' | 'linked' | 'duplicate';
function fixture() {
  const initial = createPixelDocument('sprite');
  const layerId = (initial.pixelAssets[initial.activeAssetId] as PixelSprite).layerIds[0];
  const state = { snapshot: { activeDocument: initial }, selectedEntityId: layerId, selectedEntityIds: [layerId], selectedTool: 'pencil' };
  const listeners = new Set<() => void>(); const emit = () => { for (const listener of listeners) listener(); };
  let selection = (initial.pixelAssets[initial.activeAssetId] as PixelSprite).frameIds[0];
  const mountedRef = { current: true }; const frameEditRef = { current: undefined as any };
  const requests: Array<{ operations: CanvasOperation[]; resolve(value: boolean): void; reject(error: Error): void }> = [];
  const apply = vi.fn((_label: string, operations: CanvasOperation[]) => new Promise<boolean>((resolve, reject) => requests.push({ operations, resolve, reject })));
  const notify = vi.fn(); const cancelGesture = vi.fn(); const pauseFramePlayback = vi.fn();
  let frameActions: ReturnType<typeof createSpriteFrameActionGuard> | undefined; let scope: string | undefined;
  const render = (hasTimeline = true) => {
    const document = state.snapshot.activeDocument; const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
    const context: Record<string, any> = { document, sprite, activeFrameId: selection, mountedRef, frameEditRef, hasTimeline, pixelSelectionNudgeOffset, selectionRef: { current: [] },
      setFrameEdit: (value: unknown) => { frameEditRef.current = value; }, frameEdit: frameEditRef.current,
      useEditorStore: { getState: () => state, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } }, useMemo: (callback: () => unknown) => callback(), createSpriteFrameActionGuard, observeSpriteFrameActionChoices,
      apply, notify, cancelGesture, pauseFramePlayback, setFrameId: (id: string) => { selection = id; },
      nowIso, createId, HUMAN_ACTOR, pixelCelName, celFor: pixelRawCelForFrame, duplicatePixelFrame, reorderPixelFrame,
      readFrameId: () => selection, readPlaying: () => mountedRef.current ? false : undefined, selectedTagId: undefined, pingPong: false, pixelAnimationFrames, animationAdvisoryDirection,
      setPlaying: vi.fn(), setPlayDirection: vi.fn(), setSelectedTagSelection: vi.fn(), setTagDraftState: vi.fn(), pixelIndex: 1, structuredClone, pixelFramePaletteOverride, setPixelFramePaletteOverride, paletteColorWithRgb, planSpriteFrameCelLink, planSpriteCelExposureLink, setPixelCelLinked, pixelRawCelForFrame, isWritableSpriteLayer,
    };
    const nextScope = JSON.stringify([document.id, document.activeAssetId, sprite.id]);
    if (scope !== nextScope) { frameActions?.detach(); scope = nextScope; frameActions = evaluate('frameActions', context); frameActions!.attach(); }
    context.frameActions = frameActions;
    for (const name of ['currentTimelineSprite', 'beginFrameAction', 'isCurrentFrameSource', 'beginFrameEdit', 'selectFrame', 'addFrame', 'duplicateFrame', 'deleteFrame', 'moveFrame', 'toggleCelLink', 'togglePaletteOverride', 'changeOverrideColor', 'toggleFramePlayback', 'selectAnimationTag', 'openTagDialog', 'toggleCelExposureLink', 'onCanvasKeyDown']) {
      if (expressions.has(name)) context[name] = evaluate(name, context);
    }
    return { run: (action: Action) => action === 'duplicate' ? context.duplicateFrame() as Promise<void> : context.addFrame(action === 'linked') as Promise<void>,
      select: context.selectFrame as (id: string) => void,
      key: context.onCanvasKeyDown as (event: unknown) => void,
      action: (name: string, ...args: unknown[]) => context[name](...args) as Promise<void>,
      pending: expressions.has('frameEditPending') ? evaluate('frameEditPending', context) : false,
    };
  };
  const commit = (index: number) => {
    const request = requests[index];
    try {
      const applied = applyTransaction(state.snapshot.activeDocument, CanvasTransactionSchema.parse({ id: createId('tx'), clientOperationId: createId('op'),
        documentId: state.snapshot.activeDocument.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Create frame', operations: request.operations }));
      state.snapshot.activeDocument = applied.document as PixelDocument; emit(); request.resolve(true); return applied;
    } catch { request.resolve(false); return undefined; }
  };
  return { state, initial, requests, apply, notify, cancelGesture, pauseFramePlayback, render, commit, emit, listeners, selection: () => selection,
    unmount: () => { mountedRef.current = false; frameActions?.detach(); },
  };
}

function canvasKey(key: string, overrides: Record<string, unknown> = {}) {
  const canvas = {}; const nativeEvent = { key, isComposing: false, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...overrides };
  return { ...nativeEvent, nativeEvent, target: canvas, currentTarget: canvas, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
}

describe('focused sprite canvas frame navigation', () => {
  it('steps through the complete frame order before repaint and clamps at both ends', async () => {
    const f = fixture(); const original = f.selection(); let pending = f.render().run('add'); f.commit(0); await pending;
    const middle = f.selection(); pending = f.render().run('add'); f.commit(1); await pending; const last = f.selection();
    const view = f.render();
    const up = canvasKey('PageUp'); view.key(up); expect(f.selection()).toBe(middle);
    view.key(canvasKey('PageUp', { repeat: true })); expect(f.selection()).toBe(original);
    view.key(canvasKey('PageUp')); expect(f.selection()).toBe(original);
    view.key(canvasKey('PageDown')); expect(f.selection()).toBe(middle);
    view.key(canvasKey('PageDown', { repeat: true })); view.key(canvasKey('PageDown')); expect(f.selection()).toBe(last);
    expect(up.preventDefault).toHaveBeenCalledOnce(); expect(up.stopPropagation).toHaveBeenCalledOnce(); expect(f.apply).toHaveBeenCalledTimes(2);
  });

  it('leaves modified, composing, handled, descendant and non-timeline events alone', () => {
    const f = fixture(); const view = f.render();
    for (const overrides of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }, { defaultPrevented: true }, { target: {} }]) {
      const event = canvasKey('PageDown', overrides); view.key(event); expect(event.preventDefault).not.toHaveBeenCalled();
    }
    const hidden = canvasKey('PageUp'); f.render(false).key(hidden); expect(hidden.preventDefault).not.toHaveBeenCalled();
    expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });

  it('does not claim a saved canvas key after the live asset changes', () => {
    const f = fixture(); const view = f.render(); f.state.snapshot.activeDocument = { ...f.initial, activeAssetId: 'other' };
    const event = canvasKey('PageDown'); view.key(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.cancelGesture).not.toHaveBeenCalled();
  });

  it('publishes the route in pixel help only', () => {
    const find = (mode: 'pixel' | 'illustration') => shortcutSections(mode).flatMap((section) => section.entries).find((entry) => entry.id === 'canvas-animation-frames');
    expect(find('pixel')).toMatchObject({ keys: ['Page Up / Page Down'] }); expect(find('illustration')).toBeUndefined();
  });
});

describe('sprite frame creation confirmation', () => {
  it.each((['add', 'linked', 'duplicate'] as const).flatMap(action => ['layer round trip', 'tool', 'tool round trip', 'document round trip', 'asset round trip'].map(change => ({ action, change }))))('keeps the current frame after pending $action and a later $change', async ({ action, change }) => {
    const f = fixture(); const originalFrame = f.selection(); const originalLayer = f.state.selectedEntityId; const originalIds = f.state.selectedEntityIds; const originalTool = f.state.selectedTool; const originalDocument = f.state.snapshot.activeDocument;
    const pending = f.render().run(action);
    if (change === 'layer round trip') { f.state.selectedEntityId = 'later-layer'; f.state.selectedEntityIds = ['later-layer']; f.emit(); f.state.selectedEntityId = originalLayer; f.state.selectedEntityIds = originalIds; }
    if (change.startsWith('tool')) { f.state.selectedTool = 'fill'; f.emit(); if (change.endsWith('round trip')) f.state.selectedTool = originalTool; }
    if (change === 'document round trip') { f.state.snapshot.activeDocument = { ...originalDocument, id: 'later-document' }; f.emit(); f.state.snapshot.activeDocument = originalDocument; }
    if (change === 'asset round trip') { f.state.snapshot.activeDocument = { ...originalDocument, activeAssetId: 'later-asset' }; f.emit(); f.state.snapshot.activeDocument = originalDocument; }
    f.emit(); expect(f.commit(0)).toBeDefined(); await pending;
    expect(f.selection()).toBe(originalFrame); expect(f.apply).toHaveBeenCalledOnce(); expect(f.render().pending).toBe(false);
    f.unmount(); expect(f.listeners.size).toBe(0);
  });
  it('moves frames without resending sprite artwork above the request limit', async () => {
    const f = fixture(); const pending = f.render().run('add'); f.commit(0); await pending;
    const sprite = f.state.snapshot.activeDocument.pixelAssets[f.initial.activeAssetId] as PixelSprite; sprite.width = 1280; sprite.height = 1280;
    const cel = Object.values(sprite.cels)[0]; const data = Buffer.alloc(1024, 7).toString('base64');
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
    expect(Buffer.byteLength(JSON.stringify(sprite))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
    const move = f.render().action('moveFrame', -1);
    try {
      expect(Buffer.byteLength(JSON.stringify(f.requests[1].operations))).toBeLessThan(MAX_TRANSACTION_SERIALIZED_BYTES);
      expect(f.requests[1].operations).toEqual([{ kind: 'pixel.frame.move', spriteId: sprite.id, frameId: f.selection(), direction: 'left', expectedRevision: sprite.revision }]);
    } finally { f.requests[1].resolve(false); await move; }
  });

  it.each((['add', 'linked'] as const).flatMap((action) => [0, 1, 2].map((sourceIndex) => ({ action, sourceIndex }))))('inserts $action after frame index $sourceIndex with exact-content Undo', async ({ action, sourceIndex }) => {
      const f = fixture();
      const first = f.render().run('add'); f.commit(0); await first;
      const second = f.render().run('add'); f.commit(1); await second;
      const before = f.state.snapshot.activeDocument;
      const source = before.pixelAssets[before.activeAssetId] as PixelSprite;
      const sourceId = source.frameIds[sourceIndex];
      source.tags = [{ id: 'span', name: 'Sequence', fromFrameId: source.frameIds[0], toFrameId: source.frameIds[2], color: '#abcdef', direction: 'forward' }];
      f.render().select(sourceId);
      const pending = f.render().run(action); const added = f.requests[2].operations[0];
      if (added.kind !== 'pixel.frame.add') throw new Error('Expected frame addition');
      const result = f.commit(2)!; await pending;
      const changed = (result.document as PixelDocument).pixelAssets[source.id] as PixelSprite;
      const expected = [...source.frameIds]; expected.splice(sourceIndex + 1, 0, added.frame.id);
      expect(changed.frameIds).toEqual(expected); expect(f.selection()).toBe(added.frame.id);
      expect(changed.tags).toEqual(source.tags);
      expect(pixelAnimationFrames(changed, 'span')).toEqual(sourceIndex === 2 ? source.frameIds : expected);
      const cel = pixelRawCelForFrame(changed, source.layerIds[0], added.frame.id)!;
      expect(cel.linkedToCelId).toBe(action === 'linked' ? pixelRawCelForFrame(source, source.layerIds[0], sourceId)!.id : undefined);
      expect(cel.chunks).toEqual({});
      const restored = (applyTransaction(result.document, result.inverse).document as PixelDocument).pixelAssets[source.id] as PixelSprite;
      expect(restored).toEqual({ ...source, revision: restored.revision, updatedAt: restored.updatedAt });
  });

  it('keeps an explicit cel exposure target independent of the selected frame', async () => {
    const f = fixture(); const original = f.selection(); const first = f.render().run('add'); f.commit(0); await first;
    const target = f.selection(); const sprite = f.state.snapshot.activeDocument.pixelAssets[f.initial.activeAssetId] as PixelSprite;
    f.render().select(original);
    const pending = f.render().action('toggleCelExposureLink', sprite.layerIds[0], target);
    expect(f.commit(1)).toBeDefined(); await pending;
    const current = f.state.snapshot.activeDocument.pixelAssets[sprite.id] as PixelSprite;
    expect(pixelRawCelForFrame(current, sprite.layerIds[0], target)?.linkedToCelId).toBe(pixelRawCelForFrame(current, sprite.layerIds[0], original)?.id);
    expect(f.selection()).toBe(original);
  });
  it.each(['asset', 'document', 'source', 'unmount'])('refuses a retained cel exposure request after live %s changes', async (change) => {
    const f = fixture(); const first = f.render().run('add'); f.commit(0); await first;
    const target = f.selection(); const sprite = f.state.snapshot.activeDocument.pixelAssets[f.initial.activeAssetId] as PixelSprite;
    const view = f.render();
    if (change === 'asset') f.state.snapshot.activeDocument = { ...f.state.snapshot.activeDocument, activeAssetId: 'other-asset' };
    if (change === 'document') f.state.snapshot.activeDocument = createPixelDocument('sprite');
    if (change === 'source') f.state.snapshot.activeDocument = structuredClone(f.state.snapshot.activeDocument);
    if (change === 'unmount') f.unmount();
    f.cancelGesture.mockClear(); const pending = view.action('toggleCelExposureLink', sprite.layerIds[0], target);
    const dispatched = f.apply.mock.calls.length;
    if (f.requests[1]) f.requests[1].resolve(false);
    await pending; expect(dispatched).toBe(1); expect(f.cancelGesture).not.toHaveBeenCalled();
  });

  it('ignores removed frame/tag targets without superseding a pending creation', async () => {
    const f = fixture(); const view = f.render(); const pending = view.run('add'); f.cancelGesture.mockClear(); f.pauseFramePlayback.mockClear();
    view.select('missing-frame'); await view.action('selectAnimationTag', 'missing-tag');
    expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.pauseFramePlayback).not.toHaveBeenCalled();
    const operation = f.requests[0].operations[0]; if (operation.kind !== 'pixel.frame.add') throw new Error('Expected frame');
    f.commit(0); await pending; expect(f.selection()).toBe(operation.frame.id);
  });

  it('selects existing explicit targets from the latest sprite without editing it', async () => {
    const f = fixture(); const original = f.selection(); const pending = f.render().run('add'); f.commit(0); await pending;
    const added = f.selection(); const sprite = f.state.snapshot.activeDocument.pixelAssets[f.initial.activeAssetId] as PixelSprite;
    sprite.tags = [{ id: 'tag', name: 'Tag', color: '#abcdef', direction: 'forward', fromFrameId: added, toFrameId: added }];
    const old = f.render(); const live = structuredClone(f.state.snapshot.activeDocument);
    const revised = live.pixelAssets[sprite.id] as PixelSprite; revised.tags[0] = { ...revised.tags[0], direction: 'reverse', fromFrameId: original, toFrameId: original };
    f.state.snapshot.activeDocument = live;
    await old.action('selectAnimationTag', 'tag'); expect(f.selection()).toBe(original);
    old.select(added); expect(f.selection()).toBe(added); expect(f.apply).toHaveBeenCalledOnce();
  });
  it.each(['asset', 'document', 'unmount'].flatMap((change) => ['selectFrame', 'toggleFramePlayback', 'selectAnimationTag', 'openTagDialog'].map((name) => ({ change, name }))))('retires $name before it can cancel another owner after $change changes', async ({ change, name }) => {
    const f = fixture(); const view = f.render(); const selected = f.selection();
    if (change === 'asset') f.state.snapshot.activeDocument = { ...f.initial, activeAssetId: 'another-asset' };
    if (change === 'document') f.state.snapshot.activeDocument = createPixelDocument('sprite');
    if (change === 'unmount') f.unmount();
    await view.action(name, name === 'selectFrame' ? selected : undefined);
    expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.pauseFramePlayback).not.toHaveBeenCalled();
  });
  it.each(['moveFrame', 'toggleCelLink', 'togglePaletteOverride', 'changeOverrideColor'])('holds creation during %s and permits an explicit retry after refusal', async (name) => {
    const f = fixture(); const setup = f.render().run('add'); f.commit(0); await setup;
    const selected = f.selection(); const sprite = f.state.snapshot.activeDocument.pixelAssets[f.initial.activeAssetId] as PixelSprite;
    sprite.paletteOverrides[selected] = structuredClone(f.initial.palette);
    const view = f.render(); const arg = name === 'moveFrame' ? -1 : '#abcdef';
    const pending = view.action(name, arg); expect(f.render().pending).toBe(true);
    await view.run('add'); expect(f.apply).toHaveBeenCalledTimes(2);
    f.requests[1].resolve(false); await pending;
    expect(f.selection()).toBe(selected); expect(f.render().pending).toBe(false);
    const retry = f.render().action(name, arg); expect(f.apply).toHaveBeenCalledTimes(3);
    expect(f.commit(2)).toBeDefined(); await retry; expect(f.render().pending).toBe(false);
    expect((f.state.snapshot.activeDocument.pixelAssets[sprite.id] as PixelSprite).frameIds).toHaveLength(2);
  });
  it.each([
    ['deleteFrame', 'deleteFrame'], ['addFrame', 'deleteFrame'], ['duplicateFrame', 'moveFrame'],
    ['deleteFrame', 'addFrame'], ['addFrame', 'toggleCelLink'], ['addFrame', 'togglePaletteOverride'], ['addFrame', 'changeOverrideColor'],
  ])('keeps the successful %s follow-up when %s is requested while pending', async (firstName, secondName) => {
    const f = fixture(); let setup = f.render().run('add'); f.commit(0); await setup;
    const middle = f.selection(); setup = f.render().run('add'); f.commit(1); await setup;
    const last = f.selection(); f.render().select(middle);
    const sprite = f.state.snapshot.activeDocument.pixelAssets[f.initial.activeAssetId] as PixelSprite;
    sprite.paletteOverrides[middle] = structuredClone(f.initial.palette);
    const view = f.render(); const first = view.action(firstName, ...(firstName === 'addFrame' ? [false] : []));
    const second = view.action(secondName, ...(secondName === 'moveFrame' ? [-1] : secondName === 'changeOverrideColor' ? ['#abcdef'] : []));
    expect.soft(f.apply).toHaveBeenCalledTimes(3);
    const operation = f.requests[2].operations[0];
    const expected = operation.kind === 'pixel.frame.add' ? operation.frame.id : last;
    expect(f.commit(2)).toBeDefined();
    if (f.requests[3]) expect(f.commit(3)).toBeUndefined();
    await Promise.all([first, second]); expect(f.selection()).toBe(expected);
  });
  it.each(['duplicateFrame', 'deleteFrame', 'moveFrame', 'toggleCelLink', 'togglePaletteOverride', 'changeOverrideColor'])('retires %s immediately when another frame is selected', async (name) => {
    const f = fixture(); const original = f.selection(); const first = f.render().run('add'); f.commit(0); await first;
    const sprite = f.state.snapshot.activeDocument.pixelAssets[f.initial.activeAssetId] as PixelSprite;
    sprite.paletteOverrides[f.selection()] = structuredClone(f.initial.palette);
    const old = f.render(); old.select(original); const stale = old.action(name, ...(name === 'changeOverrideColor' ? ['#abcdef'] : name === 'moveFrame' ? [-1] : []));
    const dispatched = f.apply.mock.calls.length;
    if (f.requests[1]) f.requests[1].resolve(false);
    await stale;
    expect(dispatched).toBe(1); expect(f.selection()).toBe(original);
  });
  it.each(['deleteFrame', 'moveFrame'])('keeps fresh %s usable with canonical Undo', async (name) => {
    const f = fixture(); const first = f.render().run('add'); f.commit(0); await first;
    const before = f.state.snapshot.activeDocument;
    const args = name === 'moveFrame' ? [-1] : []; const pending = f.render().action(name, ...args); const applied = f.commit(1); expect(applied).toBeDefined(); await pending;
    await f.render().action(name, ...args); expect(f.apply).toHaveBeenCalledTimes(2);
    const restored = applyTransaction(f.state.snapshot.activeDocument, CanvasTransactionSchema.parse(applied!.inverse)).document as PixelDocument;
    expect((restored.pixelAssets[before.activeAssetId] as PixelSprite).frameIds).toEqual((before.pixelAssets[before.activeAssetId] as PixelSprite).frameIds);
  });

  it.each([['add', 'duplicate'], ['duplicate', 'linked'], ['linked', 'add']] as const)('keeps the successful %s selection when %s is requested before its reply', async (first, second) => {
    const f = fixture(); const view = f.render(); const request = view.run(first); const repeat = view.run(second);
    expect.soft(f.apply).toHaveBeenCalledTimes(1);
    const added = f.requests[0].operations[0]; if (added.kind !== 'pixel.frame.add') throw new Error('Expected frame add');
    const applied = f.commit(0); expect(applied).toBeDefined();
    if (f.requests[1]) expect(f.commit(1)).toBeUndefined();
    await Promise.all([request, repeat]);
    expect(f.selection()).toBe(added.frame.id);
    const sprite = f.state.snapshot.activeDocument.pixelAssets[f.initial.activeAssetId] as PixelSprite;
    expect(sprite.frameIds).toHaveLength(2);
    const restored = applyTransaction(f.state.snapshot.activeDocument, CanvasTransactionSchema.parse(applied!.inverse)).document as PixelDocument;
    expect((restored.pixelAssets[sprite.id] as PixelSprite).frameIds).toEqual((f.initial.pixelAssets[sprite.id] as PixelSprite).frameIds);
  });

  it('allows another creation from the confirmed fresh sprite and retains manual selection', async () => {
    const f = fixture(); const original = f.selection(); const view = f.render(); const first = view.run('add');
    expect(f.render().pending).toBe(true); view.select(original); f.commit(0); await first;
    expect(f.selection()).toBe(original); expect(f.render().pending).toBe(false);
    const second = f.render().run('duplicate'); f.commit(1); await second;
    expect(f.selection()).not.toBe(original); expect(f.render().pending).toBe(false);
  });

  it.each(['refused', 'rejected'] as const)('releases %s requests for an explicit retry without selecting anything', async (result) => {
    const f = fixture(); const original = f.selection(); const view = f.render(); const pending = view.run('duplicate');
    if (result === 'refused') { f.requests[0].resolve(false); await pending; }
    else { const check = expect(pending).rejects.toThrow('lost response'); f.requests[0].reject(new Error('lost response')); await check; }
    expect(f.selection()).toBe(original); expect(f.render().pending).toBe(false); expect(f.apply).toHaveBeenCalledOnce();
    const retry = f.render().run('add'); expect(f.apply).toHaveBeenCalledTimes(2); f.commit(1); await retry;
    expect(f.selection()).not.toBe(original);
  });

  it.each(['source', 'asset', 'document', 'unmount'] as const)('refuses saved creation controls after %s changes before another render', async (change) => {
    const f = fixture(); const view = f.render();
    if (change === 'source') f.state.snapshot.activeDocument = structuredClone(f.initial);
    if (change === 'asset') f.state.snapshot.activeDocument = { ...f.initial, activeAssetId: 'missing' };
    if (change === 'document') f.state.snapshot.activeDocument = createPixelDocument('sprite');
    if (change === 'unmount') f.unmount();
    await view.run('add'); await view.run('duplicate');
    expect(f.apply).not.toHaveBeenCalled();
  });

  it('keeps a returned visit usable and prevents an old reply releasing its successor', async () => {
    const f = fixture(); const original = f.selection(); const oldView = f.render(); const old = oldView.run('add');
    f.state.snapshot.activeDocument = createPixelDocument('sprite'); expect(f.render().pending).toBe(false);
    f.state.snapshot.activeDocument = f.initial; const returned = f.render();
    await oldView.run('duplicate'); expect(f.apply).toHaveBeenCalledOnce();
    const current = returned.run('linked'); expect(f.apply).toHaveBeenCalledTimes(2);
    f.requests[0].resolve(true); await old;
    expect(f.selection()).toBe(original); expect(f.render().pending).toBe(true);
    await returned.run('duplicate'); expect(f.apply).toHaveBeenCalledTimes(2);
    f.commit(1); await current; expect(f.render().pending).toBe(false); expect(f.selection()).not.toBe(original);
  });

  it('refuses old source callbacks after confirmation even before fresh controls render', async () => {
    const f = fixture(); const view = f.render(); const first = view.run('add'); f.commit(0); await first;
    await view.run('duplicate'); expect(f.apply).toHaveBeenCalledOnce();
  });
});
