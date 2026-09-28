import { createElement, useState, useRef, useLayoutEffect, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TEXT_STYLE, MAX_ILLUSTRATION_TEXT_LENGTH, IDENTITY_TRANSFORM, applyTextStyleRange, replaceStyledText, textStyleAt, type TextObject } from '@aidraw/core';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';
import { colorWithRgb } from '../../src/common/palette-color';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'TextInspector')!;
function evaluate(code: string, scope: object) { return runInNewContext(ts.transpileModule(`(${code})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useLayoutEffect, usePointerState, MAX_ILLUSTRATION_TEXT_LENGTH, applyTextStyleRange, replaceStyledText, textStyleAt, colorWithRgb, ...scope }); }
function fixture() {
  let object = { id: 'text', revision: 0, text: 'abcdef', type: 'text', width: 100, height: 80, transform: { ...IDENTITY_TRANSFORM }, align: 'left', lineHeight: 1.2, ranges: [{ ...DEFAULT_TEXT_STYLE, start: 0, end: 6 }] } as TextObject;
  const originalObject = object; let resolve!: (value: boolean) => void;
  const original = vi.fn(() => new Promise<boolean>((done) => { resolve = done; })); const newer = vi.fn(async () => true); let onReplace = original;
  const panel = evaluate(component.getText(parsed), {});
  const render = () => { hooks.cursor = 0; const elements = descendants(panel({ object, onReplace })); return { text: elements.find((element) => element.type === 'textarea')!.props, apply: elements.find((element) => element.type === 'button' && element.props.children === 'Apply text')!.props, reset: elements.find((element) => element.type === 'button' && element.props.children === 'Reset text draft')?.props, color: elements.find((element) => element.props['aria-label'] === 'Text range color')!.props, error: elements.find((element) => element.props.role === 'alert')?.props.children }; };
  return { render, original, newer, originalObject, resolve: (value: boolean) => resolve(value), refresh: (text = 'updated') => { object = { ...object, text, width: 300, revision: 1 }; onReplace = newer; } };
}
describe('text inspector draft ownership', () => {
  it('submits the latest pre-repaint content only once and holds the pending draft', async () => {
    const f = fixture(); const before = f.render(); before.text.onChange({ target: { value: 'hello' } }); before.apply.onClick(); before.apply.onClick();
    expect(f.original).toHaveBeenCalledExactlyOnceWith(replaceStyledText(f.originalObject, 'hello'), 'Edit text'); expect(f.render().text.readOnly).toBe(true);
    f.resolve(false); await flush(); expect(f.render().text.value).toBe('hello'); expect(f.render().error).toMatch(/not applied/);
  });

  it('preserves the original text object and callback across refresh until explicit Reset', async () => {
    const f = fixture(); f.render().text.onChange({ target: { value: 'hello' } }); f.refresh(); f.render().apply.onClick();
    expect(f.original).toHaveBeenCalledExactlyOnceWith(replaceStyledText(f.originalObject, 'hello'), 'Edit text'); expect(f.newer).not.toHaveBeenCalled(); f.resolve(false); await flush();
    f.render().reset.onClick(); expect(f.render().text.value).toBe('updated'); expect(f.render().apply.disabled).toBe(true);
  });

  it('refuses styling against unapplied text even from an older event callback', () => {
    const f = fixture(); const color = f.render().color; f.render().text.onChange({ target: { value: 'replacement text' } }); color.onChange({ target: { value: '#abcdef' } }); expect(f.original).not.toHaveBeenCalled(); expect(f.render().color.disabled).toBe(true);
  });

  it('uses the latest selected range before repaint and serializes style completion', async () => {
    const f = fixture(); const controls = f.render(); controls.text.onSelect({ currentTarget: { selectionStart: 1, selectionEnd: 3 } }); controls.color.onChange({ target: { value: '#aabbcc' } }); controls.color.onChange({ target: { value: '#aaaaaa' } });
    expect(f.original).toHaveBeenCalledExactlyOnceWith(applyTextStyleRange(f.originalObject, 1, 3, { color: '#aabbcc' }), 'Style text range'); expect(f.render().text.readOnly).toBe(true); f.resolve(true); await flush(); expect(f.render().error).toBeUndefined();
  });

  it('reports uncertain text completion and ignores old callbacks after unmount', async () => {
    const f = fixture(); f.original.mockRejectedValueOnce(new Error('Lost reply')); f.render().text.onChange({ target: { value: 'hello' } }); f.render().apply.onClick(); await flush(); expect(f.render().error).toMatch(/could not be confirmed/); expect(f.render().text.value).toBe('hello');
    const controls = f.render(); controls.apply.onClick(); hooks.cleanups.forEach((cleanup) => cleanup()); const writes = hooks.writes; controls.text.onChange({ target: { value: 'late' } }); controls.apply.onClick(); f.resolve(true); await flush(); expect(hooks.writes).toBe(writes); expect(f.original).toHaveBeenCalledTimes(2);
  });

  it('clears selection after external content changes and requires an explicit current selection', async () => {
    const f = fixture(); f.render().text.onSelect({ currentTarget: { selectionStart: 1, selectionEnd: 3 } }); f.refresh(); const controls = f.render(); expect(controls.text.value).toBe('updated'); expect(controls.color.disabled).toBe(true); controls.color.onChange({ target: { value: '#abcdef' } }); expect(f.newer).not.toHaveBeenCalled();
    controls.text.onSelect({ currentTarget: { selectionStart: 2, selectionEnd: 4 } }); f.render().color.onChange({ target: { value: '#abcdef' } }); expect(f.newer).toHaveBeenCalledOnce(); await flush();
  });

  it('does not create history for unchanged content and bounds a draft before expanding styled text', () => {
    const f = fixture(); f.render().text.onChange({ target: { value: 'abcdef' } }); f.render().apply.onClick(); expect(f.original).not.toHaveBeenCalled(); expect(f.render().reset.disabled).toBe(true);
    f.render().text.onChange({ target: { value: 'x'.repeat(MAX_ILLUSTRATION_TEXT_LENGTH + 1) } }); f.render().apply.onClick(); expect(f.original).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/limited to/); expect(f.render().text.maxLength).toBe(MAX_ILLUSTRATION_TEXT_LENGTH);
  });

  it('clears only a confirmed content draft after the committed snapshot arrives', async () => {
    const f = fixture(); f.render().text.onChange({ target: { value: 'hello' } }); f.render().apply.onClick(); f.refresh('hello'); expect(f.render().text.readOnly).toBe(true); expect(f.render().reset.disabled).toBe(true);
    f.resolve(true); await flush(); expect(f.render().text.value).toBe('hello'); expect(f.render().apply.disabled).toBe(true); expect(f.render().reset.disabled).toBe(true); expect(f.render().text.readOnly).toBe(false); expect(f.render().error).toBeUndefined();
  });

  it('keeps draft identity across revisions and separates matching IDs in different documents', () => {
    let expression = ''; const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'TextInspector') expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
    const identity = (id: string, revision: number) => (evaluate(expression, { TextInspector: 'div', document: { id }, object: { id: 'same', revision }, replace: vi.fn() }) as ReactElement).key;
    expect(identity('a', 0)).toBe(identity('a', 1)); expect(identity('a', 0)).not.toBe(identity('b', 0));
  });
});
