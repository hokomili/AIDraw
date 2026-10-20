
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    setSelectedMapObject: (owner: { objectId: string }) => { (context.setSelected ?? context.setSelectedEntity)?.(owner.objectId); },
    mapObjectSelectionLayer, resolveMapObjectSelection,
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  if (!('selectedMapObject' in context)) Object.defineProperty(context, 'selectedMapObject', { configurable: true,
    get: () => context.tilemap ? resolveMapObjectSelection(context.document?.id ?? '', context.tilemap, context.selectedEntityId, context.selectedMapObjectOwner) : undefined });
  return runMapSelectionOriginalContext(code, context, options);
}
import * as React from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { MAX_TILEMAP_LAYER_OFFSET, createPixelDocument, type PixelTilemap } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps?: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (deps && previous?.deps?.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps, cleanup }; if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
function descendants(value: any): React.ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const app = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declaration = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'TilemapLayerOffsetEditor')!;
class InputTarget { isConnected = true; disabled = false; readOnly = false; value = ''; }
const evaluate = (source: string, context: Record<string, unknown>) => runInNewContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React, ...React, usePointerState, MAX_TILEMAP_LAYER_OFFSET, HTMLInputElement: InputTarget, ...context });
const Editor = evaluate(`(${declaration.getText(parsed)})`, {});
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const change = (value: string) => ({ target: { value }, currentTarget: { value } });
const key = (value: string, flags: Record<string, unknown> = {}) => ({ key: value, target: new InputTarget(), defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags });
function fixture() {
  const document = createPixelDocument('tilemap'); const asset = document.pixelAssets[document.activeAssetId] as PixelTilemap; const layer = asset.layers[asset.layerIds[0]];
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const onApply = vi.fn<(x: number, y: number) => Promise<boolean>>(() => new Promise((done, fail) => { resolve = done; reject = fail; }));
  const props = { layer, sourceKey: 'doc/map/layer/revision-0', onApply, onInvalid: vi.fn() };
  const fieldSources = [new InputTarget(), new InputTarget()];
  const actionSources = [new InputTarget(), new InputTarget()];
  const render = () => {
    hooks.cursor = 0; const elements = descendants(Editor(props));
    const inputs = elements.filter((entry) => entry.type === 'input').map((entry) => entry.props);
    inputs.forEach((input, index) => { const source = fieldSources[index]; source.value = String(input.value); source.readOnly = Boolean(input.readOnly); input.ref?.(source); });
    const actions = ['Apply layer offset', 'Reset layer offset'].map((label, index) => {
      const action = elements.find((entry) => entry.type === 'button' && entry.props.children === label)?.props;
      if (!action) return undefined;
      const source = actionSources[index]; action.ref?.(source);
      return { ...action, onClick: (event: Record<string, unknown> = {}) => action.onClick({ ...event, currentTarget: source }) };
    });
    const keyboard = elements[0].props.onKeyDown;
    return { inputs: inputs.map((input, index) => ({ ...input, onChange: (event: { currentTarget: { value: string } }) => { const source = fieldSources[index]; source.value = event.currentTarget.value; return input.onChange({ ...event, currentTarget: source }); } })),
      apply: actions[0]!,
      reset: actions[1],
      keyboard: (event: { target: unknown }) => keyboard({ ...event, target: event.target instanceof InputTarget ? fieldSources[0] : event.target }),
      error: elements.find((entry) => entry.props.role === 'alert')?.props.children,
      stale: elements.find((entry) => entry.props.role === 'status')?.props.children,
    };
  };
  return { document, asset, layer, props, onApply, render, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}

describe('map layer offset drafts', () => {
  it('keeps its mounted editor through canonical refresh and isolates same IDs across documents', () => {
    const f = fixture(); let element = '';
    const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'TilemapLayerOffsetEditor') element = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
    const context = { TilemapLayerOffsetEditor: () => null, document: f.document, asset: f.asset, selectedLayer: f.layer, updateLayer: vi.fn(), notify: vi.fn() };
    const initial = evaluate(`(${element})`, context).key; context.selectedLayer = { ...f.layer, revision: 1, offsetX: 12 }; context.document = { ...f.document, revision: 1 };
    expect(evaluate(`(${element})`, context).key).toBe(initial); context.document = { ...f.document, id: 'another-document' }; expect(evaluate(`(${element})`, context).key).not.toBe(initial);
  });
  it('submits the latest coordinate pair even before repaint', () => {
    const f = fixture(); const view = f.render(); view.inputs[0].onChange(change('-4')); view.inputs[1].onChange(change('7')); view.apply.onClick();
    expect(f.onApply).toHaveBeenCalledExactlyOnceWith(-4, 7); f.resolve(true);
  });
  it('serializes Apply and preserves both raw fields on refusal', async () => {
    const f = fixture(); f.render().inputs[0].onChange(change('-004')); f.render().inputs[1].onChange(change('07')); const view = f.render(); view.apply.onClick(); view.apply.onClick();
    expect(f.onApply).toHaveBeenCalledExactlyOnceWith(-4, 7); expect(f.render().inputs.every((input) => input.readOnly)).toBe(true);
    view.inputs[0].onChange(change('99')); f.resolve(false); await settle(); expect(f.render().inputs.map((input) => input.value)).toEqual(['-004', '07']); expect(f.render().error).toMatch(/retained/);
  });
  it('retains the original source and callback, refusing a changed source until explicit Reset', async () => {
    const f = fixture(); f.render().inputs[0].onChange(change('-4')); const replacement = vi.fn(async () => true); f.props.onApply = replacement; f.props.layer = { ...f.layer, offsetY: 20, revision: 1 }; f.props.sourceKey = 'revision-1';
    f.render().apply.onClick(); expect(replacement).not.toHaveBeenCalled(); expect(f.onApply).not.toHaveBeenCalled(); expect(f.render().inputs.map((input) => input.value)).toEqual(['-4', '0']); expect(f.render().stale).toMatch(/Reset/);
    f.render().reset!.onClick(); expect(f.render().inputs.map((input) => input.value)).toEqual(['0', '20']);
    f.render().inputs[0].onChange(change('8')); f.render().apply.onClick(); await settle(); expect(replacement).toHaveBeenCalledExactlyOnceWith(8, 20);
  });
  it('handles Enter and Escape locally while preserving modified and composing keys', () => {
    const f = fixture(); f.render().inputs[0].onChange(change('4'));
    for (const event of [key('Tab'), key('Enter', { defaultPrevented: true }), key('Enter', { nativeEvent: { isComposing: true } }), ...['altKey', 'ctrlKey', 'metaKey', 'shiftKey'].map((flag) => key('Enter', { [flag]: true }))]) { f.render().keyboard(event); expect(event.preventDefault).not.toHaveBeenCalled(); }
    expect(f.onApply).not.toHaveBeenCalled(); const escape = key('Escape'); f.render().keyboard(escape); expect(escape.stopPropagation).toHaveBeenCalledOnce(); expect(f.render().inputs[0].value).toBe('0');
    f.render().inputs[0].onChange(change('4')); f.render().keyboard(key('Enter')); expect(f.onApply).toHaveBeenCalledExactlyOnceWith(4, 0); f.resolve(true);
  });
  it('retires closed callbacks and ignores a pending completion after unmount', async () => {
    const f = fixture(); f.render().inputs[0].onChange(change('4')); const view = f.render(); view.apply.onClick(); hooks.cleanups.forEach((cleanup) => cleanup()); const writes = hooks.writes;
    f.resolve(true); await settle(); view.apply.onClick(); view.inputs[1].onChange(change('20')); expect(f.onApply).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes);
  });
  it.each(['', '-', '1.5', '1e2', 'NaN', String(MAX_TILEMAP_LAYER_OFFSET + 1)])('retains invalid integer text %j without applying', (value) => {
    const f = fixture(); f.render().inputs[0].onChange(change(value)); f.render().apply.onClick();
    expect(f.onApply).not.toHaveBeenCalled(); expect(f.props.onInvalid).toHaveBeenCalledOnce(); expect(f.render().inputs[0].value).toBe(value); expect(f.render().error).toMatch(/whole map pixels/);
  });
  it('accepts both limits and follows the canonical values only on confirmation', async () => {
    const f = fixture(); f.render().inputs[0].onChange(change(String(-MAX_TILEMAP_LAYER_OFFSET))); f.render().inputs[1].onChange(change(String(MAX_TILEMAP_LAYER_OFFSET))); f.render().apply.onClick();
    expect(f.onApply).toHaveBeenCalledExactlyOnceWith(-MAX_TILEMAP_LAYER_OFFSET, MAX_TILEMAP_LAYER_OFFSET);
    f.props.layer = { ...f.layer, offsetX: -MAX_TILEMAP_LAYER_OFFSET, offsetY: MAX_TILEMAP_LAYER_OFFSET, revision: 1 }; f.props.sourceKey = 'revision-1'; f.render(); f.resolve(true); await settle();
    expect(f.render().stale).toBeUndefined(); expect(f.render().error).toBeUndefined(); expect(f.render().reset!['aria-disabled']).toBe(true);
  });
  it('clears numeric no-ops, preserves unedited live updates and leaves Enter on buttons native', () => {
    const f = fixture(); f.render().inputs[0].onChange(change('-000')); f.render().apply.onClick(); expect(f.onApply).not.toHaveBeenCalled(); expect(f.render().inputs[0].value).toBe('0');
    f.props.layer = { ...f.layer, offsetX: 12, offsetY: -9 }; f.props.sourceKey = 'revision-1'; expect(f.render().inputs.map((input) => input.value)).toEqual(['12', '-9']);
    f.render().inputs[0].onChange(change('20')); const event = key('Enter', { target: {} }); f.render().keyboard(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onApply).not.toHaveBeenCalled();
  });
  it('retains its original callback during same-source renders and contains uncertain replies', async () => {
    const f = fixture(); f.render().inputs[0].onChange(change('4')); const replacement = vi.fn(async () => true); f.props.onApply = replacement; f.render().apply.onClick();
    expect(replacement).not.toHaveBeenCalled(); f.reject(); await settle(); expect(f.render().error).toMatch(/could not be confirmed/); expect(f.render().inputs[0].value).toBe('4');
    f.render().reset!.onClick(); f.render().inputs[0].onChange(change('5')); f.render().apply.onClick(); await settle(); expect(replacement).toHaveBeenCalledExactlyOnceWith(5, 0);
  });
  it('refuses pre-refresh change callbacks and reset while pending', async () => {
    const f = fixture(); const old = f.render(); f.props.layer = { ...f.layer, offsetY: 20 }; f.props.sourceKey = 'revision-1'; f.render();
    old.inputs[0].onChange(change('99')); expect(f.render().inputs[0].value).toBe('0');
    f.render().inputs[0].onChange(change('5')); f.render().apply.onClick(); f.render().reset!.onClick(); const escape = key('Escape'); f.render().keyboard(escape); expect(escape.preventDefault).not.toHaveBeenCalled();
    expect(f.render().inputs[0].value).toBe('5'); f.resolve(false); await settle(); expect(f.render().inputs.map((input) => input.value)).toEqual(['5', '20']);
  });
});
