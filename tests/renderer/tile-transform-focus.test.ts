import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { focusPanelTriggerOnClose } from '../../src/renderer/disclosure-focus';
import { createPixelDocument, createPixelTileset, type PixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileTransformChoiceControl, TileTransformPicker } from '../../src/renderer/components/TileTransformPicker';
import { TILE_TRANSFORM_CHOICES } from '../../src/common/tile-transform-options';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void | (() => void))[], cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useLayoutEffect: (effect: () => void, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (!previous || deps.some((value, i) => value !== previous[i])) hooks.effects.push(effect);
    hooks.values[index] = deps;
  },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []; });

function fixture(selectedAvailable = true) {
  const document = createPixelDocument('sprite', 'Transforms');
  const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const tileset = createPixelTileset('Atlas', sprite.id, 8, 8, 2, 2);
  const onChange = vi.fn(); const onClose = vi.fn();
  const selected = { focus: vi.fn(), scrollIntoView: vi.fn() }; const first = { focus: vi.fn(), scrollIntoView: vi.fn() };
  const panel = { querySelector: vi.fn((selector: string) => selector.includes('[aria-pressed="true"]') ? selectedAvailable ? selected : null : first) };
  const props = { document, sprite, tileset, tileId: 0, value: { hFlip: false, vFlip: false, diagonal: false }, onChange, onClose };
  const render = () => { hooks.cursor = 0; const tree = TileTransformPicker(props); if (tree.props.ref) tree.props.ref.current = panel; return tree.props; };
  const close = (root: any, event?: unknown) => root.children[0].props.children[1].props.onClick(event);
  const flush = () => hooks.effects.splice(0).forEach((effect) => { const cleanup = effect(); if (cleanup) hooks.cleanups.push(cleanup); });
  const root = render();
  const key = (key: string, overrides: Record<string, unknown> = {}) => {
    const event = { key, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
    root.onKeyDown?.(event); return event;
  };
  return { props, selected, first, onChange, onClose, render, flush, key, root, close: (event?: unknown) => close(root, event), unmount: () => hooks.cleanups.splice(0).forEach(cleanup => cleanup()) };
}
describe('tile transform popup keyboard focus', () => {
  it('focuses the selected available choice once on opening without changing it', () => {
    const f = fixture(); f.flush();
    expect(f.selected.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(f.selected.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    f.props.value = { hFlip: true, vFlip: false, diagonal: false }; f.render(); f.flush();
    expect(f.selected.focus).toHaveBeenCalledOnce(); expect(f.onChange).not.toHaveBeenCalled();
  });
  it('focuses an available choice when the selected transform is unavailable', () => {
    const f = fixture(false); f.flush(); expect(f.first.focus).toHaveBeenCalledOnce(); expect(f.selected.focus).not.toHaveBeenCalled(); expect(f.onChange).not.toHaveBeenCalled();
  });
  it('consumes plain Escape to close', () => {
    const f = fixture(); const event = f.key('Escape'); expect(f.onClose).toHaveBeenCalledOnce(); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });
  it('leaves handled, composing, modified and native button keys with their owner', () => {
    const f = fixture();
    for (const overrides of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      const event = f.key('Escape', overrides); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    }
    for (const name of ['Tab', 'Enter', ' ', 'ArrowRight']) expect(f.key(name).preventDefault).not.toHaveBeenCalled();
    expect(f.onClose).not.toHaveBeenCalled(); expect(f.onChange).not.toHaveBeenCalled();
  });
  it('wires explicit close to the original toolbar trigger', () => {
    const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
    const file = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); let callback: ts.Expression | undefined;
    const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(file) === 'closeTileTransformPicker') callback = node.initializer; ts.forEachChild(node, visit); }; visit(file);
    if (!callback) throw new Error('Missing transform close callback');
    const setTileTransformPickerOpen = vi.fn(); const focus = vi.fn();
    const dom = { hasFocus: () => true, activeElement: {} }; const origin = { isConnected: true, ownerDocument: dom, contains: (element: unknown) => element === dom.activeElement };
    const compiled = ts.transpileModule(`const callback = ${callback.getText(file)}; callback(origin);`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    runInNewContext(compiled, { origin, setTileTransformPickerOpen, tileTransformToggleRef: { current: { isConnected: true, ownerDocument: dom, disabled: false, focus } }, focusPanelTriggerOnClose });
    expect(setTileTransformPickerOpen).toHaveBeenCalledExactlyOnceWith(false); expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(source.includes('ref={tileTransformToggleRef}')).toBe(true); expect(source.includes('onClose={closeTileTransformPicker}')).toBe(true);
  });
});


describe('tile transform close source and retired key ownership', () => {
  it.each(['button', 'panel'])('forwards the %s close source to its parent', kind => {
    const f = fixture(), source = { isConnected: true };
    if (kind === 'button') f.close({ currentTarget: source }); else f.key('Escape', { currentTarget: source });
    expect(f.onClose).toHaveBeenCalledExactlyOnceWith(source); expect(f.onChange).not.toHaveBeenCalled();
  });
  it.each(['close', 'unmount'])('leaves a retained Escape unclaimed after %s', retirement => {
    const f = fixture(); f.flush(); if (retirement === 'close') f.close(); else f.unmount();
    const before = f.onClose.mock.calls.length, event = f.key('Escape');
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.onClose).toHaveBeenCalledTimes(before); expect(f.onChange).not.toHaveBeenCalled();
  });
  it.each(['close', 'unmount'])('refuses a retained close callback after %s', retirement => {
    const f = fixture(); f.flush(); if (retirement === 'close') f.close(); else f.unmount();
    const before = f.onClose.mock.calls.length; f.close({ currentTarget: { isConnected: false } });
    expect(f.onClose).toHaveBeenCalledTimes(before); expect(f.onChange).not.toHaveBeenCalled();
  });
});


describe('tile transform choice lifetime', () => {
  const flags = { hFlip: true, vFlip: false, diagonal: false };
  const choice = (root: any) => root.children[3].props.children.find((node: any) => node.props.choice.id === 'h').props.onSelect as (value: typeof flags) => void;
  it.each(['close', 'Escape', 'unmount'])('refuses a retained choice after %s', retirement => {
    const f = fixture(); f.flush(); const select = choice(f.root);
    if (retirement === 'close') f.close(); else if (retirement === 'Escape') f.key('Escape'); else f.unmount();
    select({ ...flags }); expect(f.onChange).not.toHaveBeenCalled();
  });
  it('admits a current choice with exact flags and keeps the picker open', () => {
    const f = fixture(); f.flush(); choice(f.root)({ ...flags });
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith(flags); expect(f.onClose).not.toHaveBeenCalled();
  });
  it('admits a retained choice within the same mounted lifetime after refresh', () => {
    const f = fixture(); f.flush(); const select = choice(f.root); f.props.value = { hFlip: false, vFlip: true, diagonal: false }; f.render(); f.flush(); select({ ...flags });
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith(flags); expect(f.onClose).not.toHaveBeenCalled(); expect(f.selected.focus).toHaveBeenCalledOnce();
  });
});


describe('tile transform committed choice scope', () => {
  const flags = { hFlip: true, vFlip: false, diagonal: false };
  const choice = (root: any) => root.children[3].props.children.find((node: any) => node.props.choice.id === 'h').props.onSelect as (value: typeof flags) => void;
  it.each(['document', 'map', 'tileset', 'tile', 'capabilities'])('refuses a retained choice after committed %s change', change => {
    const f = fixture(); f.flush(); const select = choice(f.root);
    if (change === 'document') f.props.document = { ...f.props.document, id: 'other-document' };
    else if (change === 'map') f.props.document = { ...f.props.document, activeAssetId: 'other-map' };
    else if (change === 'tileset') f.props.tileset = { ...f.props.tileset, id: 'other-tileset' };
    else if (change === 'tile') f.props.tileId = 1;
    else f.props.tileset = { ...f.props.tileset, transformations: { hFlip: false, vFlip: false, rotate: false } };
    f.render(); f.flush(); select({ ...flags }); expect(f.onChange).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
  });
  it('admits the refreshed current owner without refocusing', () => {
    const f = fixture(); f.flush(); f.props.tileId = 1; const current = f.render(); f.flush(); choice(current)({ ...flags });
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith(flags); expect(f.onClose).not.toHaveBeenCalled(); expect(f.selected.focus).toHaveBeenCalledOnce();
  });
  it('admits an older same-owner choice still permitted by current capabilities', () => {
    const f = fixture(); f.flush(); const select = choice(f.root); f.props.tileset = { ...f.props.tileset, transformations: { hFlip: true, vFlip: false, rotate: false } }; f.render(); f.flush(); select({ ...flags });
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith(flags); expect(f.onClose).not.toHaveBeenCalled();
  });
});


describe('tile transform focus recovery bindings', () => {
  it.each(['onFocus', 'onBlur'])('forwards native choice %s with the exact event', kind => {
    const props = { choice: TILE_TRANSFORM_CHOICES[1]!, active: false, disabled: false, onSelect: vi.fn(), onFocus: vi.fn(), onBlur: vi.fn() }, event = { currentTarget: {} };
    const button = TileTransformChoiceControl(props); button.props[kind]?.(event);
    expect(props[kind as 'onFocus' | 'onBlur']).toHaveBeenCalledExactlyOnceWith(event); expect(props.onSelect).not.toHaveBeenCalled();
  });
  it.each([{ target: 'choice', kind: 'onFocus' }, { target: 'choice', kind: 'onBlur' }, { target: 'close', kind: 'onFocus' }, { target: 'close', kind: 'onBlur' }])('forwards $target $kind to the current recovery owner', ({ target, kind }) => {
    const f = fixture(), onControlFocus = vi.fn(), onControlBlur = vi.fn(); Object.assign(f.props, { onControlFocus, onControlBlur }); const root = f.render();
    const props = target === 'choice' ? root.children[3].props.children[0].props : root.children[0].props.children[1].props, event = { currentTarget: {} }; props[kind]?.(event);
    expect(kind === 'onFocus' ? onControlFocus : onControlBlur).toHaveBeenCalledExactlyOnceWith(event); expect(f.onChange).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
  });
});


describe('tile transform available recovery target', () => {
  it('passes the exact native choice ref without selecting or focusing the choice', () => {
    const buttonRef = vi.fn(), onSelect = vi.fn(), element = { focus: vi.fn() };
    const button = TileTransformChoiceControl({ choice: TILE_TRANSFORM_CHOICES[0]!, active: false, disabled: false, onSelect, buttonRef } as Parameters<typeof TileTransformChoiceControl>[0]);
    button.props.ref?.(element); button.props.ref?.(null);
    expect(buttonRef.mock.calls).toEqual([[element], [null]]); expect(element.focus).not.toHaveBeenCalled(); expect(onSelect).not.toHaveBeenCalled();
  });
  it('registers only the always-available Original choice as the open picker recovery target', () => {
    const f = fixture(), defaultChoiceRef = vi.fn(); Object.assign(f.props, { defaultChoiceRef });
    const choices = f.render().children[3].props.children;
    expect(choices.find((node: any) => node.props.choice.id === 'identity').props.buttonRef).toBe(defaultChoiceRef);
    expect(choices.filter((node: any) => node.props.choice.id !== 'identity').every((node: any) => node.props.buttonRef === undefined)).toBe(true);
    expect(f.onChange).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
  });
});


describe('tile transform close committed scope', () => {
  it.each(['document', 'map', 'tileset', 'tile'].flatMap(owner => ['button', 'Escape'].map(delivery => ({ owner, delivery }))))('refuses retained $delivery after committed $owner replacement', ({ owner, delivery }) => {
    const f = fixture(), source = { isConnected: true }; f.flush();
    if (owner === 'document') f.props.document = { ...f.props.document, id: 'other-document' };
    else if (owner === 'map') f.props.document = { ...f.props.document, activeAssetId: 'other-map' };
    else if (owner === 'tileset') f.props.tileset = { ...f.props.tileset, id: 'other-tileset' };
    else f.props.tileId = 1;
    f.render(); f.flush();
    if (delivery === 'button') f.close({ currentTarget: source });
    else { const event = f.key('Escape', { currentTarget: source }); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onClose).not.toHaveBeenCalled(); expect(f.onChange).not.toHaveBeenCalled(); expect(f.selected.focus).toHaveBeenCalledOnce();
  });
  it.each(['button', 'Escape'])('admits retained %s after a same-owner capability refresh', delivery => {
    const f = fixture(), source = { isConnected: true }; f.flush();
    f.props.tileset = { ...f.props.tileset, transformations: { hFlip: false, vFlip: false, rotate: false } }; f.render(); f.flush();
    if (delivery === 'button') f.close({ currentTarget: source });
    else { const event = f.key('Escape', { currentTarget: source }); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); }
    expect(f.onClose).toHaveBeenCalledExactlyOnceWith(source); expect(f.onChange).not.toHaveBeenCalled(); expect(f.selected.focus).toHaveBeenCalledOnce();
  });
});
