import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyTransaction, createId, createIllustrationDocument, createPixelDocument,
  HUMAN_ACTOR, IDENTITY_TRANSFORM, illustrationAtTime, normalizeIllustrationObjectForReplacement, nowIso,
  type AIDrawDocument, type CanvasOperation, type GroupObject, type IllustrationDocument,
  type ShapeObject, type Transform,
} from '@aidraw/core';
import { planIllustrationSelectionNudge } from '../../src/common/illustration-selection-nudge';
import { applyIllustrationSelectionEdit, type IllustrationSelectionLifetime } from '../../src/renderer/illustration-selection-edit';
import { pixelSelectionNudgeOffset } from '../../src/renderer/shortcuts';
import { illustrationTextObjectIsEditable } from '../../src/renderer/canvas/illustration-text-editor';
import { useEditorStore } from '../../src/renderer/store';
import type { WorkspaceSnapshot } from '../../src/common/contracts';

const subject = process.env.AIDRAW_NUDGE_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted parent/final nudge subject is required.');
const finalSubject = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('IllustrationCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => any {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name && node.initializer) expression = node.initializer.getText(tree); ts.forEachChild(node, visit); };
  visit(tree); if (!expression) throw new Error('Missing production callback ' + name);
  const code = ts.transpileModule('const callback = (' + expression + ');', { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText;
  return runInNewContext('(() => { ' + code + '; return callback; })()', context);
}
function canvasCapture(name: string, context: Record<string, unknown>): ((...args: any[]) => any) | undefined {
  let binding: string | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (node.tagName.getText(tree) === 'canvas') for (const attribute of node.attributes.properties) {
        if (ts.isJsxAttribute(attribute) && attribute.name.getText(tree) === name && attribute.initializer && ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression && ts.isIdentifier(attribute.initializer.expression)) binding = attribute.initializer.expression.text;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree); return binding ? callback(binding, context) : undefined;
}
function layer(document: IllustrationDocument) {
  const value = Object.values(document.layers).find(entry => entry.type === 'vector');
  if (value?.type !== 'vector') throw new Error('Missing vector layer');
  return value;
}
function base(document: IllustrationDocument, id: string) {
  return { id, revision: 0, name: id, layerId: layer(document).id, createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z', createdBy: HUMAN_ACTOR.id,
    visible: true, locked: false, opacity: 1, blendMode: 'normal' as const, transform: { ...IDENTITY_TRANSFORM, x: 4, y: 6 } };
}
function shape(document: IllustrationDocument, id: string): ShapeObject {
  const value: ShapeObject = { ...base(document, id), type: 'shape', shape: 'rectangle', width: 20, height: 10, cornerRadius: 2,
    fill: { kind: 'solid', color: '#123456' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
  document.objects[id] = value; layer(document).objectIds.push(id); return value;
}
function group(document: IllustrationDocument, id: string, children: string[], transform: Partial<Transform> = {}): GroupObject {
  const value: GroupObject = { ...base(document, id), type: 'group', childIds: children, transform: { ...IDENTITY_TRANSFORM, ...transform } };
  document.objects[id] = value; layer(document).objectIds.push(id); return value;
}
const snapshot = (document: AIDrawDocument) => ({ activeDocument: document, activeDocumentId: document.id } as WorkspaceSnapshot);
type State = ReturnType<Parameters<typeof applyIllustrationSelectionEdit>[0]['getState']>;
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
function deferred() { let resolve!: (value: boolean) => void; let reject!: (error: Error) => void; const promise = new Promise<boolean>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function fixture() {
  const document = createIllustrationDocument('Keyboard move'), object = shape(document, 'one'), selection = [object.id];
  const listeners = new Set<(state: State) => void>(), lifetime: IllustrationSelectionLifetime = { mounted: true, pending: false };
  const results: ReturnType<typeof applyTransaction>[] = [], pending: Promise<boolean>[] = [];
  let live = document, nextReply: ReturnType<typeof deferred> | undefined;
  const state: State = { snapshot: snapshot(document), selectedEntityIds: selection, selectedTool: 'select', apply: vi.fn(), notify: vi.fn() };
  const publish = (update: Partial<State>) => { Object.assign(state, update); for (const listener of listeners) listener(state); };
  const apply = vi.fn<State['apply']>(async (label, operations, expectedId, revision) => {
    const reply = nextReply; nextReply = undefined;
    if (reply && !await reply.promise) return false;
    expect(expectedId).toBe(document.id); expect(revision).toBe(live.revision);
    const normalized = operations.map((operation): CanvasOperation => operation.kind === 'illustration.object.replace' ? { ...operation, object: normalizeIllustrationObjectForReplacement(operation.object) } : operation);
    const result = applyTransaction(live, { id: createId('tx'), clientOperationId: createId('op'), documentId: live.id, expectedDocumentRevision: revision, actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations: normalized });
    results.push(result); live = result.document as IllustrationDocument;
    if (state.snapshot?.activeDocument?.id === document.id) publish({ snapshot: snapshot(live) });
    return true;
  });
  state.apply = apply;
  const host = { getState: () => state, subscribe: (listener: (state: State) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
  const canvas = { isConnected: true }, mountedRef = { current: true }, nudgePending = { current: undefined as object | undefined };
  const beginTextEdit = vi.fn(), pointerDelegate = vi.fn(), doubleDelegate = vi.fn();
  const context: Record<string, unknown> = {
    document, selectedIds: selection, mountedRef, canvasRef: { current: canvas }, selectionNudgePendingRef: nudgePending,
    gestureRef: { current: undefined }, textEditRef: { current: undefined }, pathCommitPendingRef: { current: false }, pathPointsRef: { current: [] },
    setPathPoints: vi.fn(), beginTextEdit, illustrationTextObjectIsEditable, planIllustrationSelectionNudge, illustrationSelectionNudgeOffset: pixelSelectionNudgeOffset,
    useEditorStore: { getState: () => state }, retireTransformEditSource: vi.fn(),
    nudgeSelection: (label: string, operations: CanvasOperation[], confirmed: () => void) => {
      const promise = applyIllustrationSelectionEdit(host, lifetime, context.document as IllustrationDocument, context.selectedIds as string[], label, operations, confirmed);
      pending.push(promise); return promise;
    },
  };
  const bubble = callback('onCanvasKeyDown', context), capture = canvasCapture('onKeyDownCapture', context), pointerCapture = canvasCapture('onPointerDownCapture', context), doubleCapture = canvasCapture('onDoubleClickCapture', context);
  const event = (key: string, flags: Record<string, unknown> = {}) => {
    const nativeEvent = { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, defaultPrevented: false, ...flags };
    const value = { key, nativeEvent, altKey: nativeEvent.altKey, ctrlKey: nativeEvent.ctrlKey, metaKey: nativeEvent.metaKey, shiftKey: nativeEvent.shiftKey,
      defaultPrevented: false, stopped: false, target: canvas as unknown, currentTarget: canvas as unknown, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags };
    value.preventDefault = vi.fn(() => { value.defaultPrevented = true; nativeEvent.defaultPrevented = true; });
    value.stopPropagation = vi.fn(() => { value.stopped = true; }); return value;
  };
  const dispatch = (value: ReturnType<typeof event>) => { capture?.(value); if (!value.stopped) bubble(value); };
  const pointer = (kind: 'pointer' | 'double') => { const value = event(''); (kind === 'pointer' ? pointerCapture : doubleCapture)?.(value); if (!value.stopped) (kind === 'pointer' ? pointerDelegate : doubleDelegate)(value); return value; };
  return { document, object, selection, state, context, canvas, mountedRef, nudgePending, lifetime, listeners, results, apply, beginTextEdit, pointerDelegate, doubleDelegate, event, dispatch, pointer, publish,
    live: () => live, hold: () => { nextReply = deferred(); return nextReply; },
    settle: async () => { await Promise.all(pending); await flush(); },
    refresh: () => { context.document = live; context.selectedIds = state.selectedEntityIds; },
  };
}
afterEach(() => vi.unstubAllGlobals());

describe('illustration canvas nudging (source capture callbacks, not native dispatch)', () => {
  it.each([
    { key: 'ArrowLeft', shiftKey: false, x: -1, y: 0 }, { key: 'ArrowRight', shiftKey: false, x: 1, y: 0 },
    { key: 'ArrowUp', shiftKey: false, x: 0, y: -1 }, { key: 'ArrowDown', shiftKey: false, x: 0, y: 1 },
    { key: 'ArrowLeft', shiftKey: true, x: -10, y: 0 }, { key: 'ArrowRight', shiftKey: true, x: 10, y: 0 },
    { key: 'ArrowUp', shiftKey: true, x: 0, y: -10 }, { key: 'ArrowDown', shiftKey: true, x: 0, y: 10 },
  ])('[change] moves exact geometry for $key with Shift=$shiftKey', async ({ key, shiftKey, x, y }) => {
    const f = fixture(), before = structuredClone(f.object), input = f.event(key, { shiftKey }); f.dispatch(input); await f.settle();
    expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    expect(f.live().objects.one.transform).toEqual({ ...before.transform, x: before.transform.x + (finalSubject ? x : 0), y: before.transform.y + (finalSubject ? y : 0) });
    expect(f.live().objects.one).toMatchObject({ width: 20, height: 10, cornerRadius: 2, fill: before.fill, stroke: before.stroke });
    expect(input.preventDefault).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(input.stopPropagation).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    expect(f.state.selectedEntityIds).toBe(f.selection); expect(f.nudgePending.current).toBeUndefined(); expect(f.listeners.size).toBe(0);
  });

  it.each(['altKey', 'ctrlKey', 'metaKey', 'composing', 'handled', 'child-target', 'detached', 'unmounted', 'other-document', 'wrong-tool', 'new-selection', 'stale-render'] as const)('keeps %s arrow events outside the move route', async reason => {
    const f = fixture(), before = JSON.stringify(f.document), input = f.event('ArrowRight');
    if (reason === 'altKey' || reason === 'ctrlKey' || reason === 'metaKey') { input[reason] = true; input.nativeEvent[reason] = true; }
    if (reason === 'composing') input.nativeEvent.isComposing = true;
    if (reason === 'handled') { input.defaultPrevented = true; input.nativeEvent.defaultPrevented = true; }
    if (reason === 'child-target') input.target = {};
    if (reason === 'detached') f.canvas.isConnected = false;
    if (reason === 'unmounted') f.mountedRef.current = false;
    if (reason === 'other-document') f.state.snapshot = snapshot(createPixelDocument('sprite'));
    if (reason === 'wrong-tool') f.state.selectedTool = 'brush';
    if (reason === 'new-selection') f.state.selectedEntityIds = [...f.selection];
    if (reason === 'stale-render') f.state.snapshot = snapshot({ ...f.document, revision: f.document.revision + 1 });
    f.dispatch(input); await f.settle();
    expect(f.apply).not.toHaveBeenCalled(); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled(); expect(JSON.stringify(f.document)).toBe(before);
  });

  it.each(['gesture', 'text-editor', 'path-commit', 'playing'] as const)('[change] admits no move while %s owns the canvas', async reason => {
    const f = fixture(), before = JSON.stringify(f.document), input = f.event('ArrowDown');
    if (reason === 'gesture') f.context.gestureRef = { current: { kind: 'move' } };
    if (reason === 'text-editor') f.context.textEditRef = { current: { id: 'draft' } };
    if (reason === 'path-commit') f.context.pathCommitPendingRef = { current: true };
    if (reason === 'playing') Object.assign(f.state, { canvasAnimation: { illustrationTimeMs: 100, playing: true } });
    f.dispatch(input); await f.settle(); expect(f.apply).not.toHaveBeenCalled(); expect(JSON.stringify(f.document)).toBe(before);
    expect(input.preventDefault).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
  });

  it('[change] serializes a pending move and blocks overlapping capture routes until settlement', async () => {
    const f = fixture(); f.document.objects.one = { ...base(f.document, 'one'), type: 'text', text: 'Caption', width: 90, height: 30, align: 'left', lineHeight: 1.2, ranges: [] };
    const reply = f.hold(); f.dispatch(f.event('ArrowRight')); f.dispatch(f.event('ArrowRight'));
    expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    if (!finalSubject) { expect(f.live().objects.one.transform.x).toBe(4); return; }
    expect(f.nudgePending.current).toBeDefined(); expect(f.pointer('pointer').stopped).toBe(true); expect(f.pointer('double').stopped).toBe(true);
    for (const key of ['Enter', 'Escape']) { const input = f.event(key); f.dispatch(input); expect(input.stopped).toBe(true); }
    expect(f.beginTextEdit).not.toHaveBeenCalled(); expect(f.pointerDelegate).not.toHaveBeenCalled(); expect(f.doubleDelegate).not.toHaveBeenCalled();
    reply.resolve(true); await f.settle(); expect(f.live().objects.one.transform.x).toBe(5); expect(f.nudgePending.current).toBeUndefined(); f.refresh();
    expect(f.pointer('pointer').stopped).toBe(false); expect(f.pointer('double').stopped).toBe(false); expect(f.pointerDelegate).toHaveBeenCalledOnce(); expect(f.doubleDelegate).toHaveBeenCalledOnce();
    f.dispatch(f.event('Enter')); expect(f.beginTextEdit).toHaveBeenCalledOnce(); expect(f.apply).toHaveBeenCalledOnce();
  });

  it('[change] keeps an uncertain move from replaying and accepts an explicit later key', async () => {
    const f = fixture(), reply = f.hold(); f.dispatch(f.event('ArrowLeft'));
    if (!finalSubject) { expect(f.apply).not.toHaveBeenCalled(); return; }
    reply.reject(new Error('Reply lost')); await f.settle(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.state.notify).toHaveBeenCalledOnce(); expect(f.nudgePending.current).toBeUndefined();
    expect(f.live().objects.one.transform.x).toBe(4); f.dispatch(f.event('ArrowRight')); await f.settle();
    expect(f.apply).toHaveBeenCalledTimes(2); expect(f.live().objects.one.transform.x).toBe(5);
  });

  it('[change] moves a multi-selection once through the reducer and restores both objects through Undo', async () => {
    const f = fixture(), second = shape(f.document, 'two'); second.transform = { ...second.transform, x: 40, y: 30 };
    f.selection.push(second.id); const before = structuredClone(f.document); f.dispatch(f.event('ArrowUp', { shiftKey: true })); await f.settle();
    expect(f.live().objects.one.transform.y).toBe(finalSubject ? -4 : 6); expect(f.live().objects.two.transform.y).toBe(finalSubject ? 20 : 30);
    if (!finalSubject) { expect(f.apply).not.toHaveBeenCalled(); return; }
    expect(f.apply).toHaveBeenCalledOnce(); expect(f.results[0].document.revision).toBe(before.revision + 1);
    const undone = applyTransaction(f.live(), f.results[0].inverse).document as IllustrationDocument;
    for (const id of ['one', 'two']) expect(undone.objects[id]).toEqual({ ...before.objects[id], revision: undone.objects[id].revision, updatedAt: undone.objects[id].updatedAt });
    expect(f.state.selectedEntityIds).toBe(f.selection);
  });

  it('[change] nudges the displayed paused pose into one keyframe without rewriting the base object', async () => {
    const f = fixture(), time = nowIso(), keyframe = (id: string, timeMs: number, x: number) => ({ id, revision: 0, name: id, createdBy: HUMAN_ACTOR.id, objectId: 'one', timeMs, transform: { ...IDENTITY_TRANSFORM, x, y: 6 }, opacity: 1, visible: true, easing: 'linear' as const, createdAt: time, updatedAt: time });
    f.document.animation.keyframeIds = ['first', 'last']; f.document.animation.keyframes = { first: keyframe('first', 0, 0), last: keyframe('last', 1000, 20) };
    Object.assign(f.state, { canvasAnimation: { illustrationTimeMs: 500, playing: false } }); f.dispatch(f.event('ArrowRight')); await f.settle();
    const frames = Object.values(f.live().animation.keyframes); expect(f.live().objects.one.transform.x).toBe(4); expect(frames).toHaveLength(finalSubject ? 3 : 2);
    if (!finalSubject) { expect(f.apply).not.toHaveBeenCalled(); return; }
    expect(frames.find(frame => frame.timeMs === 500)?.transform.x).toBe(11); expect(f.apply.mock.calls[0][1].map(operation => operation.kind)).toEqual(['illustration.animation.keyframe.upsert']);
    expect(f.live().animation.keyframes.first).toEqual(f.document.animation.keyframes.first); expect(f.live().animation.keyframes.last).toEqual(f.document.animation.keyframes.last);
    expect(illustrationAtTime(f.live(), 500).objects.one.transform.x).toBe(11);
    const undone = applyTransaction(f.live(), f.results[0].inverse).document as IllustrationDocument; expect(undone.animation.keyframes).toEqual(f.document.animation.keyframes);
  });

  it.each(['unmount', 'other-document', 'tool'] as const)('[change] leaves old completion feedback retired after %s', async reason => {
    const f = fixture(), reply = f.hold(); f.dispatch(f.event('ArrowRight'));
    if (!finalSubject) { expect(f.apply).not.toHaveBeenCalled(); return; }
    if (reason === 'unmount') { f.mountedRef.current = false; f.lifetime.mounted = false; f.lifetime.retire?.(); }
    if (reason === 'other-document') f.publish({ snapshot: snapshot(createIllustrationDocument('Other')) });
    if (reason === 'tool') f.publish({ selectedTool: 'brush' });
    const active = f.state.snapshot?.activeDocument; reply.reject(new Error('Old reply lost')); await f.settle();
    expect(f.state.notify).not.toHaveBeenCalled(); expect(f.state.snapshot?.activeDocument).toBe(active); expect(f.state.selectedEntityIds).toBe(f.selection); expect(f.listeners.size).toBe(0); expect(f.apply).toHaveBeenCalledOnce();
  });
});

describe('illustration world-space move plans', () => {
  it('moves an object origin without changing its own scale, rotation, skew or artwork', () => {
    const document = createIllustrationDocument(), object = shape(document, 'one'); object.transform = { ...object.transform, scaleX: 2, scaleY: 3, rotation: 47, skewX: 12, skewY: -7 };
    const before = structuredClone(document), plan = planIllustrationSelectionNudge(document, ['one'], { x: -10, y: 0 }), operation = plan.operations[0];
    if (operation.kind !== 'illustration.object.replace') throw new Error('Expected object edit');
    expect(operation.object).toEqual({ ...before.objects.one, transform: { ...before.objects.one.transform, x: -6 } }); expect(operation.expectedRevision).toBe(0); expect(document).toEqual(before);
  });

  it.each([
    { label: 'rotated parent', transform: { rotation: 90, scaleX: 2, scaleY: 3 }, offset: { x: 1, y: 0 }, local: { x: 0, y: -1 / 3 } },
    { label: 'skewed parent', transform: { skewX: 45, scaleX: 2, scaleY: 3 }, offset: { x: 0, y: 1 }, local: { x: -1 / 6, y: 1 / 3 } },
    { label: 'reflected parent', transform: { scaleX: -2, scaleY: 3 }, offset: { x: 1, y: 0 }, local: { x: -0.5, y: 0 } },
  ])('converts a world displacement through a $label', ({ transform, offset, local }) => {
    const document = createIllustrationDocument(), child = shape(document, 'one'); group(document, 'parent', ['one'], transform); const before = structuredClone(document);
    const operation = planIllustrationSelectionNudge(document, ['one'], offset).operations[0]; if (operation.kind !== 'illustration.object.replace') throw new Error('Expected object edit');
    expect(operation.object.transform.x).toBeCloseTo(child.transform.x + local.x); expect(operation.object.transform.y).toBeCloseTo(child.transform.y + local.y);
    expect(operation.object.transform.rotation).toBe(child.transform.rotation); expect(document).toEqual(before);
  });

  it('composes nested ancestors and moves a selected parent only once', () => {
    const document = createIllustrationDocument(), child = shape(document, 'one'); group(document, 'inner', ['one'], { rotation: 90 }); group(document, 'outer', ['inner'], { scaleX: 2, scaleY: 3 });
    const childPlan = planIllustrationSelectionNudge(document, ['one'], { x: 1, y: 0 }), childOperation = childPlan.operations[0]; if (childOperation.kind !== 'illustration.object.replace') throw new Error('Expected object edit');
    expect(childOperation.object.transform.x).toBeCloseTo(child.transform.x); expect(childOperation.object.transform.y).toBeCloseTo(child.transform.y - 0.5);
    const before = structuredClone(document), plan = planIllustrationSelectionNudge(document, ['one', 'inner', 'outer', 'one'], { x: 1, y: 0 });
    expect(plan.objectIds).toEqual(['outer']); expect(plan.operations).toHaveLength(1); const operation = plan.operations[0];
    if (operation.kind !== 'illustration.object.replace') throw new Error('Expected object edit'); expect(operation.object.id).toBe('outer'); expect(operation.object.transform.x).toBe(1); expect(document).toEqual(before);
  });

  it('retains authored keyframe metadata and samples animated parent transforms', () => {
    const document = createIllustrationDocument(); shape(document, 'one'); group(document, 'parent', ['one']);
    const frame = (id: string, objectId: string, timeMs: number, transform: Transform) => ({ id, objectId, revision: 0, name: id, createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z', createdBy: HUMAN_ACTOR.id, timeMs, transform, opacity: 1, visible: true, easing: 'linear' as const });
    document.animation.keyframes = { 'parent-pose': frame('parent-pose', 'parent', 500, { ...IDENTITY_TRANSFORM, rotation: 90 }), 'own-pose': { ...frame('own-pose', 'one', 500, { ...IDENTITY_TRANSFORM, x: 12, y: 9 }), revision: 4, name: 'Authored pose', easing: 'hold' } };
    document.animation.keyframeIds = ['parent-pose', 'own-pose'];
    const operation = planIllustrationSelectionNudge(document, ['one'], { x: 1, y: 0 }, 500).operations[0];
    if (operation.kind !== 'illustration.animation.keyframe.upsert') throw new Error('Expected keyframe edit');
    expect(operation.keyframe.id).toBe('own-pose'); expect(operation.expectedRevision).toBe(4); expect(operation.keyframe.name).toBe('Authored pose'); expect(operation.keyframe.easing).toBe('hold');
    expect(operation.keyframe.transform.x).toBeCloseTo(12); expect(operation.keyframe.transform.y).toBeCloseTo(8); expect(document.objects.one.transform.x).toBe(4);
  });

  it.each(['object-hidden', 'object-locked', 'parent-hidden', 'parent-locked', 'layer-hidden', 'layer-locked', 'missing-object', 'missing-layer', 'ambiguous-parent', 'object-cycle', 'layer-cycle', 'orphan-layer', 'singular-parent', 'nonfinite-offset', 'nonfinite-time'] as const)('refuses %s before any partial move', reason => {
    const document = createIllustrationDocument(), first = shape(document, 'one'), blocked = shape(document, 'blocked'), parent = group(document, 'parent', ['blocked']), vector = layer(document);
    if (reason === 'object-hidden') blocked.visible = false;
    if (reason === 'object-locked') blocked.locked = true;
    if (reason === 'parent-hidden') parent.visible = false;
    if (reason === 'parent-locked') parent.locked = true;
    if (reason === 'layer-hidden') vector.visible = false;
    if (reason === 'layer-locked') vector.locked = true;
    if (reason === 'missing-object') delete document.objects.blocked;
    if (reason === 'missing-layer') delete document.layers[vector.id];
    if (reason === 'ambiguous-parent') group(document, 'other-parent', ['blocked']);
    if (reason === 'object-cycle') { parent.childIds.push(parent.id); }
    if (reason === 'layer-cycle') vector.parentId = vector.id;
    if (reason === 'orphan-layer') document.layerIds = [];
    if (reason === 'singular-parent') parent.transform.scaleX = 0;
    const before = JSON.stringify(document), offset = reason === 'nonfinite-offset' ? { x: NaN, y: 0 } : { x: 1, y: 0 };
    expect(() => planIllustrationSelectionNudge(document, [first.id, blocked.id], offset, reason === 'nonfinite-time' ? NaN : undefined)).toThrow();
    expect(JSON.stringify(document)).toBe(before);
  });

  it('uses the real renderer normalization for a compatible predecessor shape', async () => {
    const document = createIllustrationDocument(), object = shape(document, 'one'); delete object.cornerRadius;
    const before = structuredClone(object), plan = planIllustrationSelectionNudge(document, ['one'], { x: 1, y: 0 }), originalState = useEditorStore.getState();
    const submit = vi.fn(async (transaction: unknown) => { void transaction; return { status: 'committed' as const }; });
    vi.stubGlobal('window', { aidraw: { applyTransaction: submit } }); useEditorStore.setState({ snapshot: snapshot(document) });
    try {
      await expect(useEditorStore.getState().apply(plan.label, plan.operations, document.id, document.revision)).resolves.toBe(true);
      expect(submit).toHaveBeenCalledOnce(); const transaction = submit.mock.calls[0][0] as unknown as { expectedDocumentRevision: number; operations: CanvasOperation[] };
      expect(transaction.expectedDocumentRevision).toBe(document.revision); const operation = transaction.operations[0];
      if (operation.kind !== 'illustration.object.replace') throw new Error('Expected object edit');
      expect(operation.object).toMatchObject({ cornerRadius: 0, width: 20, height: 10, transform: { x: 5, y: 6 }, fill: before.fill }); expect(object).toEqual(before);
    } finally { useEditorStore.setState(originalState, true); }
  });
});
