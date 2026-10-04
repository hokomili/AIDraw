import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement, type ReactElement } from 'react';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { animationTagRangeView, createAnimationTagRangeDraft, resolveAnimationTagRange } from '../../src/renderer/animation-tag-range';
import { AnimationTagRangeFields } from '../../src/renderer/components/AnimationTagRangeFields';

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, useRef: (initial: unknown) => ({ current: initial }) };
});

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const controls: string[] = [];
function visit(node: ts.Node) {
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(parsed) === 'label' && /<span>(Start|End) frame<\/span>/u.test(node.getText(parsed))) controls.push(node.getText(parsed));
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'AnimationTagRangeFields') controls.push(node.getText(parsed));
  ts.forEachChild(node, visit);
}
visit(parsed);
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  if (!value?.props) return [];
  if (typeof value.type === 'function') return descendants(value.type(value.props));
  return [value, ...descendants(value.props.children)];
}
function render(context: Record<string, unknown>) {
  return descendants(runInNewContext(ts.transpileModule(`const controls = [${controls.join(',')}]; controls;`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: 'createElement' } }).outputText, { createElement, ...context }));
}

describe('animation-tag frame-range fields', () => {
  it('keeps rendered frame-range controls bounded for a 4097-frame animation', () => {
    const frameIds = Array.from({ length: 4097 }, (_, index) => `frame-${index}`);
    const tag = { fromFrameId: frameIds[0], toFrameId: frameIds.at(-1)! };
    const elements = render({ sprite: { frameIds }, tagDraft: tag, tagDraftState: {}, tagRange: animationTagRangeView(frameIds, tag), AnimationTagRangeFields, changeTagRange: vi.fn(), resetTagRange: vi.fn() });
    expect(elements.filter((element) => element.type === 'input').map((element) => element.props.value)).toEqual(['1', '4097']);
    expect(elements.filter((element) => ['input', 'option'].includes(element.type as string)).length).toBeLessThanOrEqual(8);
  });

  it.each(['', ' ', '-', '1.', '1.5', '1e0', '+1', '0', '4', '9007199254740993'])('retains and refuses incomplete or invalid frame number %j', (text) => {
    const frameIds = ['a', 'b', 'c']; const tag = { fromFrameId: 'a', toFrameId: 'c' };
    const draft = { ...createAnimationTagRangeDraft(frameIds, tag), from: text };
    const view = animationTagRangeView(frameIds, tag, draft); expect(view.from).toBe(text); expect(view.error).toContain('whole frame numbers');
    expect(() => resolveAnimationTagRange(frameIds, tag, draft)).toThrow('whole frame numbers');
  });

  it('resolves valid inclusive ordinals to exact IDs and refuses a reversed range', () => {
    const frameIds = ['a', 'b', 'c']; const tag = { fromFrameId: 'a', toFrameId: 'c' }; const draft = { ...createAnimationTagRangeDraft(frameIds, tag), from: ' 02 ', to: '3' };
    expect(resolveAnimationTagRange([...frameIds], tag, draft)).toEqual({ fromFrameId: 'b', toFrameId: 'c' });
    expect(() => resolveAnimationTagRange(frameIds, tag, { ...draft, to: '1' })).toThrow('at or after');
  });

  it('retains original text through frame reorder/add/delete until an explicit reset', () => {
    const frameIds = ['a', 'b', 'c']; const tag = { fromFrameId: 'a', toFrameId: 'c' }; const draft = { ...createAnimationTagRangeDraft(frameIds, tag), from: '2' };
    for (const changed of [['b', 'a', 'c'], ['a', 'b', 'c', 'd'], ['a', 'c']]) {
      const view = animationTagRangeView(changed, tag, draft); expect(view.from).toBe('2'); expect(view.stale).toBe(true);
      expect(() => resolveAnimationTagRange(changed, tag, draft)).toThrow('Frame order changed');
      expect(resolveAnimationTagRange(changed, tag)).toEqual(tag);
    }
    frameIds.reverse(); expect(draft.frameIds).toEqual(['a', 'b', 'c']);
  });

  it('shows exact existing IDs at current ordinals and refuses missing endpoints', () => {
    const tag = { fromFrameId: 'a', toFrameId: 'c' };
    expect(animationTagRangeView(['b', 'a', 'c'], tag)).toMatchObject({ from: '2', to: '3', error: undefined });
    expect(animationTagRangeView(['b', 'c'], tag)).toMatchObject({ from: '', error: expect.any(String) });
  });

  it('exposes raw fields, native form submission and an explicit non-submit range reset', () => {
    const onChange = vi.fn(); const onReset = vi.fn();
    const value = animationTagRangeView(['a', 'b'], { fromFrameId: 'a', toFrameId: 'b' }, { frameIds: ['a', 'b'], from: '', to: '2' });
    const elements = descendants(AnimationTagRangeFields({ value, count: 2, canReset: true, onChange, onReset }));
    const inputs = elements.filter((entry) => entry.type === 'input'); expect(inputs).toHaveLength(2);
    inputs.forEach((input, index) => { const source = { isConnected: true, value: String(index + 1) }; if (typeof input.props.ref === 'function') input.props.ref(source); input.props.onChange({ target: source, currentTarget: source }); });
    expect(onChange.mock.calls).toEqual([['from', '1'], ['to', '2']]); expect(inputs.every((input) => !input.props.onKeyDown && input.props['aria-invalid'])).toBe(true);
    const reset = elements.find((entry) => entry.type === 'button')!; expect(reset.props.type).toBe('button'); reset.props.onClick(); expect(onReset).toHaveBeenCalledOnce();
    const disabled = descendants(AnimationTagRangeFields({ value, count: 2, busy: true, canReset: true, onChange, onReset })).filter((entry) => ['input', 'button'].includes(entry.type as string));
    expect(disabled.filter((entry) => entry.type === 'input').every((entry) => entry.props.readOnly && !entry.props.disabled)).toBe(true); const pendingReset = disabled.find((entry) => entry.type === 'button')!; expect(pendingReset.props.disabled).not.toBe(true); expect(pendingReset.props['aria-disabled']).toBe(true); pendingReset.props.onClick(); expect(onReset).toHaveBeenCalledOnce();
  });
});
