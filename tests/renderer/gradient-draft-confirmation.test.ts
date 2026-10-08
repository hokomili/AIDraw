import { createElement, useState, useRef, useLayoutEffect, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';
import { ConfirmedNumberInput } from '../../src/renderer/components/ConfirmedNumberInput';
import { colorWithRgb } from '../../src/common/palette-color';
import { colorWithOpacity } from '../../src/common/color';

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
const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'GradientEditor')!;
function evaluate(code: string, scope: object) { return runInNewContext(ts.transpileModule(`(${code})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useLayoutEffect, usePointerState, ConfirmedNumberInput, colorWithRgb, colorWithOpacity, Trash2: 'span', structuredClone, ...scope }); }
function fixture(count = 2) {
  let fill = { kind: 'linear-gradient', x1: 0, y1: 0, x2: 100, y2: 0, stops: Array.from({ length: count }, (_, index) => ({ offset: index / (count - 1), color: '#12345680', opacity: 0.5 })) }; const original = fill;
  let resolve!: (value: boolean) => void; const onApply = vi.fn<(value: typeof fill) => Promise<boolean>>(() => new Promise<boolean>((done) => { resolve = done; })); const newer = vi.fn(async () => true); let commit = onApply;
  const panel = evaluate(component.getText(parsed), {});
  const render = () => { hooks.cursor = 0; const elements = descendants(panel({ fill, newColor: '#ffffff', onApply: commit })); return { color: elements.find((element) => element.props['aria-label'] === 'Gradient stop 1 color')!.props, apply: elements.find((element) => element.type === 'button' && element.props.children === 'Apply gradient')!.props, add: elements.find((element) => element.type === 'button' && element.props.children === 'Add stop')!.props, reset: elements.find((element) => element.type === 'button' && element.props.children === 'Reset gradient draft')?.props, error: elements.find((element) => element.props.role === 'alert')?.props.children, deletes: elements.filter((element) => element.props.title === 'Delete gradient stop').map((element) => element.props), preview: elements.find((element) => element.props.className === 'gradient-preview')!.props.style.background, count: elements.filter((element) => element.props.className === 'gradient-stop-row').length }; };
  let lastFieldKey: string | null | undefined; let fieldCleanups: (() => void)[] = [];
  const inputSources = new Map<string, { isConnected: boolean; value: string }>();
  const renderNumber = (label: string) => {
    hooks.cursor = 0; const elements = descendants(panel({ fill, newColor: '#ffffff', onApply: commit })); const block = elements.find((element) => element.type === 'label' && descendants(element).some((child) => child.type === 'span' && child.props.children === label))!;
    const control = descendants(block).find((element) => element.type === 'input' || element.type === ConfirmedNumberInput)!;
    if (control.key !== lastFieldKey) { const retiredSource = inputSources.get(String(lastFieldKey)); if (retiredSource) retiredSource.isConnected = false; fieldCleanups.forEach((cleanup) => cleanup()); hooks.cleanups = hooks.cleanups.filter((cleanup) => !fieldCleanups.includes(cleanup)); fieldCleanups = []; hooks.values.splice(hooks.cursor); lastFieldKey = control.key; }
    const cleanupCount = hooks.cleanups.length;
    const inner = descendants(typeof control.type === 'function' ? (control.type as (props: any) => ReactElement<any>)(control.props) : control);
    fieldCleanups.push(...hooks.cleanups.slice(cleanupCount));
    const input = inner.find((element) => element.type === 'input')!.props;
    const source = inputSources.get(String(control.key)) ?? { isConnected: true, value: '' };
    inputSources.set(String(control.key), source); source.isConnected = true; source.value = String(input.value ?? '');
    if (typeof input.ref === 'function') input.ref(source);
    const deliver = (name: string, event: any = {}) => {
      source.value = event.currentTarget?.value ?? event.target?.value ?? source.value;
      return input[name]?.({ ...event, currentTarget: source, target: source });
    };
    return { input: { ...input, onChange: (event: any) => deliver('onChange', event), onBlur: (event: any) => deliver('onBlur', event), onKeyDown: (event: any) => deliver('onKeyDown', event) }, focus: block.props.onFocusCapture, control };
  };
  return { render, renderNumber, original, onApply, newer, commitSnapshot: () => { fill = onApply.mock.calls.at(-1)![0]; }, resolve: (value: boolean) => resolve(value), refresh: () => { fill = { ...fill, x2: 200 }; commit = newer; } };
}
describe('gradient draft confirmation', () => {
  it('submits latest alpha-preserving changes once and retains refused drafts', async () => {
    const f = fixture(); const controls = f.render(); controls.color.onChange({ target: { value: '#abcdef' } }); controls.apply.onClick(); controls.apply.onClick();
    expect(f.onApply).toHaveBeenCalledExactlyOnceWith({ ...f.original, stops: [{ ...f.original.stops[0], color: '#abcdef80' }, f.original.stops[1]] }); expect(f.render().color.disabled).toBe(true);
    f.resolve(false); await flush(); expect(f.render().error).toMatch(/not applied/); expect(f.render().color.value).toBe('#abcdef');
  });

  it('retains the original gradient callback across refresh and resets explicitly', async () => {
    const f = fixture(); f.render().color.onChange({ target: { value: '#abcdef' } }); f.refresh(); f.render().apply.onClick(); expect(f.onApply).toHaveBeenCalledOnce(); expect(f.onApply.mock.calls[0][0]).toMatchObject({ x2: 100 }); expect(f.newer).not.toHaveBeenCalled();
    f.resolve(false); await flush(); f.render().reset.onClick(); expect(f.render().color.value).toBe('#123456'); expect(f.render().apply.disabled).toBe(true);
  });

  it('enforces the existing 32-stop bound even for repeated Add callbacks before repaint', () => {
    const f = fixture(31); const add = f.render().add; add.onClick(); add.onClick(); expect(f.render().count).toBe(32); expect(f.render().add.disabled).toBe(true); expect(f.onApply).not.toHaveBeenCalled();
  });

  it('contains uncertain replies and retires pending input and completion on unmount', async () => {
    const f = fixture(); f.onApply.mockRejectedValueOnce(new Error('Lost reply')); f.render().add.onClick(); f.render().apply.onClick(); await flush(); expect(f.render().error).toMatch(/could not be confirmed/);
    const controls = f.render(); controls.apply.onClick(); hooks.cleanups.forEach((cleanup) => cleanup()); const writes = hooks.writes; controls.add.onClick(); controls.color.onChange({ target: { value: '#abcdef' } }); controls.apply.onClick(); f.resolve(true); await flush(); expect(f.onApply).toHaveBeenCalledTimes(2); expect(hooks.writes).toBe(writes);
  });

  it('skips unchanged gradients and clears confirmed drafts after the committed snapshot', async () => {
    const f = fixture(); f.render().apply.onClick(); f.render().color.onChange({ target: { value: '#123456' } }); f.render().apply.onClick(); expect(f.onApply).not.toHaveBeenCalled(); expect(f.render().reset.disabled).toBe(true);
    f.render().add.onClick(); f.render().apply.onClick(); f.commitSnapshot(); expect(f.render().reset.disabled).toBe(true); f.resolve(true); await flush(); expect(f.render().count).toBe(3); expect(f.render().apply.disabled).toBe(true); expect(f.render().color.disabled).toBe(false);
  });

  it('keeps at least two stops when an old delete callback repeats', () => {
    const f = fixture(3); const remove = f.render().deletes[1]; remove.onClick(); remove.onClick(); expect(f.render().count).toBe(2); expect(f.render().deletes.every((button) => button.disabled)).toBe(true);
  });

  it('preserves draft identity across object revisions while separating document targets', () => {
    let expression = ''; const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'GradientEditor') expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
    const identity = (id: string, revision: number) => (evaluate(expression, { GradientEditor: 'div', document: { id }, object: { id: 'same', revision, fill: {} }, primaryColor: '#000000' }) as ReactElement).key;
    expect(identity('a', 0)).toBe(identity('a', 1)); expect(identity('a', 0)).not.toBe(identity('b', 0));
  });
});


describe('gradient numeric staging', () => {
  it('does not stage zero when a coordinate is cleared and left empty', () => {
    const f = fixture(); f.renderNumber('X2').focus?.(); const input = f.renderNumber('X2').input; input.onChange({ currentTarget: { value: '' }, target: { value: '' } }); input.onBlur?.(); f.render().apply.onClick(); expect(f.onApply).not.toHaveBeenCalled();
  });

  it('stages a complete signed fractional coordinate before Apply without rebinding its source', async () => {
    const f = fixture(); f.renderNumber('X1').focus?.(); f.renderNumber('X1').input.onChange({ currentTarget: { value: '-0.25' }, target: { value: '-0.25' } }); expect(f.onApply).not.toHaveBeenCalled(); f.refresh(); f.renderNumber('X1').input.onBlur?.(); await flush(); f.render().apply.onClick();
    expect(f.onApply).toHaveBeenCalledExactlyOnceWith({ ...f.original, x1: -0.25 }); expect(f.newer).not.toHaveBeenCalled(); f.resolve(true); await flush();
  });

  it('keeps fractional stop percentages visible and stages them without premature rounding', async () => {
    const f = fixture(); f.renderNumber('Position').focus?.(); f.renderNumber('Position').input.onChange({ currentTarget: { value: '12.345' }, target: { value: '12.345' } }); expect(f.renderNumber('Position').input.value).toBe('12.345'); f.renderNumber('Position').input.onBlur?.(); await flush(); expect(f.renderNumber('Position').input.value).toBeCloseTo(12.345); expect(Number(f.render().preview.match(/([\d.]+)%/)[1])).toBeCloseTo(12.345); f.render().apply.onClick();
    expect(f.onApply.mock.calls[0][0].stops[0].offset).toBeCloseTo(0.12345); f.resolve(true); await flush();
  });

  it('retires an old position callback synchronously when a stop is removed before repaint', async () => {
    const f = fixture(4); f.renderNumber('Position').focus?.(); const input = f.renderNumber('Position').input; input.onChange({ currentTarget: { value: '25' }, target: { value: '25' } }); const old = f.render(); old.deletes[0].onClick(); input.onBlur(); old.color.onChange({ target: { value: '#abcdef' } }); old.deletes[0].onClick(); await flush(); f.render().apply.onClick();
    expect(f.onApply).toHaveBeenCalledExactlyOnceWith({ ...f.original, stops: f.original.stops.slice(1) }); f.resolve(true); await flush();
  });

  it('retires local numeric drafts when Reset is explicitly selected', () => {
    const f = fixture(); f.renderNumber('X2').focus?.(); f.renderNumber('X2').input.onChange({ currentTarget: { value: '12' }, target: { value: '12' } }); f.render().reset.onClick(); expect(f.renderNumber('X2').input.value).toBe(100); expect(f.onApply).not.toHaveBeenCalled();
  });
});
