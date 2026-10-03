import { type ReactElement } from 'react';
import { createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CelExposureGrid } from '../../src/renderer/components/CelExposureGrid';
import { exposureNavigationTarget } from '../../src/renderer/cel-exposure-navigation';

// Exercise source callbacks and hook state, without claiming browser/native dispatch.
const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as Array<() => void>, cleanups: new Map<number, () => void>() }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useId: () => 'exposure-help',
  useMemo: (factory: () => unknown) => factory(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useLayoutEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (!deps || !previous || deps.some((value, at) => !Object.is(value, previous[at]))) hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = effect(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); });
    hooks.values[index] = deps;
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.cleanups.clear(); hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });

function fixture() {
  const sprite = createPixelSprite('Walk', 16, 16);
  const frame = sprite.frames[sprite.frameIds[0]];
  const layer = sprite.layers[sprite.layerIds[0]];
  sprite.frameIds = Array.from({ length: 14 }, (_, index) => `f${index}`);
  sprite.frames = Object.fromEntries(sprite.frameIds.map((id) => [id, { ...frame, id }]));
  sprite.layerIds = Array.from({ length: 8 }, (_, index) => `l${index}`);
  sprite.layers = Object.fromEntries(sprite.layerIds.map((id, index) => [id, { ...layer, id, name: `Layer ${index}` }]));
  sprite.layerIds.reverse(); // Layer tree displays topmost first.
  return { sprite, activeFrameId: 'f0', activeLayerId: 'l0', onSelect: vi.fn(), onToggleLink: vi.fn(), onClose: vi.fn() };
}
function key(value: string, modifiers = {}) { return { key: value, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...modifiers }; }
type Node = { isConnected: boolean; focus: ReturnType<typeof vi.fn<() => void>>; scrollIntoView: ReturnType<typeof vi.fn<() => void>> };
function harness() {
  const props = fixture();
  const body = {}; const dom = { body, activeElement: body, hasFocus: () => true };
  vi.stubGlobal('document', dom);
  const nodes = new Map<string, Node>();
  const visibleNodes = new Map<string, Node>();
  let buttons: ReactElement<any>[] = [];
  let panel: ReactElement<any>;
  function render() {
    for (const button of buttons) button.props.ref?.(null);
    hooks.cursor = 0; hooks.effects = []; buttons = []; visibleNodes.clear();
    const cellIds = new Map<ReactElement<any>, string>();
    const visit = (value: any, rowId?: string) => {
      if (Array.isArray(value)) value.forEach((child) => visit(child, rowId));
      else if (value?.props) {
        if (value.type === 'button') { buttons.push(value); cellIds.set(value, `${rowId}:${value.key}`); }
        visit(value.props.children, value.props.role === 'row' ? value.key : rowId);
      }
    };
    panel = CelExposureGrid(props); visit(panel);
    for (const node of nodes.values()) node.isConnected = false;
    for (const button of buttons.filter((entry) => entry.props.onKeyDown)) {
      const label = button.props['aria-label'] ?? button.props.title;
      const id = cellIds.get(button)!;
      const node = nodes.get(id) ?? { isConnected: true, focus: vi.fn<() => void>(), scrollIntoView: vi.fn<() => void>() };
      node.isConnected = true; nodes.set(id, node); visibleNodes.set(label, node); button.props.ref?.(node);
      node.focus.mockImplementation(() => { dom.activeElement = node; button.props.onFocus({ currentTarget: node }); });
    }
    if ('isConnected' in dom.activeElement && !(dom.activeElement as Node).isConnected) dom.activeElement = body;
    for (const effect of hooks.effects) effect();
  }
  props.onSelect.mockImplementation((frameId, layerId) => { props.activeFrameId = frameId; props.activeLayerId = layerId; });
  const bindClick = (props: any) => {
    const source = visibleNodes.get(props['aria-label'] ?? props.title);
    return props.onKeyDown ? { ...props, onClick: (event?: any) => props.onClick(event ?? { currentTarget: source }) } : props;
  };
  const button = (name: string) => {
    const result = buttons.find((entry) => entry.props['aria-label'] === name);
    if (!result) throw new Error(`Missing ${name}`);
    return bindClick(result.props);
  };
  const cell = (frame: number, layer: number) => {
    const label = `Layer ${layer}, frame ${frame + 1}: missing`; const props = button(label);
    return { ...props, onKeyDown: (event: any) => props.onKeyDown({ ...event, currentTarget: visibleNodes.get(label) }) };
  };
  render();
  return { props, dom, render, button, cell, error: () => panel.props.children.find((entry: any) => entry?.props?.role === 'alert')?.props.children, headers: () => buttons.filter((entry) => ['columnheader', 'rowheader'].includes(entry.props.role)).map((entry) => bindClick(entry.props)), link: () => buttons.at(-1)!.props, unmount: () => hooks.cleanups.forEach((cleanup) => cleanup()), panelKey: (event: any) => panel.props.onKeyDown(event), node: (frame: number, layer: number) => visibleNodes.get(`Layer ${layer}, frame ${frame + 1}: missing`)!, sourceNode: (name: string) => visibleNodes.get(name)! };
}

describe('cel grid source navigation and focus', () => {
  it.each(['Previous layer', 'Next layer', 'Previous frame', 'Next frame'])('keeps the %s page button focusable at its boundary', (action) => {
    const f = harness(); const axis = action.endsWith('layer') ? 'layer' : 'frame'; f.button(`Next ${axis} page`).onClick(); f.render(); if (action.startsWith('Previous')) { f.button(`${action} page`).onClick(); f.render(); }
    const control = f.button(`${action} page`); expect(control.disabled).not.toBe(true); expect(control['aria-disabled']).toBe(true); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onToggleLink).not.toHaveBeenCalled(); expect(f.props.onClose).not.toHaveBeenCalled();
  });

  it.each(['Previous layer', 'Next layer', 'Previous frame', 'Next frame'])('does not update paging state for unavailable %s activation', (action) => {
    const f = harness(); const axis = action.endsWith('layer') ? 'layer' : 'frame'; f.button(`Next ${axis} page`).onClick(); f.render(); if (action.startsWith('Previous')) { f.button(`${action} page`).onClick(); f.render(); }
    const before = [...hooks.values]; f.button(`${action} page`).onClick(); hooks.values.forEach((value, index) => expect(value).toBe(before[index])); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onToggleLink).not.toHaveBeenCalled(); expect(f.props.onClose).not.toHaveBeenCalled();
  });

  it('admits only one Link request until its canonical confirmation finishes', async () => {
    const f = harness(); const cel = Object.values(f.props.sprite.cels)[0];
    f.props.sprite.cels = { exposure: { ...cel, id: 'exposure', layerId: 'l0', frameId: 'f1' } }; f.props.activeFrameId = 'f1'; f.render();
    let resolve!: (value: boolean) => void; f.props.onToggleLink.mockImplementation(() => new Promise<boolean>((yes) => { resolve = yes; }));
    const link = f.link(); link.onClick(); link.onClick(); expect(f.props.onToggleLink).toHaveBeenCalledOnce();
    f.render(); expect(f.link()['aria-disabled']).toBe(true); expect(f.link().disabled).toBe(false); f.link().onClick(); expect(f.props.onToggleLink).toHaveBeenCalledOnce();
    resolve(false); for (let i = 0; i < 6; i++) await Promise.resolve(); f.render();
    expect(f.link()['aria-disabled']).not.toBe(true); f.link().onClick(); expect(f.props.onToggleLink).toHaveBeenCalledTimes(2);
    resolve(true); for (let i = 0; i < 6; i++) await Promise.resolve();
  });

  it.each(['refused', 'uncertain'])('reports a %s link result without automatic retry', async (result) => {
    const f = harness(); const cel = Object.values(f.props.sprite.cels)[0];
    f.props.sprite.cels = { exposure: { ...cel, id: 'exposure', layerId: 'l0', frameId: 'f1' } }; f.props.activeFrameId = 'f1'; f.render();
    if (result === 'refused') f.props.onToggleLink.mockResolvedValueOnce(false);
    else f.props.onToggleLink.mockRejectedValueOnce(new Error('Reply lost'));
    f.link().onClick(); for (let i = 0; i < 6; i++) await Promise.resolve(); f.render();
    expect(f.error()).toContain(result === 'refused' ? 'not changed' : 'could not be confirmed'); expect(f.props.onToggleLink).toHaveBeenCalledOnce();
    f.props.onToggleLink.mockResolvedValueOnce(true); f.link().onClick(); for (let i = 0; i < 6; i++) await Promise.resolve(); f.render();
    expect(f.error()).toBeUndefined(); expect(f.props.onToggleLink).toHaveBeenCalledTimes(2);
  });

  it.each(['sprite refresh', 'selection change', 'close', 'unmount'])('retires late link feedback after %s', async (change) => {
    const f = harness(); const cel = Object.values(f.props.sprite.cels)[0];
    f.props.sprite.cels = { exposure: { ...cel, id: 'exposure', layerId: 'l0', frameId: 'f1' } }; f.props.activeFrameId = 'f1'; f.render();
    let reject!: (reason: Error) => void; f.props.onToggleLink.mockImplementationOnce(() => new Promise<boolean>((_, no) => { reject = no; }));
    const old = f.link(); old.onClick();
    if (change === 'sprite refresh') { f.props.sprite = { ...f.props.sprite, revision: 1 }; f.render(); f.link().onClick(); }
    if (change === 'selection change') { f.cell(2, 0).onClick(); f.render(); expect(f.props.activeFrameId).toBe('f2'); }
    if (change === 'close') f.button('Close cel exposure grid').onClick();
    if (change === 'unmount') f.unmount();
    reject(new Error('Late reply lost')); for (let i = 0; i < 6; i++) await Promise.resolve(); f.render(); old.onClick();
    expect(f.error()).toBeUndefined(); expect(f.props.onToggleLink).toHaveBeenCalledOnce();
  });

  it.each(['sprite refresh', 'selection change', 'unmount', 'close'])('retires saved cell/page/close handlers after %s', (change) => {
    const f = harness(); const oldCell = f.cell(0, 0); const oldPage = f.button('Next frame page'); const oldClose = f.button('Close cel exposure grid'); const headers = f.headers();
    if (change === 'sprite refresh') { f.props.sprite = { ...f.props.sprite, revision: 1 }; f.render(); }
    if (change === 'selection change') { f.props.activeFrameId = 'f1'; f.render(); }
    if (change === 'unmount') f.unmount();
    if (change === 'close') oldClose.onClick();
    f.props.onClose.mockClear();
    oldCell.onClick(); oldCell.onKeyDown(key('ArrowRight')); oldPage.onClick(); oldClose.onClick(); headers.forEach((header) => header.onClick());
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onClose).not.toHaveBeenCalled();
    f.render(); expect(f.cell(change === 'selection change' ? 1 : 0, 0)).toBeDefined();
  });

  it('retires page focus when a newer sprite arrives before the target page commits', () => {
    const f = harness(); f.props.activeFrameId = 'f11'; f.render(); f.node(11, 0).focus();
    f.cell(11, 0).onKeyDown(key('ArrowRight')); f.props.sprite = { ...f.props.sprite, revision: 1 }; f.render();
    expect(f.node(12, 0).focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.dom.body);
  });

  it('does not focus an earlier keyboard target after selection changes again before commit', () => {
    const f = harness(); f.props.activeFrameId = 'f11'; f.render(); f.node(11, 0).focus();
    f.cell(11, 0).onKeyDown(key('ArrowRight')); f.props.activeFrameId = 'f13'; f.render();
    expect(f.node(12, 0).focus).not.toHaveBeenCalled(); expect(f.node(13, 0).focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.dom.body);
  });

  it('admits the current writable link and refuses refreshed, protected or unmounted controls', () => {
    const f = harness(); const cel = Object.values(f.props.sprite.cels)[0];
    f.props.sprite.cels = { exposure: { ...cel, id: 'exposure', layerId: 'l0', frameId: 'f1' } }; f.props.activeFrameId = 'f1'; f.render();
    const original = f.link(); expect(original.disabled).toBe(false); original.onClick(); expect(f.props.onToggleLink).toHaveBeenCalledExactlyOnceWith('l0', 'f1');
    f.props.sprite = { ...f.props.sprite, revision: 1, layers: { ...f.props.sprite.layers, l0: { ...f.props.sprite.layers.l0, locked: true } } }; f.render();
    original.onClick(); expect(f.link().disabled).toBe(true); f.link().onClick(); expect(f.props.onToggleLink).toHaveBeenCalledOnce();
    f.props.sprite = { ...f.props.sprite, revision: 2, layers: { ...f.props.sprite.layers, l0: { ...f.props.sprite.layers.l0, locked: false } } }; f.render();
    const unlocked = f.link(); expect(unlocked.disabled).toBe(false); f.unmount(); unlocked.onClick(); expect(f.props.onToggleLink).toHaveBeenCalledOnce();
  });

  it('crosses both page boundaries and keeps focus on the exact chosen cel', () => {
    const f = harness();
    f.props.activeFrameId = 'f11'; f.props.activeLayerId = 'l5'; f.render();
    f.node(11, 5).focus(); const right = key('ArrowRight'); f.cell(11, 5).onKeyDown(right); f.render();
    expect(f.props.onSelect).toHaveBeenLastCalledWith('f12', 'l5');
    expect(f.dom.activeElement).toBe(f.node(12, 5));
    expect(f.cell(12, 5).tabIndex).toBe(0);
    f.cell(12, 5).onKeyDown(key('ArrowDown')); f.render();
    expect(f.props.onSelect).toHaveBeenLastCalledWith('f12', 'l6');
    expect(f.dom.activeElement).toBe(f.node(12, 6));
    expect(right.preventDefault).toHaveBeenCalledOnce(); expect(right.stopPropagation).toHaveBeenCalledOnce();
  });

  it('retains manual pages on revisions and follows only the changed selection axis', () => {
    const f = harness();
    f.button('Next frame page').onClick(); f.button('Next layer page').onClick(); f.render();
    expect(f.cell(12, 6).tabIndex).toBe(0);
    f.props.sprite = { ...f.props.sprite, revision: f.props.sprite.revision + 1 }; f.render();
    expect(f.cell(12, 6).tabIndex).toBe(0);
    f.props.activeFrameId = 'f1'; f.render(); f.render();
    expect(f.cell(1, 6).tabIndex).toBe(0);
    expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it('cancels pending page focus when another control takes focus before the page is committed', () => {
    const f = harness(); f.props.activeFrameId = 'f11'; f.render(); f.node(11, 0).focus();
    f.cell(11, 0).onKeyDown(key('ArrowRight')); const outside = {}; f.dom.activeElement = outside; f.render();
    expect(f.dom.activeElement).toBe(outside); expect(f.node(12, 0).focus).not.toHaveBeenCalled();
    f.dom.activeElement = f.dom.body; f.render(); expect(f.node(12, 0).focus).not.toHaveBeenCalled();
  });
  it('cancels pending page focus when the initiating cell deliberately blurs', () => {
    const f = harness(); f.props.activeFrameId = 'f11'; f.render(); const old = f.node(11, 0); old.focus(); const cell = f.cell(11, 0);
    cell.onKeyDown(key('ArrowRight')); cell.onBlur({ currentTarget: old }); f.dom.activeElement = f.dom.body; f.render();
    expect(f.node(12, 0).focus).not.toHaveBeenCalled();
  });

  it('preserves focused controls on a cel revision and recovers only an actually removed focused cell', () => {
    const f = harness(); f.node(0, 0).focus();
    const node = f.dom.activeElement;
    f.props.sprite = { ...f.props.sprite, revision: 5 }; f.render();
    expect(f.dom.activeElement).toBe(node);
    f.props.sprite.frameIds = f.props.sprite.frameIds.slice(1); f.props.activeFrameId = 'f1'; f.render();
    expect(f.dom.activeElement).toBe(f.node(0, 0));
    f.dom.activeElement = { control: 'outside' }; f.props.sprite.frameIds = f.props.sprite.frameIds.slice(1); f.props.activeFrameId = 'f2'; f.render();
    expect(f.dom.activeElement).toEqual({ control: 'outside' });
  });

  it('allows native activation and unrelated modified keys while supporting whole-grid Home/End', () => {
    const f = harness();
    for (const event of [key('Enter'), key(' '), key('ArrowRight', { ctrlKey: true }), key('Home', { shiftKey: true }), key('End', { altKey: true })]) {
      f.cell(0, 0).onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(f.props.onSelect).not.toHaveBeenCalled();
    f.cell(0, 0).onKeyDown(key('End', { ctrlKey: true })); f.render();
    expect(f.props.onSelect).toHaveBeenLastCalledWith('f13', 'l7');
    f.cell(13, 7).onKeyDown(key('Home', { metaKey: true })); f.render();
    expect(f.props.onSelect).toHaveBeenLastCalledWith('f0', 'l0');
  });
  it('retires removed-cell recovery before another control later releases focus', () => {
    const f = harness(); f.node(0, 0).focus(); f.dom.activeElement = { outside: true };
    f.props.sprite.frameIds = f.props.sprite.frameIds.slice(1); f.props.activeFrameId = 'f1'; f.render();
    f.dom.activeElement = f.dom.body; f.props.sprite.frameIds = [...f.props.sprite.frameIds]; f.render();
    expect(f.node(0, 0).focus).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled();
  });


  it.each([
    { family: 'cell', axis: 'frame', connected: false }, { family: 'cell', axis: 'layer', connected: false },
    { family: 'column', axis: 'frame', connected: false }, { family: 'row', axis: 'layer', connected: false },
    { family: 'row', axis: 'frame', connected: true }, { family: 'column', axis: 'layer', connected: true },
  ])('refuses a retained $family key after $axis paging (connected=$connected)', ({ family, axis, connected }) => {
    const f = harness(), label = family === 'cell' ? 'Layer 0, frame 1: missing' : family === 'row' ? 'Layer 0' : 'Select frame 1';
    const control = family === 'cell' ? f.button(label) : f.headers().find(header => family === 'row' ? header.title === label : header['aria-label'] === label)!;
    const source = f.sourceNode(label), canonical = structuredClone(f.props.sprite);
    f.button(`Next ${axis} page`).onClick(); f.render(); expect(source.isConnected).toBe(connected);
    const focus = f.dom.activeElement, event = key(family === 'column' ? 'ArrowDown' : 'ArrowRight', { currentTarget: source }); control.onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled();
    expect(f.props.activeFrameId).toBe('f0'); expect(f.props.activeLayerId).toBe('l0'); expect(f.dom.activeElement).toBe(focus); expect(f.props.sprite).toEqual(canonical);
  });
  it.each(['foreign', 'replaced ref'])('refuses a %s cell source that is still connected', reason => {
    const f = harness(), control = f.button('Layer 0, frame 1: missing'), original = f.node(0, 0), foreign = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    if (reason === 'replaced ref') control.ref(foreign);
    const event = key('ArrowRight', { currentTarget: reason === 'foreign' ? foreign : original }); control.onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.activeFrameId).toBe('f0');
  });
  it.each([
    { family: 'cell', axis: 'frame', label: 'Layer 0, frame 13: missing', expected: ['f13', 'l0'], name: 'ArrowRight' },
    { family: 'row', axis: 'frame', label: 'Layer 0', expected: ['f13', 'l0'], name: 'ArrowRight' },
    { family: 'column', axis: 'layer', label: 'Select frame 1', expected: ['f0', 'l7'], name: 'ArrowDown' },
  ])('retains current $family keys on the browsed $axis page', ({ family, axis, label, expected, name }) => {
    const f = harness(); f.button(`Next ${axis} page`).onClick(); f.render();
    const control = family === 'cell' ? f.button(label) : f.headers().find(header => family === 'row' ? header.title === label : header['aria-label'] === label)!;
    const event = key(name, { currentTarget: f.sourceNode(label) }); control.onKeyDown(event); f.render();
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(...expected); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect([f.props.activeFrameId, f.props.activeLayerId]).toEqual(expected);
  });

  it.each([
    { family: 'cell', axis: 'frame' }, { family: 'cell', axis: 'layer' },
    { family: 'column', axis: 'frame' }, { family: 'row', axis: 'layer' },
  ])('refuses a retained $family click after $axis paging', ({ family, axis }) => {
    const f = harness(), label = family === 'row' ? 'Layer 1' : family === 'column' ? 'Select frame 2' : 'Layer 0, frame 2: missing';
    const control = family === 'cell' ? f.button(label) : f.headers().find(header => family === 'row' ? header.title === label : header['aria-label'] === label)!;
    const source = f.sourceNode(label), canonical = structuredClone(f.props.sprite);
    f.button(`Next ${axis} page`).onClick(); f.render(); expect(source.isConnected).toBe(false);
    const focus = f.dom.activeElement; control.onClick({ currentTarget: source }); f.render();
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.activeFrameId).toBe('f0'); expect(f.props.activeLayerId).toBe('l0'); expect(f.dom.activeElement).toBe(focus); expect(f.props.sprite).toEqual(canonical);
  });
  it.each(['cell', 'row', 'column'])('refuses a foreign connected %s click source', family => {
    const f = harness(), label = family === 'row' ? 'Layer 1' : family === 'column' ? 'Select frame 2' : 'Layer 0, frame 2: missing';
    const control = family === 'cell' ? f.button(label) : f.headers().find(header => family === 'row' ? header.title === label : header['aria-label'] === label)!;
    control.onClick({ currentTarget: { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() } });
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.activeFrameId).toBe('f0'); expect(f.props.activeLayerId).toBe('l0');
  });
  it('refuses a click from a replaced but still connected cell source', () => {
    const f = harness(), control = f.button('Layer 0, frame 2: missing'), source = f.node(1, 0);
    control.ref({ isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }); control.onClick({ currentTarget: source });
    expect(source.isConnected).toBe(true); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.activeFrameId).toBe('f0');
  });
  it.each([
    { family: 'cell', axis: 'frame', label: 'Layer 0, frame 14: missing', expected: ['f13', 'l0'] },
    { family: 'row', axis: 'layer', label: 'Layer 7', expected: ['f0', 'l7'] },
    { family: 'column', axis: 'frame', label: 'Select frame 14', expected: ['f13', 'l0'] },
  ])('retains current $family clicks on the browsed $axis page', ({ family, axis, label, expected }) => {
    const f = harness(); f.button(`Next ${axis} page`).onClick(); f.render();
    const control = family === 'cell' ? f.button(label) : f.headers().find(header => family === 'row' ? header.title === label : header['aria-label'] === label)!;
    control.onClick({ currentTarget: f.sourceNode(label) }); f.render();
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(...expected); expect([f.props.activeFrameId, f.props.activeLayerId]).toEqual(expected);
  });
  it.each([
    { family: 'row', axis: 'frame', label: 'Layer 1', expected: ['f0', 'l1'] },
    { family: 'column', axis: 'layer', label: 'Select frame 2', expected: ['f1', 'l0'] },
  ])('retains a connected $family click across $axis browsing', ({ family, axis, label, expected }) => {
    const f = harness(), control = f.headers().find(header => family === 'row' ? header.title === label : header['aria-label'] === label)!, source = f.sourceNode(label);
    f.button(`Next ${axis} page`).onClick(); f.render(); expect(source.isConnected).toBe(true);
    control.onClick({ currentTarget: source }); f.render(); expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(...expected); expect([f.props.activeFrameId, f.props.activeLayerId]).toEqual(expected);
  });

  it.each(['button', 'panel'])('forwards the %s close source for parent focus ownership', family => {
    const f = harness(), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }, event = key('Escape', { currentTarget: source });
    if (family === 'button') f.button('Close cel exposure grid').onClick(event); else f.panelKey(event);
    expect(f.props.onClose).toHaveBeenCalledExactlyOnceWith(source); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onToggleLink).not.toHaveBeenCalled();
    if (family === 'panel') { expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); }
    f.button('Close cel exposure grid').onClick(event); f.panelKey(event); expect(f.props.onClose).toHaveBeenCalledOnce();
  });

  it('clamps the full matrix and refuses navigation for an empty dimension', () => {
    expect(exposureNavigationTarget('ArrowLeft', { frame: 0, layer: 0 }, 14, 8)).toEqual({ frame: 0, layer: 0 });
    expect(exposureNavigationTarget('ArrowDown', { frame: 13, layer: 7 }, 14, 8)).toEqual({ frame: 13, layer: 7 });
    expect(exposureNavigationTarget('End', { frame: 3, layer: 4 }, 14, 8)).toEqual({ frame: 13, layer: 4 });
    expect(exposureNavigationTarget('Home', { frame: 3, layer: 4 }, 14, 8)).toEqual({ frame: 0, layer: 4 });
    expect(exposureNavigationTarget('ArrowUp', { frame: 0, layer: 0 }, 14, 0)).toBeUndefined();
    expect(exposureNavigationTarget('End', { frame: 0, layer: 0 }, 0, 8)).toBeUndefined();
  });

  it('closes on unhandled Escape but respects an already consumed child key', () => {
    const f = harness();
    f.panelKey(key('Escape', { defaultPrevented: true }));
    f.panelKey(key('Escape', { ctrlKey: true }));
    expect(f.props.onClose).not.toHaveBeenCalled();
    const event = key('Escape'); f.panelKey(event);
    expect(f.props.onClose).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });
});
