import { createElement, useState, useRef, useEffect, useLayoutEffect, useCallback, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentPreset, NewDocumentKind } from '../../src/common/contracts';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';
import { colorWithRgb } from '../../src/common/palette-color';
import { newDocumentConfigurationsMatch, newDocumentPresetDraft, prepareNewDocumentOptions } from '../../src/renderer/new-document-draft';
import { menuFocusIndex } from '../../src/renderer/popover-navigation';
import { pixelDimension } from '../../src/renderer/pixel-project-sizing';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => {
  const effect = (setup: () => (() => void) | undefined, deps: unknown[] = []) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return; hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[index] = { deps, cleanup: setup() }; }); };
  return { ...await original<typeof import('react')>(), useCallback: (callback: unknown, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && previous.deps.length === deps.length && deps.every((value, i) => Object.is(value, previous.deps[i]))) return previous.callback; hooks.values[index] = { callback, deps }; return callback; }, useEffect: effect, useLayoutEffect: effect,
    useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
    useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  };
});
const nativeCleanups: (() => void)[] = [];
afterEach(() => { nativeCleanups.splice(0).forEach(cleanup => cleanup()); hooks.values.forEach((value) => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.writes = 0; });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'NewDocumentDialog')!;
const values: Record<string, string> = {}; const tags: Record<string, string> = {};
const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.initializer && ['newDocumentDefinitions', 'documentPresets'].includes(node.name.getText(parsed))) values[node.name.getText(parsed)] = node.initializer.getText(parsed); if (ts.isPropertyAssignment(node) && node.name.getText(parsed) === 'icon' && ts.isIdentifier(node.initializer)) tags[node.initializer.text] = node.initializer.text; if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) { const tag = node.tagName.getText(parsed); if (/^[A-Z]\w*$/.test(tag)) tags[tag] = tag; } ts.forEachChild(node, visit); }; visit(parsed);
const compile = (code: string) => ts.transpileModule(`(${code})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const change = (value: string) => ({ target: { value } }); const event = () => ({ preventDefault: vi.fn() }); const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function fixture(initialKind: NewDocumentKind = 'illustration', presets: DocumentPreset[] = []) {
  const newDocument = vi.fn(() => new Promise<void>(() => {})); const notify = vi.fn(); const onClose = vi.fn(); const saveDocumentPreset = vi.fn(() => new Promise<DocumentPreset>(() => {}));
  const context = { ...tags, React: { createElement }, useState, useRef, useEffect, useLayoutEffect, useCallback, usePointerState, menuFocusIndex, newDocumentConfigurationsMatch, newDocumentPresetDraft, prepareNewDocumentOptions, pixelDimension, colorWithRgb, newDocumentDefinitions: runInNewContext(compile(values.newDocumentDefinitions), tags), documentPresets: runInNewContext(compile(values.documentPresets), tags), useEditorStore: (select: (state: any) => any) => select({ newDocument, notify }), window: { aidraw: { listDocumentPresets: vi.fn(async () => presets), saveDocumentPreset, deleteDocumentPreset: vi.fn(async () => ({ deleted: true })) } } };
  const panel = runInNewContext(compile(component.getText(parsed)), context);
  const physical = new Map<string, { isConnected: boolean; value: string }>(), disposers: ((source: { isConnected: boolean; value: string } | null) => void)[] = [];
  nativeCleanups.push(() => { disposers.splice(0).forEach(dispose => dispose(null)); });
  const render = () => { disposers.splice(0).forEach(dispose => dispose(null)); hooks.cursor = 0; const elements = descendants(panel({ initialKind, onClose })); const inputs = new Map<string, any>(); for (const element of elements.filter(entry => ['input','select'].includes(String(entry.type)))) { const name = element.props['aria-label'] ?? (elements.some(label => label.type === 'label' && descendants(label).includes(element) && descendants(label).some(child => child.type === 'span' && child.props.children === 'Reusable preset name')) ? 'Reusable preset name' : undefined); if (typeof name !== 'string') continue; const captured = physical.get(name) ?? { isConnected: true, value: '' }; physical.set(name, captured); if (typeof element.props.ref === 'function') { disposers.push(element.props.ref); element.props.ref(captured); } inputs.set(name, { ...element.props, onChange: (event: any) => { captured.value = event.target.value; element.props.onChange({ ...event, target: captured, currentTarget: captured }); } }); } hooks.effects.splice(0).forEach((effect) => effect());
    const button = (text: string) => elements.find((entry) => entry.type === 'button' && (entry.props.children === text || entry.props['aria-label'] === text || descendants(entry).some((child) => child.type === 'strong' && child.props.children === text)))!.props;
    return { submit: elements.find((entry) => entry.type === 'button' && entry.props.className === 'primary-modal-button')!.props, kindGroup: elements.find((entry) => entry.props.role === 'radiogroup')!.props, kindButtons: elements.filter((entry) => entry.props.role === 'radio').map((entry) => entry.props), presetState: (name: string) => elements.find((entry) => entry.type === 'div' && entry.props.className?.startsWith('custom-document-preset ') && descendants(entry).some((child) => child.type === 'strong' && child.props.children === name))!.props, storageChoice: elements.find((entry) => entry.type === 'TilemapStorageChoice')?.props, input: (label: string) => inputs.get(label), button, form: elements.find((entry) => entry.type === 'form')!.props, error: elements.find((entry) => entry.props.role === 'alert')?.props.children };
  };
  return { render, newDocument, saveDocumentPreset, deleteDocumentPreset: context.window.aidraw.deleteDocumentPreset, onClose, notify };
}

describe('new-document current configuration drafts', () => {
  it('creates the current kind, dimensions and name before repaint', () => {
    const f = fixture(); const view = f.render(); view.button('Pixel Sprite').onClick(); view.input('Document width').onChange(change('80')); view.input('Document height').onChange(change('48')); view.input('Document name').onChange(change('  Hero  ')); view.form.onSubmit(event()); expect(f.newDocument).toHaveBeenCalledExactlyOnceWith({ kind: 'sprite', width: 80, height: 48, name: 'Hero' });
  });
  it('retains an empty dimension on blur and refuses creation', () => {
    const f = fixture('sprite'); f.render().input('Document width').onChange(change('')); f.render().input('Document width').onBlur?.(); expect(f.render().input('Document width').value).toBe(''); f.render().form.onSubmit(event()); expect(f.newDocument).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/width/i);
  });
  it.each([
    ['sprite', 'Document width', '8193'], ['sprite', 'Document width', '8.5'], ['tilemap', 'Tile width', '1025'], ['tilemap', 'Tile width', '0'],
  ] as const)('refuses invalid %s %s=%s before saving a preset', (kind, field, value) => {
    const f = fixture(kind); const view = f.render(); view.input(field).onChange(change(value)); view.input('Reusable preset name').onChange(change('Bad preset')); f.render().button('Save current').onClick(); expect(f.saveDocumentPreset).not.toHaveBeenCalled();
  });
  it('saves current preset naming and complete settings before repaint', () => {
    const f = fixture('sprite'); const view = f.render(); view.input('Document width').onChange(change('80')); view.input('Reusable preset name').onChange(change('  Hero preset  ')); view.button('Save current').onClick(); expect(f.saveDocumentPreset).toHaveBeenCalledExactlyOnceWith({ name: 'Hero preset', options: { kind: 'sprite', width: 80, height: 64 } });
  });
  it('does not apply an old illustration preset after switching kind', async () => {
    const preset: DocumentPreset = { id: 'landscape', name: 'Landscape', kind: 'illustration', options: { kind: 'illustration', width: 300, height: 200, background: '#11223380' }, createdAt: '2026-09-29', updatedAt: '2026-09-29' }; const f = fixture('illustration', [preset]); f.render(); await flush(); const view = f.render(); view.button('Pixel Sprite').onClick(); view.button('Landscape').onClick(); expect(f.render().input('Document width').value).toBe('64');
  });
  it('retires direct field callbacks on close', () => {
    const f = fixture(); const view = f.render(); view.button('Cancel').onClick(); const writes = hooks.writes; view.input('Document name').onChange(change('Late')); view.input('Document width').onChange(change('100')); expect(hooks.writes).toBe(writes);
  });
  it('refuses a document name outside the canonical limit', () => {
    const f = fixture('sprite'); f.render().input('Document name').onChange(change('X'.repeat(201))); f.render().form.onSubmit(event()); expect(f.newDocument).not.toHaveBeenCalled();
  });
  it('creates exact valid map geometry and current storage/orientation without a default name', () => {
    const f = fixture('tilemap'); const view = f.render(); view.input('Document width').onChange(change('00012')); view.input('Document height').onChange(change('10')); view.input('Tile width').onChange(change('24')); view.input('Tile height').onChange(change('32')); view.input('Tilemap orientation').onChange(change('isometric')); view.storageChoice.onChange(true); view.form.onSubmit(event()); expect(f.newDocument).toHaveBeenCalledExactlyOnceWith({ kind: 'tilemap', width: 12, height: 10, tileWidth: 24, tileHeight: 32, orientation: 'isometric', infinite: true });
  });
  it('saves reusable configuration independently of the unsaved document name', () => {
    const f = fixture('sprite'); const view = f.render(); view.input('Document name').onChange(change('X'.repeat(201))); view.input('Reusable preset name').onChange(change('Layout')); f.render().button('Save current').onClick(); expect(f.saveDocumentPreset).toHaveBeenCalledExactlyOnceWith({ name: 'Layout', options: { kind: 'sprite', width: 64, height: 64 } });
  });
  it('retires a deleted preset button before another draft can be overwritten', async () => {
    const preset: DocumentPreset = { id: 'landscape', name: 'Landscape', kind: 'illustration', options: { kind: 'illustration', width: 300, height: 200 }, createdAt: '2026-09-29', updatedAt: '2026-09-29' }; const f = fixture('illustration', [preset]); f.render(); await flush(); const view = f.render(); view.button('Delete Landscape preset').onClick(); await flush(); view.button('Landscape').onClick(); expect(f.render().input('Document width').value).toBe('1920');
  });

  it('keeps an authored size when the already selected document type is chosen again', () => {
    const f = fixture('sprite'); f.render().input('Document width').onChange(change('128')); f.render().button('Pixel Sprite').onClick(); expect(f.render().input('Document width').value).toBe('128');
  });

});


describe('custom document-preset effective matching', () => {
  it('clears the matching state after a background edit with unchanged dimensions', async () => {
    const preset: DocumentPreset = { id: 'glass', name: 'Glass', kind: 'illustration', options: { kind: 'illustration', width: 128, height: 128, background: '#11335580' }, createdAt: '2026-09-29', updatedAt: '2026-09-29' }; const f = fixture('illustration', [preset]); f.render(); await flush(); f.render().button('Glass').onClick(); expect(f.render().presetState('Glass').className).toContain('is-active'); f.render().input('Artboard background color').onChange(change('#aabbcc')); expect(f.render().presetState('Glass').className).not.toContain('is-active'); expect(f.render().button('Glass')['aria-pressed']).toBe(false);
  });
  it('compares map orientation, storage and tile geometry as well as dimensions', async () => {
    const preset: DocumentPreset = { id: 'iso', name: 'Iso', kind: 'tilemap', options: { kind: 'tilemap', width: 64, height: 64, orientation: 'isometric', infinite: true, tileWidth: 32, tileHeight: 24 }, createdAt: '2026-09-29', updatedAt: '2026-09-29' }; const f = fixture('tilemap', [preset]); f.render(); await flush(); expect(f.render().presetState('Iso').className).not.toContain('is-active'); f.render().button('Iso').onClick(); expect(f.render().button('Iso')['aria-pressed']).toBe(true); f.render().input('Tilemap orientation').onChange(change('orthogonal')); expect(f.render().presetState('Iso').className).not.toContain('is-active');
  });
  it('matches and labels effective default dimensions for an existing partial preset', async () => {
    const preset: DocumentPreset = { id: 'default', name: 'Defaults', kind: 'illustration', options: { kind: 'illustration' }, createdAt: '2026-09-29', updatedAt: '2026-09-29' }; const f = fixture('illustration', [preset]); f.render(); await flush(); const view = f.render(); expect(view.presetState('Defaults').className).toContain('is-active'); const children = descendants({ props: view.button('Defaults') }).find((entry) => entry.type === 'small')!.props.children; expect(children).toEqual([1920, ' × ', 1080]);
  });
  it('keeps matching for an equivalent RGB case change while retaining alpha', async () => {
    const preset: DocumentPreset = { id: 'case', name: 'Case', kind: 'illustration', options: { kind: 'illustration', width: 128, height: 128, background: '#AABBCC80' }, createdAt: '2026-09-29', updatedAt: '2026-09-29' }; const f = fixture('illustration', [preset]); f.render(); await flush(); f.render().button('Case').onClick(); f.render().input('Artboard background color').onChange(change('#aabbcc')); expect(f.render().presetState('Case').className).toContain('is-active');
  });
});


function kindKey(view: ReturnType<ReturnType<typeof fixture>['render']>, key: string, start: number, flags: Record<string, unknown> = {}) {
  const controls: Array<{ focus: ReturnType<typeof vi.fn>; contains: (value: unknown) => boolean }> = [];
  for (let i = 0; i < view.kindButtons.length; i++) controls.push({ focus: vi.fn(), contains: (value) => value === controls[i] });
  const input = { key, target: controls[start], currentTarget: { querySelectorAll: () => controls }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags, nativeEvent: { isComposing: Boolean(flags.isComposing) } };
  view.kindGroup.onKeyDown?.(input); return { input, controls };
}
describe('document-type chooser keyboard route', () => {
  it('places only the selected type in the Tab sequence', () => {
    const f = fixture('sprite'); expect(f.render().kindButtons.map((button) => button.tabIndex)).toEqual([-1, 0, -1, -1]);
  });
  it.each([['ArrowRight', 0, 1], ['ArrowLeft', 0, 3], ['ArrowDown', 1, 2], ['ArrowUp', 2, 1], ['Home', 3, 0], ['End', 0, 3]] as const)('selects and focuses %s from %s to %s', (key, start, next) => {
    const kinds: NewDocumentKind[] = ['illustration', 'sprite', 'tilemap', 'project']; const f = fixture(kinds[start]); const { input, controls } = kindKey(f.render(), key, start); expect(f.render().kindButtons[next]['aria-checked']).toBe(true); expect(controls[next].focus).toHaveBeenCalledOnce(); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).toHaveBeenCalledOnce(); expect(f.render().kindButtons.map((button) => button.tabIndex)).toEqual(kinds.map((_, index) => index === next ? 0 : -1));
  });
  it('preserves modified, handled and composing navigation', () => {
    const f = fixture('sprite'); for (const flag of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'defaultPrevented', 'isComposing']) { const { input, controls } = kindKey(f.render(), 'ArrowRight', 1, { [flag]: true }); expect(input.preventDefault).not.toHaveBeenCalled(); controls.forEach((control) => expect(control.focus).not.toHaveBeenCalled()); expect(f.render().kindButtons[1]['aria-checked']).toBe(true); }
  });
  it('leaves Enter, Space and Tab to their native controls', () => {
    const f = fixture('sprite'); for (const key of ['Enter', ' ', 'Tab']) { const { input, controls } = kindKey(f.render(), key, 1); expect(input.preventDefault).not.toHaveBeenCalled(); controls.forEach((control) => expect(control.focus).not.toHaveBeenCalled()); }
  });
  it('retires navigation while creation is pending and after Cancel', () => {
    const f = fixture('sprite'); const view = f.render(); view.form.onSubmit(event()); const pending = kindKey(view, 'ArrowRight', 1); expect(pending.input.preventDefault).not.toHaveBeenCalled(); expect(f.render().kindButtons[1]['aria-checked']).toBe(true); view.button('Cancel').onClick(); const closed = kindKey(view, 'ArrowRight', 1); expect(closed.input.preventDefault).not.toHaveBeenCalled(); closed.controls.forEach((control) => expect(control.focus).not.toHaveBeenCalled());
  });
});


describe('new-document guarded Create keyboard availability', () => {
  it.each(['illustration', 'sprite', 'tilemap', 'project'] as const)('keeps ready %s Create as a guarded keyboard stop', (kind) => {
    const view = fixture(kind).render(); expect(view.submit.disabled).not.toBe(true); expect(view.submit['aria-disabled']).toBe(false);
  });
  it('keeps pending creation reachable and refuses repeat dispatch', () => {
    const f = fixture('sprite'), view = f.render(); view.form.onSubmit(event()); const pending = f.render(); pending.form.onSubmit(event());
    expect(f.newDocument).toHaveBeenCalledOnce(); expect(pending.submit.disabled).not.toBe(true); expect(pending.submit['aria-disabled']).toBe(true);
  });
  it.each(['', '0', '8.5', '8193'])('keeps invalid width %s Create reachable without dispatch', (value) => {
    const f = fixture('sprite'); f.render().input('Document width').onChange(change(value)); const invalid = f.render(); invalid.form.onSubmit(event());
    expect(f.newDocument).not.toHaveBeenCalled(); expect(invalid.submit.disabled).not.toBe(true); expect(invalid.submit['aria-disabled']).toBe(true);
  });
  it('keeps Create reachable while a preset save owns the dialog request', () => {
    const f = fixture('sprite'), view = f.render(); view.input('Reusable preset name').onChange(change('Layout')); view.button('Save current').onClick(); const pending = f.render(); pending.form.onSubmit(event());
    expect(f.saveDocumentPreset).toHaveBeenCalledOnce(); expect(f.newDocument).not.toHaveBeenCalled(); expect(pending.submit.disabled).not.toBe(true); expect(pending.submit['aria-disabled']).toBe(true);
  });
  it('keeps Create reachable while a preset deletion owns the dialog request', async () => {
    const preset: DocumentPreset = { id: 'layout', name: 'Layout', kind: 'sprite', options: { kind: 'sprite', width: 64, height: 64 }, createdAt: '2026-09-29T00:00:00.000Z', updatedAt: '2026-09-29T00:00:00.000Z' };
    const f = fixture('sprite', [preset]); f.deleteDocumentPreset.mockImplementationOnce(() => new Promise<{ deleted: boolean }>(() => {})); f.render(); await flush(); f.render().button('Delete Layout preset').onClick(); const pending = f.render(); pending.form.onSubmit(event());
    expect(f.deleteDocumentPreset).toHaveBeenCalledOnce(); expect(f.newDocument).not.toHaveBeenCalled(); expect(pending.submit.disabled).not.toBe(true); expect(pending.submit['aria-disabled']).toBe(true);
  });
});
