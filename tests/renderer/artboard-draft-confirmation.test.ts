import { createElement, useState, useRef, useLayoutEffect, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIllustrationDocument } from '@aidraw/core';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';
import { ConfirmedNumberInput } from '../../src/renderer/components/ConfirmedNumberInput';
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
const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'ArtboardInspector')!;
function evaluate(code: string, scope: object) { return runInNewContext(ts.transpileModule(`(${code})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useLayoutEffect, usePointerState, ConfirmedNumberInput, MapSetupDisclosure: 'section', Lock: 'span', Unlock: 'span', Trash2: 'span', colorWithRgb, structuredClone, ...scope }); }
function fixture() {
  let document = createIllustrationDocument(); document.guides = [{ id: 'guide', orientation: 'vertical', position: 50, color: '#12345680', locked: false }]; const original = document; let resolve!: (value: boolean) => void;
  const request = vi.fn(() => new Promise<boolean>((done) => { resolve = done; }));
  const panel = evaluate(component.getText(parsed), { useEditorStore: (select: (state: any) => any) => select({ apply: request, workspaceLayoutPreferences: { illustrationGuidesExpanded: true } }) });
  const draftSources = new Map<string, { isConnected: boolean; value: string }>();
  const draftControl = (props: any, label: string) => {
    const source = draftSources.get(label) ?? { isConnected: true, value: String(props.value) };
    draftSources.set(label, source); source.value = String(props.value);
    if (typeof props.ref === 'function') props.ref(source);
    return { ...props, onChange: (event: any) => {
      source.value = event.currentTarget?.value ?? event.target.value;
      props.onChange({ ...event, currentTarget: source, target: source });
    } };
  };
  const actionSources = new Map<string, { isConnected: boolean }>();
  const actionControl = (props: any, key: string) => {
    const source = actionSources.get(key) ?? { isConnected: true };
    actionSources.set(key, source);
    if (typeof props.ref === 'function') props.ref(source);
    return { ...props, onClick: (event: any = {}) => props.onClick({ defaultPrevented: false, ...event, currentTarget: source, target: event.target ?? source }) };
  };
  const render = () => { hooks.cursor = 0; const elements = descendants(panel({ document })); return { width: draftControl(elements.find((element) => element.props['aria-label'] === 'Artboard width')!.props, 'width'), height: draftControl(elements.find((element) => element.props['aria-label'] === 'Artboard height')!.props, 'height'), apply: actionControl(elements.find((element) => element.type === 'button' && element.props.children === 'Apply artboard')!.props, 'apply'), reset: actionControl(elements.find((element) => element.type === 'button' && element.props.children === 'Reset artboard draft')!.props, 'reset'), error: elements.find((element) => element.props.role === 'alert')?.props.children }; };
  const numericSources = new Map<string, { isConnected: boolean; value: string }>();
  const renderNumber = (label: string) => {
    hooks.cursor = 0; const elements = descendants(panel({ document })); const block = elements.find((element) => element.type === 'label' && descendants(element).some((child) => child.type === 'span' && child.props.children === label));
    const control = elements.find((element) => element.props['aria-label'] === label) ?? descendants(block).find((element) => element.type === 'input' || element.type === ConfirmedNumberInput)!;
    const inner = descendants(typeof control.type === 'function' ? (control.type as (props: any) => ReactElement<any>)(control.props) : control);
    const input = inner.find((element) => element.type === 'input')!.props;
    const source = numericSources.get(label) ?? { isConnected: true, value: String(input.value) };
    numericSources.set(label, source); source.value = String(input.value);
    if (typeof input.ref === 'function') input.ref(source);
    const eventForSource = (event: any = {}) => {
      if (event.currentTarget?.value !== undefined) source.value = event.currentTarget.value;
      else if (event.target?.value !== undefined) source.value = event.target.value;
      return { defaultPrevented: false, nativeEvent: { isComposing: false }, ...event, currentTarget: source, target: source };
    };
    return { input: { ...input, onChange: (event: any) => input.onChange(eventForSource(event)), onBlur: (event?: any) => input.onBlur(eventForSource(event)), onKeyDown: (event: any) => input.onKeyDown(eventForSource(event)) }, error: inner.find((element) => element.props.role === 'alert')?.props.children };
  };
  return { render, renderNumber, request, original, resolve: (value: boolean) => resolve(value), refresh: (width = 2000, height = 2048) => { document = { ...document, revision: 1, artboard: { ...document.artboard, height, width } }; } };
}
describe('artboard draft source and confirmation', () => {
  it('reads current draft text before repaint and submits one complete artboard', async () => {
    const f = fixture(); const controls = f.render(); controls.width.onChange({ target: { value: '1024' } }); controls.apply.onClick(); controls.apply.onClick();
    expect(f.request).toHaveBeenCalledExactlyOnceWith('Resize artboard', [{ kind: 'illustration.artboard.replace', artboard: { ...f.original.artboard, width: 1024 }, expectedRevision: 0 }], f.original.id, 0); expect(f.render().width.readOnly).toBe(true);
    f.resolve(false); await flush(); expect(f.render().width.value).toBe('1024'); expect(f.render().error).toMatch(/not applied/);
  });

  it('retains the original dimensions and document revision until explicit Reset', async () => {
    const f = fixture(); f.render().width.onChange({ target: { value: '1024' } }); f.refresh(); f.render().apply.onClick();
    expect(f.request).toHaveBeenCalledExactlyOnceWith('Resize artboard', [{ kind: 'illustration.artboard.replace', artboard: { ...f.original.artboard, width: 1024 }, expectedRevision: 0 }], f.original.id, 0);
    f.resolve(false); await flush(); expect(f.render().height.value).toBe('1080'); f.render().reset.onClick(); expect(f.render().height.value).toBe('2048'); expect(f.render().width.value).toBe('2000');
  });

  it('keeps incomplete input empty and refuses programmatic invalid Apply without a write', () => {
    const f = fixture(); f.render().width.onChange({ target: { value: '' } }); expect(f.render().width.value).toBe(''); expect(f.render().apply.disabled).toBe(true); f.render().apply.onClick(); expect(f.request).not.toHaveBeenCalled();
  });

  it('contains uncertainty and retires late results and controls on unmount', async () => {
    const f = fixture(); f.request.mockRejectedValueOnce(new Error('Reply lost')); f.render().width.onChange({ target: { value: '1024' } }); f.render().apply.onClick(); await flush(); expect(f.render().error).toMatch(/could not be confirmed/); expect(f.render().width.value).toBe('1024');
    const controls = f.render(); controls.apply.onClick(); hooks.cleanups.forEach((cleanup) => cleanup()); const writes = hooks.writes; controls.width.onChange({ target: { value: '100' } }); controls.apply.onClick(); f.resolve(true); await flush(); expect(f.request).toHaveBeenCalledTimes(2); expect(hooks.writes).toBe(writes);
  });

  it('skips normalized no-ops and clears only confirmed drafts after the canonical snapshot', async () => {
    const f = fixture(); f.render().apply.onClick(); f.render().width.onChange({ target: { value: '01920' } }); f.render().apply.onClick(); expect(f.request).not.toHaveBeenCalled(); expect(f.render().reset.disabled).toBe(true);
    f.render().width.onChange({ target: { value: '001024' } }); f.render().apply.onClick(); f.refresh(1024, 1080); f.render().reset.onClick(); expect(f.render().width.value).toBe('001024'); f.resolve(true); await flush();
    expect(f.render().width.value).toBe('1024'); expect(f.render().reset.disabled).toBe(true); expect(f.render().width.readOnly).toBe(false); expect(f.render().error).toBeUndefined();
  });

  it('keeps artboard draft identity across dimension changes and isolates documents', () => {
    let expression = ''; const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'ArtboardInspector') expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
    const identity = (id: string, width: number) => (evaluate(expression, { ArtboardInspector: 'div', document: { id, artboard: { width, height: 10, background: null, dpi: 96 } } }) as ReactElement).key;
    expect(identity('a', 100)).toBe(identity('a', 200)); expect(identity('a', 100)).not.toBe(identity('b', 100));
  });
});


describe('guide and snapping numeric drafts', () => {
  it.each(['Grid size', 'Tolerance'])('does not write while %s is cleared for replacement', (label) => {
    const f = fixture(); f.renderNumber(label).input.onChange({ currentTarget: { value: '' }, target: { value: '' } }); expect(f.request).not.toHaveBeenCalled();
  });

  it('does not create a guide transaction merely by leaving its unchanged position', () => {
    const f = fixture(); f.renderNumber('vertical guide position').input.onBlur({ target: { value: '50' } }); expect(f.request).not.toHaveBeenCalled();
  });

  it('holds a signed fractional guide draft on its original revision and retains refusal', async () => {
    const f = fixture(); f.renderNumber('vertical guide position').input.onChange?.({ currentTarget: { value: '-12.5' } }); f.refresh(); f.renderNumber('vertical guide position').input.onBlur({ target: { value: '-12.5' } });
    expect(f.request).toHaveBeenCalledExactlyOnceWith('Move guide', [{ kind: 'illustration.guides.replace', guides: [{ ...f.original.guides[0], position: -12.5 }], expectedRevision: 0 }], f.original.id, 0); f.resolve(false); await flush(); expect(f.renderNumber('vertical guide position').input.value).toBe('-12.5'); expect(f.renderNumber('vertical guide position').error).toMatch(/retained/);
  });

  it('submits a fractional snap tolerance with its original full settings only after confirmation input', async () => {
    const f = fixture(); f.renderNumber('Tolerance').input.onChange({ currentTarget: { value: '2.5' }, target: { value: '2.5' } }); expect(f.request).not.toHaveBeenCalled(); f.refresh(); f.renderNumber('Tolerance').input.onBlur();
    expect(f.request).toHaveBeenCalledExactlyOnceWith('Change snapping', [{ kind: 'illustration.snap-settings.replace', settings: { ...f.original.snapSettings, tolerance: 2.5 }, expectedRevision: 0 }], f.original.id, 0); f.resolve(false); await flush(); expect(f.renderNumber('Tolerance').error).toMatch(/retained/);
  });
});
