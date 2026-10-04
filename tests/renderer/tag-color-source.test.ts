import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction, createId, createPixelDocument, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { colorWithRgb } from '../../src/common/palette-color';
import { planAnimationTagEdit, planAnimationTagDelete } from '../../src/common/animation-tag-edit';
import { animationTagScopeMatches } from '../../src/renderer/animation-tag-timeline';
import { createAnimationTagRangeDraft, resolveAnimationTagRange } from '../../src/renderer/animation-tag-range';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>(); let nativeField = '';
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'input' && node.getText(parsed).includes('value={tagDraft.color')) nativeField = node.getText(parsed);
  ts.forEachChild(node, visit);
}; visit(parsed);
function evaluate(expression: string, context: Record<string, unknown>): any {
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, colorWithRgb, structuredClone, ...context });
}
type Source = { isConnected: boolean; value: string };
function fixture(alpha: '' | '00' | '80') {
  let document = createPixelDocument('sprite');
  const initial = document.pixelAssets[document.activeAssetId]; if (initial.type !== 'sprite') throw new Error('Expected sprite');
  const original = { id: 'selected-tag', name: 'Selected', fromFrameId: initial.frameIds[0], toFrameId: initial.frameIds[0], direction: 'forward' as const, color: '#123456' + alpha };
  initial.tags = [original, { ...original, id: 'sibling-tag', name: 'Sibling', color: '#abcdef40' }];
  const opening = { documentId: document.id, activeAssetId: initial.id, spriteId: initial.id, session: {}, original: structuredClone(original), draft: structuredClone(original) };
  const draftRef = { current: opening as any }, tagColorSourceRef = { current: undefined as any };
  let physical: Source = { isConnected: true, value: '' }, dispose: ((source: Source | null) => void) | undefined, inverse: CanvasTransaction | undefined;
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
    dispose?.(null); const captured = physical, ctx = context();
    const element = evaluate(nativeField, { ...ctx, tagColorSourceRef, tagColorLease: {}, changeTagDraft: evaluate(declarations.get('changeTagDraft')!, ctx) }) as ReactElement<any>;
    dispose = typeof element.props.ref === 'function' ? element.props.ref : undefined; dispose?.(captured);
    return { source: captured, change: (value: string, eventSource = captured) => { eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target: eventSource }); } };
  };
  return { render, draftRef, apply, document: () => document, sprite,
    refresh: () => { draftRef.current = { ...draftRef.current, draft: { ...draftRef.current.draft, name: 'Latest draft', color: '#12345640' } }; },
    replace: () => { physical.isConnected = false; physical = { isConnected: true, value: '' }; },
    dispose: () => dispose?.(null),
    submit: () => evaluate(declarations.get('submitTag')!, context())(),
    undo: () => { if (!inverse) throw new Error('Missing inverse'); const result = applyTransaction(document, inverse); return { document: result.document as PixelDocument, redo: () => applyTransaction(result.document, result.inverse).document as PixelDocument }; },
  };
}

describe('tag RGB input source ownership', () => {
  for (const alpha of ['', '00', '80'] as const) {
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal'] as const)(`refuses retired %s native color with alpha ${alpha || 'opaque RGB'}`, retirement => {
      const f = fixture(alpha), old = f.render();
      if (retirement === 'detached') old.source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(); f.render(); }
      else if (retirement === 'props refresh') { f.refresh(); f.render(); }
      else if (retirement === 'connected ref disposal') f.dispose();
      const before = f.draftRef.current, document = structuredClone(f.document()); old.change('#876543', retirement === 'unregistered' ? { isConnected: true, value: '' } : undefined);
      expect(f.draftRef.current).toBe(before); expect(f.document()).toEqual(document); expect(f.apply).not.toHaveBeenCalled();
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current %s RGB with alpha ${alpha || 'opaque RGB'} exact through submit and Undo/Redo`, async refresh => {
      const f = fixture(alpha); f.render(); if (refresh === 'props refresh') f.refresh(); const current = f.render(), before = structuredClone(f.document()), draft = structuredClone(f.draftRef.current.draft);
      const expected = '#876543' + (refresh === 'props refresh' ? '40' : alpha); current.change('#876543');
      expect(f.draftRef.current.draft).toEqual({ ...draft, color: expected }); await f.submit();
      expect(f.apply).toHaveBeenCalledOnce(); expect(f.sprite().tags).toEqual([{ ...draft, color: expected }, (before.pixelAssets[before.activeAssetId] as PixelSprite).tags[1]]);
      const original = before.pixelAssets[before.activeAssetId] as PixelSprite, edited = f.sprite();
      expect(edited).toEqual({ ...original, tags: edited.tags, revision: original.revision + 1, updatedAt: edited.updatedAt }); expect(f.document().palette).toEqual(before.palette);
      const restored = f.undo(); expect((restored.document.pixelAssets[before.activeAssetId] as PixelSprite).tags).toEqual(original.tags);
      expect((restored.redo().pixelAssets[before.activeAssetId] as PixelSprite).tags).toEqual(edited.tags);
    });
  }
  it('retains busy refusal for a current registered native color input', () => {
    const f = fixture('80'); f.draftRef.current = { ...f.draftRef.current, busy: true }; const view = f.render(), before = f.draftRef.current;
    view.change('#876543'); expect(f.draftRef.current).toBe(before); expect(f.apply).not.toHaveBeenCalled();
  });
});
