
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    tilesetActionPending: false, mapGeometryPending: false,
    runMapGeometryAction: async (run: () => unknown) => run(),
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
import { ConfirmedTextInput } from '../../src/renderer/components/ConfirmedTextInput';
import { TILE_VARIANT_GROUP_PROPERTY } from '../../src/common/tile-variants';
import { mapGeometryReplacementOperation } from '../../src/common/map-geometry-replacement';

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
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function field(label: string, context: Record<string, unknown>, component?: string) {
  let expression = '';
  const mapGeometryLabel = component === 'PixelLayers' ? ({ Width: 'Map width', Height: 'Map height', 'Tile width': 'Map tile width', 'Tile height': 'Map tile height' } as Record<string, string>)[label] : undefined;
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(parsed) === 'label' && node.getText(parsed).includes(`<span>${label}</span>`)) {
      const input = node.children.find(ts.isJsxSelfClosingElement); if (input && (!mapGeometryLabel || input.getText(parsed).includes(`aria-label="${mapGeometryLabel}"`))) expression = input.getText(parsed);
    }
    ts.forEachChild(node, visit);
  }; visit(component ? parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === component)! : parsed); expect(expression).not.toBe('');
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
    const elements = descendants(typeof control.type === 'function' ? (control.type as (props: any) => ReactElement<any>)(control.props) : control, String(control.key ?? ''));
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


describe('pixel map setup and layer metadata drafts', () => {
  function mapFixture(label: string) {
    let resolve!: (value: boolean) => void;
    const commit = vi.fn(() => new Promise<boolean>((done) => { resolve = done; }));
    const context = { document: { id: 'doc', revision: 3 }, asset: { id: 'map', revision: 2, width: 32, height: 16, tileWidth: 16, tileHeight: 16, name: 'Map' }, selectedLayer: { id: 'layer', name: 'Layer', parallaxX: 1, parallaxY: 1 }, updateAsset: commit, updateLayer: commit, apply: commit, mapGeometryReplacementOperation };
    const render = () => { hooks.cursor = 0; const control = field(label, context, 'PixelLayers'); const tree = typeof control.type === 'function' ? (control.type as (props: any) => ReactElement<any>)(control.props) : control; const elements = descendants(tree, String(control.key ?? '')); return { control, input: elements.find((element) => element.type === 'input')!.props, error: elements.find((element) => element.props.role === 'alert')?.props.children }; };
    return { context, commit, render, resolve: (value: boolean) => resolve(value) };
  }

  it.each([['Width', 'width', 'Resize tilemap width'], ['Height', 'height', 'Resize tilemap height'], ['Tile width', 'tileWidth', 'Change map tile width'], ['Tile height', 'tileHeight', 'Change map tile height']])('keeps an empty %s local and binds compact geometry to its original map', async (label, property, action) => {
    const f = mapFixture(label); f.render().input.onChange?.({ currentTarget: { value: '' } }); f.render().input.onBlur({ target: { value: '' } }); expect(f.commit).not.toHaveBeenCalled();
    const original = f.context.asset; f.render().input.onChange({ currentTarget: { value: '127.8' } }); f.context.asset = { ...original, name: 'Newer' }; f.render().input.onBlur();
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(action, [{ kind: 'pixel.tilemap.geometry.replace', mapId: original.id, changes: { [property]: 128 }, expectedRevision: original.revision }], f.context.document.id, f.context.document.revision); f.resolve(false); await flush(); expect(f.render().input.value).toBe('127.8'); expect(f.render().error).toMatch(/retained/i);
  });

  it.each([['Parallax X', 'parallaxX'], ['Parallax Y', 'parallaxY']])('submits a complete signed %s fraction after typing finishes', async (label, property) => {
    const f = mapFixture(label); f.render().input.onChange({ currentTarget: { value: '' }, target: { value: '' } }); expect(f.commit).not.toHaveBeenCalled();
    f.render().input.onChange({ currentTarget: { value: '-0.25' }, target: { value: '-0.25' } }); f.render().input.onKeyDown(enter());
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(f.context.selectedLayer, { [property]: -0.25 }, 'Change layer parallax'); f.resolve(false); await flush(); expect(f.render().input.value).toBe('-0.25'); expect(f.render().error).toMatch(/retained/i);
  });

  it('retains a layer name with its original source through an external rename', async () => {
    const f = mapFixture('Name'); const original = f.context.selectedLayer;
    f.render().input.onChange?.({ currentTarget: { value: '  Foreground  ' } }); f.context.selectedLayer = { ...original, name: 'Agent name' }; f.render().input.onBlur({ target: { value: '  Foreground  ' } });
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(original, { name: 'Foreground' }, 'Rename layer'); f.resolve(false); await flush(); expect(f.render().input.value).toBe('  Foreground  '); expect(f.render().error).toMatch(/retained/i);
    f.render().input.onKeyDown({ key: 'Escape', nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() }); expect(f.render().input.value).toBe('Agent name');
  });
});
