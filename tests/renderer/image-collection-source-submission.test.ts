import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite, createPixelTileset } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImageCollectionSourceDialog } from '../../src/renderer/components/ImageCollectionSourceDialog';
import { createImageCollectionSourceOpening, type ImageCollectionSourceOpening } from '../../src/renderer/image-collection-source-opening';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown, deps: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (!old || !deps.every((value, i) => Object.is(value, old.deps[i]))) hooks.values[index] = { value: callback, deps: [...deps] }; return hooks.values[index].value; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (old && deps.every((value, i) => Object.is(value, old[i]))) return; hooks.values[index] = [...deps]; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; vi.unstubAllGlobals(); });
const modes = ['create', 'append', 'replace', 'remove'] as const;
function fixture(mode: ImageCollectionSourceOpening['mode']) {
  const document = createPixelDocument('project'), sprites = [createPixelSprite('Stone', 8, 12), createPixelSprite('Grass', 19, 5), createPixelSprite('Arch', 6, 14), createPixelSprite('New source', 30, 9), createPixelSprite('Alternative source', 6, 6)];
  const collection = createPixelTileset('Sparse collection', sprites[0].id, 19, 14, 2, 1); collection.spriteAssetId = undefined; collection.rows = 0;
  collection.tiles = Object.fromEntries([0, 3, 7].map((id, i) => [id, { id, sourceX: 0, sourceY: 0, imageAssetId: sprites[i].id, probability: 1, animation: [], collisions: [], properties: {} }]));
  document.assetIds = [...sprites.map(sprite => sprite.id), collection.id]; document.pixelAssets = Object.fromEntries([...sprites, collection].map(asset => [asset.id, asset])); document.activeAssetId = collection.id;
  const opening = createImageCollectionSourceOpening(document, mode, { tileset: mode === 'create' ? undefined : collection, tileId: 3 });
  return { opening, currentDocument: document, currentTilesetId: mode === 'create' ? undefined : collection.id, onSubmit: vi.fn(async () => true), onClose: vi.fn() };
}
function render(props: Parameters<typeof ImageCollectionSourceDialog>[0]) {
  hooks.cursor = 0; const tree = ImageCollectionSourceDialog(props), elements: ReactElement<any>[] = [];
  const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } }; visit(tree);
  const find = (predicate: (element: ReactElement<any>) => boolean) => elements.find(predicate)?.props;
  const sources = elements.filter(element => element.type === 'input' && element.props.name === 'image-collection-source').map(element => element.props);
  return { submit: (event: Record<string, unknown> = {}) => find(element => element.type === 'form')!.onSubmit({ preventDefault: vi.fn(), ...event }), action: find(element => element.type === 'button' && element.props.type === 'submit')!, sources,
    name: find(element => element.type === 'input' && element.props.maxLength === 200), confirm: find(element => element.type === 'input' && element.props.type === 'checkbox' && !element.props.name), close: tree.props.onClose as () => void };
}
function prepare(props: ReturnType<typeof fixture>) {
  const initial = render(props); if (props.opening.mode !== 'remove') initial.sources[3].onChange();
  const selected = render(props); if (selected.confirm) selected.confirm.onChange({ currentTarget: { checked: true } }); return render(props);
}
function deferred() { let resolve!: (value: boolean) => void, reject!: (error: Error) => void; const promise = new Promise<boolean>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

describe('image-collection source action admission', () => {
  it.each(modes)('keeps ready %s as an enabled control', mode => { const props = fixture(mode), view = prepare(props); expect(view.action.disabled).not.toBe(true); expect(view.action['aria-disabled']).not.toBe(true); });
  it.each(modes)('keeps pending %s keyboard reachable and serializes activation', async mode => {
    const props = fixture(mode), work = deferred(); props.onSubmit.mockImplementation(() => work.promise); const ready = prepare(props); ready.submit(); const pending = render(props);
    expect(pending.action.disabled).not.toBe(true); expect(pending.action['aria-disabled']).toBe(true); pending.submit(); expect(props.onSubmit).toHaveBeenCalledOnce(); work.resolve(false); await flush(); expect(render(props).action['aria-disabled']).not.toBe(true);
  });
  it.each(modes)('keeps unavailable %s reachable without forwarding it', mode => {
    const props = fixture(mode); let view = render(props);
    if (mode === 'create') { view = prepare(props); view.name.onChange({ target: { value: '   ' } }); }
    else if (mode === 'replace') { view.sources[3].onChange(); }
    view = render(props); expect(view.action.disabled).not.toBe(true); expect(view.action['aria-disabled']).toBe(true); view.submit(); expect(props.onSubmit).not.toHaveBeenCalled();
  });
  it.each(modes)('serializes %s before React paints its pending state', async mode => {
    const props = fixture(mode), work = deferred(); props.onSubmit.mockImplementation(() => work.promise); const ready = prepare(props); ready.submit(); ready.submit(); expect(props.onSubmit).toHaveBeenCalledOnce(); work.resolve(false); await flush();
  });
  it('creates from the latest name and authored-order choices before repaint', () => {
    const props = fixture('create'), view = render(props); view.name.onChange({ target: { value: '  Dialogue tiles  ' } }); view.sources[3].onChange(); view.sources[0].onChange(); view.submit();
    expect(props.onSubmit).toHaveBeenCalledExactlyOnceWith(props.opening, { name: 'Dialogue tiles', sourceIds: [props.opening.choices[0].id, props.opening.choices[3].id] });
  });
  it('rejects a newly emptied name before repaint instead of using its old value', () => {
    const props = fixture('create'), ready = prepare(props); ready.name.onChange({ target: { value: '  ' } }); ready.submit(); expect(props.onSubmit).not.toHaveBeenCalled();
  });
  it('requires fresh replacement confirmation after a source change before repaint', () => {
    const props = fixture('replace'), ready = prepare(props); ready.sources[4].onChange(); ready.submit(); expect(props.onSubmit).not.toHaveBeenCalled();
  });
  it.each(['confirmed', 'refused', 'uncertain'])('contains a late %s result after close', async outcome => {
    const props = fixture('append'), work = deferred(); props.onSubmit.mockImplementation(() => work.promise); const ready = prepare(props); ready.submit(); ready.close(); const writes = hooks.writes;
    if (outcome === 'uncertain') work.reject(new Error('Reply uncertain')); else work.resolve(outcome === 'confirmed'); await flush(); expect(props.onClose).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes);
  });
  it.each(modes)('retires %s draft and submit callbacks immediately on close', mode => {
    const props = fixture(mode), ready = prepare(props); ready.close(); const writes = hooks.writes; ready.name?.onChange({ target: { value: 'Retired input' } }); ready.sources[3]?.onChange(); ready.confirm?.onChange({ currentTarget: { checked: false } }); ready.submit(); ready.close();
    expect(props.onSubmit).not.toHaveBeenCalled(); expect(props.onClose).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes);
  });
  function focusedForm(view: ReturnType<typeof render>, type: string) {
    class Input { type = type; form: unknown; }
    vi.stubGlobal('HTMLInputElement', Input);
    const input = new Input(); const form = { isConnected: true, ownerDocument: { activeElement: input as unknown } }; input.form = form;
    const button = { isConnected: true, form: form as unknown, focus: vi.fn() }; view.action.ref.current = button;
    return { input, form, button };
  }
  it.each([
    { mode: 'create' as const, type: 'checkbox' }, { mode: 'append' as const, type: 'radio' },
    { mode: 'replace' as const, type: 'radio' }, { mode: 'replace' as const, type: 'checkbox' }, { mode: 'remove' as const, type: 'checkbox' },
  ])('hands current $mode $type focus to its submit button before pending input disables', async ({ mode, type }) => {
    const props = fixture(mode), before = structuredClone(props.currentDocument), work = deferred(); props.onSubmit.mockImplementation(() => work.promise); const ready = prepare(props), f = focusedForm(ready, type);
    ready.submit({ currentTarget: f.form }); expect(f.button.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(props.onSubmit).toHaveBeenCalledOnce();
    expect(render(props).action['aria-disabled']).toBe(true); work.resolve(false); await flush(); expect(f.button.focus).toHaveBeenCalledOnce(); expect(props.currentDocument).toEqual(before);
  });
  it.each(['text input', 'another control', 'foreign form', 'detached form', 'foreign button', 'detached button'])('does not hand off %s focus', async condition => {
    const props = fixture('create'), work = deferred(); props.onSubmit.mockImplementation(() => work.promise); const ready = prepare(props), f = focusedForm(ready, 'checkbox');
    if (condition === 'text input') f.input.type = 'text';
    if (condition === 'another control') f.form.ownerDocument.activeElement = {};
    if (condition === 'foreign form') f.input.form = {};
    if (condition === 'detached form') f.form.isConnected = false;
    if (condition === 'foreign button') f.button.form = {};
    if (condition === 'detached button') f.button.isConnected = false;
    ready.submit({ currentTarget: f.form }); expect(f.button.focus).not.toHaveBeenCalled(); expect(props.onSubmit).toHaveBeenCalledOnce(); work.resolve(false); await flush(); expect(f.button.focus).not.toHaveBeenCalled();
  });
  it('retains source focus when the latest name refuses submission', () => {
    const props = fixture('create'), ready = prepare(props), f = focusedForm(ready, 'checkbox'); ready.name.onChange({ target: { value: '   ' } });
    ready.submit({ currentTarget: f.form }); expect(f.button.focus).not.toHaveBeenCalled(); expect(props.onSubmit).not.toHaveBeenCalled();
  });
});
