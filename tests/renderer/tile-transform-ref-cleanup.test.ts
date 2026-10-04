import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRetiredInputFocus } from '../../src/renderer/use-retired-input-focus';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: any, deps: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous && previous.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return previous.callback; hooks.values[index] = { deps: [...deps], callback }; return callback; },
  useLayoutEffect: (setup: () => void | (() => void), deps?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (deps && previous && previous.length === deps.length && previous.every((value: unknown, i: number) => Object.is(value, deps[i]))) return; hooks.values[index] = deps; hooks.effects.push(() => { const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []; });
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const canvas = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelCanvas') as ts.FunctionDeclaration;
if (!canvas?.body) throw new Error('Missing actual PixelCanvas');
const declarations = new Map<string, ts.VariableStatement>();
for (const statement of canvas.body.statements) if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) declarations.set(declaration.name.getText(parsed), statement);
const names = ['tileTransformTilesetRef', 'tileTransformOriginalRef', 'tileTransformFallbackRef', ...['tileTransformRegistrationLeasesRef', 'tileTransformRegistrationLease'].filter(name => declarations.has(name)), 'registerTileTransformFallback', 'registerTileTransformOriginal', 'tileTransformFocus'];
const statements = names.map(name => { const node = declarations.get(name); if (!node) throw new Error(`Missing actual registration declaration ${name}`); return node.getText(parsed); });
const selector = canvas.body.statements.find(statement => ts.isExpressionStatement(statement) && statement.getText(parsed).startsWith('useLayoutEffect(') && statement.getText(parsed).includes('tileTransformFallbackRef.current = tileTransformPickerVisible ?'));
if (!selector) throw new Error('Missing actual transform fallback selector');
const layoutIndex = statements.length - 1; statements.splice(layoutIndex, 0, selector.getText(parsed));
const code = ts.transpileModule(`function Registrations({ document, tilemap, tool, terrainTileset, tileTransformPickerVisible }) { ${statements.join('\n')} return { tileTransformTilesetRef, tileTransformOriginalRef, tileTransformFallbackRef, registerTileTransformFallback, registerTileTransformOriginal, tileTransformFocus }; }`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
type Role = 'tileset' | 'original';
const roles: Role[] = ['tileset', 'original'];

function fixture() {
  const dom: any = { body: {}, activeElement: undefined, hasFocus: () => true }; dom.activeElement = dom.body;
  const native = (name: string) => { const element = { name, isConnected: true, ownerDocument: dom, matches: () => false, focus: vi.fn(() => { dom.activeElement = element; }), scrollIntoView: vi.fn() }; return element; };
  const react = { useRef: (initial: any) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
    useCallback: (callback: any, deps: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous && previous.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return previous.callback; hooks.values[index] = { deps: [...deps], callback }; return callback; },
    useLayoutEffect: (setup: () => void) => { hooks.cursor++; hooks.effects.push(setup); } };
  const route = runInNewContext(code + '\nRegistrations;', { ...react, useRetiredInputFocus }) as (props: any) => any;
  let props = { document: { id: 'document' }, tilemap: { id: 'map' }, tool: 'pencil', terrainTileset: { id: 'tileset' }, tileTransformPickerVisible: false }, current: any;
  const render = () => { hooks.cursor = 0; current = route(props); return current; };
  const flush = () => hooks.effects.splice(0).forEach(effect => effect());
  render();
  return { dom, native, render, flush, current: () => current,
    callback: (role: Role, view = current) => role === 'tileset' ? view.registerTileTransformFallback : view.registerTileTransformOriginal,
    ref: (role: Role) => role === 'tileset' ? current.tileTransformTilesetRef : current.tileTransformOriginalRef,
    scopeChange: () => { props = { ...props, document: { id: 'other-document' } }; render(); },
    visible: (value: boolean) => { props = { ...props, tileTransformPickerVisible: value }; render(); },
  };
}
describe('projected tile-transform parent registration cleanup ownership', () => {
  it.each(roles.flatMap(role => ['same source', 'replacement source', 'scope change'].map(mode => [role, mode] as const)))('keeps renewed %s after older cleanup across %s', (role, mode) => {
    const f = fixture(), original = f.native('original'), old = f.callback(role); old(original);
    if (mode === 'scope change') f.scopeChange(); else f.render();
    const target = mode === 'same source' ? original : f.native('current'); f.callback(role)(target); old(null);
    expect(f.ref(role).current).toBe(target); expect(target.focus).not.toHaveBeenCalled(); expect(target.scrollIntoView).not.toHaveBeenCalled();
  });

  it.each(roles)('retains renewed %s for actual controlled retired-input recovery after older cleanup', role => {
    const f = fixture(); f.visible(role === 'original'); const old = f.callback(role), prior = f.native('prior fallback'), focused = f.native('retired control'); old(prior); f.flush();
    f.dom.activeElement = focused; f.current().tileTransformFocus.onFocus({ currentTarget: focused });
    focused.isConnected = false; f.dom.activeElement = f.dom.body; f.render(); const target = f.native('current fallback'); f.callback(role)(target); old(null); f.flush();
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); expect(f.dom.activeElement).toBe(target);
  });

  it.each(roles)('preserves ordinary %s registration and current cleanup without focus', role => {
    const f = fixture(), target = f.native('current'), callback = f.callback(role); callback(target); expect(f.ref(role).current).toBe(target); callback(null); expect(f.ref(role).current).toBeNull(); expect(target.focus).not.toHaveBeenCalled();
  });
  it('keeps tileset and Original registrations independent', () => {
    const f = fixture(), select = f.native('tileset'), original = f.native('Original'); f.callback('tileset')(select); f.callback('original')(original); f.callback('tileset')(null);
    expect(f.ref('tileset').current).toBeNull(); expect(f.ref('original').current).toBe(original); expect(original.focus).not.toHaveBeenCalled();
  });
  it('retains the exact visibility-based fallback selector', () => {
    const f = fixture(), select = f.native('tileset'), original = f.native('Original'); f.callback('tileset')(select); f.callback('original')(original); f.flush(); expect(f.current().tileTransformFallbackRef.current).toBe(select);
    f.visible(true); f.callback('tileset')(select); f.callback('original')(original); f.flush(); expect(f.current().tileTransformFallbackRef.current).toBe(original); expect(select.focus).not.toHaveBeenCalled(); expect(original.focus).not.toHaveBeenCalled();
  });
});
