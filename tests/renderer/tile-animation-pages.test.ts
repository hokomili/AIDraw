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
function dragEvent() { return { preventDefault: vi.fn(), dataTransfer: { effectAllowed: '', setData: vi.fn() } }; }

function fixture(count = 130) {
  const managerScope = scope(); const dom = { body: {}, activeElement: {} as unknown }; dom.activeElement = dom.body;
  const nodes = new Map<number, any>(); let visible: number[] = []; let navigation = true;
  const list = { isConnected: true, querySelectorAll: () => visible.map((index) => nodes.get(index)) };
  function node(index: number) {
    if (nodes.has(index)) return nodes.get(index);
    const card: any = { isConnected: true, scrollIntoView: vi.fn(), ownerDocument: dom };
    card.focus = vi.fn(() => { dom.activeElement = card; });
    for (const direction of ['up', 'down']) { const button: any = { isConnected: true, disabled: false, ownerDocument: dom, closest: () => list, scrollIntoView: vi.fn() }; button.focus = vi.fn(() => { dom.activeElement = button; }); card[direction] = button; }
    card.querySelector = (selector: string) => card[selector.includes('"up"') ? 'up' : 'down']; nodes.set(index, card); return card;
  }
  const props: Parameters<typeof TileAnimationFrameManager>[0] = { tileId: 0, animation: Array.from({ length: count }, (_, tileId) => ({ tileId, durationMs: 100 + tileId })), tileCount: count, preview: null, pending: false,
    canNavigate: () => navigation, canDropFrame: () => false, onDropFrame: vi.fn(), onDraggedFrameIndexChange: vi.fn(), onDropFrameIndexChange: vi.fn(), onChange: vi.fn() };
  const onChange = vi.mocked(props.onChange); onChange.mockImplementation((animation) => { props.animation = animation; return true; });
  const view = () => {
    const tree = render(managerScope, () => TileAnimationFrameManager(props)); const elements = descendants(tree); const cards = elements.filter((entry) => entry.type === 'article');
    const nextVisible = cards.map((card) => Number(card.key));
    for (const index of visible) if (!nextVisible.includes(index)) { const card = node(index); card.isConnected = false; card.up.isConnected = false; card.down.isConnected = false; if ([card, card.up, card.down].includes(dom.activeElement)) dom.activeElement = dom.body; }
    visible = nextVisible;
    for (const card of cards) { const target = node(Number(card.key)); target.isConnected = true; for (const direction of ['up', 'down']) { const control = descendants(card).find((entry) => entry.props['data-frame-move'] === direction)!; target[direction].isConnected = true; target[direction].disabled = control.props.disabled; } }
    flush(managerScope);
    return { cards, button: (label: string) => elements.find((entry) => entry.props['aria-label'] === label)!.props,
      warning: elements.find((entry) => entry.props.role === 'alert')?.props.children,
      field: (index: number, title: string) => descendants(cards.find((card) => Number(card.key) === index)).find((entry) => entry.props.title === title && typeof entry.type === 'function')! };
  };
  return { props, onChange, dom, node, view, managerScope, setNavigation: (value: boolean) => { navigation = value; } };
}

describe('tile-animation frame pages', () => {
  it.each(['Duration (ms)', 'Tile ID', 'Existing collection tile ID'])('keeps unfinished %s drafts when drag or delete would change frame identities', (title) => {
    const f = fixture(); const fieldScope = scope();
    if (title === 'Existing collection tile ID') f.props.availableTileIds = Array.from({ length: 130 }, (_, id) => id);
    let view = f.view();
    const field = () => { const element = view.field(1, title); const nodes = descendants(render(fieldScope, () => (element.type as any)(element.props))); flush(fieldScope); return nodes.find((entry) => entry.type === 'input')!.props; };
    field().onChange({ currentTarget: { value: '' } });
    const drag = dragEvent(); view.button('Drag animation frame 1').onDragStart(drag);
    expect.soft(drag.preventDefault).toHaveBeenCalledOnce(); expect.soft(f.props.onDraggedFrameIndexChange).not.toHaveBeenCalled();
    view.button('Delete animation frame 1, tile 0').onClick();
    view.button('Delete animation frame 2, tile 1').onClick();
    expect(f.onChange).not.toHaveBeenCalled(); view = f.view(); expect(field().value).toBe(''); expect(view.warning).toContain('Finish or reset');
    field().onKeyDown(key('Escape')); view.button('Delete animation frame 1, tile 0').onClick(); expect(f.props.animation).toHaveLength(129);
  });

  it('rechecks drafts at drop and keeps ordinary drag available after reset', () => {
    const f = fixture(); const fieldScope = scope(); f.props.canDropFrame = () => true;
    const view = f.view(); const element = view.field(0, 'Duration (ms)');
    const input = descendants(render(fieldScope, () => (element.type as any)(element.props))).find((entry) => entry.type === 'input')!.props; flush(fieldScope);
    const start = dragEvent(); view.button('Drag animation frame 1').onDragStart(start); expect(start.preventDefault).not.toHaveBeenCalled(); expect(start.dataTransfer.setData).toHaveBeenCalledWith('text/plain', '0');
    input.onChange({ currentTarget: { value: '' } });
    const over = dragEvent(); view.cards[1].props.onDragOver(over); expect(over.preventDefault).not.toHaveBeenCalled();
    view.cards[1].props.onDrop(dragEvent()); expect(f.props.onDropFrame).not.toHaveBeenCalled(); expect(f.props.onDraggedFrameIndexChange).toHaveBeenLastCalledWith(undefined);
    input.onKeyDown(key('Escape')); view.button('Drag animation frame 1').onDragStart(dragEvent());
    view.cards[1].props.onDrop(dragEvent()); expect(f.props.onDropFrame).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('holds drag/delete while confirmation is pending or refused and releases on reset', async () => {
    const f = fixture(); const fieldScope = scope(); const view = f.view(); const element = view.field(0, 'Duration (ms)');
    const input = descendants(render(fieldScope, () => (element.type as any)(element.props))).find((entry) => entry.type === 'input')!.props; flush(fieldScope);
    let resolve!: (value: boolean) => void; f.onChange.mockImplementationOnce(() => new Promise<boolean>((yes) => { resolve = yes; }));
    input.onChange({ currentTarget: { value: '250' } }); input.onBlur();
    const blocked = () => { view.button('Delete animation frame 1, tile 0').onClick(); view.button('Drag animation frame 1').onDragStart(dragEvent()); expect(f.onChange).toHaveBeenCalledTimes(1); expect(f.props.onDraggedFrameIndexChange).not.toHaveBeenCalled(); };
    blocked(); resolve(false); await settle(); blocked(); input.onKeyDown(key('Escape'));
    view.button('Delete animation frame 1, tile 0').onClick(); expect(f.onChange).toHaveBeenCalledTimes(2);
  });

  it.each(['source refresh', 'unmount'])('retires saved drag/delete handlers after %s', (change) => {
    const f = fixture(); f.props.canDropFrame = () => true; const view = f.view();
    if (change === 'source refresh') { f.props.animation = [...f.props.animation]; f.view(); }
    else f.managerScope.cleanups.forEach((cleanup) => cleanup());
    const start = dragEvent(); view.button('Drag animation frame 1').onDragStart(start);
    view.button('Delete animation frame 1, tile 0').onClick(); view.cards[1].props.onDrop(dragEvent());
    expect(start.preventDefault).toHaveBeenCalledOnce(); expect(f.onChange).not.toHaveBeenCalled(); expect(f.props.onDropFrame).not.toHaveBeenCalled();
    expect(vi.mocked(f.props.onDraggedFrameIndexChange).mock.calls.every(([value]) => value === undefined)).toBe(true);
  });

  it('visits every bounded page with global labels and exact edit/delete targets', () => {
    const f = fixture(); let view = f.view(); expect(view.cards).toHaveLength(64); expect(view.button('First tile animation page').disabled).toBe(true);
    view.button('Next tile animation page').onClick(); view = f.view(); expect(view.cards[0].props['aria-label']).toContain('frame 65, tile 64, 164');
    view.field(64, 'Duration (ms)').props.onCommit(250); expect(f.props.animation[64].durationMs).toBe(250); expect(f.props.animation[63].durationMs).toBe(163);
    view = f.view(); view.button('Last tile animation page').onClick(); view = f.view(); expect(view.cards).toHaveLength(2); expect(view.button('Next tile animation page').disabled).toBe(true);
    view.button('Delete animation frame 130, tile 129').onClick(); expect(f.props.animation).toHaveLength(129);
    view = f.view(); view.button('Previous tile animation page').onClick(); view = f.view(); expect(view.cards[0].key).toBe('64');
    view.button('First tile animation page').onClick(); expect(f.view().cards[0].key).toBe('0');
  });

  it.each(['Duration (ms)', 'Tile ID', 'Existing collection tile ID'])('keeps unfinished and pending %s drafts mounted until reset', async (title) => {
    const f = fixture(); const fieldScope = scope(); let view = f.view();
    if (title === 'Existing collection tile ID') { f.props.availableTileIds = Array.from({ length: 130 }, (_, id) => id); view = f.view(); }
    const value = title === 'Duration (ms)' ? '250' : '129';
    const field = () => { const element = view.field(0, title); const nodes = descendants(render(fieldScope, () => (element.type as any)(element.props))); flush(fieldScope); return nodes.find((entry) => entry.type === 'input')!.props; };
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
    const input = descendants(render(fieldScope, () => (element.type as any)(element.props))).find((entry) => entry.type === 'input')!.props; flush(fieldScope);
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
