import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';
import { EntryDialog } from '../../src/renderer/components/EditorDialog';

const hooks = vi.hoisted(() => {
  const lane = () => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() });
  return { current: 'strip' as 'strip' | 'entry', strip: lane(), entry: lane() };
});
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'frame-jump-help',
  useRef: (value: unknown) => { const lane = hooks[hooks.current], index = lane.cursor++; return lane.values[index] ?? (lane.values[index] = { current: value }); },
  useState: (value: any) => { const lane = hooks[hooks.current], index = lane.cursor++; if (!(index in lane.values)) lane.values[index] = typeof value === 'function' ? value() : value; return [lane.values[index], (next: any) => { lane.values[index] = typeof next === 'function' ? next(lane.values[index]) : next; }]; },
  useCallback: (callback: unknown, dependencies: unknown[]) => { const lane = hooks[hooks.current], index = lane.cursor++, previous = lane.values[index]; if (!previous || !dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) lane.values[index] = { callback, dependencies }; return lane.values[index].callback; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const lane = hooks[hooks.current], index = lane.cursor++, previous = lane.values[index]; if (dependencies && previous && previous.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous[i]))) return; lane.values[index] = dependencies; lane.effects.push(() => { lane.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) lane.cleanups.set(index, cleanup); else lane.cleanups.delete(index); }); },
}));
function clearLane(name: 'strip' | 'entry') { const lane = hooks[name]; lane.cleanups.forEach(cleanup => cleanup()); lane.values = []; lane.cursor = 0; lane.effects = []; lane.cleanups.clear(); }
afterEach(() => { clearLane('strip'); clearLane('entry'); vi.unstubAllGlobals(); });
function elements(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(elements); return value?.props ? [value, ...elements(value.props.children)] : []; }
function text(value: any): string { if (Array.isArray(value)) return value.map(text).join(''); return value?.props ? value.type === 'br' ? '\n' : text(value.props.children) : value == null || typeof value === 'boolean' ? '' : String(value); }

function fixture(count = 130, index = 5, editPending = false) {
  const sprite = createPixelSprite('Long sprite', 4, 4), first = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = Array.from({ length: count }, (_, ordinal) => `frame-${ordinal}`);
  sprite.frames = Object.fromEntries(sprite.frameIds.map((id, ordinal) => [id, { ...structuredClone(first), id, name: `Frame ${ordinal + 1}`, durationMs: 100 + ordinal }]));
  const before = structuredClone(sprite);
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const node = () => { const source: any = { isConnected: true, ownerDocument: dom, focus: vi.fn(() => { dom.activeElement = source; }), scrollIntoView: vi.fn(), value: '' }; return source; };
  const trigger = node(), inputSource = node();
  const props = { sprite, palette: createPixelDocument().palette, activeFrameId: sprite.frameIds[index], memberships: [], editPending,
    onSelect: vi.fn((id: string) => { props.activeFrameId = id; }), onEditProperties: vi.fn(), onAdd: vi.fn() };
  let entryKey: string | null | undefined, inputRef: ((source: any) => void) | undefined, publishedCounter: ReactElement<any> | undefined;
  const render = () => {
    hooks.current = 'strip'; hooks.strip.cursor = 0;
    const root = SpriteFrameStrip(props), all = elements(root);
    const counter = all.find(element => element.type === 'button' && element.props['aria-label'] === 'Go to animation frame');
    publishedCounter = counter;
    if (counter) counter.props.ref.current = trigger;
    const entry = all.find(element => element.type === EntryDialog);
    hooks.strip.effects.splice(0).forEach(effect => effect());
    return { root, counter, entry, frames: all.filter(element => element.type === 'button' && element.props.onKeyDown) };
  };
  const view = render();
  const click = (counter = publishedCounter, overrides: Record<string, any> = {}) => {
    expect(counter).toBeDefined();
    const event = { currentTarget: trigger, target: trigger, defaultPrevented: false, ...overrides };
    counter!.props.onClick(event); return event;
  };
  const renderEntry = (entry = render().entry) => {
    expect(entry).toBeDefined(); inputRef?.(null);
    if (entryKey !== entry!.key) { clearLane('entry'); entryKey = entry!.key; }
    hooks.current = 'entry'; hooks.entry.cursor = 0;
    const all = elements(EntryDialog(entry!.props));
    const input = all.find(element => element.type === 'input')!.props;
    inputRef = input.ref; inputRef!(inputSource);
    hooks.entry.effects.splice(0).forEach(effect => effect());
    return { entry: entry!, input, form: all.find(element => element.type === 'form')!.props,
      cancel: all.find(element => element.type === 'button' && element.props.type === 'button')!.props,
      error: all.find(element => element.props.role === 'alert')?.props.children,
      change: (value: string) => { inputSource.value = value; input.onChange({ currentTarget: inputSource, target: inputSource }); },
    };
  };
  const open = () => { click(); return renderEntry(); };
  return { props, before, dom, trigger, inputSource, node, view, render, click, renderEntry, open };
}
const submitEvent = () => ({ preventDefault: vi.fn() });
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

describe('sprite frame number jump', () => {
  it('turns the existing count into a native dialog button without adding a frame or shortcut', () => {
    const f = fixture(); expect(f.view.counter).toBeDefined();
    const counter = f.view.counter!.props;
    expect(text(counter.children)).toBe('Frames 1–64\nof 130');
    expect(counter.type).toBe('button'); expect(counter['aria-haspopup']).toBe('dialog'); expect(counter.disabled).not.toBe(true);
    expect(counter.onKeyDown).toBeUndefined(); expect(f.view.frames).toHaveLength(64);
    expect(elements(f.view.root).find(element => element.props.id === 'frame-jump-help')!.props.children).toContain('Activate the frame count to go to a frame by number.');
    const dialog = f.open();
    expect(dialog.entry.props).toMatchObject({ title: 'Go to frame', label: 'Frame number', submitLabel: 'Go', initialValue: '6' });
    expect(dialog.entry.props.returnFocusRef.current).toBe(f.trigger);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.sprite).toEqual(f.before);
  });

  it.each([[130, '1', 'frame-0'], [130, '64', 'frame-63'], [130, '65', 'frame-64'], [130, '130', 'frame-129'], [4097, '4097', 'frame-4096'], [130, ' 0065 ', 'frame-64']] as const)('selects the exact captured ID for %s frames and value %j', async (count, value, id) => {
    const f = fixture(count), dialog = f.open(); dialog.change(value); dialog.form.onSubmit(submitEvent()); await flush();
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(id); expect(f.render().entry).toBeUndefined();
    expect(f.props.sprite).toEqual(f.before); expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(f.props.onAdd).not.toHaveBeenCalled();
  });

  it.each(['', '   ', '0', '-1', '1.5', '1e2', '+2', 'NaN', '131', '99999999999999999999999', '2 3'])('retains invalid raw draft %j without selecting a frame', value => {
    const f = fixture(), dialog = f.open(); dialog.change(value); dialog.form.onSubmit(submitEvent());
    const current = f.renderEntry();
    expect(current.input.value).toBe(value); expect(current.error).toBe('Enter a whole frame number from 1 through 130.');
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.sprite).toEqual(f.before);
  });

  it('opens from a nested caption and cancels the dirty draft without changing playback selection', () => {
    const f = fixture(); f.click(f.view.counter, { target: {} }); const dialog = f.renderEntry();
    dialog.change('98'); expect(f.props.onSelect).not.toHaveBeenCalled(); dialog.cancel.onClick();
    expect(f.render().entry).toBeUndefined(); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.sprite).toEqual(f.before);
  });

  it('contains a selector failure, preserves the raw value and allows retry', async () => {
    const f = fixture(), dialog = f.open(); f.props.onSelect.mockImplementationOnce(() => { throw new Error('Controlled selection failure'); });
    dialog.change(' 0065 '); dialog.form.onSubmit(submitEvent()); await flush(); const failed = f.renderEntry();
    expect(failed.input.value).toBe(' 0065 '); expect(failed.error).toMatch(/Could not confirm the update/);
    failed.form.onSubmit(submitEvent()); await flush(); expect(f.props.onSelect).toHaveBeenCalledTimes(2);
    expect(f.props.onSelect).toHaveBeenLastCalledWith('frame-64'); expect(f.render().entry).toBeUndefined(); expect(f.props.sprite).toEqual(f.before);
  });

  it('keeps a single draft through repeated opening before paint and after typing', () => {
    const f = fixture(); f.click(); f.props.activeFrameId = 'frame-20'; f.click(); const dialog = f.renderEntry();
    expect(dialog.input.value).toBe('6'); dialog.change('91'); f.click(f.render().counter); const retained = f.renderEntry();
    expect(retained.entry.key).toBe(dialog.entry.key); expect(retained.input.value).toBe('91'); expect(f.props.onSelect).not.toHaveBeenCalled();
  });

  it.each(['sprite replacement', 'added frame', 'deleted frame', 'reordered frames'] as const)('retains the draft and refuses retargeting after %s', condition => {
    const f = fixture(), dialog = f.open(); dialog.change('65');
    f.props.sprite = structuredClone(f.props.sprite);
    if (condition === 'sprite replacement') f.props.sprite.id = 'another-sprite';
    if (condition === 'added frame') f.props.sprite.frameIds.push('added-frame');
    if (condition === 'deleted frame') f.props.sprite.frameIds.splice(4, 1);
    if (condition === 'reordered frames') [f.props.sprite.frameIds[0], f.props.sprite.frameIds[64]] = [f.props.sprite.frameIds[64], f.props.sprite.frameIds[0]];
    const changed = structuredClone(f.props.sprite), current = f.renderEntry(); current.form.onSubmit(submitEvent());
    expect(current.input.value).toBe('65'); expect(current.error).toBe('The animation frame order changed. Close and reopen Go to frame.');
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.sprite).toEqual(changed); current.cancel.onClick(); expect(f.render().entry).toBeUndefined();
  });

  it.each(['artwork', 'name', 'duration'] as const)('keeps an ordinal draft usable through harmless %s refresh', async condition => {
    const f = fixture(), dialog = f.open(); dialog.change('65'); f.props.sprite = structuredClone(f.props.sprite);
    if (condition === 'artwork') f.props.sprite.width = 8;
    if (condition === 'name') f.props.sprite.frames['frame-64'].name = 'Renamed';
    if (condition === 'duration') f.props.sprite.frames['frame-64'].durationMs = 999;
    const changed = structuredClone(f.props.sprite), current = f.renderEntry();
    expect(current.input.value).toBe('65'); expect(current.error).toBeUndefined();
    current.form.onSubmit(submitEvent()); await flush(); expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith('frame-64'); expect(f.props.sprite).toEqual(changed);
  });

  it('retires a retained submit from the previous committed sprite without closing the current draft', () => {
    const f = fixture(), old = f.open(); f.props.sprite = structuredClone(f.props.sprite); f.render();
    old.entry.props.onSubmit('65'); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.render().entry!.key).toBe(old.entry.key);
    expect(f.render().entry!.props.validate('65')).toBeUndefined();
  });

  it('gives cancel/reopen a new instance and prevents old submit or close from dismissing it', () => {
    const f = fixture(), old = f.open(); old.change('98'); old.cancel.onClick(); f.props.activeFrameId = 'frame-20'; f.click();
    const current = f.renderEntry(); expect(current.entry.key).not.toBe(old.entry.key); expect(current.input.value).toBe('6');
    old.entry.props.onSubmit('65'); old.entry.props.onClose();
    expect(f.render().entry!.key).toBe(current.entry.key); expect(f.props.onSelect).not.toHaveBeenCalled();
  });

  it('initializes a newly opened dialog from the published selection', () => {
    const f = fixture(), old = f.open(); old.cancel.onClick(); f.props.activeFrameId = 'frame-20';
    f.click(f.render().counter); const current = f.renderEntry(); expect(current.input.value).toBe('21');
    expect(current.entry.key).not.toBe(old.entry.key); expect(f.props.onSelect).not.toHaveBeenCalled();
  });

  it('retires retained opening and submit callbacks after a same-sprite selection commit', () => {
    const f = fixture(); expect(f.view.counter).toBeDefined(); f.props.activeFrameId = 'frame-20'; const current = f.render();
    f.click(f.view.counter); expect(f.render().entry).toBeUndefined(); f.click(f.render().counter); const dialog = f.renderEntry();
    expect(dialog.input.value).toBe('21'); f.props.activeFrameId = 'frame-64'; f.render(); dialog.entry.props.onSubmit('65');
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.render().entry!.key).toBe(dialog.entry.key);
    expect(current.counter!.props.ref.current).toBe(f.trigger);
  });

  it('retires captured jump callbacks when the strip unmounts', () => {
    const f = fixture(), old = f.open(); clearLane('strip'); old.entry.props.onSubmit('65'); old.entry.props.onClose();
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.sprite).toEqual(f.before);
  });

  it('keeps direct selection available during a pending frame edit', async () => {
    const f = fixture(130, 5, true), dialog = f.open(); dialog.change('129'); dialog.form.onSubmit(submitEvent()); await flush();
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith('frame-128'); expect(f.props.onAdd).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled();
  });

  it.each(['handled', 'foreign document', 'detached', 'unregistered', 'replaced', 'sprite refresh', 'unmounted'] as const)('refuses opening from %s delivery', condition => {
    const f = fixture(); expect(f.view.counter).toBeDefined();
    if (condition === 'foreign document') f.trigger.ownerDocument = {};
    if (condition === 'detached') f.trigger.isConnected = false;
    if (condition === 'unregistered') f.view.counter!.props.ref.current = null;
    if (condition === 'replaced') f.view.counter!.props.ref.current = f.node();
    if (condition === 'sprite refresh') { f.props.sprite = structuredClone(f.props.sprite); f.render(); }
    if (condition === 'unmounted') hooks.strip.cleanups.forEach(cleanup => cleanup());
    f.click(f.view.counter, condition === 'handled' ? { defaultPrevented: true } : {});
    expect(f.render().entry).toBeUndefined(); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.sprite).toEqual(f.before);
  });

  it.each([0, 1, 64])('omits an unused jump button for %s frames without promising it in the guide', count => {
    const f = fixture(count, 0); expect(f.view.counter).toBeUndefined(); expect(f.view.entry).toBeUndefined();
    expect(elements(f.view.root).find(element => element.props.id === 'frame-jump-help')!.props.children).not.toContain('Activate the frame count');
  });

  it('keeps the used count reachable and inert after all frames disappear', () => {
    const f = fixture(), dialog = f.open(); dialog.cancel.onClick(); f.props.sprite = { ...f.props.sprite, frameIds: [] }; const empty = f.render();
    expect(text(empty.counter!.props.children)).toBe('Frames 0–0\nof 0'); expect(empty.counter!.props['aria-disabled']).toBe(true);
    f.click(empty.counter); expect(f.render().entry).toBeUndefined(); expect(f.props.onSelect).not.toHaveBeenCalled();
  });

  it('bounds the caption button within the declared header baseline', () => {
    const f = fixture(); expect(f.view.counter).toBeDefined();
    const css = readFileSync(new URL('../../src/renderer/styles.css', import.meta.url), 'utf8');
    expect(css).toContain('.frame-strip-pages .frame-jump-trigger { width: auto; min-width: var(--ui-hit-primary); height: auto; min-height: var(--ui-hit-secondary); padding: 2px 6px; }');
    expect(css).toContain('.frame-jump-trigger > small { display: block; color: inherit; }');
    expect(css).toContain('grid-template-rows: 82px 32px;');
    expect(Math.max(32, 2 * 10 * 1.25 + 4) + 5 + 38).toBeLessThanOrEqual(82);
  });

  it('uses the existing frame selector that pauses preview and supersedes pending followups', () => {
    const canvas = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
    expect(canvas).toContain('onSelect={selectFrame}');
    expect(canvas).toContain('pauseFramePlayback();\n    frameActions.supersede();\n    setFrameId(nextFrameId);');
  });
});
