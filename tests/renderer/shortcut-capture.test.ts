import { createElement, useState, useRef, useLayoutEffect, useMemo, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assignShortcut, defaultShortcutPreferences, shortcutAction, shortcutChordFromEvent, shortcutChordLabel } from '../../src/common/shortcut-preferences';
import { filterShortcutSections, shortcutSections } from '../../src/renderer/shortcuts';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useMemo: (calculate: () => unknown) => calculate(),
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => {
    const index = hooks.cursor++; const prior = hooks.values[index]; if (prior && dependencies.every((value, position) => value === prior[position])) return;
    hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; });
const source = readFileSync(new URL('../../src/renderer/components/ShortcutReferenceDialog.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('ShortcutReferenceDialog.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declaration = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'ShortcutReferenceDialog')!;
const panel = runInNewContext(ts.transpileModule(`(${declaration.getText(parsed).replace(/^export /u, '')})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useLayoutEffect, useMemo, usePointerState, assignShortcut, defaultShortcutPreferences, shortcutAction, shortcutChordFromEvent, shortcutChordLabel, filterShortcutSections, shortcutSections, EditorDialog: 'dialog' });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const event = (key: string, overrides: Record<string, unknown> = {}) => {
  const nativeEvent = { key, isComposing: false, repeat: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...overrides };
  return { ...nativeEvent, nativeEvent, defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
};
function fixture() {
  const props = { mode: 'pixel', preferences: defaultShortcutPreferences(), onChange: vi.fn(), onClose: vi.fn() };
  const render = () => {
    hooks.cursor = 0; const elements = descendants(panel(props));
    return {
      binding: (name: string) => elements.find((entry) => entry.type === 'button' && entry.props['aria-label']?.includes(name))!.props,
      close: elements.find((entry) => entry.type === 'button' && entry.props.children === 'Close')!.props,
      reset: elements.find((entry) => entry.type === 'button' && entry.props.children === 'Restore shortcut defaults')!.props,
      feedback: elements.find((entry) => entry.props.id === 'shortcut-assignment-feedback')?.props.children,
    };
  };
  const start = (name = 'Pixel-perfect pencil') => { render().binding(name).onClick(); return render().binding(name); };
  return { props, render, start };
}

describe('shortcut capture ownership', () => {
  it.each([false, true])('cancels capture on Tab (shift=%s) without consuming native focus movement', (shiftKey) => {
    const f = fixture(); const control = f.start(); const key = event('Tab', { shiftKey }); control.onKeyDown(key);
    expect(key.preventDefault).not.toHaveBeenCalled(); expect(key.stopPropagation).not.toHaveBeenCalled();
    expect(f.props.onChange).not.toHaveBeenCalled(); expect(f.render().binding('Pixel-perfect pencil').onKeyDown).toBeUndefined();
  });
  it('leaves handled, composing, repeating and modified Escape input alone', () => {
    const f = fixture(); const control = f.start();
    for (const key of [event('q', { defaultPrevented: true }), event('q', { isComposing: true }), event('q', { repeat: true }), ...['ctrlKey', 'metaKey', 'altKey', 'shiftKey'].map((modifier) => event('Escape', { [modifier]: true }))]) {
      control.onKeyDown(key); expect(key.preventDefault).not.toHaveBeenCalled(); expect(key.stopPropagation).not.toHaveBeenCalled();
    }
    expect(f.props.onChange).not.toHaveBeenCalled(); expect(f.render().binding('Pixel-perfect pencil').onKeyDown).toBeTypeOf('function');
  });
  it('retires a capture immediately after a successful assignment', () => {
    const f = fixture(); const control = f.start(); control.onKeyDown(event('q')); control.onKeyDown(event('f'));
    expect(f.props.onChange).toHaveBeenCalledOnce(); expect(f.props.onChange.mock.calls[0][0].bindings['tool:pixel:pencil']).toBe('Q');
  });
  it('retires an older binding callback after selecting a different binding', () => {
    const f = fixture(); const old = f.start(); f.start('Eraser'); old.onKeyDown(event('q'));
    expect(f.props.onChange).not.toHaveBeenCalled(); expect(f.render().binding('Eraser').onKeyDown).toBeTypeOf('function');
  });
  it('cancels on blur and consumes plain Escape without closing the guide', () => {
    const f = fixture(); const control = f.start(); control.onBlur?.(); control.onKeyDown(event('q')); expect(f.props.onChange).not.toHaveBeenCalled();
    const again = f.start(); const key = event('Escape'); again.onKeyDown(key);
    expect(key.preventDefault).toHaveBeenCalledOnce(); expect(key.stopPropagation).toHaveBeenCalledOnce(); expect(f.props.onClose).not.toHaveBeenCalled();
    expect(f.render().binding('Pixel-perfect pencil').onKeyDown).toBeUndefined();
  });
  it('closes once and retires reset/capture callbacks after close or cleanup', () => {
    const f = fixture(); const control = f.start(); const view = f.render(); view.close.onClick(); view.close.onClick(); view.reset.onClick(); control.onKeyDown(event('q'));
    expect(f.props.onClose).toHaveBeenCalledOnce(); expect(f.props.onChange).not.toHaveBeenCalled();
  });
  it('retires controls after layout cleanup', () => {
    const f = fixture(); const control = f.start(); const view = f.render(); hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); view.reset.onClick(); control.onKeyDown(event('q'));
    expect(f.props.onChange).not.toHaveBeenCalled();
  });
  it('keeps a fresh capture of the same action independent of old callbacks', () => {
    const f = fixture(); const old = f.start(); old.onKeyDown(event('Escape')); const fresh = f.start(); old.onBlur(); old.onKeyDown(event('q'));
    expect(f.props.onChange).not.toHaveBeenCalled(); fresh.onKeyDown(event('q')); expect(f.props.onChange).toHaveBeenCalledOnce();
  });
  it('retains capture after a conflict and permits an explicit corrected chord', () => {
    const f = fixture(); const control = f.start(); control.onKeyDown(event('e')); expect(f.props.onChange).not.toHaveBeenCalled(); expect(f.render().feedback).toMatch(/already assigned/);
    control.onKeyDown(event('q')); expect(f.props.onChange).toHaveBeenCalledOnce();
    expect(f.render().binding('Eraser').onBlur).toBeUndefined();
  });
});
