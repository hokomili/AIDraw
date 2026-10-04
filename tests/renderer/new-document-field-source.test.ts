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
const event = () => ({ preventDefault: vi.fn() });
type Field = 'name' | 'width' | 'height' | 'tileWidth' | 'tileHeight' | 'orientation' | 'presetName';
const labels: Record<Field, string> = { name: 'Document name', width: 'Document width', height: 'Document height', tileWidth: 'Tile width', tileHeight: 'Tile height', orientation: 'Tilemap orientation', presetName: 'Reusable preset name' };
const fields = Object.keys(labels) as Field[];
const edits: Record<Field, string> = { name: '  Map  ', width: '00012', height: '00010', tileWidth: '024', tileHeight: '032', orientation: 'isometric', presetName: '  Layout  ' };
const baseOptions = { kind: 'tilemap', width: 64, height: 64, tileWidth: 16, tileHeight: 16, orientation: 'orthogonal', infinite: false };
const rawDefaults = ['', '64', '64', '16', '16', 'orthogonal', ''];
function fixture(initialKind: NewDocumentKind = 'tilemap', presets: DocumentPreset[] = []) {
  const newDocument = vi.fn(() => new Promise<void>(() => {})); const notify = vi.fn(); const onClose = vi.fn(); const saveDocumentPreset = vi.fn(() => new Promise<DocumentPreset>(() => {}));
  const context = { ...tags, React: { createElement }, useState, useRef, useEffect, useLayoutEffect, useCallback, usePointerState, menuFocusIndex, newDocumentConfigurationsMatch, newDocumentPresetDraft, prepareNewDocumentOptions, pixelDimension, colorWithRgb, newDocumentDefinitions: runInNewContext(compile(values.newDocumentDefinitions), tags), documentPresets: runInNewContext(compile(values.documentPresets), tags), useEditorStore: (select: (state: any) => any) => select({ newDocument, notify }), window: { aidraw: { listDocumentPresets: vi.fn(async () => presets), saveDocumentPreset, deleteDocumentPreset: vi.fn(async () => ({ deleted: true })) } } };
  const panel = runInNewContext(compile(component.getText(parsed)), context);
  const props = { initialKind, onClose };
  const physical = new Map<string, { isConnected: boolean; value: string }>(), disposers: ((source: { isConnected: boolean; value: string } | null) => void)[] = [];
  nativeCleanups.push(() => { disposers.splice(0).forEach(dispose => dispose(null)); });
  const render = () => { disposers.splice(0).forEach(dispose => dispose(null)); hooks.cursor = 0; const elements = descendants(panel(props)); const inputs = new Map<string, any>(); for (const element of elements.filter(entry => ['input','select'].includes(String(entry.type)))) { const name = element.props['aria-label'] ?? (elements.some(label => label.type === 'label' && descendants(label).includes(element) && descendants(label).some(child => child.type === 'span' && child.props.children === 'Reusable preset name')) ? 'Reusable preset name' : undefined); if (typeof name !== 'string') continue; const captured = physical.get(name) ?? { isConnected: true, value: '' }; physical.set(name, captured); if (typeof element.props.ref === 'function') { disposers.push(element.props.ref); element.props.ref(captured); } inputs.set(name, { ...element.props, source: captured, change: (value: string, eventSource = captured, target = eventSource) => { eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target }); }, release: () => { if (typeof element.props.ref === 'function') element.props.ref(null); } }); } hooks.effects.splice(0).forEach((effect) => effect());
    const button = (text: string) => elements.find((entry) => entry.type === 'button' && (entry.props.children === text || entry.props['aria-label'] === text || descendants(entry).some((child) => child.type === 'strong' && child.props.children === text)))!.props;
    return { submit: elements.find((entry) => entry.type === 'button' && entry.props.className === 'primary-modal-button')!.props, kindGroup: elements.find((entry) => entry.props.role === 'radiogroup')!.props, kindButtons: elements.filter((entry) => entry.props.role === 'radio').map((entry) => entry.props), presetState: (name: string) => elements.find((entry) => entry.type === 'div' && entry.props.className?.startsWith('custom-document-preset ') && descendants(entry).some((child) => child.type === 'strong' && child.props.children === name))!.props, storageChoice: elements.find((entry) => entry.type === 'TilemapStorageChoice')?.props, input: (label: string) => inputs.get(label), button, form: elements.find((entry) => entry.type === 'form')!.props, error: elements.find((entry) => entry.props.role === 'alert')?.props.children };
  };
  return { props, replace: (field: Field) => { physical.get(labels[field])!.isConnected = false; physical.set(labels[field], { isConnected: true, value: '' }); }, render, newDocument, saveDocumentPreset, deleteDocumentPreset: context.window.aidraw.deleteDocumentPreset, onClose, notify };
}


describe('new document native map draft field source ownership', () => {
  for (const field of fields) {
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal'] as const)(`refuses retired ${field} %s before map draft or creation changes`, retirement => {
      const f = fixture(), old = f.render(), control = old.input(labels[field]);
      if (retirement === 'detached') control.source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(field); f.render(); }
      else if (retirement === 'props refresh') { f.props.initialKind = 'sprite'; f.render(); }
      else if (retirement === 'connected ref disposal') control.release();
      const writes = hooks.writes; control.change(edits[field], retirement === 'unregistered' ? { isConnected: true, value: '' } : undefined); expect(hooks.writes).toBe(writes); expect(f.newDocument).not.toHaveBeenCalled(); expect(f.saveDocumentPreset).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
      const current = f.render(); expect(fields.map(field => current.input(labels[field]).value)).toEqual(rawDefaults);
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current ${field} %s exact through pending creation or preset save`, refresh => {
      const f = fixture(), first = f.render(); if (refresh === 'props refresh') f.props.initialKind = 'sprite'; const current = f.render(); first.input(labels[field]).release();
      current.input(labels[field]).change(edits[field], undefined, { isConnected: true, value: field === 'orientation' ? 'orthogonal' : field === 'name' || field === 'presetName' ? 'Wrong target' : '72' });
      if (field === 'presetName') { current.button('Save current').onClick(); expect(f.saveDocumentPreset).toHaveBeenCalledExactlyOnceWith({ name: 'Layout', options: baseOptions }); expect(f.newDocument).not.toHaveBeenCalled(); }
      else { current.form.onSubmit(event()); const value = field === 'name' ? 'Map' : field === 'orientation' ? 'isometric' : Number(edits[field]); expect(f.newDocument).toHaveBeenCalledExactlyOnceWith({ ...baseOptions, [field]: value }); expect(f.saveDocumentPreset).not.toHaveBeenCalled(); }
      expect(f.onClose).not.toHaveBeenCalled(); const pending = f.render(); expect(fields.map(key => pending.input(labels[key]).value)).toEqual(rawDefaults.map((value, index) => fields[index] === field ? edits[field] : value)); expect(pending.submit['aria-disabled']).toBe(true);
    });
  }
  it.each([['width', ''], ['tileHeight', '2.5']] as const)('retains current invalid %s draft without creation or preset save', (field, value) => {
    const f = fixture(), current = f.render(); current.input(labels[field]).change(value); current.input(labels.presetName).change('Layout'); current.form.onSubmit(event()); current.button('Save current').onClick(); expect(f.newDocument).not.toHaveBeenCalled(); expect(f.saveDocumentPreset).not.toHaveBeenCalled(); const invalid = f.render(); expect(invalid.input(labels[field]).value).toBe(value); expect(invalid.error).toMatch(/integer/); expect(invalid.submit['aria-disabled']).toBe(true);
  });
});
