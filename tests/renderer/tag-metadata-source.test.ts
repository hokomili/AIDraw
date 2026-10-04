import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction, createId, createPixelDocument, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { planAnimationTagEdit, planAnimationTagDelete } from '../../src/common/animation-tag-edit';
import { animationTagScopeMatches } from '../../src/renderer/animation-tag-timeline';
import { createAnimationTagRangeDraft, resolveAnimationTagRange } from '../../src/renderer/animation-tag-range';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>(), fields = new Map<string, string>();
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'input' && node.getText(parsed).includes('value={tagDraft.name}')) fields.set('name', node.getText(parsed));
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(parsed) === 'select' && node.openingElement.getText(parsed).includes('value={tagDraft.direction}')) fields.set('direction', node.getText(parsed));
  ts.forEachChild(node, visit);
}; visit(parsed);
function evaluate(expression: string, context: Record<string, unknown>): any {
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, structuredClone, ...context });
}
type Field = 'name' | 'direction';
type Source = { isConnected: boolean; value: string };
function fixture() {
  let document = createPixelDocument('sprite');
  const initial = document.pixelAssets[document.activeAssetId]; if (initial.type !== 'sprite') throw new Error('Expected sprite');
  const original = { id: 'selected-tag', name: 'Selected', fromFrameId: initial.frameIds[0], toFrameId: initial.frameIds[0], direction: 'forward' as const, color: '#12345680' };
  initial.tags = [original, { ...original, id: 'sibling-tag', name: 'Sibling', color: '#abcdef00' }];
  const draftRef = { current: { documentId: document.id, activeAssetId: initial.id, spriteId: initial.id, session: {}, original: structuredClone(original), draft: structuredClone(original) } as any };
  const tagNameSourceRef = { current: undefined as any }, tagDirectionSourceRef = { current: undefined as any };
  const physical: Record<Field, Source> = { name: { isConnected: true, value: '' }, direction: { isConnected: true, value: '' } };
  const disposers = new Map<Field, (source: Source | null) => void>(); let inverse: CanvasTransaction | undefined;
  const sprite = () => document.pixelAssets[initial.id] as PixelSprite;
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
    const ctx = context(), tagMetadataLease = {}, changeTagDraft = evaluate(declarations.get('changeTagDraft')!, ctx);
    const view = {} as Record<Field, { source: Source; change(value: string, eventSource?: Source, target?: Source): void }>;
    for (const field of ['name', 'direction'] as const) {
      const captured = physical[field], element = evaluate(fields.get(field)!, { ...ctx, tagNameSourceRef, tagDirectionSourceRef, tagMetadataLease, changeTagDraft }) as ReactElement<any>;
      if (typeof element.props.ref === 'function') { disposers.set(field, element.props.ref); element.props.ref(captured); }
      view[field] = { source: captured, change: (value, eventSource = captured, target = eventSource) => { eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target }); } };
    }
    return view;
  };
  return { render, draftRef, apply, document: () => document, sprite,
    refresh: () => { draftRef.current = { ...draftRef.current, draft: { ...draftRef.current.draft, name: 'Latest draft', direction: 'ping-pong' } }; },
    replace: (field: Field) => { physical[field].isConnected = false; physical[field] = { isConnected: true, value: '' }; },
    dispose: (field: Field) => disposers.get(field)?.(null),
    submit: () => evaluate(declarations.get('submitTag')!, context())(),
    undo: () => { if (!inverse) throw new Error('Missing inverse'); const result = applyTransaction(document, inverse); return { document: result.document as PixelDocument, redo: () => applyTransaction(result.document, result.inverse).document as PixelDocument }; },
  };
}

describe('animation tag metadata input source ownership', () => {
  for (const field of ['name', 'direction'] as const) {
    const value = field === 'name' ? 'Edited name' : 'reverse';
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal', 'other registered field'] as const)(`refuses retired ${field} %s without replacing the latest draft`, retirement => {
      const f = fixture(), old = f.render();
      if (retirement === 'detached') old[field].source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(field); f.render(); }
      else if (retirement === 'props refresh') { f.refresh(); f.render(); }
      else if (retirement === 'connected ref disposal') f.dispose(field);
      const before = f.draftRef.current, document = structuredClone(f.document());
      old[field].change(value, retirement === 'unregistered' ? { isConnected: true, value: '' } : retirement === 'other registered field' ? old[field === 'name' ? 'direction' : 'name'].source : undefined);
      expect(f.draftRef.current).toBe(before); expect(f.document()).toEqual(document); expect(f.apply).not.toHaveBeenCalled();
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current ${field} %s exact through submit and Undo/Redo`, async refresh => {
      const f = fixture(); f.render(); if (refresh === 'props refresh') f.refresh(); const current = f.render(), before = structuredClone(f.document()), draft = structuredClone(f.draftRef.current.draft);
      current[field].change(value, undefined, { isConnected: true, value: field === 'name' ? 'Wrong target text' : 'forward' });
      expect(f.draftRef.current.draft).toEqual({ ...draft, [field]: value }); await f.submit();
      expect(f.apply).toHaveBeenCalledOnce(); expect(f.sprite().tags).toEqual([{ ...draft, [field]: value }, (before.pixelAssets[before.activeAssetId] as PixelSprite).tags[1]]);
      const original = before.pixelAssets[before.activeAssetId] as PixelSprite, edited = f.sprite();
      expect(edited).toEqual({ ...original, tags: edited.tags, revision: original.revision + 1, updatedAt: edited.updatedAt }); expect(f.document().palette).toEqual(before.palette);
      const restored = f.undo(); expect((restored.document.pixelAssets[before.activeAssetId] as PixelSprite).tags).toEqual(original.tags);
      expect((restored.redo().pixelAssets[before.activeAssetId] as PixelSprite).tags).toEqual(edited.tags);
    });
    it.each(['busy', 'new opening'] as const)(`retains ${field} %s refusal with a connected registered field`, retirement => {
      const f = fixture(), view = f.render(); f.draftRef.current = retirement === 'busy' ? { ...f.draftRef.current, busy: true } : { ...f.draftRef.current, session: {}, draft: { ...f.draftRef.current.draft, name: 'New opening' } };
      const before = f.draftRef.current; view[field].change(value); expect(f.draftRef.current).toBe(before); expect(f.apply).not.toHaveBeenCalled();
    });
  }
});
