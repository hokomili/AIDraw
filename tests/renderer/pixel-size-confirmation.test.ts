import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPixelDocument } from '@aidraw/core';
import { PixelCanvasSizeControls, PixelCanvasSizeEditor } from '../../src/renderer/components/PixelProjectSizing';
import { pixelCanvasSizeEditorKey } from '../../src/renderer/pixel-project-sizing';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  if (!value?.props) return [];
  if (value.type === PixelCanvasSizeControls) return descendants(PixelCanvasSizeControls(value.props));
  return [value, ...descendants(value.props.children)];
}
const flush = async () => { for (let index = 0; index < 6; index++) await Promise.resolve(); };
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const onResize = vi.fn(() => new Promise<boolean>((done, fail) => { resolve = done; reject = fail; }));
  const render = () => {
    hooks.cursor = 0; const elements = descendants(PixelCanvasSizeEditor({ sprite, onResize }));
    return { width: elements.find((element) => element.props['aria-label'] === 'Sprite canvas width')!.props, height: elements.find((element) => element.props['aria-label'] === 'Sprite canvas height')!.props, resize: elements.find((element) => element.type === 'button')!.props, error: elements.find((element) => element.props.role === 'alert')?.props.children };
  };
  return { render, onResize, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}
describe('sprite size draft confirmation', () => {
  it.each(['refused', 'uncertain'])('retains the Resize keyboard stop through pending %s work', async (outcome) => {
    const f=fixture();f.render().width.onChange({target:{value:'0032.4'}});f.render().resize.onClick({currentTarget:undefined});expect(f.render().resize.disabled).toBeUndefined();expect(f.render().resize['aria-disabled']).toBe(true);
    if(outcome==='uncertain')f.reject();else f.resolve(false);await flush();expect(f.render().width.value).toBe('0032.4');expect(f.render().resize['aria-disabled']).toBe(false);expect(f.onResize).toHaveBeenCalledOnce();
  });
  it('keeps the unchanged Resize keyboard stop reachable and inert', () => {const f=fixture();const controls=f.render();expect(controls.resize.disabled).toBeUndefined();expect(controls.resize['aria-disabled']).toBe(true);const writes=hooks.writes;controls.resize.onClick({currentTarget:undefined});expect(hooks.writes).toBe(writes);expect(f.onResize).not.toHaveBeenCalled();});
  it('keeps a confirmed source busy until its dimension-based replacement', async () => {const f=fixture();f.render().width.onChange({target:{value:'32'}});const controls=f.render();controls.resize.onClick({currentTarget:undefined});f.resolve(true);await flush();const accepted=f.render();expect(accepted.width.value).toBe('32');expect(accepted.width.readOnly).toBe(true);const writes=hooks.writes;accepted.resize.onClick({currentTarget:undefined});controls.width.onChange({target:{value:'24'}});expect(hooks.writes).toBe(writes);expect(f.onResize).toHaveBeenCalledOnce();});

  it('submits current pre-repaint text once and keeps raw draft until confirmation', async () => {
    const f = fixture(); f.render().width.onChange({ target: { value: '32' } }); const controls = f.render();
    controls.width.onChange({ target: { value: '0035.4' } }); controls.resize.onClick({currentTarget:undefined}); controls.resize.onClick({currentTarget:undefined});
    expect(f.onResize).toHaveBeenCalledExactlyOnceWith(35, 64); expect(f.render().width.value).toBe('0035.4'); expect(f.render().width.readOnly).toBe(true);
    controls.height.onChange({ target: { value: '20' } }); expect(f.render().height.value).toBe('64');
    f.resolve(true); await flush(); expect(f.render().width.value).toBe('35'); expect(f.render().width.readOnly).toBe(true);
  });

  it('retains refused drafts and permits only an explicit retry', async () => {
    const f = fixture(); f.render().width.onChange({ target: { value: '0032.4' } }); f.render().resize.onClick({currentTarget:undefined});
    f.resolve(false); await flush(); expect(f.render().width.value).toBe('0032.4'); expect(f.render().error).toMatch(/not applied/i); expect(f.onResize).toHaveBeenCalledOnce();
    f.render().resize.onClick({currentTarget:undefined}); f.resolve(true); await flush(); expect(f.onResize).toHaveBeenCalledTimes(2); expect(f.render().width.value).toBe('32');
  });

  it('contains uncertain replies and retires controls and completion after unmount', async () => {
    const f = fixture(); f.render().width.onChange({ target: { value: '32' } }); f.render().resize.onClick({currentTarget:undefined});
    f.reject(); await flush(); expect(f.render().error).toMatch(/could not be confirmed/i); expect(f.onResize).toHaveBeenCalledOnce();
    const controls = f.render(); controls.resize.onClick({currentTarget:undefined}); hooks.cleanups.forEach((cleanup) => cleanup()); const writes = hooks.writes;
    controls.width.onChange({ target: { value: '12' } }); controls.resize.onClick({currentTarget:undefined}); f.resolve(true); await flush();
    expect(f.onResize).toHaveBeenCalledTimes(2); expect(hooks.writes).toBe(writes);
  });

  it('gives cloned sprite IDs in separate documents independent drafts', () => {
    const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); let expression = '';
    const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'PixelCanvasSizeEditor') expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
    const key = (id: string) => (runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, PixelCanvasSizeEditor, pixelCanvasSizeEditorKey, spriteResizeButton: {current:null}, spriteResizeDraft: {current:{version:0}}, document: { id }, asset: { id: 'same', width: 64, height: 64 } }) as ReactElement).key;
    expect(key('first')).not.toBe(key('second'));
  });
});
