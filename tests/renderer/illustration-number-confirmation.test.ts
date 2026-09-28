import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectorNumberInput } from '../../src/renderer/components/InspectorNumberInput';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; });
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  if (!value?.props) return [];
  if (typeof value.type === 'function') return descendants(value.type(value.props));
  return [value, ...descendants(value.props.children)];
}
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function field(documentId: string, x: number, replace: (...args: any[]) => Promise<boolean>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'InspectorNumberInput' && node.getText(parsed).includes('value={object.transform.x}')) expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, InspectorNumberInput, document: { id: documentId }, object: { id: 'shape', transform: { x, y: 5, rotation: 0 } }, replace }) as ReactElement<any>;
}
const key = (name: string, patch: object = {}) => ({ key: name, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...patch });
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
describe('illustration transform draft confirmation', () => {
  it('retains refused fractional text and original source until Escape', async () => {
    let resolve!: (value: boolean) => void; const replace = vi.fn(() => new Promise<boolean>((done) => { resolve = done; })); const newer = vi.fn(async () => true);
    const render = (x = 1, commit = replace) => { hooks.cursor = 0; const elements = descendants(field('doc', x, commit)); return { input: elements.find((element) => element.type === 'input')!.props, error: elements.find((element) => element.props.role === 'alert')?.props.children }; };
    render().input.onChange({ currentTarget: { value: '-12.25' } }); render(9, newer).input.onBlur();
    expect(replace).toHaveBeenCalledExactlyOnceWith({ id: 'shape', transform: { x: -12.25, y: 5, rotation: 0 } }, 'Move object'); expect(newer).not.toHaveBeenCalled();
    resolve(false); await flush(); expect(render(9, newer).input.value).toBe('-12.25'); expect(render(9, newer).error).toMatch(/retained/i); expect(render().input.step).toBe('any');
    render(9, newer).input.onKeyDown(key('Escape')); expect(render(9, newer).input.value).toBe(9);
  });

  it('leaves handled, composing and modified Enter/Escape with their owner', () => {
    const replace = vi.fn(async () => true); const render = () => { hooks.cursor = 0; return descendants(field('doc', 1, replace)).find((element) => element.type === 'input')!.props; };
    for (const name of ['Enter', 'Escape']) for (const patch of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }]) {
      render().onChange({ currentTarget: { value: '2.25' } }); const event = key(name, patch); render().onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(replace).not.toHaveBeenCalled(); expect(render().value).toBe('2.25');
    }
  });

  it('isolates draft identity when documents share an object ID', () => {
    const replace = vi.fn(async () => true); expect(field('first', 1, replace).key).not.toBe(field('second', 1, replace).key);
  });
});
