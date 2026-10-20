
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
import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmedNumberInput } from '../../src/renderer/components/ConfirmedNumberInput';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; });
const registeredFieldSources = new Map<string, any>();
afterEach(() => { for (const source of registeredFieldSources.values()) source.isConnected = false; registeredFieldSources.clear(); });
function registeredFieldProps(props: any, key: string): any {
  const identity = key + '|' + String(props['aria-label'] ?? props.type ?? 'field');
  let source = registeredFieldSources.get(identity);
  if (!source) { source = { isConnected: true, value: '', disabled: false, readOnly: false }; registeredFieldSources.set(identity, source); }
  source.value = String(props.value ?? ''); source.disabled = Boolean(props.disabled); source.readOnly = Boolean(props.readOnly);
  if (typeof props.ref === 'function') props.ref(source); else if (props.ref) props.ref.current = source;
  const next = { ...props };
  for (const name of ['onChange', 'onBlur', 'onKeyDown']) if (typeof props[name] === 'function') next[name] = (event: any = {}) => {
    if (name === 'onChange') source.value = String(event.currentTarget?.value ?? event.target?.value ?? source.value);
    return props[name]({ defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: () => undefined, stopPropagation: () => undefined, ...event, currentTarget: source, target: source });
  };
  return next;
}
function descendants(value: any, key = ''): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(child => descendants(child, key));
  if (!value?.props) return [];
  const identity = value.key == null ? key : String(value.key);
  if (typeof value.type === 'function') return descendants(value.type(value.props), identity);
  const node = value.type === 'input' ? { ...value, props: registeredFieldProps(value.props, identity) } : value;
  return [node, ...descendants(node.props.children, identity)];
}
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function field(axis: string, context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.getText(parsed).includes(`aria-label={"Object ${axis} " + (objectIndex + 1)}`)) expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, ConfirmedNumberInput, ...context }) as ReactElement<any>;
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const change = (value: string) => ({ target: { value }, currentTarget: { value } });
function fixture(axis: string) {
  const object = { id: 'shape', type: 'rectangle', x: 1, y: 2, width: 10, height: 20, properties: { retained: 'yes' } }; const other = { ...object, id: 'other' };
  let resolve!: (value: boolean) => void; const updateLayer = vi.fn(() => new Promise<boolean>((done) => { resolve = done; }));
  const context = { document: { id: 'doc' }, asset: { id: 'map' }, object, objectIndex: 0, selectedLayer: { id: 'layer', objects: [object, other] }, tileObjectLayerError: undefined as string | undefined, updateLayer };
  const render = () => { hooks.cursor = 0; const control = field(axis, context); const elements = descendants(control, String(control.key ?? '')); return { control, input: elements.find((element) => element.type === 'input')!.props, error: elements.find((element) => element.props.role === 'alert')?.props.children }; };
  return { context, render, resolve: (value: boolean) => resolve(value) };
}
describe('map shape coordinate drafts', () => {
  it.each(['x', 'y'])('keeps incomplete %s text local and submits one signed fraction to its original target', async (axis) => {
    const f = fixture(axis); f.render().input.onChange(change('-')); expect(f.context.updateLayer).not.toHaveBeenCalled(); f.render().input.onChange(change('-12.5')); const originalLayer = f.context.selectedLayer;
    f.context.selectedLayer = { ...originalLayer, objects: [...originalLayer.objects].reverse() }; const newer = vi.fn(async () => true); const original = f.context.updateLayer; f.context.updateLayer = newer;
    f.render().input.onBlur(); expect(original).toHaveBeenCalledExactlyOnceWith(originalLayer, { objects: [{ ...f.context.object, [axis]: -12.5 }, originalLayer.objects[1]] }, 'Move map object'); expect(newer).not.toHaveBeenCalled();
    f.resolve(false); await flush(); expect(f.render().input.value).toBe('-12.5'); expect(f.render().error).toMatch(/retained/i);
  });

  it.each(['width', 'height'])('normalizes %s only on submission and leaves the other dimension untouched', async (axis) => {
    const f = fixture(axis); f.render().input.onChange(change('0.25')); expect(f.context.updateLayer).not.toHaveBeenCalled(); f.render().input.onBlur();
    expect(f.context.updateLayer).toHaveBeenCalledExactlyOnceWith(f.context.selectedLayer, { objects: [{ ...f.context.object, [axis]: 1 }, f.context.selectedLayer.objects[1]] }, 'Resize map object'); f.resolve(false); await flush(); expect(f.render().input.value).toBe('0.25');
  });

  it('keeps locked controls inactive and isolates identical object IDs across documents', () => {
    const f = fixture('x'); f.context.tileObjectLayerError = 'Locked'; const input = f.render().input; input.onChange(change('3')); input.onBlur?.(); expect(f.context.updateLayer).not.toHaveBeenCalled();
    const original = f.render().control.key; f.context.document = { id: 'other-document' }; expect(f.render().control.key).not.toBe(original);
  });
});
