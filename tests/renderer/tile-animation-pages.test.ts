import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileAnimationFrameManager } from '../../src/renderer/components/TileAnimationEditor';

type Scope = { values: any[]; cursor: number; effects: (() => void)[]; cleanups: Map<number, () => void> };
const hooks = vi.hoisted(() => ({ current: undefined as Scope | undefined, scopes: [] as Scope[] }));
function scope(): Scope { const value = { values: [], cursor: 0, effects: [], cleanups: new Map() }; hooks.scopes.push(value); return value; }
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const scope = hooks.current!; const index = scope.cursor++; if (!(index in scope.values)) scope.values[index] = typeof initial === 'function' ? initial() : initial; return [scope.values[index], (next: any) => { scope.values[index] = typeof next === 'function' ? next(scope.values[index]) : next; }]; },
  useRef: (initial: unknown) => { const scope = hooks.current!; const index = scope.cursor++; return scope.values[index] ?? (scope.values[index] = { current: initial }); },
  useMemo: (create: () => unknown, deps: unknown[]) => { const scope = hooks.current!; const index = scope.cursor++; const previous = scope.values[index]; if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return previous.value; const value = create(); scope.values[index] = { deps: [...deps], value }; return value; },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const scope = hooks.current!; const index = scope.cursor++; const previous = scope.values[index];
    if (previous?.length === deps.length && previous.every((value: unknown, i: number) => Object.is(value, deps[i]))) return;
    scope.values[index] = deps; scope.effects.push(() => { scope.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) scope.cleanups.set(index, cleanup); else scope.cleanups.delete(index); });
  },
}));
afterEach(() => { hooks.scopes.forEach((scope) => scope.cleanups.forEach((cleanup) => cleanup())); hooks.scopes = []; hooks.current = undefined; });
function render<T>(scope: Scope, call: () => T) { hooks.current = scope; scope.cursor = 0; return call(); }
function flush(scope: Scope) { scope.effects.splice(0).forEach((effect) => effect()); }
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
async function settle() { for (let i = 0; i < 8; i++) await Promise.resolve(); }
function key(name: string) { return { key: name, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() }; }
const fieldSources = new WeakMap<Scope, any>();
function connectedFieldProps(scope: Scope, props: any) {
  let source = fieldSources.get(scope);
  if (!source) { source = { isConnected: true, value: '', focus: vi.fn(), select: vi.fn() }; fieldSources.set(scope, source); }
  source.value = String(props.value ?? '');
  if (typeof props.ref === 'function') props.ref(source); else if (props.ref) props.ref.current = source;
  return { ...props,
    onChange: (event: any) => { source.value = event.currentTarget.value; props.onChange({ ...event, currentTarget: source, target: source }); },
    onBlur: (event: any = {}) => props.onBlur({ ...event, currentTarget: source, target: source }),
    onKeyDown: (event: any) => props.onKeyDown({ ...event, currentTarget: source, target: source }),
  };
}
function dragEvent() { return { preventDefault: vi.fn(), dataTransfer: { effectAllowed: '', setData: vi.fn() } }; }

function fixture(count = 130) {
  const managerScope = scope(); const dom = { body: {}, activeElement: {} as unknown, hasFocus: () => true }; dom.activeElement = dom.body;
  const nodes = new Map<number, any>(); let visible: number[] = []; let navigation = true;
  const add = { isConnected: true, ownerDocument: dom, focus: vi.fn(() => { dom.activeElement = add; }), scrollIntoView: vi.fn() };
  const list = { isConnected: true, querySelectorAll: () => visible.map((index) => nodes.get(index)) };
  function node(index: number) {
    if (nodes.has(index)) return nodes.get(index);
    const card: any = { isConnected: true, scrollIntoView: vi.fn(), ownerDocument: dom };
    card.focus = vi.fn(() => { dom.activeElement = card; });
    for (const direction of ['up', 'down', 'delete']) { const button: any = { isConnected: true, disabled: false, ownerDocument: dom, closest: () => list, scrollIntoView: vi.fn() }; button.focus = vi.fn(() => { dom.activeElement = button; }); card[direction] = button; }
    card.querySelector = (selector: string) => card[selector.includes('"up"') ? 'up' : 'down']; nodes.set(index, card); return card;
  }
  const props: Parameters<typeof TileAnimationFrameManager>[0] = { tileId: 0, animation: Array.from({ length: count }, (_, tileId) => ({ tileId, durationMs: 100 + tileId })), tileCount: count, preview: null, pending: false,
    canNavigate: () => navigation, canDropFrame: () => false, onDropFrame: vi.fn(), onDraggedFrameIndexChange: vi.fn(), onDropFrameIndexChange: vi.fn(), onChange: vi.fn() };
  const onChange = vi.mocked(props.onChange); onChange.mockImplementation((animation) => { props.animation = animation; return true; });
  const view = () => {
    const tree = render(managerScope, () => TileAnimationFrameManager(props)); const elements = descendants(tree); const cards = elements.filter((entry) => entry.type === 'article');
    const nextVisible = cards.map((card) => Number(card.key));
    for (const index of visible) if (!nextVisible.includes(index)) { const card = node(index); card.isConnected = false; card.up.isConnected = false; card.down.isConnected = false; card.delete.isConnected = false; if ([card, card.up, card.down, card.delete].includes(dom.activeElement)) dom.activeElement = dom.body; }
    visible = nextVisible;
    for (const card of cards) { const target = node(Number(card.key)); target.isConnected = true; target.delete.isConnected = true; for (const direction of ['up', 'down']) { const control = descendants(card).find((entry) => entry.props['data-frame-move'] === direction)!; target[direction].isConnected = true; target[direction].disabled = control.props.disabled; } }
    const addControl = elements.find((entry) => entry.props['aria-label'] === 'Add animation frame for tile 0')!;
    if (addControl.props.ref) addControl.props.ref.current = add;
    const frameList = elements.find((entry) => entry.props.className === 'tile-animation-frame-list')!;
    if (frameList.props.ref) frameList.props.ref.current = list;
    flush(managerScope);
    return { cards, pages: elements.find((entry) => entry.props['aria-label'] === 'Tile animation pages'), button: (label: string) => elements.find((entry) => entry.props['aria-label'] === label)!.props,
      warning: elements.find((entry) => entry.props.role === 'alert')?.props.children,
      field: (index: number, title: string) => descendants(cards.find((card) => Number(card.key) === index)).find((entry) => entry.props.title === title && typeof entry.type === 'function')! };
  };
  return { props, onChange, dom, node, add, view, managerScope, setNavigation: (value: boolean) => { navigation = value; } };
}

describe('tile-animation frame pages', () => {
  it.each(['focus', 'navigation'])('retains used page controls after shrink through %s', (use) => {
    const f = fixture(65); let view = f.view(); if (use === 'focus') view.pages?.props.onFocus?.(); else view.button('Next tile animation page').onClick();
    f.props.animation = f.props.animation.slice(0, 64); view = f.view(); expect(view.pages).toBeDefined(); expect(view.cards).toHaveLength(64); expect(view.cards[0].key).toBe('0');
    for (const action of ['First', 'Previous', 'Next', 'Last']) expect(view.button(`${action} tile animation page`)['aria-disabled']).toBe(true);
    f.props.animation = []; view = f.view(); expect(view.pages).toBeDefined(); expect(view.cards).toHaveLength(0);
    expect(descendants(view.pages).find((entry) => entry.type === 'small')!.props.children.join('')).toBe('Frames 0–0 of 0'); expect(f.onChange).not.toHaveBeenCalled();
  });

  it.each([0, 1, 64])('keeps unused small animation %s free of page controls', (count) => {
    const f = fixture(count); expect(f.view().pages).toBeUndefined(); expect(f.onChange).not.toHaveBeenCalled();
  });

  it.each(['source refresh', 'unmount'])('ignores retired page focus after %s', (change) => {
    const f = fixture(65); const original = f.view(); if (change === 'source refresh') { f.props.animation = [...f.props.animation]; f.view(); } else f.managerScope.cleanups.forEach((cleanup) => cleanup());
    original.pages?.props.onFocus?.(); f.props.animation = f.props.animation.slice(0, 64); expect(f.view().pages).toBeUndefined(); expect(f.onChange).not.toHaveBeenCalled();
  });

  it('resets retained pages for a new manager scope', () => {
    const first = fixture(65); first.view().pages?.props.onFocus?.(); const next = fixture(64); expect(next.view().pages).toBeUndefined(); expect(next.onChange).not.toHaveBeenCalled();
  });

  it.each(['Duration (ms)', 'Tile ID', 'Existing collection tile ID'])('keeps the %s input available through pending confirmation and retry', async (title) => {
    const f = fixture(); const fieldScope = scope();
    if (title === 'Existing collection tile ID') f.props.availableTileIds = Array.from({ length: 130 }, (_, id) => id);
    let view = f.view();
    const field = () => { const element = view.field(1, title); const nodes = descendants(render(fieldScope, () => (element.type as any)(element.props))); flush(fieldScope); return connectedFieldProps(fieldScope, nodes.find((entry) => entry.type === 'input')!.props); };
    const value = title === 'Duration (ms)' ? '250' : '2';
    let resolve!: (value: boolean) => void; f.onChange.mockImplementationOnce(() => new Promise<boolean>((done) => { resolve = done; }));
    field().onChange({ currentTarget: { value } }); field().onKeyDown(key('Enter'));
    f.props.pending = true; view = f.view(); const busy = field();
    expect(busy.disabled).not.toBe(true); expect(busy.readOnly).toBe(true); expect(busy['aria-busy']).toBe(true);
    busy.onChange({ currentTarget: { value: '999' } }); busy.onKeyDown(key('Escape')); busy.onKeyDown(key('Enter')); busy.onBlur();
    const tab = key('Tab'); busy.onKeyDown(tab); expect(tab.preventDefault).not.toHaveBeenCalled();
    expect(field().value).toBe(value); expect(f.onChange).toHaveBeenCalledOnce();
    resolve(false); await settle(); f.props.pending = false; view = f.view();
    expect(field().readOnly).toBe(false); expect(field().value).toBe(value); expect(field()['aria-invalid']).toBe(true);
    field().onKeyDown(key('Enter')); await settle(); view = f.view();
    expect(f.onChange).toHaveBeenCalledTimes(2); expect(field().value).toBe(Number(value)); expect(field()['aria-invalid']).toBe(false);
  });

  it.each([0, 64, 130])('reveals and focuses the confirmed appended frame after %s existing frames', async (count) => {
    const f = fixture(count); const view = f.view(); f.dom.activeElement = f.add;
    view.button('Add animation frame for tile 0').onClick(); await settle(); const current = f.view();
    expect(current.cards.some((card) => Number(card.key) === count)).toBe(true);
    expect(f.dom.activeElement).toBe(f.node(count)); expect(f.node(count).focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(f.node(count).scrollIntoView).toHaveBeenCalledOnce();
    expect(f.props.animation.at(-1)).toEqual({ tileId: 0, durationMs: 100 });
  });

  it.each(['render first', 'reply first'])('waits for the appended frame and confirmation with %s', async (order) => {
    const f = fixture(64); const view = f.view(); f.dom.activeElement = f.add;
    const after = [...f.props.animation, { tileId: 0, durationMs: 100 }];
    let resolve!: (value: boolean) => void; f.onChange.mockImplementation(() => new Promise<boolean>((done) => { resolve = done; }));
    view.button('Add animation frame for tile 0').onClick(); f.props.pending = true; f.view();
    if (order === 'render first') { f.props.animation = after; f.view(); resolve(true); await settle(); }
    else { resolve(true); await settle(); f.props.pending = false; f.view(); f.props.animation = after; }
    expect(f.node(64).focus).not.toHaveBeenCalled(); f.props.pending = false; const current = f.view();
    expect(current.cards[0].key).toBe('64'); expect(f.dom.activeElement).toBe(f.node(64));
    f.view(); expect(f.node(64).focus).toHaveBeenCalledOnce();
  });

  it.each(['refused', 'other focus', 'unmount', 'different source', 'blur round trip', 'unowned'])('does not reveal or focus an appended frame after %s', async (condition) => {
    const f = fixture(64); const view = f.view(); if (condition !== 'unowned') f.dom.activeElement = f.add;
    const after = [...f.props.animation, { tileId: 0, durationMs: 100 }];
    let resolve!: (value: boolean) => void; f.onChange.mockImplementation(() => new Promise<boolean>((done) => { resolve = done; }));
    const add = view.button('Add animation frame for tile 0'); add.onClick();
    if (condition === 'other focus') f.dom.activeElement = {};
    if (condition === 'unmount') f.managerScope.cleanups.forEach((cleanup) => cleanup());
    if (condition === 'different source') { f.props.animation = after.slice().reverse(); f.view(); }
    if (condition === 'blur round trip') { add.onBlur?.({ currentTarget: f.add }); f.dom.activeElement = f.add; }
    resolve(condition !== 'refused'); await settle(); f.props.animation = after; const current = f.view();
    expect(current.cards[0].key).toBe('0'); expect(f.node(64).focus).not.toHaveBeenCalled();
  });

  it.each(['Duration (ms)', 'Tile ID', 'Existing collection tile ID'])('keeps refused %s edits intact when adding a frame', async (title) => {
    const f = fixture(); const fieldScope = scope();
    if (title === 'Existing collection tile ID') f.props.availableTileIds = Array.from({ length: 130 }, (_, id) => id);
    let view = f.view();
    const field = () => { const element = view.field(1, title); const nodes = descendants(render(fieldScope, () => (element.type as any)(element.props))); flush(fieldScope); return connectedFieldProps(fieldScope, nodes.find((entry) => entry.type === 'input')!.props); };
    const value = title === 'Duration (ms)' ? '250' : '2';
    f.onChange.mockReturnValueOnce(false);
    field().onChange({ currentTarget: { value } }); field().onBlur(); await settle();
    expect(f.onChange).toHaveBeenCalledOnce();
    view.button('Add animation frame for tile 0').onClick();
    expect(f.onChange).toHaveBeenCalledOnce(); view = f.view();
    expect(f.props.animation).toHaveLength(130); expect(field().value).toBe(value); expect(view.warning).toContain('Finish or reset');
    field().onKeyDown(key('Escape')); view.button('Add animation frame for tile 0').onClick();
    expect(f.onChange).toHaveBeenCalledTimes(2); expect(f.props.animation).toHaveLength(131);
    expect(f.props.animation.at(-1)).toEqual({ tileId: 0, durationMs: 100 });
  });

  it('keeps an invalid collection ID draft after blur before Add frame', () => {
    const f = fixture(); const fieldScope = scope(); f.props.availableTileIds = Array.from({ length: 130 }, (_, id) => id);
    const view = f.view(); const element = view.field(1, 'Existing collection tile ID');
    const field = () => { const nodes = descendants(render(fieldScope, () => (element.type as any)(element.props))); flush(fieldScope); return connectedFieldProps(fieldScope, nodes.find((entry) => entry.type === 'input')!.props); };
    field().onChange({ currentTarget: { value: '999' } }); field().onBlur();
    view.button('Add animation frame for tile 0').onClick();
    expect(f.onChange).not.toHaveBeenCalled(); expect(field().value).toBe('999'); expect(f.view().warning).toContain('Finish or reset');
  });

  it.each(['pending', 'navigation blocked', 'source refresh', 'unmount'])('refuses Add frame with %s', (condition) => {
    const f = fixture(); const old = f.view();
    if (condition === 'pending') f.props.pending = true;
    if (condition === 'navigation blocked') f.setNavigation(false);
    if (condition === 'source refresh') f.props.animation = [...f.props.animation];
    const current = f.view();
    if (condition === 'unmount') f.managerScope.cleanups.forEach((cleanup) => cleanup());
    (condition === 'pending' ? current : old).button('Add animation frame for tile 0').onClick();
    expect(f.onChange).not.toHaveBeenCalled();
  });

  it.each([1, 65])('recovers keyboard focus after deleting the last card of %s frames', async (count) => {
    const f = fixture(count); let view = f.view(); if (count > 64) { view.button('Last tile animation page').onClick(); view = f.view(); }
    const index = count - 1; const button = f.node(index).delete; f.dom.activeElement = button;
    view.button(`Delete animation frame ${count}, tile ${index}`).onClick({ currentTarget: button }); await settle(); view = f.view();
    expect(f.props.animation).toHaveLength(count - 1);
    const target = count === 1 ? f.add : f.node(index - 1);
    expect(f.dom.activeElement).toBe(target); expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    if (count > 1) expect(view.cards.some((card) => Number(card.key) === index - 1)).toBe(true);
  });

  it('focuses the next surviving card after a middle deletion without arming its Delete button', async () => {
    const f = fixture(3); const view = f.view(); const button = f.node(1).delete; f.dom.activeElement = button;
    view.button('Delete animation frame 2, tile 1').onClick({ currentTarget: button }); await settle(); f.view();
    expect(f.props.animation.map((frame) => frame.tileId)).toEqual([0, 2]); expect(f.dom.activeElement).toBe(f.node(1)); expect(f.node(1).delete.focus).not.toHaveBeenCalled();
  });

  it.each(['render first', 'reply first'])('waits for both deletion confirmation and the matching frames with %s', async (order) => {
    const f = fixture(1); const view = f.view(); const button = f.node(0).delete; f.dom.activeElement = button;
    let resolve!: (value: boolean) => void; f.onChange.mockImplementation(() => new Promise<boolean>((yes) => { resolve = yes; }));
    view.button('Delete animation frame 1, tile 0').onClick({ currentTarget: button });
    f.props.pending = true; const pending = f.view().button('Delete animation frame 1, tile 0'); expect(pending.disabled).not.toBe(true); expect(pending['aria-disabled']).toBe(true);
    pending.onClick({ currentTarget: button }); expect(f.onChange).toHaveBeenCalledOnce();
    if (order === 'render first') { f.props.animation = []; f.view(); resolve(true); await settle(); }
    else { resolve(true); await settle(); f.props.pending = false; f.view(); f.props.animation = []; }
    expect(f.add.focus).not.toHaveBeenCalled(); f.props.pending = false; f.view(); expect(f.dom.activeElement).toBe(f.add);
    f.view(); expect(f.add.focus).toHaveBeenCalledOnce();
  });

  it.each(['refused', 'other focus', 'unmount', 'different order', 'blur round trip', 'unowned'])('does not take focus after a deletion with %s', async (condition) => {
    const f = fixture(3); const view = f.view(); const button = f.node(2).delete; if (condition !== 'unowned') f.dom.activeElement = button;
    let resolve!: (value: boolean) => void; f.onChange.mockImplementation(() => new Promise<boolean>((yes) => { resolve = yes; }));
    const remove = view.button('Delete animation frame 3, tile 2'); remove.onClick({ currentTarget: button });
    const after = f.props.animation.slice(0, 2);
    if (condition === 'other focus') f.dom.activeElement = {};
    if (condition === 'unmount') f.managerScope.cleanups.forEach((cleanup) => cleanup());
    if (condition === 'different order') { f.props.animation = [...after].reverse(); f.view(); }
    if (condition === 'blur round trip') { remove.onBlur({ currentTarget: button }); f.dom.activeElement = button; }
    resolve(condition !== 'refused'); await settle(); f.props.animation = after; f.view();
    expect(f.node(1).focus).not.toHaveBeenCalled(); expect(f.add.focus).not.toHaveBeenCalled();
  });

  it.each(['Duration (ms)', 'Tile ID', 'Existing collection tile ID'])('keeps unfinished %s drafts when drag or delete would change frame identities', (title) => {
    const f = fixture(); const fieldScope = scope();
    if (title === 'Existing collection tile ID') f.props.availableTileIds = Array.from({ length: 130 }, (_, id) => id);
    let view = f.view();
    const field = () => { const element = view.field(1, title); const nodes = descendants(render(fieldScope, () => (element.type as any)(element.props))); flush(fieldScope); return connectedFieldProps(fieldScope, nodes.find((entry) => entry.type === 'input')!.props); };
    field().onChange({ currentTarget: { value: '' } });
    const drag = dragEvent(); view.button('Drag animation frame 1').onDragStart(drag);
    expect.soft(drag.preventDefault).toHaveBeenCalledOnce(); expect.soft(f.props.onDraggedFrameIndexChange).not.toHaveBeenCalled();
    view.button('Delete animation frame 1, tile 0').onClick({ currentTarget: f.node(0).delete });
    view.button('Delete animation frame 2, tile 1').onClick({ currentTarget: f.node(1).delete });
    expect(f.onChange).not.toHaveBeenCalled(); view = f.view(); expect(field().value).toBe(''); expect(view.warning).toContain('Finish or reset');
    field().onKeyDown(key('Escape')); view.button('Delete animation frame 1, tile 0').onClick({ currentTarget: f.node(0).delete }); expect(f.props.animation).toHaveLength(129);
  });

  it('rechecks drafts at drop and keeps ordinary drag available after reset', () => {
    const f = fixture(); const fieldScope = scope(); f.props.canDropFrame = () => true;
    const view = f.view(); const element = view.field(0, 'Duration (ms)');
    const input = connectedFieldProps(fieldScope, descendants(render(fieldScope, () => (element.type as any)(element.props))).find((entry) => entry.type === 'input')!.props); flush(fieldScope);
    const start = dragEvent(); view.button('Drag animation frame 1').onDragStart(start); expect(start.preventDefault).not.toHaveBeenCalled(); expect(start.dataTransfer.setData).toHaveBeenCalledWith('text/plain', '0');
    input.onChange({ currentTarget: { value: '' } });
    const over = dragEvent(); view.cards[1].props.onDragOver(over); expect(over.preventDefault).not.toHaveBeenCalled();
    view.cards[1].props.onDrop(dragEvent()); expect(f.props.onDropFrame).not.toHaveBeenCalled(); expect(f.props.onDraggedFrameIndexChange).toHaveBeenLastCalledWith(undefined);
    input.onKeyDown(key('Escape')); view.button('Drag animation frame 1').onDragStart(dragEvent());
    view.cards[1].props.onDrop(dragEvent()); expect(f.props.onDropFrame).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('holds drag/delete while confirmation is pending or refused and releases on reset', async () => {
    const f = fixture(); const fieldScope = scope(); const view = f.view(); const element = view.field(0, 'Duration (ms)');
    const input = connectedFieldProps(fieldScope, descendants(render(fieldScope, () => (element.type as any)(element.props))).find((entry) => entry.type === 'input')!.props); flush(fieldScope);
    let resolve!: (value: boolean) => void; f.onChange.mockImplementationOnce(() => new Promise<boolean>((yes) => { resolve = yes; }));
    input.onChange({ currentTarget: { value: '250' } }); input.onBlur();
    const blocked = () => { view.button('Delete animation frame 1, tile 0').onClick({ currentTarget: f.node(0).delete }); view.button('Drag animation frame 1').onDragStart(dragEvent()); expect(f.onChange).toHaveBeenCalledTimes(1); expect(f.props.onDraggedFrameIndexChange).not.toHaveBeenCalled(); };
    blocked(); resolve(false); await settle(); blocked(); input.onKeyDown(key('Escape'));
    view.button('Delete animation frame 1, tile 0').onClick({ currentTarget: f.node(0).delete }); expect(f.onChange).toHaveBeenCalledTimes(2);
  });

  it.each(['source refresh', 'unmount'])('retires saved drag/delete handlers after %s', (change) => {
    const f = fixture(); f.props.canDropFrame = () => true; const view = f.view();
    if (change === 'source refresh') { f.props.animation = [...f.props.animation]; f.view(); }
    else f.managerScope.cleanups.forEach((cleanup) => cleanup());
    const start = dragEvent(); view.button('Drag animation frame 1').onDragStart(start);
    view.button('Delete animation frame 1, tile 0').onClick({ currentTarget: f.node(0).delete }); view.cards[1].props.onDrop(dragEvent());
    expect(start.preventDefault).toHaveBeenCalledOnce(); expect(f.onChange).not.toHaveBeenCalled(); expect(f.props.onDropFrame).not.toHaveBeenCalled();
    expect(vi.mocked(f.props.onDraggedFrameIndexChange).mock.calls.every(([value]) => value === undefined)).toBe(true);
  });

  it.each(['First', 'Previous', 'Next', 'Last'] as const)('keeps the %s page button focusable and inert at its reached boundary', (action) => {
    const f = fixture(); let view = f.view(); const before = structuredClone(f.props.animation);
    if (action !== 'Last') { view.button('Next tile animation page').onClick(); view = f.view(); }
    view.button(`${action} tile animation page`).onClick(); view = f.view();
    const control = view.button(`${action} tile animation page`); const first = action === 'First' || action === 'Previous' ? '0' : '128';
    expect(view.cards[0].key).toBe(first); expect(control.disabled).not.toBe(true); expect(control['aria-disabled']).toBe(true);
    control.onClick(); expect(f.view().cards[0].key).toBe(first); expect(f.props.animation).toEqual(before); expect(f.onChange).not.toHaveBeenCalled();
  });

  it.each(['First', 'Previous', 'Next', 'Last'] as const)('keeps the pending %s page button focusable while refusing activation', (action) => {
    const f = fixture(); const before = structuredClone(f.props.animation); f.props.pending = true; const control = f.view().button(`${action} tile animation page`);
    expect(control.disabled).not.toBe(true); expect(control['aria-disabled']).toBe(true); control.onClick(); expect(f.view().cards[0].key).toBe('0'); expect(f.props.animation).toEqual(before); expect(f.onChange).not.toHaveBeenCalled();
  });

  it('visits every bounded page with global labels and exact edit/delete targets', () => {
    const f = fixture(); let view = f.view(); expect(view.cards).toHaveLength(64); expect(view.button('First tile animation page')['aria-disabled']).toBe(true);
    view.button('Next tile animation page').onClick(); view = f.view(); expect(view.cards[0].props['aria-label']).toContain('frame 65, tile 64, 164');
    view.field(64, 'Duration (ms)').props.onCommit(250); expect(f.props.animation[64].durationMs).toBe(250); expect(f.props.animation[63].durationMs).toBe(163);
    view = f.view(); view.button('Last tile animation page').onClick(); view = f.view(); expect(view.cards).toHaveLength(2); expect(view.button('Next tile animation page')['aria-disabled']).toBe(true);
    view.button('Delete animation frame 130, tile 129').onClick({ currentTarget: f.node(129).delete }); expect(f.props.animation).toHaveLength(129);
    view = f.view(); view.button('Previous tile animation page').onClick(); view = f.view(); expect(view.cards[0].key).toBe('64');
    view.button('First tile animation page').onClick(); expect(f.view().cards[0].key).toBe('0');
  });

  it.each(['Duration (ms)', 'Tile ID', 'Existing collection tile ID'])('keeps unfinished and pending %s drafts mounted until reset', async (title) => {
    const f = fixture(); const fieldScope = scope(); let view = f.view();
    if (title === 'Existing collection tile ID') { f.props.availableTileIds = Array.from({ length: 130 }, (_, id) => id); view = f.view(); }
    const value = title === 'Duration (ms)' ? '250' : '129';
    const field = () => { const element = view.field(0, title); const nodes = descendants(render(fieldScope, () => (element.type as any)(element.props))); flush(fieldScope); return connectedFieldProps(fieldScope, nodes.find((entry) => entry.type === 'input')!.props); };
    field().onChange({ currentTarget: { value } }); view.button('Next tile animation page').onClick(); view = f.view(); expect(view.cards[0].key).toBe('0'); expect(view.warning).toContain('Finish or reset'); expect(field().value).toBe(value);
    let resolve!: (value: boolean) => void; f.onChange.mockImplementationOnce(() => new Promise<boolean>((yes) => { resolve = yes; }));
    field().onBlur(); view.button('Next tile animation page').onClick(); view = f.view(); expect(view.cards[0].key).toBe('0');
    resolve(false); await settle(); field().onKeyDown(key('Escape')); view.button('Next tile animation page').onClick(); expect(f.view().cards[0].key).toBe('64');
  });

  it.each(['down', 'up'] as const)('retains owned reorder focus across the %s page boundary', async (direction) => {
    const f = fixture(); let view = f.view(); if (direction === 'up') { view.button('Next tile animation page').onClick(); view = f.view(); }
    const from = direction === 'down' ? 63 : 64; const to = direction === 'down' ? 64 : 63; const source = f.node(from)[direction]; f.dom.activeElement = source;
    view.button(`Move animation frame ${from + 1} ${direction}`).onClick({ currentTarget: source }); await settle(); view = f.view();
    expect(f.props.animation[to].tileId).toBe(from); expect(view.cards.some((card) => Number(card.key) === to)).toBe(true);
    expect(f.node(to)[direction].focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.dom.activeElement).toBe(f.node(to)[direction]);
  });

  it('releases the page gate after a confirmed field commit without losing that edit', async () => {
    const f = fixture(); const view = f.view(); const fieldScope = scope(); const element = view.field(0, 'Duration (ms)');
    const input = connectedFieldProps(fieldScope, descendants(render(fieldScope, () => (element.type as any)(element.props))).find((entry) => entry.type === 'input')!.props); flush(fieldScope);
    input.onChange({ currentTarget: { value: '250' } }); input.onBlur(); await settle();
    f.view().button('Next tile animation page').onClick(); expect(f.view().cards[0].key).toBe('64'); expect(f.props.animation[0].durationMs).toBe(250);
  });

  it('does not reclaim focus moved elsewhere during a confirmed page-crossing reorder', async () => {
    const f = fixture(); const view = f.view(); const source = f.node(63).down; f.dom.activeElement = source;
    view.button('Move animation frame 64 down').onClick({ currentTarget: source }); const elsewhere = {}; f.dom.activeElement = elsewhere;
    await settle(); f.view(); expect(f.dom.activeElement).toBe(elsewhere); expect(f.node(64).down.focus).not.toHaveBeenCalled();
  });

  it('blocks navigation during pending/drag ownership and retires old source/unmounted page controls', () => {
    const f = fixture(); const original = f.view(); f.setNavigation(false); original.button('Next tile animation page').onClick(); expect(f.view().cards[0].key).toBe('0');
    f.setNavigation(true); f.props.animation = [...f.props.animation]; let current = f.view(); original.button('Next tile animation page').onClick(); expect(f.view().cards[0].key).toBe('0');
    f.props.pending = true; current = f.view(); current.button('Next tile animation page').onClick(); expect(f.view().cards[0].key).toBe('0');
    f.props.pending = false; current = f.view(); f.managerScope.cleanups.forEach((cleanup) => cleanup()); current.button('Next tile animation page').onClick(); expect(f.view().cards[0].key).toBe('0');
  });
});
