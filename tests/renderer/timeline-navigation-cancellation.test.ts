import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, createPixelDocument, duplicatePixelFrame, nowIso } from '@aidraw/core';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';

const subject = process.env.AIDRAW_TIMELINE_NAVIGATION_CANCELLATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('Explicit timeline navigation subject required');
const final = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>(), handlers = new Map<string, string>();
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button') {
    const attributes = node.attributes.getText(parsed);
    const id = attributes.includes('aria-label="Previous frame"') ? 'previous' : attributes.includes('aria-label="Next frame"') ? 'next' : attributes.includes('ref={addAnimationTagRef}') ? 'add-tag' : undefined;
    if (id) {
      const attribute = node.attributes.properties.find(property => ts.isJsxAttribute(property) && property.name.getText(parsed) === 'onClick');
      if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression) handlers.set(id, attribute.initializer.expression.getText(parsed));
    }
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(expression: string, context: Record<string, any>): any {
  return runInNewContext('(() => {' + ts.transpileModule('const value = ' + expression + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + 'return value;})()', context);
}
const controls = ['previous', 'next', 'add-tag'] as const;
type Control = typeof controls[number];
function fixture(control: Control, options: { position?: 0 | 1 | 2; pending?: boolean; playing?: boolean } = {}) {
  const document = createPixelDocument('sprite', 'Timeline cancellation'), sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  for (let index = 0; index < 2; index++) {
    const copy = duplicatePixelFrame(sprite, sprite.frameIds[0], { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
    sprite.frameIds.push(copy.frame.id); sprite.frames[copy.frame.id] = copy.frame;
    for (const cel of copy.cels) sprite.cels[cel.id] = cel;
  }
  sprite.tags = [{ id: 'existing', name: 'Existing', fromFrameId: sprite.frameIds[0], toFrameId: sprite.frameIds[2], direction: 'reverse', color: '#234567' }];
  const position = options.position ?? 1, initialFrame = sprite.frameIds[position];
  let selectedFrame = initialFrame, playing = options.playing ?? false, draft: any;
  const state = { snapshot: { activeDocument: document }, selectedEntityId: sprite.layerIds[0], selectedEntityIds: [sprite.layerIds[0]], selectedTool: 'pencil' };
  const mountedRef = { current: true }, frameEditRef = { current: undefined as any }, listeners = new Set<() => void>();
  const cancelGesture = vi.fn(), pauseFramePlayback = vi.fn(() => { playing = false; }), notify = vi.fn();
  const setFrameId = vi.fn((id: string) => { selectedFrame = id; }), setTagDraftState = vi.fn((value: unknown) => { draft = value; });
  const setFrameEdit = vi.fn((value: unknown) => { frameEditRef.current = value; });
  const readPlaying = vi.fn(() => mountedRef.current ? playing : undefined);
  const math = { max: vi.fn((...values: number[]) => Math.max(...values)), min: vi.fn((...values: number[]) => Math.min(...values)) };
  const context: Record<string, any> = { document, sprite, activeFrameId: initialFrame, mountedRef, frameEditRef,
    useEditorStore: { getState: () => state, subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); } },
    useMemo: (callback: () => unknown) => callback(), createSpriteFrameActionGuard, observeSpriteFrameActionChoices,
    cancelGesture, pauseFramePlayback, notify, setFrameId, setTagDraftState, setFrameEdit, readPlaying, readFrameId: () => selectedFrame,
    pingPong: false, structuredClone, Math: math,
  };
  const frameActions = evaluate(declarations.get('frameActions')!, context) as ReturnType<typeof createSpriteFrameActionGuard>;
  frameActions.attach(); context.frameActions = frameActions;
  for (const name of ['currentTimelineSprite', 'isCurrentFrameSource', 'beginFrameAction', 'beginFrameEdit', 'selectFrame', 'openTagDialog']) context[name] = evaluate(declarations.get(name)!, context);
  const pendingRequest = options.pending ? context.beginFrameEdit() : undefined;
  if (options.pending && !pendingRequest) throw new Error('Pending frame setup refused');
  const owner = pendingRequest ? pendingRequest.acceptSelection as () => boolean : frameActions.begin();
  const observeOwner = frameActions.captureCurrentAction();
  const pending = frameEditRef.current, wasPlaying = playing;
  for (const spy of [cancelGesture, pauseFramePlayback, setFrameEdit, readPlaying, math.max, math.min]) spy.mockClear();
  const handler = evaluate(handlers.get(control)!, context);
  const dispatch = (canceled = false) => handler({ defaultPrevented: canceled });
  const retire = (reason: 'document' | 'asset' | 'unmounted') => {
    if (reason === 'document') state.snapshot.activeDocument = createPixelDocument('sprite', 'Later document');
    if (reason === 'asset') {
      const other = createPixelDocument('sprite', 'Later asset');
      state.snapshot.activeDocument = { ...document, pixelAssets: { ...document.pixelAssets, ...other.pixelAssets }, activeAssetId: other.activeAssetId };
    }
    if (reason === 'unmounted') { mountedRef.current = false; frameActions.detach(); }
  };
  return { control, position, initialFrame, sprite, pending, wasPlaying, state, frameEditRef, owner, observeOwner, cancelGesture, pauseFramePlayback, setFrameId, setTagDraftState, setFrameEdit, readPlaying, math, notify, dispatch, retire,
    current: () => state.snapshot.activeDocument, selection: () => selectedFrame, playing: () => playing, draft: () => draft,
    dispose: () => { pendingRequest?.complete(); frameActions.detach(); expect(listeners.size).toBe(0); } };
}
function checkCurrent(f: ReturnType<typeof fixture>, canceled: boolean) {
  const before = structuredClone(f.current()), accepted = !canceled || !final;
  expect(f.observeOwner()).toBe(true); f.dispatch(canceled);
  expect(f.current()).toEqual(before); expect(f.cancelGesture).toHaveBeenCalledTimes(accepted ? 1 : 0);
  expect(f.pauseFramePlayback).toHaveBeenCalledTimes(accepted ? 1 : 0); expect(f.playing()).toBe(accepted ? false : f.wasPlaying);
  expect(f.observeOwner()).toBe(!accepted); expect(f.owner()).toBe(!accepted);
  if (!accepted) expect(f.owner()).toBe(false);
  expect(f.notify).not.toHaveBeenCalled(); expect(f.setFrameEdit).not.toHaveBeenCalled();
  expect(f.frameEditRef.current).toBe(f.pending);
  expect(f.setFrameId).toHaveBeenCalledTimes(accepted && f.control !== 'add-tag' ? 1 : 0);
  expect(f.setTagDraftState).toHaveBeenCalledTimes(accepted && f.control === 'add-tag' ? 1 : 0);
  expect(f.math.max).toHaveBeenCalledTimes(accepted && f.control === 'previous' ? 1 : 0);
  expect(f.math.min).toHaveBeenCalledTimes(accepted && f.control === 'next' ? 1 : 0);
  if (accepted && f.control === 'add-tag') {
    expect(f.selection()).toBe(f.initialFrame);
    expect(f.draft()).toMatchObject({ documentId: before.id, activeAssetId: before.activeAssetId, spriteId: f.sprite.id,
      draft: { name: 'Animation 2', fromFrameId: f.initialFrame, toFrameId: f.sprite.frameIds[2], direction: 'forward', color: '#31a6a0' } });
    expect(f.draft().original).toBeUndefined(); expect(typeof f.draft().session).toBe('object');
  } else {
    expect(f.draft()).toBeUndefined();
    expect(f.selection()).toBe(accepted ? f.sprite.frameIds[f.control === 'previous' ? Math.max(0, f.position - 1) : Math.min(2, f.position + 1)] : f.initialFrame);
  }
  if (!accepted) expect(f.readPlaying).not.toHaveBeenCalled();
  f.dispose();
}

describe('sprite timeline navigation event cancellation', () => {
  for (const control of controls) {
    for (const position of [0, 1, 2] as const) {
      for (const canceled of [true, false]) {
        it((canceled ? '[change] canceled ' : '[control] valid ') + control + ' from frame ' + position, () => {
          checkCurrent(fixture(control, { position }), canceled);
        });
      }
    }
    for (const retirement of ['document', 'asset', 'unmounted'] as const) {
      it('[control] retains ' + retirement + ' refusal for ' + control, () => {
        const f = fixture(control); f.retire(retirement); const before = structuredClone(f.current());
        expect(f.owner()).toBe(false); f.dispatch();
        expect(f.current()).toEqual(before); expect(f.setFrameId).not.toHaveBeenCalled(); expect(f.setTagDraftState).not.toHaveBeenCalled();
        expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.pauseFramePlayback).not.toHaveBeenCalled(); expect(f.setFrameEdit).not.toHaveBeenCalled();
        expect(f.selection()).toBe(f.initialFrame); f.dispose();
      });
    }
    for (const canceled of [true, false]) {
      it((canceled ? '[change] canceled ' : '[control] valid ') + control + ' preserves the pending frame request', () => {
        checkCurrent(fixture(control, { pending: true }), canceled);
      });
      it((canceled ? '[change] canceled ' : '[control] valid ') + control + ' while animation is playing', () => {
        checkCurrent(fixture(control, { playing: true }), canceled);
      });
    }
  }
});
