import { type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction, createId, createPixelDocument, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { AnimationTagRangeFields } from '../../src/renderer/components/AnimationTagRangeFields';
import { planAnimationTagEdit, planAnimationTagDelete } from '../../src/common/animation-tag-edit';
import { animationTagScopeMatches } from '../../src/renderer/animation-tag-timeline';
import { animationTagRangeView, createAnimationTagRangeDraft, resolveAnimationTagRange } from '../../src/renderer/animation-tag-range';

const hookState = vi.hoisted(() => ({ slots: [] as { current: unknown }[], cursor: 0 }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, useRef: (initial: unknown) => hookState.slots[hookState.cursor++] ??= { current: initial } };
});

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), declarations = new Map<string, string>();
const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed)); ts.forEachChild(node, visit); }; visit(parsed);
function evaluate(name: string, context: Record<string, unknown>): any { return runInNewContext(ts.transpileModule(`(${declarations.get(name)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { structuredClone, ...context }); }
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
type Field = 'from' | 'to';
type Source = { isConnected: boolean; value: string };
function fixture() {
  const hookSlots: { current: unknown }[] = [];
  let document = createPixelDocument('sprite'); const initial = document.pixelAssets[document.activeAssetId]; if (initial.type !== 'sprite') throw new Error('Expected sprite');
  const frame = initial.frames[initial.frameIds[0]], second = createId('frame'); initial.frames[second] = { ...structuredClone(frame), id: second }; initial.frameIds.push(second);
  const original = { id: 'selected-tag', name: 'Selected', fromFrameId: initial.frameIds[0], toFrameId: second, direction: 'forward' as const, color: '#12345680' };
  initial.tags = [original, { ...original, id: 'sibling-tag', name: 'Sibling', color: '#abcdef00' }];
  const draftRef = { current: { documentId: document.id, activeAssetId: initial.id, spriteId: initial.id, session: {}, original: structuredClone(original), draft: structuredClone(original) } as any };
  const physical: Record<Field, Source> = { from: { isConnected: true, value: '' }, to: { isConnected: true, value: '' } }, disposers = new Map<Field, (source: Source | null) => void>(); let inverse: CanvasTransaction | undefined;
  const route = vi.fn<(field: Field, text: string) => void>(), sprite = () => document.pixelAssets[initial.id] as PixelSprite;
  const apply = vi.fn<(label: string, operations: CanvasOperation[], revision?: number) => Promise<boolean>>(async (label, operations, expectedDocumentRevision) => {
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision, operations });
    if (result.document.kind !== 'pixel') throw new Error('Expected pixel result'); document = result.document; inverse = result.inverse; return true;
  });
  const context = () => ({ document, sprite: sprite(), tagDraftState: draftRef.current, tagDraftStateRef: draftRef, tagDraft: draftRef.current?.draft,
    tagSubmissions: { current: new WeakSet<object>() }, readPlaying: () => false, currentTimelineSprite: sprite,
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: document } }) },
    setTagDraftState: (next: any) => { draftRef.current = typeof next === 'function' ? next(draftRef.current) : next; },
    beginFrameAction: () => undefined, apply, notify: () => undefined, planAnimationTagEdit, planAnimationTagDelete, animationTagScopeMatches, createId, createAnimationTagRangeDraft, resolveAnimationTagRange,
  });
  const render = () => {
    for (const dispose of disposers.values()) dispose(null); disposers.clear();
    hookState.slots = hookSlots; hookState.cursor = 0;
    const ctx = context(), change = evaluate('changeTagRange', ctx);
    const inputs = descendants(AnimationTagRangeFields({ value: animationTagRangeView(sprite().frameIds, draftRef.current.draft, draftRef.current.range), count: sprite().frameIds.length, busy: draftRef.current.busy, canReset: Boolean(draftRef.current.range), onChange: (field, text) => { route(field, text); change(field, text); }, onReset: evaluate('resetTagRange', ctx) })).filter(element => element.type === 'input');
    const view = {} as Record<Field, { source: Source; change(value: string, eventSource?: Source, target?: Source): void }>;
    for (const [index, field] of (['from', 'to'] as const).entries()) {
      const captured = physical[field], element = inputs[index];
      if (typeof element.props.ref === 'function') { disposers.set(field, element.props.ref); element.props.ref(captured); }
      view[field] = { source: captured, change: (value, eventSource = captured, target = eventSource) => { eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target }); } };
    }
    return view;
  };
  return { render, draftRef, route, apply, document: () => document, sprite,
    refresh: () => { draftRef.current = { ...draftRef.current, draft: { ...draftRef.current.draft, name: 'Latest draft', direction: 'reverse' }, range: { frameIds: [...sprite().frameIds], from: ' 01 ', to: ' 02 ' } }; },
    replace: (field: Field) => { physical[field].isConnected = false; physical[field] = { isConnected: true, value: '' }; }, dispose: (field: Field) => disposers.get(field)?.(null),
    submit: () => evaluate('submitTag', context())(),
    undo: () => { if (!inverse) throw new Error('Missing inverse'); const result = applyTransaction(document, inverse); return { document: result.document as PixelDocument, redo: () => applyTransaction(result.document, result.inverse).document as PixelDocument }; },
  };
}

describe('animation tag range field source ownership', () => {
  for (const field of ['from', 'to'] as const) {
    const text = field === 'from' ? ' 02 ' : ' 01 ';
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal', 'other registered field'] as const)(`refuses retired ${field} %s without replacing the latest range`, retirement => {
      const f = fixture(), old = f.render();
      if (retirement === 'detached') old[field].source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(field); f.render(); }
      else if (retirement === 'props refresh') { f.refresh(); f.render(); }
      else if (retirement === 'connected ref disposal') f.dispose(field);
      const before = f.draftRef.current, document = structuredClone(f.document()); old[field].change(text, retirement === 'unregistered' ? { isConnected: true, value: '' } : retirement === 'other registered field' ? old[field === 'from' ? 'to' : 'from'].source : undefined);
      expect(f.draftRef.current).toBe(before); expect(f.document()).toEqual(document); expect(f.apply).not.toHaveBeenCalled();
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current ${field} %s raw range exact through submit and Undo/Redo`, async refresh => {
      const f = fixture(); f.render(); if (refresh === 'props refresh') f.refresh(); const current = f.render(), before = structuredClone(f.document()), draft = structuredClone(f.draftRef.current.draft), range = structuredClone(f.draftRef.current.range ?? createAnimationTagRangeDraft(f.sprite().frameIds, draft));
      current[field].change(text, undefined, { isConnected: true, value: 'Wrong target text' }); expect(f.draftRef.current.range).toEqual({ ...range, [field]: text }); await f.submit();
      const expected = { ...draft, [field === 'from' ? 'fromFrameId' : 'toFrameId']: f.sprite().frameIds[field === 'from' ? 1 : 0] };
      expect(f.apply).toHaveBeenCalledOnce(); expect(f.sprite().tags).toEqual([expected, (before.pixelAssets[before.activeAssetId] as PixelSprite).tags[1]]);
      const original = before.pixelAssets[before.activeAssetId] as PixelSprite, edited = f.sprite(); expect(edited).toEqual({ ...original, tags: edited.tags, revision: original.revision + 1, updatedAt: edited.updatedAt }); expect(f.document().palette).toEqual(before.palette);
      const restored = f.undo(); expect((restored.document.pixelAssets[before.activeAssetId] as PixelSprite).tags).toEqual(original.tags); expect((restored.redo().pixelAssets[before.activeAssetId] as PixelSprite).tags).toEqual(edited.tags);
    });
    it.each(['', '-'])(`retains current ${field} incomplete %j without canonical writes`, async text => {
      const f = fixture(), current = f.render(), before = structuredClone(f.document()); current[field].change(text); expect(f.draftRef.current.range[field]).toBe(text); await f.submit(); expect(f.draftRef.current.range[field]).toBe(text); expect(f.document()).toEqual(before); expect(f.apply).not.toHaveBeenCalled();
    });
    it(`refuses the current busy ${field} field before its parent route`, () => {
      const f = fixture(); f.draftRef.current = { ...f.draftRef.current, busy: true }; const view = f.render(), before = f.draftRef.current; view[field].change(text); expect(f.route).not.toHaveBeenCalled(); expect(f.draftRef.current).toBe(before); expect(f.apply).not.toHaveBeenCalled();
    });
    it(`retains the parent session refusal for current registered ${field}`, () => {
      const f = fixture(), view = f.render(); f.draftRef.current = { ...f.draftRef.current, session: {} }; const before = f.draftRef.current; view[field].change(text); expect(f.draftRef.current).toBe(before); expect(f.apply).not.toHaveBeenCalled();
    });
  }
});
