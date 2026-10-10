import type { ReactElement } from 'react';
import { createPixelDocument, type PixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';
import { CelExposureGrid } from '../../src/renderer/components/CelExposureGrid';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'focus-help', useMemo: (create: () => unknown) => create(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (value: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof value === 'function' ? value() : value; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous && previous.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous[i]))) return; hooks.values[index] = dependencies; hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); vi.unstubAllGlobals(); });
function elements(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(elements); return value?.props ? [value, ...elements(value.props.children)] : []; }

function fixture(family: 'frames' | 'tags' | 'cells', pending: boolean, lastTag = false) {
  const document = createPixelDocument('sprite'), sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const first = sprite.frames[sprite.frameIds[0]], cel = Object.values(sprite.cels)[0], layer = cel.layerId;
  const count = pending ? family === 'cells' ? 14 : 130 : 3;
  sprite.frameIds = Array.from({ length: count }, (_, i) => `frame-${i}`); sprite.frames = {}; sprite.cels = {};
  sprite.frameIds.forEach((id, i) => { sprite.frames[id] = { ...structuredClone(first), id, name: `Frame ${i + 1}` }; sprite.cels[`cel-${i}`] = { ...structuredClone(cel), id: `cel-${i}`, frameId: id }; });
  const index = pending ? family === 'cells' ? 11 : 63 : lastTag ? 0 : 1;
  const spans = Array.from({ length: lastTag ? 1 : count }, (_, order) => ({ tag: { id: `tag-${order}`, name: `Tag ${order + 1}`, fromFrameId: 'frame-0', toFrameId: 'frame-0', direction: 'forward' as const, color: '#123456' }, order, fromIndex: 0, toIndex: 0, frameCount: 1 }));
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const node = () => { const target = { isConnected: true, ownerDocument: dom, focus: vi.fn(() => { dom.activeElement = target; }), scrollIntoView: vi.fn() }; return target; };
  const add = node(), props: any = { sprite, palette: document.palette, activeFrameId: sprite.frameIds[index], memberships: [], activeLayerId: layer, spans, activeFrameIndex: 0, selectedTagId: spans[index]?.tag.id, emptyFocusRef: { current: add }, onSelect: vi.fn((id: string) => { if (family !== 'tags') props.activeFrameId = id; }), onEdit: vi.fn(), onEditProperties: vi.fn(), onAdd: vi.fn(), onToggleLink: vi.fn(), onClose: vi.fn() };
  const render = () => { hooks.cursor = 0; const root = family === 'frames' ? SpriteFrameStrip(props) : family === 'tags' ? AnimationTagStrip(props) : CelExposureGrid(props); return { root, buttons: elements(root).filter(entry => entry.type === 'button' && (family === 'cells' ? entry.props.role === 'gridcell' : entry.props.onKeyDown)).map(entry => entry.props) }; };
  const flush = () => hooks.effects.splice(0).forEach(effect => effect());
  const view = render(), source = node(), initial = view.buttons[index % (family === 'cells' ? 12 : 64)]; initial.ref(source); flush(); dom.activeElement = source; initial.onFocus({ currentTarget: source });
  const retire = () => { source.isConnected = false; initial.ref(null); dom.activeElement = dom.body; };
  const refresh = () => { if (family === 'tags') props.spans = structuredClone(props.spans); else props.sprite = structuredClone(props.sprite); };
  return { props, dom, node, add, view, source, initial, render, flush, retire, refresh, index };
}

describe('timeline recovery document focus', () => {
  it.each([
    { family: 'frames' as const, pending: false }, { family: 'frames' as const, pending: true },
    { family: 'tags' as const, pending: false }, { family: 'tags' as const, pending: false, lastTag: true }, { family: 'tags' as const, pending: true },
    { family: 'cells' as const, pending: false }, { family: 'cells' as const, pending: true },
  ])('consumes $family recovery in a background document (pending=$pending, last=$lastTag)', ({ family, pending, lastTag }) => {
    const f = fixture(family, pending, lastTag);
    if (pending) f.initial.onKeyDown({ key: 'ArrowRight', currentTarget: f.source, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    else if (family === 'tags') { f.props.spans = f.props.spans.filter((span: any) => span.tag.id !== `tag-${f.index}`); f.props.selectedTagId = f.props.spans.at(-1)?.tag.id; }
    else { f.props.sprite = structuredClone(f.props.sprite); f.props.sprite.frameIds = f.props.sprite.frameIds.filter((id: string) => id !== `frame-${f.index}`); f.props.activeFrameId = f.props.sprite.frameIds.at(-1); }
    f.dom.hasFocus.mockReturnValue(false); f.retire();
    const view = f.render(), target = lastTag ? f.add : f.node(); if (!lastTag) view.buttons.find(button => button.tabIndex === 0).ref(target);
    const expected = structuredClone(family === 'tags' ? f.props.spans : f.props.sprite); f.flush();
    expect(target.focus).not.toHaveBeenCalled(); if (family !== 'frames') expect(target.scrollIntoView).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.dom.body);
    f.dom.hasFocus.mockReturnValue(true); f.refresh(); const returned = f.render(); if (!lastTag) returned.buttons.find(button => button.tabIndex === 0).ref(target); f.flush();
    expect(target.focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.dom.body); expect(family === 'tags' ? f.props.spans : f.props.sprite).toEqual(expected);
    expect(f.props.onSelect).toHaveBeenCalledTimes(pending && family !== 'tags' ? 1 : 0); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(f.props.onToggleLink).not.toHaveBeenCalled(); expect(f.props.onAdd).not.toHaveBeenCalled();
  });
});

type CellFocusRole = 'gridcell' | 'columnheader' | 'rowheader';
function cellFocusControl(f: ReturnType<typeof fixture>, role: CellFocusRole) {
  const controls = elements(f.view.root).filter(entry => entry.type === 'button' && entry.props.role === role);
  const control = controls[role === 'gridcell' ? 2 : role === 'columnheader' ? 1 : 0].props;
  const source = f.node(); control.ref(source);
  return { control, source };
}
function cellFocusRecovery(f: ReturnType<typeof fixture>) {
  f.dom.activeElement = f.dom.body; f.refresh();
  const view = f.render(), target = f.node(); view.buttons.find(button => button.tabIndex === 0).ref(target); f.flush();
  return target;
}
function expectCellFocusOnly(f: ReturnType<typeof fixture>, expected: unknown) {
  expect({ sprite: f.props.sprite, activeFrameId: f.props.activeFrameId, activeLayerId: f.props.activeLayerId }).toEqual(expected);
  for (const action of ['onSelect', 'onEdit', 'onEditProperties', 'onAdd', 'onToggleLink', 'onClose']) expect(f.props[action]).not.toHaveBeenCalled();
}

describe('cel-grid remembered focus owner', () => {
  it.each(['gridcell', 'columnheader', 'rowheader'] as const)('preserves newer %s focus through a late blur from the previous cell', role => {
    const f = fixture('cells', false), expected = structuredClone({ sprite: f.props.sprite, activeFrameId: f.props.activeFrameId, activeLayerId: f.props.activeLayerId });
    const { control, source } = cellFocusControl(f, role);
    f.dom.activeElement = source; control.onFocus({ currentTarget: source });
    f.initial.onBlur({ currentTarget: f.source });
    source.isConnected = false; control.ref(null); const target = cellFocusRecovery(f);
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(f.dom.activeElement).toBe(target); expectCellFocusOnly(f, expected);
  });

  it.each(['gridcell', 'columnheader', 'rowheader'] as const)('ignores connected %s focus after its ref is replaced', role => {
    const f = fixture('cells', false), expected = structuredClone({ sprite: f.props.sprite, activeFrameId: f.props.activeFrameId, activeLayerId: f.props.activeLayerId });
    f.initial.onBlur({ currentTarget: f.source }); const { control, source } = cellFocusControl(f, role), replacement = f.node(); control.ref(replacement);
    f.dom.activeElement = source; control.onFocus({ currentTarget: source }); source.isConnected = false;
    const target = cellFocusRecovery(f);
    expect(replacement.isConnected).toBe(true); expect(replacement.focus).not.toHaveBeenCalled();
    expect(target.focus).not.toHaveBeenCalled(); expect(target.scrollIntoView).not.toHaveBeenCalled();
    expect(f.dom.activeElement).toBe(f.dom.body); expectCellFocusOnly(f, expected);
  });

  it.each(['gridcell', 'columnheader', 'rowheader'] as const)('ignores disconnected registered %s focus', role => {
    const f = fixture('cells', false), expected = structuredClone({ sprite: f.props.sprite, activeFrameId: f.props.activeFrameId, activeLayerId: f.props.activeLayerId });
    f.initial.onBlur({ currentTarget: f.source }); const { control, source } = cellFocusControl(f, role); source.isConnected = false;
    control.onFocus({ currentTarget: source }); control.ref(null); const target = cellFocusRecovery(f);
    expect(target.focus).not.toHaveBeenCalled(); expect(target.scrollIntoView).not.toHaveBeenCalled();
    expect(f.dom.activeElement).toBe(f.dom.body); expectCellFocusOnly(f, expected);
  });

  it.each(['gridcell', 'columnheader', 'rowheader'] as const)('recovers removed current registered %s focus', role => {
    const f = fixture('cells', false), expected = structuredClone({ sprite: f.props.sprite, activeFrameId: f.props.activeFrameId, activeLayerId: f.props.activeLayerId });
    const { control, source } = cellFocusControl(f, role); f.dom.activeElement = source; control.onFocus({ currentTarget: source });
    source.isConnected = false; control.ref(null); const target = cellFocusRecovery(f);
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(f.dom.activeElement).toBe(target); expectCellFocusOnly(f, expected);
  });

  it.each(['gridcell', 'columnheader', 'rowheader'] as const)('retires current registered %s focus on its own blur', role => {
    const f = fixture('cells', false), expected = structuredClone({ sprite: f.props.sprite, activeFrameId: f.props.activeFrameId, activeLayerId: f.props.activeLayerId });
    const { control, source } = cellFocusControl(f, role); f.dom.activeElement = source; control.onFocus({ currentTarget: source }); control.onBlur({ currentTarget: source });
    source.isConnected = false; control.ref(null); const target = cellFocusRecovery(f);
    expect(target.focus).not.toHaveBeenCalled(); expect(target.scrollIntoView).not.toHaveBeenCalled();
    expect(f.dom.activeElement).toBe(f.dom.body); expectCellFocusOnly(f, expected);
  });
});

describe('cel-grid focus document ownership', () => {
  it.each((['gridcell', 'columnheader', 'rowheader'] as const).flatMap(role => (['body', 'other-control'] as const).map(owner => ({ role, owner }))))('rejects retained $role focus while $owner owns document focus', ({ role, owner }) => {
    const f = fixture('cells', false), expected = structuredClone({ sprite: f.props.sprite, activeFrameId: f.props.activeFrameId, activeLayerId: f.props.activeLayerId });
    f.initial.onBlur({ currentTarget: f.source }); const { control, source } = cellFocusControl(f, role), outside = owner === 'body' ? f.dom.body : f.node();
    f.dom.activeElement = outside; control.onFocus({ currentTarget: source });
    expect(source.isConnected).toBe(true); expect(f.dom.activeElement).toBe(outside);
    source.isConnected = false; control.ref(null); const target = cellFocusRecovery(f);
    expect(target.focus).not.toHaveBeenCalled(); expect(target.scrollIntoView).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.dom.body); expectCellFocusOnly(f, expected);
    f.dom.activeElement = f.dom.body; f.refresh(); const view = f.render(); view.buttons.find(button => button.tabIndex === 0).ref(target); f.flush();
    expect(target.focus).not.toHaveBeenCalled(); expect(target.scrollIntoView).not.toHaveBeenCalled(); expectCellFocusOnly(f, expected);
  });
});
