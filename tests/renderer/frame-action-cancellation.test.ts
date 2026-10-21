import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, duplicatePixelFrame, nowIso, pixelFramePaletteOverride, setPixelFrameCelsLinked, writePixels, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';
import { planSpriteFrameCelLink, spriteFrameCelLinkBlockReason } from '../../src/common/sprite-frame-cel-link';
import { paletteColorWithRgb } from '../../src/common/palette-color';

const subject = process.env.AIDRAW_FRAME_ACTION_CANCELLATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('Explicit frame action subject required');
const final = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>(), handlers = new Map<string, string>();
const controls = ['move-left', 'move-right', 'duplicate', 'cel-link', 'palette-override', 'delete'] as const;
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
    const attributes = node.attributes.getText(parsed), id = controls.find(value => attributes.includes("'" + value + "'"))
      ?? (attributes.includes('aria-label="Active frame palette color"') ? 'color' : undefined);
    if (id) {
      const attribute = node.attributes.properties.find(property => ts.isJsxAttribute(property) && property.name.getText(parsed) === (id === 'color' ? 'onChange' : 'onClick'));
      if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression) handlers.set(id, attribute.initializer.expression.getText(parsed));
    }
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(expression: string, context: Record<string, any>): any {
  return runInNewContext('(() => {' + ts.transpileModule('const value = ' + expression + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + 'return value;})()', context);
}
const variants = ['move-left', 'move-right', 'duplicate', 'link', 'unlink', 'palette-enable', 'palette-clear', 'color', 'delete'] as const;
type Variant = typeof variants[number];
function spriteOf(document: PixelDocument): PixelSprite {
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  return sprite;
}
function content(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(content);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !['revision', 'updatedAt'].includes(key)).map(([key, entry]) => [key, content(entry)]));
  return value;
}
function transaction(document: PixelDocument, label: string, operations: CanvasOperation[], expectedDocumentRevision?: number): CanvasTransaction {
  return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations, expectedDocumentRevision };
}
function fixture(variant: Variant) {
  const initial = createPixelDocument('sprite', 'Frame action cancellation'), initialSprite = spriteOf(initial), first = initialSprite.frameIds[0];
  writePixels(Object.values(initialSprite.cels)[0], [{ x: 2, y: 3, index: 5 }]);
  for (let index = 0; index < 2; index++) {
    const copy = duplicatePixelFrame(initialSprite, first, { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
    initialSprite.frameIds.push(copy.frame.id); initialSprite.frames[copy.frame.id] = copy.frame;
    for (const cel of copy.cels) initialSprite.cels[cel.id] = cel;
  }
  const activeFrameId = initialSprite.frameIds[1], sibling = initialSprite.frameIds[2];
  if (variant === 'unlink') initial.pixelAssets[initial.activeAssetId] = setPixelFrameCelsLinked(initialSprite, activeFrameId, true);
  const sprite = spriteOf(initial);
  if (variant === 'palette-clear' || variant === 'color') {
    sprite.paletteOverrides[activeFrameId] = structuredClone(initial.palette); sprite.paletteOverrides[activeFrameId][1].color = '#12345680';
  }
  sprite.paletteOverrides[sibling] = structuredClone(initial.palette); sprite.paletteOverrides[sibling][1].color = '#abcdef40';
  const state = { snapshot: { activeDocument: initial }, selectedEntityId: sprite.layerIds[0], selectedEntityIds: [sprite.layerIds[0]], selectedTool: 'pencil' };
  let selectedFrame = activeFrameId;
  const mountedRef = { current: true }, frameEditRef = { current: undefined as any }, frameSelectionFocus = { current: undefined as any };
  const listeners = new Set<() => void>(), replies: Promise<boolean>[] = [], history: Array<{ transaction: CanvasTransaction; result: ReturnType<typeof applyTransaction> }> = [];
  const notify = vi.fn(), cancelGesture = vi.fn(), pauseFramePlayback = vi.fn(), setFrameEdit = vi.fn((value: unknown) => { frameEditRef.current = value; });
  const setFrameId = vi.fn((id: string) => { selectedFrame = id; });
  const apply = vi.fn((label: string, operations: CanvasOperation[], revision?: number) => {
    const tx = transaction(state.snapshot.activeDocument, label, operations, revision), result = applyTransaction(state.snapshot.activeDocument, tx);
    if (result.document.kind !== 'pixel') throw new Error('Expected pixel result');
    state.snapshot.activeDocument = result.document; history.push({ transaction: tx, result });
    for (const listener of listeners) listener();
    const reply = Promise.resolve(true); replies.push(reply); return reply;
  });
  const sourceNode: any = { isConnected: true, closest: vi.fn(() => ({ isConnected: true })) };
  sourceNode.ownerDocument = { activeElement: sourceNode };
  const framePaletteColorRef = { current: sourceNode };
  const context: Record<string, any> = { document: initial, sprite, activeFrameId, mountedRef, frameEditRef, frameSelectionFocus, framePaletteColorRef,
    useEditorStore: { getState: () => state, subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); } },
    useMemo: (callback: () => unknown) => callback(), createSpriteFrameActionGuard, observeSpriteFrameActionChoices,
    readFrameId: () => selectedFrame, setFrameId, setFrameEdit, apply, notify, cancelGesture, pauseFramePlayback,
    duplicatePixelFrame, HUMAN_ACTOR, nowIso, createId, pixelFramePaletteOverride, paletteColorWithRgb, structuredClone, pixelIndex: 1, planSpriteFrameCelLink,
    frameCelLinkBlocked: spriteFrameCelLinkBlockReason(sprite, activeFrameId, variant !== 'unlink'),
  };
  const frameActions = evaluate(declarations.get('frameActions')!, context) as ReturnType<typeof createSpriteFrameActionGuard>;
  frameActions.attach(); context.frameActions = frameActions;
  for (const name of ['currentTimelineSprite', 'isCurrentFrameSource', 'beginFrameAction', 'beginFrameEdit', 'moveFrame', 'duplicateFrame', 'deleteFrame', 'toggleCelLink', 'togglePaletteOverride', 'changeOverrideColor']) context[name] = evaluate(declarations.get(name)!, context);
  const id = variant === 'link' || variant === 'unlink' ? 'cel-link' : variant.startsWith('palette-') ? 'palette-override' : variant;
  const handler = evaluate(handlers.get(id)!, context);
  const reads = { source: 0, value: 0 };
  const dispatch = async (canceled = false) => {
    const event = { defaultPrevented: canceled, get currentTarget() { reads.source++; return sourceNode; }, get target() { reads.value++; return { value: '#876543' }; } };
    handler(event); await Promise.all(replies); await Promise.resolve();
  };
  const retire = (reason: string) => {
    if (reason === 'frame') selectedFrame = first;
    else if (reason === 'canonical source') state.snapshot.activeDocument = structuredClone(initial);
    else if (reason === 'scope') frameActions.detach();
    else if (reason === 'unmounted') { mountedRef.current = false; frameActions.detach(); }
    else throw new Error('Unknown retirement');
  };
  return { state, initial, sprite, activeFrameId, sibling, sourceNode, frameActions, frameEditRef, frameSelectionFocus, framePaletteColorRef, context, apply, history, cancelGesture, pauseFramePlayback, setFrameEdit, setFrameId, notify, reads, dispatch, retire,
    current: () => state.snapshot.activeDocument, selection: () => selectedFrame, dispose: () => { frameActions.detach(); expect(listeners.size).toBe(0); } };
}

describe('sprite frame mutation event cancellation', () => {
  for (const variant of variants) {
    for (const canceled of [true, false]) {
      it((canceled ? '[change] canceled ' : '[control] valid ') + variant + ' preserves canonical ownership and history', async () => {
        const f = fixture(variant), before = structuredClone(f.current()), accepted = !canceled || !final;
        await f.dispatch(canceled);
        expect(f.apply).toHaveBeenCalledTimes(accepted ? 1 : 0);
        expect(f.cancelGesture).toHaveBeenCalledTimes(accepted ? 1 : 0);
        expect(f.pauseFramePlayback).toHaveBeenCalledTimes(accepted ? 1 : 0);
        expect(f.notify).not.toHaveBeenCalled(); expect(f.frameEditRef.current).toBeUndefined();
        if (!accepted) {
          expect(f.current()).toEqual(before); expect(f.history).toHaveLength(0); expect(f.setFrameEdit).not.toHaveBeenCalled();
          expect(f.setFrameId).not.toHaveBeenCalled(); expect(f.frameSelectionFocus.current).toBeUndefined();
          expect(f.reads).toEqual({ source: 0, value: 0 }); expect(f.sourceNode.closest).not.toHaveBeenCalled();
        } else {
          expect(f.history).toHaveLength(1); expect(f.current().revision).toBe(before.revision + 1);
          const changed = spriteOf(f.current()), original = spriteOf(before), operation = f.history[0].transaction.operations[0];
          expect(operation.kind).toBe(variant.startsWith('move-') ? 'pixel.frame.move' : variant === 'duplicate' ? 'pixel.frame.add' : variant === 'delete' ? 'pixel.frame.delete' : variant === 'link' || variant === 'unlink' ? 'pixel.cels.content.replace' : 'pixel.frame.palette.replace');
          expect(f.current().palette).toEqual(before.palette); expect(changed.layers).toEqual(original.layers);
          expect(changed.paletteOverrides[f.sibling]).toEqual(original.paletteOverrides[f.sibling]);
          if (variant === 'move-left') expect(changed.frameIds).toEqual([original.frameIds[1], original.frameIds[0], original.frameIds[2]]);
          if (variant === 'move-right') expect(changed.frameIds).toEqual([original.frameIds[0], original.frameIds[2], original.frameIds[1]]);
          if (variant === 'duplicate') { expect(changed.frameIds).toHaveLength(4); expect(f.selection()).toBe(changed.frameIds[2]); }
          if (variant === 'delete') { expect(changed.frameIds).toEqual([original.frameIds[0], original.frameIds[2]]); expect(f.selection()).toBe(f.sibling); }
          if (variant === 'link' || variant === 'unlink') for (const cel of Object.values(changed.cels).filter(cel => cel.frameId === f.activeFrameId)) expect(Boolean(cel.linkedToCelId)).toBe(variant === 'link');
          if (variant === 'palette-enable') expect(changed.paletteOverrides[f.activeFrameId]).toEqual(before.palette);
          if (variant === 'palette-clear') expect(changed.paletteOverrides[f.activeFrameId]).toBeUndefined();
          if (variant === 'color') { expect(changed.paletteOverrides[f.activeFrameId][1].color).toBe('#87654380'); expect(changed.cels).toEqual(original.cels); }
          const undone = applyTransaction(f.current(), f.history[0].result.inverse), redone = applyTransaction(undone.document, undone.inverse);
          expect(content({ ...undone.document, dirty: false, activity: [] })).toEqual(content({ ...before, dirty: false, activity: [] }));
          expect(content({ ...redone.document, dirty: false, activity: [] })).toEqual(content({ ...f.current(), dirty: false, activity: [] }));
          expect(undone.document.activity).toHaveLength(before.activity.length + 2); expect(redone.document.activity).toHaveLength(before.activity.length + 3);
          expect(undone.document.dirty).toBe(true); expect(redone.document.dirty).toBe(true);
        }
        f.dispose();
      });
    }
  }
  for (const variant of variants) {
    for (const retirement of ['frame', 'canonical source', 'scope', 'unmounted']) {
      it('[control] keeps ' + retirement + ' refusal for ' + variant, async () => {
        const f = fixture(variant); f.retire(retirement); const before = structuredClone(f.current());
        await f.dispatch(); expect(f.apply).not.toHaveBeenCalled(); expect(f.current()).toEqual(before);
        expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.pauseFramePlayback).not.toHaveBeenCalled(); expect(f.setFrameEdit).not.toHaveBeenCalled();
        expect(f.history).toHaveLength(0); f.dispose();
      });
    }
    it('[control] keeps pending edit refusal for ' + variant, async () => {
      const f = fixture(variant), pending = { owner: f.frameActions }; f.frameEditRef.current = pending; const before = structuredClone(f.current());
      await f.dispatch(); expect(f.apply).not.toHaveBeenCalled(); expect(f.current()).toEqual(before); expect(f.frameEditRef.current).toBe(pending);
      expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.pauseFramePlayback).not.toHaveBeenCalled(); expect(f.setFrameEdit).not.toHaveBeenCalled(); f.dispose();
    });
  }
  it('[control] keeps protected cel-link and unlink controls blocked', async () => {
    for (const variant of ['link', 'unlink'] as const) {
      const f = fixture(variant); f.context.frameCelLinkBlocked = 'Every affected layer must be writable.'; const before = structuredClone(f.current());
      await f.dispatch(); expect(f.apply).not.toHaveBeenCalled(); expect(f.current()).toEqual(before);
      expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.setFrameEdit).not.toHaveBeenCalled(); f.dispose();
    }
  });
});
