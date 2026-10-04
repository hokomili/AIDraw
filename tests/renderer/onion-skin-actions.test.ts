import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import type { ReactElement } from 'react';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ONION_SKIN_PREFERENCES, DEFAULT_ONION_SKIN_SETTINGS } from '../../src/common/onion-skin';
import { OnionSkinSettingsPanel } from '../../src/renderer/components/OnionSkinSettingsPanel';
import { useEditorStore } from '../../src/renderer/store';

const hooks = vi.hoisted(() => ({ cleanup: undefined as (() => void) | undefined }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useRef: (initial: unknown) => ({ current: initial }),
  useLayoutEffect: (setup: () => (() => void)) => { hooks.cleanup = setup(); },
}));
const persist = vi.fn(async () => ({ saved: true }));
beforeEach(() => {
  persist.mockClear(); vi.stubGlobal('window', { aidraw: { setOnionSkinPreferences: persist } });
  useEditorStore.setState({ onionSkinPreferences: { ...DEFAULT_ONION_SKIN_PREFERENCES } });
});
afterEach(() => { hooks.cleanup?.(); hooks.cleanup = undefined; vi.unstubAllGlobals(); });
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>(); let changeSource = ''; let toggleSource = '';
function attribute(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) {
  const entry = node.attributes.properties.find((item) => ts.isJsxAttribute(item) && item.name.getText(parsed) === name) as ts.JsxAttribute;
  return (entry.initializer as ts.JsxExpression).expression!.getText(parsed);
}
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'OnionSkinSettingsPanel') changeSource = attribute(node, 'onChange');
  if (ts.isJsxOpeningElement(node) && node.attributes.getText(parsed).includes('title="Onion skin"')) toggleSource = attribute(node, 'onClick');
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(expression: string, context: Record<string, unknown>): any {
  return runInNewContext(`(() => { ${ts.transpileModule(`const value = ${declarations.get(expression) ?? expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return value; })()`, context);
}
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  return value?.props ? [value, ...descendants(value.props.children)] : [];
}
function fixture() {
  const settings = { ...useEditorStore.getState().onionSkinPreferences }; const close = vi.fn();
  let currentVisit = true;
  const context = { onionSettings: settings, onionSkin: settings.enabled, useEditorStore, readPlaying: () => currentVisit ? false : undefined, setOnionSkinPreferences: useEditorStore.getState().setOnionSkinPreferences };
  const view = OnionSkinSettingsPanel({ settings, onChange: evaluate(changeSource, context), onClose: close }); const elements = descendants(view);
  return { close, view, toggle: evaluate(toggleSource, context), retireVisit: () => { currentVisit = false; },
    input: (label: string, value: string) => {
      const input = elements.find((entry) => entry.props['aria-label'] === label)!, source = { isConnected: true, value };
      if (typeof input.props.ref === 'function') input.props.ref(source);
      input.props.onChange({ target: source, currentTarget: source });
    },
    reset: () => elements.find((entry) => entry.type === 'button' && !entry.props['aria-label'])!.props.onClick(),
    closePanel: () => elements.find((entry) => entry.props['aria-label'] === 'Close onion skin settings')!.props.onClick(),
  };
}
const current = () => useEditorStore.getState().onionSkinPreferences;

describe('onion settings preserve latest independent intent', () => {
  it('combines independent field edits before repaint', () => {
    const f = fixture(); f.input('Previous onion opacity', '0.45'); f.input('Next onion tint', '#123456');
    expect(current()).toMatchObject({ previousOpacity: 0.45, nextTint: '#123456' }); expect(persist).toHaveBeenLastCalledWith(current());
  });

  it('preserves newer external preferences while changing one displayed field', () => {
    const f = fixture(); useEditorStore.setState({ onionSkinPreferences: { ...current(), nextFrames: 4, enabled: false } });
    f.input('Previous onion tint', '#234567'); expect(current()).toMatchObject({ previousTint: '#234567', nextFrames: 4, enabled: false });
  });

  it('honors two Onion toggles before repaint', () => {
    const f = fixture(); f.toggle(); expect(current().enabled).toBe(false); f.toggle(); expect(current().enabled).toBe(true);
  });

  it('does not undo a recent Onion toggle when changing a setting', () => {
    const f = fixture(); f.toggle(); f.input('Next onion opacity', '0.5'); expect(current()).toMatchObject({ enabled: false, nextOpacity: 0.5 });
  });

  it('resets all display settings while preserving the latest enabled state', () => {
    const f = fixture(); f.toggle(); f.input('Previous onion opacity', '0.8'); f.reset();
    expect(current()).toEqual({ ...DEFAULT_ONION_SKIN_SETTINGS, enabled: false });
  });

  it('retires field and reset controls as soon as the panel closes', () => {
    const f = fixture(); f.closePanel(); f.input('Next onion tint', '#abcdef'); f.reset(); f.closePanel();
    expect(persist).not.toHaveBeenCalled(); expect(f.close).toHaveBeenCalledOnce();
  });

  it('retires field and reset controls on unmount', () => {
    const f = fixture(); hooks.cleanup?.(); f.input('Next onion opacity', '0.5'); f.reset(); expect(persist).not.toHaveBeenCalled();
  });

  it('retains strict preference validation before local state or persistence changes', () => {
    const f = fixture(); const before = current(); expect(() => f.input('Previous onion opacity', 'NaN')).toThrow('Invalid onion skin preferences');
    expect(current()).toBe(before); expect(persist).not.toHaveBeenCalled();
  });

  it('ignores preferences and toggle controls from a retired canvas visit', () => {
    const f = fixture(); f.retireVisit(); f.toggle(); f.input('Previous onion tint', '#abcdef'); f.reset(); expect(persist).not.toHaveBeenCalled();
  });

  it('preserves modified/handled/composing Escape and retires controls on plain Escape', () => {
    const f = fixture();
    for (const change of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { defaultPrevented: true }, { nativeEvent: { isComposing: true } }]) {
      const event = { key: 'Escape', nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...change };
      f.view.props.onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(f.close).not.toHaveBeenCalled(); const event = { key: 'Escape', nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    f.view.props.onKeyDown(event); expect(f.close).toHaveBeenCalledOnce(); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    f.reset(); expect(persist).not.toHaveBeenCalled();
  });
});

describe('onion panel close source and retired key ownership', () => {
  it.each(['button', 'panel'])('forwards the %s close source to its parent', kind => {
    const f = fixture(), source = { isConnected: true }, event = { key: 'Escape', currentTarget: source, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    if (kind === 'button') descendants(f.view).find(v => v.props['aria-label'] === 'Close onion skin settings')!.props.onClick(event); else f.view.props.onKeyDown(event);
    expect(f.close).toHaveBeenCalledExactlyOnceWith(source); expect(persist).not.toHaveBeenCalled();
  });
  it.each(['close', 'unmount'])('leaves a retained Escape unclaimed after %s', retirement => {
    const f = fixture(); if (retirement === 'close') f.closePanel(); else hooks.cleanup?.();
    const before = f.close.mock.calls.length, event = { key: 'Escape', nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() }; f.view.props.onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.close).toHaveBeenCalledTimes(before); expect(persist).not.toHaveBeenCalled();
  });
});
