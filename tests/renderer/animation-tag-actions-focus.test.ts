import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { AnimationTagRangeFields } from '../../src/renderer/components/AnimationTagRangeFields';
import { animationTagRangeView } from '../../src/renderer/animation-tag-range';

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, useRef: (initial: unknown) => ({ current: initial }) };
});

const parsed = ts.createSourceFile('PixelCanvas.tsx', readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions: Record<string, string> = {};
const visit = (node: ts.Node) => {
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(parsed) === 'button') {
    if (node.getText(parsed).includes('Save tag')) expressions.submit = node.getText(parsed);
    if (node.getText(parsed).includes('Delete tag')) expressions.remove = node.getText(parsed);
  }
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'input' && node.getText(parsed).includes('tagDraft.name')) expressions.name = node.getText(parsed);
  ts.forEachChild(node, visit);
}; visit(parsed);

describe('animation-tag dialog keyboard stops', () => {
  it.each([0, 1])('keeps pending range field %i readable and keyboard reachable', index => {
    const element = AnimationTagRangeFields({ value: animationTagRangeView(['one', 'two'], { fromFrameId: 'one', toFrameId: 'two' }), count: 2, busy: true, canReset: false, onChange: () => undefined, onReset: () => undefined });
    const input = element.props.children[index].props.children.find((child: any) => child?.type === 'input');
    expect(input.props.disabled).not.toBe(true); expect(input.props.readOnly).toBe(true); expect(input.props.value).toBe(index === 0 ? '1' : '2');
  });
  it.each([
    { name: 'valid edit', busy: false, error: false, conflict: false, editing: true },
    { name: 'valid new tag', busy: false, error: false, conflict: false, editing: false },
    { name: 'pending edit', busy: true, error: false, conflict: false, editing: true },
    { name: 'pending new tag', busy: true, error: false, conflict: false, editing: false },
    { name: 'changed original', busy: false, error: true, conflict: true, editing: true },
    { name: 'empty new name', busy: false, error: true, conflict: false, editing: false },
    { name: 'invalid edit range', busy: false, error: true, conflict: false, editing: true },
  ])('$name keeps actions reachable and pending name readable', state => {
    const context = { tagDraftState: { busy: state.busy }, tagDraft: { id: state.editing ? 'first' : undefined, name: 'Exact text' }, tagError: state.error ? 'Invalid draft' : undefined, tagConflict: state.conflict ? 'Changed source' : undefined, submitTag: () => undefined, changeTagDraft: () => undefined, React: { createElement: (_tag: unknown, props: Record<string, any>) => props } };
    const control = (name: string) => { expect(expressions[name]).toBeTruthy(); const code = ts.transpileModule(`const control = ${expressions[name]};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText; return runInNewContext(`(() => { ${code}; return control; })()`, context) as Record<string, any>; };
    const submit = control('submit'); expect(submit.disabled).not.toBe(true); expect(submit.tabIndex).not.toBe(-1); expect(Boolean(submit['aria-disabled'])).toBe(state.busy || state.error);
    if (state.editing) { const remove = control('remove'); expect(remove.disabled).not.toBe(true); expect(remove.tabIndex).not.toBe(-1); expect(Boolean(remove['aria-disabled'])).toBe(state.busy || state.conflict); }
    const name = control('name'); expect(name.disabled).not.toBe(true); expect(Boolean(name.readOnly)).toBe(state.busy); expect(name.value).toBe('Exact text');
  });
});
