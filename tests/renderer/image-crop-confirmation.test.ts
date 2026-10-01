import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, type ImageObject } from '@aidraw/core';
import { ImageCropFields } from '../../src/renderer/components/ImageCropFields';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const submit = () => ({ preventDefault: vi.fn() });
function fixture() {
  const time = nowIso(); const object: ImageObject = { id: 'image', revision: 0, name: 'Image', createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, layerId: 'layer', visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM }, type: 'image', assetId: 'asset', width: 100, height: 50, sourceWidth: 400, sourceHeight: 200, filters: [] };
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void; const onApply = vi.fn<(object: ImageObject) => Promise<boolean>>(() => new Promise((done, fail) => { resolve = done; reject = fail; }));
  const render = (source = object, commit = onApply) => { hooks.cursor = 0; const elements = descendants(ImageCropFields({ object: source, onApply: commit })); return { inputs: elements.filter((element) => element.type === 'input').map((element) => element.props), form: elements.find((element) => element.type === 'form')!.props, error: elements.find((element) => element.props.role === 'alert')?.props.children, apply: elements.find((element) => element.type === 'button' && element.props.type === 'submit')!.props, reset: elements.find((element) => element.type === 'button' && element.props.children === 'Reset crop draft')?.props }; };
  return { object, onApply, render, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}
describe('image crop confirmation and source drafts', () => {
  it.each(['refused','uncertain'])('retains pending crop action keyboard stops through %s settlement',async outcome=>{const f=fixture();f.render().inputs[2].onChange({target:{value:'00300.5'}});const view=f.render();view.form.onSubmit(submit());for(const action of [f.render().apply,f.render().reset]){expect(action.disabled).toBeUndefined();expect(action['aria-disabled']).toBe(true);}const writes=hooks.writes;view.form.onSubmit(submit());view.reset!.onClick();expect(hooks.writes).toBe(writes);if(outcome==='uncertain')f.reject();else f.resolve(false);await flush();expect(f.render().inputs[2].value).toBe('00300.5');expect(f.render().apply['aria-disabled']).toBe(false);expect(f.onApply).toHaveBeenCalledOnce();});
  it('keeps cleared Reset reachable and repeated saved callbacks inert',()=>{const f=fixture();f.render().inputs[2].onChange({target:{value:'300'}});const reset=f.render().reset!;reset.onClick();expect(f.render().reset!.disabled).toBeUndefined();expect(f.render().reset!['aria-disabled']).toBe(true);const writes=hooks.writes;reset.onClick();f.render().reset!.onClick();expect(hooks.writes).toBe(writes);expect(f.onApply).not.toHaveBeenCalled();});
  it('keeps pristine crop actions reachable and inert',()=>{const f=fixture(),view=f.render();for(const action of [view.apply,view.reset]){expect(action!.disabled).toBeUndefined();expect(action!['aria-disabled']).toBe(true);}const writes=hooks.writes;view.form.onSubmit(submit());view.reset!.onClick();expect(hooks.writes).toBe(writes);expect(f.onApply).not.toHaveBeenCalled();});
  it('retains cleared Apply after true confirmation and guards later submission',async()=>{const f=fixture();f.render().inputs[2].onChange({target:{value:'300'}});f.render().form.onSubmit(submit());f.resolve(true);await flush();expect(f.render().apply.disabled).toBeUndefined();expect(f.render().apply['aria-disabled']).toBe(true);const writes=hooks.writes;f.render().form.onSubmit(submit());expect(hooks.writes).toBe(writes);expect(f.onApply).toHaveBeenCalledOnce();});
  it('retains unchanged numeric Apply without creating history',async()=>{const f=fixture();f.render().inputs[2].onChange({target:{value:'0400'}});f.render().form.onSubmit(submit());await flush();expect(f.render().apply.disabled).toBeUndefined();expect(f.render().apply['aria-disabled']).toBe(true);expect(f.render().inputs[2].value).toBe('400');expect(f.onApply).not.toHaveBeenCalled();});

  it('reads all latest fields once before repaint, retaining refused fractional text', async () => {
    const f = fixture(); const form = f.render().form; f.render().inputs[0].onChange({ target: { value: '50.25' } }); f.render().inputs[2].onChange({ target: { value: '00300.5' } }); form.onSubmit(submit()); form.onSubmit(submit());
    expect(f.onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ crop: { x: 50.25, y: 0, width: 300.5, height: 200 }, width: 75.125 })); expect(f.render().inputs[2].readOnly).toBe(true);
    f.resolve(false); await flush(); expect(f.render().inputs[2].value).toBe('00300.5'); expect(f.render().error).toMatch(/not applied/i);
  });

  it('keeps original image geometry and callback through refresh until explicit Reset', async () => {
    const f = fixture(); f.render().inputs[2].onChange({ target: { value: '200' } }); const newer = { ...f.object, revision: 1, width: 80 }; const commit = vi.fn<(object: ImageObject) => Promise<boolean>>(async () => true);
    f.render(newer, commit).form.onSubmit(submit()); expect(f.onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ width: 50, crop: { x: 0, y: 0, width: 200, height: 200 } })); expect(commit).not.toHaveBeenCalled();
    f.resolve(false); await flush(); f.render(newer, commit).reset!.onClick(); expect(f.render(newer, commit).inputs[2].value).toBe('400');
    f.render(newer, commit).inputs[2].onChange({ target: { value: '200' } }); f.render(newer, commit).form.onSubmit(submit()); await flush(); expect(commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ width: 40 }));
  });

  it('validates before submission, contains uncertain replies and retires unmounted controls', async () => {
    const f = fixture(); f.render().inputs[2].onChange({ target: { value: '' } }); f.render().form.onSubmit(submit()); expect(f.onApply).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/finite/);
    f.render().inputs[2].onChange({ target: { value: '200' } }); f.render().form.onSubmit(submit()); f.reject(); await flush(); expect(f.render().error).toMatch(/could not be confirmed/i);
    const view = f.render(); view.form.onSubmit(submit()); hooks.cleanups.forEach((cleanup) => cleanup()); const writes = hooks.writes; f.resolve(true); await flush(); view.form.onSubmit(submit()); expect(hooks.writes).toBe(writes); expect(f.onApply).toHaveBeenCalledTimes(2);
  });

  it('does not create history for pristine or numerically unchanged crop fields', async () => {
    const f = fixture(); f.render().form.onSubmit(submit()); f.render().inputs[2].onChange({ target: { value: '0400' } }); f.render().form.onSubmit(submit()); await flush();
    expect(f.onApply).not.toHaveBeenCalled(); expect(f.render().inputs[2].value).toBe('400'); expect(f.render().error).toBeUndefined();
  });

  it('keeps revisions mounted and separates documents carrying the same image identity', () => {
    const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); let expression = '';
    const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'ImageCropFields') expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
    const key = (id: string, revision: number) => (runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, ImageCropFields, document: { id }, object: { id: 'image', revision } }) as ReactElement).key;
    expect(key('first', 0)).toBe(key('first', 1)); expect(key('first', 0)).not.toBe(key('second', 0));
  });
});
