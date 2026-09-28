import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, applyTransaction, createId, createIllustrationDocument, createPixelDocument, nowIso, type AIDrawDocument, type CanvasOperation, type IllustrationDocument } from '@aidraw/core';
import { colorWithRgb } from '../../src/common/palette-color';
import { colorWithOpacity } from '../../src/common/color';
import { planAnimationTagEdit } from '../../src/common/animation-tag-edit';

const app = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const pixel = ts.createSourceFile('PixelCanvas.tsx', readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function evaluate(expression: string, context: Record<string, unknown>) {
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, structuredClone, colorWithRgb, colorWithOpacity, createId, ...context });
}
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  return value?.props ? [value, ...descendants(value.props.children)] : [];
}
function panel(name: string, props: Record<string, unknown>, context: Record<string, unknown> = {}) {
  const component = app.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name)!;
  const values: any[] = []; let cursor = 0;
  const renderComponent = evaluate(component.getText(app), {
    Lock: 'span', Unlock: 'span', Trash2: 'span',
    useState(initial: any) { const index = cursor++; if (!(index in values)) values[index] = typeof initial === 'function' ? initial() : initial; return [values[index], (next: any) => { values[index] = typeof next === 'function' ? next(values[index]) : next; }]; },
    ...context,
  });
  return () => { cursor = 0; return descendants(renderComponent(props)); };
}
function field(elements: ReactElement<any>[], label: string) { return elements.find((element) => element.props['aria-label'] === label)!.props; }
function apply(document: AIDrawDocument, operations: CanvasOperation[]) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'RGB edit', operations });
}

describe('RGB edits retain authored alpha', () => {
  it.each(['', '00', '80', 'ff'])('retains tag alpha %j through editing and Undo', (alpha) => {
    const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    const tagDraft = { id: 'tag', name: 'Walk', fromFrameId: sprite.frameIds[0], toFrameId: sprite.frameIds[0], direction: 'forward' as const, color: '#123456' + alpha };
    sprite.tags = [tagDraft]; let draft = { ...tagDraft }; let input!: ts.JsxSelfClosingElement;
    const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(pixel) === 'input' && node.getText(pixel).includes('value={tagDraft.color')) input = node; ts.forEachChild(node, visit); }; visit(pixel);
    const element = evaluate(input.getText(pixel), { tagDraft, tagDraftState: { busy: false }, changeTagDraft: (patch: object) => { draft = { ...draft, ...patch }; } }) as ReactElement<any>;
    element.props.onChange({ target: { value: '#abcdef' } });
    expect(draft.color).toBe('#abcdef' + alpha); expect(element.props.value).toBe('#123456');
    const result = apply(document, [planAnimationTagEdit(sprite, draft, tagDraft)!]);
    const restored = applyTransaction(result.document, result.inverse).document;
    if (restored.kind !== 'pixel') throw new Error('Expected pixel document'); expect(restored.pixelAssets[sprite.id]).toMatchObject({ tags: [tagDraft] });
  });

  it.each(['', '00', '80', 'ff'])('retains artboard and guide alpha %j through Apply and Undo', (alpha) => {
    const document = createIllustrationDocument(); document.artboard.background = '#123456' + alpha;
    document.guides = [{ id: 'guide', orientation: 'vertical', position: 12, color: '#123456' + alpha, locked: false }];
    const request = vi.fn(); const render = panel('ArtboardInspector', { document }, { useEditorStore: (select: (state: unknown) => unknown) => select({ apply: request }) });
    field(render(), 'Artboard background color').onChange({ target: { value: '#abcdef' } });
    render().find((element) => element.type === 'button' && element.props.children === 'Apply artboard')!.props.onClick();
    field(render(), 'Guide color').onChange({ target: { value: '#abcdef' } });
    const operations = request.mock.calls.flatMap((call) => call[1]) as CanvasOperation[];
    // These are separate user transactions with independent original snapshots.
    for (const operation of operations) {
      const result = apply(document, [operation]); const edited = result.document as IllustrationDocument;
      if (operation.kind === 'illustration.artboard.replace') expect(edited.artboard.background).toBe('#abcdef' + alpha);
      else expect(edited.guides[0].color).toBe('#abcdef' + alpha);
      const restored = applyTransaction(result.document, result.inverse).document as IllustrationDocument;
      expect(restored.artboard).toEqual(document.artboard); expect(restored.guides).toEqual(document.guides);
    }
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each(['', '00', '80', 'ff'])('retains gradient stop alpha %j and independent opacity on Apply', (alpha) => {
    const fill = { kind: 'linear-gradient', x1: 0, y1: 0, x2: 10, y2: 0, stops: [{ offset: 0, color: '#123456' + alpha, opacity: 0.5 }, { offset: 1, color: '#ffffff', opacity: 1 }] };
    const onApply = vi.fn(); const render = panel('GradientEditor', { fill, newColor: '#000000', onApply });
    field(render(), 'Gradient stop 1 color').onChange({ target: { value: '#abcdef' } });
    render().find((element) => element.type === 'button' && element.props.children === 'Apply gradient')!.props.onClick();
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ ...fill, stops: [{ ...fill.stops[0], color: '#abcdef' + alpha }, fill.stops[1]] });
    expect(fill.stops[0].color).toBe('#123456' + alpha);
  });

  it.each(['linear-gradient', 'radial-gradient'])('composes embedded alpha with stop opacity in the %s preview', (kind) => {
    const fill = { kind, x1: 0, y1: 0, x2: 10, y2: 0, stops: [{ offset: 1, color: '#ffffff', opacity: 0 }, { offset: 0, color: '#12345680', opacity: 0.5 }] };
    const render = panel('GradientEditor', { fill, newColor: '#000000', onApply: vi.fn() });
    const preview = render().find((element) => element.props.className === 'gradient-preview')!.props.style.background;
    expect(preview).toBe(`${kind}(${kind === 'radial-gradient' ? 'circle' : '90deg'}, rgba(18, 52, 86, ${64 / 255}) 0%, rgba(255, 255, 255, 0) 100%)`);
  });
});
