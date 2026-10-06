import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_TEXT_STYLE, MAX_ILLUSTRATION_TEXT_LENGTH, HUMAN_ACTOR, IDENTITY_TRANSFORM, applyTextStyleRange, applyTransaction, createId, createIllustrationDocument, createPixelDocument, nowIso, replaceStyledText, textStyleAt, type TextObject, type AIDrawDocument, type CanvasOperation, type IllustrationDocument } from '@aidraw/core';
import { colorWithRgb } from '../../src/common/palette-color';
import { colorWithOpacity } from '../../src/common/color';
import { planAnimationTagEdit } from '../../src/common/animation-tag-edit';

const app = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const pixel = ts.createSourceFile('PixelCanvas.tsx', readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function evaluate(expression: string, context: Record<string, unknown>) {
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, structuredClone, MAX_ILLUSTRATION_TEXT_LENGTH, colorWithRgb, colorWithOpacity, createId, ...context });
}
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  return value?.props ? [value, ...descendants(value.props.children)] : [];
}
function panel(name: string, props: Record<string, unknown>, context: Record<string, unknown> = {}) {
  const component = app.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name)!;
  const values: any[] = []; let cursor = 0;
  const renderComponent = evaluate(component.getText(app), {
    Lock: 'span', Unlock: 'span', Trash2: 'span', ConfirmedTextInput: 'input', ConfirmedNumberInput: 'input', MapSetupDisclosure: 'section',
    useState(initial: any) { const index = cursor++; if (!(index in values)) values[index] = typeof initial === 'function' ? initial() : initial; return [values[index], (next: any) => { values[index] = typeof next === 'function' ? next(values[index]) : next; }]; },
    useRef(initial: any) { const index = cursor++; return values[index] ?? (values[index] = { current: initial }); },
    useLayoutEffect() {},
    usePointerState(initial: any) { const index = cursor++; if (!(index in values)) values[index] = { current: initial }; const ref = values[index]; return [ref.current, (next: any) => { ref.current = typeof next === 'function' ? next(ref.current) : next; }, ref]; },
    ...context,
    ...(name === 'TextInspector' ? { useEditorStore: Object.assign((select: (state: any) => unknown) => select({ workspaceLayoutPreferences: {} }), { getState: () => ({ workspaceLayoutPreferences: {} }) }) } : {}),
    ...(name === 'ArtboardInspector' ? {
      useEditorStore: (select: (state: any) => unknown) => (context.useEditorStore as (selector: (state: any) => unknown) => unknown)((state: any) => select({
        ...state, workspaceLayoutPreferences: state.workspaceLayoutPreferences ?? { illustrationGuidesExpanded: true },
      })),
    } : {}),
  });
  const buttonSources = new Map<number, { isConnected: boolean }>();
  const textSources = new Map<number, { isConnected: boolean; disabled: boolean; value: string; selectionStart: number; selectionEnd: number }>();
  return () => {
    cursor = 0; const elements = descendants(renderComponent(props));
    if (name === 'TextInspector') return elements.map((element, index) => {
      if (element.type !== 'textarea') return element;
      const text = element.props;
      const source = textSources.get(index) ?? { isConnected: true, disabled: false, value: '', selectionStart: 0, selectionEnd: 0 };
      textSources.set(index, source); source.value = String(text.value ?? ''); source.disabled = Boolean(text.disabled);
      if (typeof text.ref === 'function') text.ref(source);
      return { ...element, props: { ...text, onSelect: (event: any) => {
        source.selectionStart = event.currentTarget.selectionStart; source.selectionEnd = event.currentTarget.selectionEnd;
        return text.onSelect({ ...event, currentTarget: source, target: event.target ?? source });
      } } };
    });
    if (name !== 'ArtboardInspector') return elements;
    return elements.map((element, index) => {
      if (element.type !== 'button') return element;
      const source = buttonSources.get(index) ?? { isConnected: true };
      buttonSources.set(index, source);
      const button = element.props;
      if (typeof button.ref === 'function') button.ref(source);
      return { ...element, props: { ...button, onClick: (event: any = {}) => button.onClick({ defaultPrevented: false, ...event, currentTarget: source, target: event.target ?? source }) } };
    });
  };
}
function field(elements: ReactElement<any>[], label: string) {
  const props = elements.find((element) => element.props['aria-label'] === label)!.props;
  if (typeof props.ref !== 'function') return props;
  const source = { isConnected: true, value: String(props.value ?? '') };
  props.ref(source);
  return { ...props, onChange: (event: any) => {
    source.value = event.currentTarget?.value ?? event.target.value;
    props.onChange({ ...event, currentTarget: source, target: source });
  } };
}
function apply(document: AIDrawDocument, operations: CanvasOperation[]) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'RGB edit', operations });
}

describe('RGB edits retain authored alpha', () => {
  it.each(['', '00', '80', 'ff'])('retains tag alpha %j through editing and Undo', (alpha) => {
    const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    const tagDraft = { id: 'tag', name: 'Walk', fromFrameId: sprite.frameIds[0], toFrameId: sprite.frameIds[0], direction: 'forward' as const, color: '#123456' + alpha };
    sprite.tags = [tagDraft]; let draft = { ...tagDraft }; let input!: ts.JsxSelfClosingElement;
    const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(pixel) === 'input' && node.getText(pixel).includes('value={tagDraft.color')) input = node; ts.forEachChild(node, visit); }; visit(pixel);
    const element = evaluate(input.getText(pixel), { tagDraft, tagDraftState: { busy: false }, tagColorSourceRef: { current: undefined }, tagColorLease: {}, changeTagDraft: (patch: object) => { draft = { ...draft, ...patch }; } }) as ReactElement<any>;
    const source = { isConnected: true, value: '#abcdef' }; if (typeof element.props.ref === 'function') element.props.ref(source);
    element.props.onChange({ target: source, currentTarget: source });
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

  it('changes selected text RGB while preserving each run’s alpha, typography and Undo', () => {
    const document = createIllustrationDocument(); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const time = nowIso();
    const object: TextObject = {
      id: 'text', revision: 0, name: 'Text', createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, layerId: layer.id,
      visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM }, type: 'text', text: 'abcdef', width: 100, height: 80, align: 'left', lineHeight: 1.2,
      ranges: [
        { ...DEFAULT_TEXT_STYLE, start: 0, end: 2, color: '#12345600' },
        { ...DEFAULT_TEXT_STYLE, start: 2, end: 4, color: '#65432180', fontWeight: 700 },
        { ...DEFAULT_TEXT_STYLE, start: 4, end: 6, color: '#abcdef', underline: true },
      ],
    };
    document.objects[object.id] = object; layer.objectIds.push(object.id);
    const onReplace = vi.fn(); const render = panel('TextInspector', { object, onReplace }, { textStyleAt, applyTextStyleRange, replaceStyledText });
    render().find((element) => element.type === 'textarea')!.props.onSelect({ currentTarget: { selectionStart: 1, selectionEnd: 5 } });
    field(render(), 'Text range color').onChange({ target: { value: '#aa55cc' } });
    const edited = onReplace.mock.calls[0][0] as TextObject;
    expect(Array.from({ length: 6 }, (_, index) => textStyleAt(edited, index).color)).toEqual(['#12345600', '#aa55cc00', '#aa55cc80', '#aa55cc80', '#aa55cc', '#abcdef']);
    expect(textStyleAt(edited, 2).fontWeight).toBe(700); expect(textStyleAt(edited, 4).underline).toBe(true);
    const result = apply(document, [{ kind: 'illustration.object.replace', object: edited, expectedRevision: object.revision }]);
    const restored = applyTransaction(result.document, result.inverse).document as IllustrationDocument;
    expect((restored.objects[object.id] as TextObject).ranges).toEqual(object.ranges);
    expect(object.ranges[1].color).toBe('#65432180');
  });

  it.each(['linear-gradient', 'radial-gradient'])('composes embedded alpha with stop opacity in the %s preview', (kind) => {
    const fill = { kind, x1: 0, y1: 0, x2: 10, y2: 0, stops: [{ offset: 1, color: '#ffffff', opacity: 0 }, { offset: 0, color: '#12345680', opacity: 0.5 }] };
    const render = panel('GradientEditor', { fill, newColor: '#000000', onApply: vi.fn() });
    const preview = render().find((element) => element.props.className === 'gradient-preview')!.props.style.background;
    expect(preview).toBe(`${kind}(${kind === 'radial-gradient' ? 'circle' : '90deg'}, rgba(18, 52, 86, ${64 / 255}) 0%, rgba(255, 255, 255, 0) 100%)`);
  });
});
