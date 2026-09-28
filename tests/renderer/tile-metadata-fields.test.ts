import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmedNumberInput } from '../../src/renderer/components/ConfirmedNumberInput';
import { ConfirmedTextInput } from '../../src/renderer/components/ConfirmedTextInput';
import { TILE_VARIANT_GROUP_PROPERTY } from '../../src/common/tile-variants';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined) => {
    const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true;
    const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; });
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  return value?.props ? [value, ...descendants(value.props.children)] : [];
}
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function field(label: string, context: Record<string, unknown>) {
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(parsed) === 'label' && node.getText(parsed).includes(`<span>${label}</span>`)) {
      const input = node.children.find(ts.isJsxSelfClosingElement); if (input) expression = input.getText(parsed);
    }
    ts.forEachChild(node, visit);
  }; visit(parsed); expect(expression).not.toBe('');
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, ConfirmedNumberInput, ConfirmedTextInput, TILE_VARIANT_GROUP_PROPERTY, ...context }) as ReactElement<any>;
}
const enter = () => ({ key: 'Enter', defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() });
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function fixture(label: string) {
  let resolve!: (value: boolean) => void;
  const updateTile = vi.fn(() => new Promise<boolean>((yes) => { resolve = yes; }));
  const context = { document: { id: 'doc' }, tileset: { id: 'tiles' }, effectiveSelectedTileId: 3, selectedTile: { probability: 1, properties: { [TILE_VARIANT_GROUP_PROPERTY]: 'grass', retained: 'exact' } }, updateTile };
  const render = () => {
    hooks.cursor = 0; const control = field(label, context);
    const elements = descendants(typeof control.type === 'function' ? (control.type as (props: any) => ReactElement<any>)(control.props) : control);
    return { input: elements.find((element) => element.type === 'input')!.props, error: elements.find((element) => element.props.role === 'alert')?.props.children };
  };
  return { render, updateTile, context, resolve: (value: boolean) => resolve(value) };
}

describe('tile metadata field drafts', () => {
  it.each([{ label: 'Painting probability', value: '1' }, { label: 'Random variant group', value: 'grass' }])('does not create history when $label is merely blurred', ({ label, value }) => {
    const f = fixture(label); f.render().input.onBlur({ target: { value } }); expect(f.updateTile).not.toHaveBeenCalled();
  });

  it('keeps a probability draft until confirmation and retains zero as a valid weight', async () => {
    const f = fixture('Painting probability'); f.render().input.onChange({ currentTarget: { value: '0' } }); expect(f.updateTile).not.toHaveBeenCalled();
    f.render().input.onKeyDown(enter()); f.render().input.onBlur(); expect(f.updateTile).toHaveBeenCalledExactlyOnceWith({ probability: 0 }, 'Change tile probability');
    f.resolve(false); await flush(); expect(f.render().input.value).toBe('0'); expect(f.render().error).toMatch(/not applied/i);
  });

  it('removes only the variant group on a deliberate empty edit and retains its draft on refusal', async () => {
    const f = fixture('Random variant group'); f.render().input.onChange({ currentTarget: { value: '  ' } }); f.render().input.onKeyDown(enter());
    expect(f.updateTile).toHaveBeenCalledExactlyOnceWith({ properties: { retained: 'exact' } }, 'Change random variant group');
    f.resolve(false); await flush(); expect(f.render().input.value).toBe('  '); expect(f.context.selectedTile.properties[TILE_VARIANT_GROUP_PROPERTY]).toBe('grass');
  });
});
