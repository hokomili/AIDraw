import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileVariantSeedControl } from '../../src/renderer/components/TileVariantSeedControl';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps?: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && deps && deps.length === previous.deps?.length && deps.every((value, at) => Object.is(value, previous.deps[at]))) return; hooks.values[index] = { deps }; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const key = (key: string, extra: Record<string, unknown> = {}) => ({ key, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra });
function fixture() {
  let seed = 7; let sourceRevision = 0; let resolve!: (value: boolean) => void;
  const original = vi.fn(() => new Promise<boolean>((done) => { resolve = done; })); const newer = vi.fn(async () => true); let onSeedBlur = original;
  const onNewStroke = vi.fn(() => new Promise<boolean>((done) => { resolve = done; }));
  const inputSource = { isConnected: true, value: '' };
  const render = () => { hooks.cursor = 0; const elements = descendants(TileVariantSeedControl({ group: 'ground', candidateCount: 2, seed, sourceRevision, onSeedBlur, onNewStroke })); const input = elements.find((element) => element.type === 'input')!.props; input.ref?.(inputSource); const nativeInput = { ...input, onChange: (event: any) => { inputSource.value = event.currentTarget?.value ?? event.target?.value ?? inputSource.value; input.onChange({ ...event, currentTarget: inputSource }); }, onBlur: (event?: any) => input.onBlur({ ...event, currentTarget: inputSource }), onKeyDown: (event: any) => input.onKeyDown({ ...event, currentTarget: inputSource }) }; return { input: nativeInput, button: elements.find((element) => element.type === 'button')!.props, error: elements.find((element) => element.props.role === 'alert')?.props.children }; };
  const change = (value: string) => render().input.onChange?.({ target: { value }, currentTarget: { value } });
  return { render, change, original, newer, onNewStroke, resolve: (value: boolean) => resolve(value), setSource: (value: number, revision: number) => { seed = value; sourceRevision = revision; render(); }, refresh: () => { seed = 19; sourceRevision = 1; onSeedBlur = newer; } };
}
describe('tile variant seed confirmation', () => {
  it('keeps complete signed draft and serializes blur with New stroke before repaint', async () => {
    const f = fixture(); const oldButton = f.render().button; f.change('-27.9'); const input = f.render().input;
    input.onBlur({ target: { value: '-27.9' } }); input.onBlur({ target: { value: '-27.9' } }); oldButton.onClick();
    expect(f.original).toHaveBeenCalledExactlyOnceWith(-27); expect(f.onNewStroke).not.toHaveBeenCalled(); expect(f.render().input.readOnly).toBe(true); expect(f.render().input.value).toBe('-27.9');
    f.resolve(false); await flush(); expect(f.render().error).toMatch(/not applied/); expect(f.render().button['aria-disabled']).toBe(true); expect(f.render().input.value).toBe('-27.9');
  });

  it('retains the original source through refresh, then Escape deliberately resets to the current seed', async () => {
    const f = fixture(); f.change('-27.9'); f.refresh(); f.render().input.onBlur({ target: { value: '-27.9' } });
    expect(f.original).toHaveBeenCalledExactlyOnceWith(-27); expect(f.newer).not.toHaveBeenCalled(); f.resolve(false); await flush();
    f.render().input.onKeyDown(key('Escape')); expect(f.render().input.value).toBe(19); expect(f.render().button['aria-disabled']).toBe(false);
  });

  it('serializes New stroke and holds draft input while pending, then retires unmounted completion', async () => {
    const f = fixture(); const controls = f.render(); controls.button.onClick(); controls.button.onClick(); expect(f.onNewStroke).toHaveBeenCalledOnce(); expect(f.render().input.readOnly).toBe(true);
    controls.input.onChange({ currentTarget: { value: '22' } }); expect(f.render().input.value).toBe(7);
    hooks.cleanups.forEach((cleanup) => cleanup()); const writes = hooks.writes; f.resolve(true); await flush(); controls.input.onChange({ currentTarget: { value: '13' } }); controls.button.onClick(); expect(f.onNewStroke).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes);
  });

  it('contains uncertain New stroke results and requires another explicit action', async () => {
    const f = fixture(); f.onNewStroke.mockRejectedValueOnce(new Error('Reply missing')); f.render().button.onClick(); await flush();
    expect(f.render().error).toMatch(/could not be confirmed/); expect(f.onNewStroke).toHaveBeenCalledOnce(); expect(f.render().button['aria-disabled']).toBe(false);
    f.render().button.onClick(); f.resolve(false); await flush(); expect(f.render().error).toMatch(/not applied/); expect(f.onNewStroke).toHaveBeenCalledTimes(2);
  });

  it('confirms Enter with truncation and keeps normalized no-ops out of history', async () => {
    const f = fixture(); f.change('7.9'); f.render().input.onKeyDown(key('Enter')); expect(f.original).not.toHaveBeenCalled(); expect(f.render().input.value).toBe(7); expect(f.render().button['aria-disabled']).toBe(false);
    f.change(''); const composing = key('Enter', { nativeEvent: { isComposing: true } }); f.render().input.onKeyDown(composing); expect(composing.preventDefault).not.toHaveBeenCalled(); expect(f.original).not.toHaveBeenCalled();
    const enter = key('Enter'); f.render().input.onKeyDown(enter); expect(enter.preventDefault).toHaveBeenCalledOnce(); expect(f.original).toHaveBeenCalledExactlyOnceWith(0); f.resolve(true); await flush(); expect(f.render().button['aria-disabled']).toBe(true); f.setSource(0, 1); expect(f.render().button['aria-disabled']).toBe(false); expect(f.render().error).toBeUndefined();
  });

  it('keeps a seed draft mounted across seed updates and isolates separate document/map targets', () => {
    const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); let expression = ''; let changeSeed = '';
    const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'TileVariantSeedControl') expression = node.getText(parsed); if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'changeVariantSeed') changeSeed = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
    const evaluate = (code: string, scope: object) => runInNewContext(ts.transpileModule(`(${code})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, scope);
    const identity = (id: string, mapId: string, seed: number) => (evaluate(expression, { React: { createElement }, TileVariantSeedControl, document: { id }, tilemap: { id: mapId }, variantSeed: seed, selectedVariantGroup: 'ground', selectedVariantCount: 2 }) as ReactElement).key;
    expect(identity('a', 'map', 7)).toBe(identity('a', 'map', 19)); expect(identity('a', 'map', 7)).not.toBe(identity('b', 'map', 7)); expect(identity('a', 'map', 7)).not.toBe(identity('a', 'other', 7));
    const apply = vi.fn(async () => false); const map = { id: 'map', revision: 4, properties: { keep: 'same' } }; const callback = evaluate(changeSeed, { tilemap: map, document: { revision: 9 }, variantSeed: 7, TILE_VARIANT_SEED_PROPERTY: 'aidraw:variantSeed', structuredClone, apply });
    expect(callback(12, 'seed')).toBeInstanceOf(Promise); expect(apply).toHaveBeenCalledWith('seed', [{ kind: 'pixel.asset.replace', asset: { ...map, properties: { keep: 'same', 'aidraw:variantSeed': 12 } }, expectedRevision: 4 }], 9); expect(map.properties).toEqual({ keep: 'same' });
  });
});

describe('tile variant seed source adoption', () => {
  it('holds a confirmed New stroke until the source advances without admitting a retained repeat', async () => {
    const f = fixture(); const original = f.render().button; original.onClick(); f.resolve(true); await flush();
    expect(f.render().input.readOnly).toBe(true); expect(f.render().button['aria-disabled']).toBe(true); original.onClick(); expect(f.onNewStroke).toHaveBeenCalledOnce();
    f.setSource(19, 1); expect(f.render().input.readOnly).toBe(false); expect(f.render().input.value).toBe(19); expect(f.render().button['aria-disabled']).toBe(false); expect(f.render().error).toBeUndefined();
  });

  it('holds confirmed field editing and New stroke during the same source-publication gap', async () => {
    const f = fixture(); f.change('-27.9'); f.render().input.onKeyDown(key('Enter')); f.resolve(true); await flush();
    expect(f.original).toHaveBeenCalledExactlyOnceWith(-27); expect(f.render().input.readOnly).toBe(true); f.render().button.onClick(); f.change('22'); expect(f.onNewStroke).not.toHaveBeenCalled(); expect(f.render().input.value).not.toBe('22');
    f.setSource(-27, 1); expect(f.render().input.readOnly).toBe(false); expect(f.render().input.value).toBe(-27); expect(f.render().error).toBeUndefined();
  });

  it('releases an advanced map revision even when a newer source restores the original seed', async () => {
    const f = fixture(); f.render().button.onClick(); f.resolve(true); await flush(); expect(f.render().input.readOnly).toBe(true);
    f.setSource(7, 2); expect(f.render().input.readOnly).toBe(false); expect(f.render().input.value).toBe(7); expect(f.onNewStroke).toHaveBeenCalledOnce();
    f.render().button.onClick(); expect(f.onNewStroke).toHaveBeenCalledTimes(2); f.resolve(false); await flush(); expect(f.render().error).toMatch(/not applied/);
  });

  it('keeps the reply lane pending when source publication comes first, then releases once', async () => {
    const f = fixture(); f.render().button.onClick(); f.setSource(19, 1); expect(f.render().input.readOnly).toBe(true); f.render().button.onClick(); expect(f.onNewStroke).toHaveBeenCalledOnce();
    f.resolve(true); await flush(); expect(f.render().input.readOnly).toBe(false); expect(f.render().input.value).toBe(19); expect(f.render().error).toBeUndefined();
  });

  it('retires an already-confirmed waiting source without writes or retained activation', async () => {
    const f = fixture(); const controls = f.render(); controls.button.onClick(); f.resolve(true); await flush(); expect(f.render().input.readOnly).toBe(true);
    hooks.cleanups.forEach((cleanup) => cleanup()); const writes = hooks.writes; controls.button.onClick(); controls.input.onChange({ currentTarget: { value: '22' } }); await flush(); expect(f.onNewStroke).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes);
  });
});
