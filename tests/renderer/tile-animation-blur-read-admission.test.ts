import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileAnimationFrameManager } from '../../src/renderer/components/TileAnimationEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (value: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = value; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.every((value: unknown, i: number) => value === deps[i])) return;
    hooks.values[index] = { deps };
    hooks.effects.push(() => { const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); });
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
const handlers = ['add', 'up', 'down', 'delete', 'card'] as const;
type Handler = typeof handlers[number];
const probes = ['counting target', 'throwing target', 'throwing connection'] as const;
type Probe = typeof probes[number];
function fixture() {
  const dom = { activeElement: {} as unknown, foreground: true, hasFocus: () => dom.foreground }, onChange = vi.fn();
  const props: Parameters<typeof TileAnimationFrameManager>[0] = { tileId: 0, animation: [0, 1, 2, 3].map(tileId => ({ tileId, durationMs: 100 })), tileCount: 4, preview: null, pending: false,
    canDropFrame: () => false, canNavigate: () => true, onDropFrame: vi.fn(), onDraggedFrameIndexChange: vi.fn(), onDropFrameIndexChange: vi.fn(), onChange };
  const node = () => { const value = { isConnected: true, disabled: false, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() }; value.focus = vi.fn(() => { dom.activeElement = value; }); return value; };
  const makeCard = () => { const up = Object.assign(node(), { closest: () => list }), down = Object.assign(node(), { closest: () => list }), remove = Object.assign(node(), { closest: () => list }); return Object.assign(node(), { up, down, remove, querySelector: (selector: string) => selector.includes('"up"') ? up : down }); };
  const cards = props.animation.map(() => makeCard());
  const list = { isConnected: true, ownerDocument: dom, querySelectorAll: () => cards }, add = node();
  const render = () => {
    hooks.cursor = 0; const all = descendants(TileAnimationFrameManager(props)), articles = all.filter(entry => entry.type === 'article');
    const listElement = all.find(entry => entry.props.className === 'tile-animation-frame-list')!, addElement = all.find(entry => entry.props['aria-label'] === 'Add animation frame for tile 0')!;
    listElement.props.ref.current = list; addElement.props.ref.current = add;
    const controls = articles.map((entry, index) => {
      const buttons = descendants(entry).filter(button => button.type === 'button'), up = buttons.find(button => button.props['data-frame-move'] === 'up')!.props, down = buttons.find(button => button.props['data-frame-move'] === 'down')!.props, remove = buttons.find(button => button.props.className === 'tile-animation-delete')!.props;
      if (!cards[index]) cards[index] = makeCard();
      cards[index].up.disabled = up.disabled; cards[index].down.disabled = down.disabled;
      return { up, down, delete: remove, card: entry.props };
    });
    hooks.effects.splice(0).forEach(effect => effect()); return { add: addElement.props, controls };
  };
  const first = render(), callback = (kind: Handler, view = first) => kind === 'add' ? view.add.onBlur : view.controls[1][kind].onBlur;
  const source = (kind: Handler): any => kind === 'add' ? add : kind === 'card' ? cards[1] : kind === 'delete' ? cards[1].remove : cards[1][kind];
  let reply: ((applied: boolean) => void) | undefined;
  const begin = async (kind: Handler) => {
    const view = render(); onChange.mockImplementation(() => new Promise<boolean>(resolve => { reply = resolve; })); dom.activeElement = source(kind);
    if (kind === 'add') view.add.onClick();
    else if (kind === 'card') { dom.activeElement = cards[1].down; view.controls[1].down.onClick({ currentTarget: cards[1].down }); }
    else view.controls[1][kind].onClick({ currentTarget: source(kind) });
    await settle();
  };
  const complete = async (applied = true) => { const after = onChange.mock.calls[0]?.[0]; reply?.(applied); await settle(); if (applied && after) props.animation = after; render(); };
  return { props, dom, cards, list, add, onChange, first, render, callback, source, begin, complete, unmount: () => hooks.cleanups.forEach(cleanup => cleanup()) };
}
const subject = readFileSync('src/renderer/components/TileAnimationEditor.tsx', 'utf8');
const admitted = (subject.match(/onBlur=\{\(event\) => \{ if \(!moveFocus\.current\) return; if \(/g) ?? []).length === 5;
function probeEvent(source: any, probe: Probe) {
  const reads = { target: 0, connection: 0 }, marker = new Error('blur source probe'), target = Object.create(source);
  Object.defineProperty(target, 'isConnected', { get: () => { reads.connection++; if (probe === 'throwing connection') throw marker; return true; } });
  const event = { target };
  Object.defineProperty(event, 'currentTarget', { get: () => { if (probe === 'throwing target' || reads.connection === 0 || 'up' in source) reads.target++; if (probe === 'throwing target') throw marker; return target; } });
  return { event, reads, marker };
}
describe('tile animation blur focus request admission', () => {
  for (const kind of handlers) it.each(probes)('declines absent '+kind+' before source fields for %s', probe => {
    const f = fixture(), before = [...f.props.animation], p = probeEvent(f.source(kind), probe);
    if (!admitted && probe !== 'counting target') expect(() => f.callback(kind)(p.event)).toThrow(p.marker);
    else expect(() => f.callback(kind)(p.event)).not.toThrow();
    expect(p.reads).toEqual(admitted ? { target: 0, connection: 0 } : probe === 'throwing target' ? { target: 1, connection: 0 } : { target: kind === 'card' && probe === 'counting target' ? 2 : 1, connection: 1 });
    expect(f.props.animation).toEqual(before); expect(f.onChange).not.toHaveBeenCalled(); expect(f.cards.every(card => card.focus.mock.calls.length === 0)).toBe(true);
  });
  it.each(handlers)('keeps quiet absent %s delivery unchanged', kind => { const f = fixture(); expect(() => f.callback(kind)({ currentTarget: f.source(kind), target: f.source(kind) })).not.toThrow(); expect(f.onChange).not.toHaveBeenCalled(); expect(f.cards.every(card => card.focus.mock.calls.length === 0)).toBe(true); });
  for (const kind of handlers) it.each(['counting target', 'throwing target', 'throwing connection'] as const)('reads present '+kind+' source fields for %s', async probe => {
    const f = fixture(); await f.begin(kind); const p = probeEvent(f.source(kind), probe);
    if (probe === 'counting target') expect(() => f.callback(kind)(p.event)).not.toThrow(); else expect(() => f.callback(kind)(p.event)).toThrow(p.marker);
    expect(p.reads.target).toBeGreaterThan(0); expect(p.reads.connection).toBe(probe === 'throwing target' ? 0 : 1); expect(f.onChange).toHaveBeenCalledOnce(); await f.complete(false);
  });
  it.each(['add', 'up', 'down', 'delete'] as const)('clears a pending %s focus request on matching blur', async kind => {
    const f = fixture(); await f.begin(kind); const source = f.source(kind); f.dom.activeElement = {}; f.callback(kind)({ currentTarget: source, target: source }); f.dom.activeElement = source; await f.complete(); expect(f.cards.every(card => card.focus.mock.calls.length === 0 && card.up.focus.mock.calls.length === 0 && card.down.focus.mock.calls.length === 0)).toBe(true);
    const p = probeEvent(source, 'throwing target'); if (admitted) expect(() => f.callback(kind)(p.event)).not.toThrow(); else expect(() => f.callback(kind)(p.event)).toThrow(p.marker); expect(p.reads.target).toBe(admitted ? 0 : 1);
  });
  it.each(['foreign', 'detached', 'card structural request', 'nested card target'] as const)('preserves %s blur refusal with a live structural request', async mode => {
    const f = fixture(); await f.begin('down'); const source = mode === 'card structural request' || mode === 'nested card target' ? f.cards[1] : mode === 'foreign' ? f.cards[0].down : f.cards[1].down;
    if (mode === 'detached') source.isConnected = false;
    const callback = mode.includes('card') ? f.callback('card') : f.callback('down'); callback({ currentTarget: source, target: mode === 'nested card target' ? {} : source }); if (mode === 'detached') source.isConnected = true;
    await f.complete(); expect(f.cards[2].down.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.dom.activeElement).toBe(f.cards[2].down);
  });
  it.each(handlers)('declines absent unmounted %s source without reviving focus', async kind => {
    const f = fixture(); await f.begin(kind); f.unmount(); const p = probeEvent(f.source(kind), 'throwing target'); if (admitted) expect(() => f.callback(kind)(p.event)).not.toThrow(); else expect(() => f.callback(kind)(p.event)).toThrow(p.marker); expect(p.reads.target).toBe(admitted ? 0 : 1); await f.complete(false); expect(f.cards.every(card => card.focus.mock.calls.length === 0)).toBe(true);
  });
});
