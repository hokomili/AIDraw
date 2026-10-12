import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'tag page post cancellation admission',
  useRef: (initial: unknown) => { const i = hooks.cursor++; return hooks.values[i] ?? (hooks.values[i] = { current: initial }); },
  useState: (initial: any) => {
    const i = hooks.cursor++, slot = hooks.values[i] ?? (hooks.values[i] = { state: true, current: typeof initial === 'function' ? initial() : initial });
    return [slot.current, (value: any) => { hooks.writes++; slot.current = typeof value === 'function' ? value(slot.current) : value; }];
  },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const i = hooks.cursor++, previous = hooks.values[i];
    if (previous?.deps.length === deps.length && previous.deps.every((v: unknown, n: number) => Object.is(v, deps[n]))) return;
    hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[i] = { deps: [...deps], cleanup: setup() }; });
  },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; hooks.effects = []; vi.unstubAllGlobals(); });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fixture(index: number, selected = true) {
  const raw: PixelAnimationTagSpan[] = Array.from({ length: 130 }, (_, ordinal) => ({ tag: { id: 'tag-' + ordinal, name: 'Tag ' + ordinal, fromFrameId: 'frame-0', toFrameId: 'frame-0', direction: 'forward', color: '#123456' }, order: ordinal, fromIndex: 0, toIndex: 0, frameCount: 1 }));
  const access = { active: false, reads: [] as string[], fail: false, fault: new Error('stale page spans') };
  const spans = new Proxy(raw, { get(target, key, receiver) {
    if (access.active && (key === 'length' || /^(?:0|64|128)$/.test(String(key)))) {
      access.reads.push(key === 'length' ? 'spans.length' : 'spans[' + String(key) + ']');
      if (access.fail) throw access.fault;
    }
    return Reflect.get(target, key, receiver);
  } });
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const props = { spans, activeFrameIndex: 0, selectedTagId: selected ? 'tag-' + index : undefined, onSelect: vi.fn(), onEdit: vi.fn() };
  const render = () => { hooks.cursor = 0; const all = descendants(AnimationTagStrip(props)); hooks.effects.splice(0).forEach(effect => effect()); return {
    tags: all.filter(element => element.type === 'button' && element.props.onKeyDown),
    button: (direction: string) => all.find(element => element.props['aria-label'] === direction + ' animation tags')!.props,
  }; };
  let view = render();
  const roving = hooks.values.find(value => value?.state && typeof value.current === 'string'), pages = hooks.values.find(value => value?.state && typeof value.current === 'boolean'), query = hooks.values.find(value => typeof value?.current?.query === 'string');
  if (!roving || !pages || !query) throw new Error('Missing browsing state');
  if (!selected) { roving.current = 'tag-' + index; view = render(); }
  query.current = { query: 'ta', at: 990 };
  return { props, raw, spans, dom, access, view, render, roving, pages, query, index };
}
const source = readFileSync(new URL('../../src/renderer/components/AnimationTagTimeline.tsx', import.meta.url), 'utf8');
const guarded = source.includes('if (!isCurrent() || event?.defaultPrevented || !isCurrent() || start < 0 || start >= spans.length) return;');
const routes = [[5, 'Next', 64], [70, 'Previous', 0], [70, 'Next', 128], [129, 'Previous', 64]] as const;
const reasons = ['unmounted', 'spans refreshed'] as const;
type EventKind = 'ordinary' | 'canceled' | 'throwing' | 'missing' | 'null';
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) {
  const active = f.access.active; f.access.active = false;
  try { if (reason === 'unmounted') hooks.values.forEach(value => value?.cleanup?.()); else { f.props.spans = structuredClone(f.raw); f.render(); } }
  finally { f.access.active = active; }
}
function probe(f: ReturnType<typeof fixture>, kind: EventKind = 'ordinary', during?: () => void, fail = false) {
  const eventReads: string[] = [], fault = new Error('page cancellation');
  const event = { get defaultPrevented() { eventReads.push('defaultPrevented'); during?.(); if (kind === 'throwing') throw fault; return kind === 'canceled'; },
    get currentTarget() { eventReads.push('currentTarget'); throw new Error('Unexpected page target evaluation'); },
  };
  const deliver = (handler: (event: any) => void) => { f.access.active = true; f.access.fail = fail; let thrown: unknown;
    try { handler(kind === 'missing' ? undefined : kind === 'null' ? null : event); } catch (error) { thrown = error; } finally { f.access.active = false; }
    return thrown;
  };
  return { event, eventReads, fault, deliver };
}
function quiet(f: ReturnType<typeof fixture>, writes: number, query: unknown, pages = false) {
  expect(hooks.writes).toBe(writes); expect(f.pages.current).toBe(pages); expect(f.query.current).toEqual(query); expect(f.roving.current).toBe('tag-' + f.index);
  expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.props.activeFrameIndex).toBe(0); expect(f.dom.activeElement).toBe(f.dom.body);
}
function accepted(f: ReturnType<typeof fixture>, destination: number, writes: number) {
  expect(hooks.writes).toBe(writes + 2); expect(f.pages.current).toBe(true); expect(f.roving.current).toBe('tag-' + destination); expect(f.query.current).toEqual({ query: '', at: 0 });
  expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.props.activeFrameIndex).toBe(0); expect(f.dom.activeElement).toBe(f.dom.body);
}
describe('animation tag page post cancellation admission', () => {
  it.each(reasons.flatMap(reason => routes.flatMap(([index, direction, destination]) => [false, true].map(selected => [reason, index, direction, destination, selected] as const))))('retires %s after tag %s %s cancellation toward %s with selected %s before span evaluation', (reason, index, direction, destination, selected) => {
    const f = fixture(index, selected), handler = f.view.button(direction).onClick; let writes = hooks.writes, query = structuredClone(f.query.current);
    const p = probe(f, 'ordinary', () => { retire(f, reason); writes = hooks.writes; query = structuredClone(f.query.current); }, true);
    expect(p.deliver(handler)).toBe(guarded ? undefined : f.access.fault); expect(p.eventReads).toEqual(['defaultPrevented']); expect(f.access.reads).toEqual(guarded ? [] : ['spans.length']); quiet(f, writes, query);
  });
  it.each(reasons.flatMap(reason => routes.flatMap(([index, direction, destination]) => [false, true].map(selected => [reason, index, direction, destination, selected] as const))))('retires %s after tag %s %s cancellation toward %s with selected %s before browsing effects', (reason, index, direction, destination, selected) => {
    const f = fixture(index, selected), handler = f.view.button(direction).onClick; let writes = hooks.writes, query = structuredClone(f.query.current);
    const p = probe(f, 'ordinary', () => { retire(f, reason); writes = hooks.writes; query = structuredClone(f.query.current); });
    expect(p.deliver(handler)).toBeUndefined(); expect(p.eventReads).toEqual(['defaultPrevented']); expect(f.access.reads).toEqual(guarded ? [] : ['spans.length', 'spans[' + destination + ']']);
    if (guarded) quiet(f, writes, query); else accepted(f, destination, writes);
  });
  it.each(routes.flatMap(([index, direction, destination]) => [false, true].flatMap(selected => (['ordinary', 'canceled', 'throwing', 'missing', 'null'] as const).map(kind => [index, direction, destination, selected, kind] as const))))('preserves current tag %s %s toward %s with selected %s and %s event', (index, direction, destination, selected, kind) => {
    const f = fixture(index, selected), writes = hooks.writes, query = structuredClone(f.query.current), before = structuredClone(f.raw), p = probe(f, kind);
    expect(p.deliver(f.view.button(direction).onClick)).toBe(kind === 'throwing' ? p.fault : undefined); expect(p.eventReads).toEqual(kind === 'missing' || kind === 'null' ? [] : ['defaultPrevented']);
    if (kind === 'canceled' || kind === 'throwing') { expect(f.access.reads).toEqual([]); quiet(f, writes, query); }
    else { expect(f.access.reads).toEqual(['spans.length', 'spans[' + destination + ']']); accepted(f, destination, writes); }
    expect(f.raw).toEqual(before); expect(f.props.selectedTagId).toBe(selected ? 'tag-' + index : undefined);
  });
  it.each(reasons.flatMap(reason => routes.flatMap(([index, direction]) => [false, true].flatMap(selected => (['canceled', 'throwing'] as const).map(kind => [reason, index, direction, selected, kind] as const)))))('keeps %s tag %s %s with selected %s under %s cancellation', (reason, index, direction, selected, kind) => {
    const f = fixture(index, selected), handler = f.view.button(direction).onClick; let writes = hooks.writes, query = structuredClone(f.query.current);
    const p = probe(f, kind, () => { retire(f, reason); writes = hooks.writes; query = structuredClone(f.query.current); });
    expect(p.deliver(handler)).toBe(kind === 'throwing' ? p.fault : undefined); expect(p.eventReads).toEqual(['defaultPrevented']); expect(f.access.reads).toEqual([]); quiet(f, writes, query);
  });
  it.each(reasons.flatMap(reason => routes.flatMap(([index, direction]) => [false, true].map(selected => [reason, index, direction, selected] as const))))('declines already %s tag %s %s with selected %s before cancellation', (reason, index, direction, selected) => {
    const f = fixture(index, selected), handler = f.view.button(direction).onClick; retire(f, reason); const writes = hooks.writes, query = structuredClone(f.query.current), p = probe(f, 'throwing');
    expect(p.deliver(handler)).toBeUndefined(); expect(p.eventReads).toEqual([]); expect(f.access.reads).toEqual([]); quiet(f, writes, query);
  });
  it.each(routes.flatMap(([index, direction, destination]) => [false, true].flatMap(selected => ['held', 'reentrant'].map(kind => [index, direction, destination, selected, kind] as const))))('keeps same spans tag %s %s toward %s with selected %s after %s render', (index, direction, destination, selected, kind) => {
    const f = fixture(index, selected), handler = f.view.button(direction).onClick, refresh = () => {
      const active = f.access.active; f.access.active = false;
      try { f.props.selectedTagId = 'tag-' + (index === 129 ? 128 : index + 1); f.render(); } finally { f.access.active = active; }
    };
    if (kind === 'held') refresh(); const writes = hooks.writes, p = probe(f, 'ordinary', kind === 'reentrant' ? refresh : undefined);
    expect(p.deliver(handler)).toBeUndefined(); expect(p.eventReads).toEqual(['defaultPrevented']); expect(f.access.reads).toEqual(['spans.length', 'spans[' + destination + ']']); accepted(f, destination, writes);
    expect(f.props.spans).toBe(f.spans); expect(f.props.selectedTagId).toBe('tag-' + (index === 129 ? 128 : index + 1));
  });
  it.each([[5, 'Previous'], [129, 'Next']].flatMap(([index, direction]) => [false, true].flatMap(selected => (['ordinary', 'canceled', 'throwing', 'missing', 'null'] as const).map(kind => [index as number, direction as string, selected, kind] as const))))('retains tag %s %s boundary with selected %s and %s event', (index, direction, selected, kind) => {
    const f = fixture(index, selected), writes = hooks.writes, query = structuredClone(f.query.current), p = probe(f, kind);
    expect(p.deliver(f.view.button(direction).onClick)).toBe(kind === 'throwing' ? p.fault : undefined); expect(p.eventReads).toEqual(kind === 'missing' || kind === 'null' ? [] : ['defaultPrevented']);
    expect(f.access.reads).toEqual(direction === 'Next' && kind !== 'canceled' && kind !== 'throwing' ? ['spans.length'] : []); quiet(f, writes, query);
  });
  it.each(routes.flatMap(([index, direction, destination]) => [false, true].map(selected => [index, direction, destination, selected] as const)))('preserves missing destination for tag %s %s toward %s with selected %s', (index, direction, destination, selected) => {
    const f = fixture(index, selected), writes = hooks.writes, p = probe(f); delete f.raw[destination];
    expect(p.deliver(f.view.button(direction).onClick)).toBeInstanceOf(TypeError); expect(p.eventReads).toEqual(['defaultPrevented']); expect(f.access.reads).toEqual(['spans.length', 'spans[' + destination + ']']);
    expect(hooks.writes).toBe(writes + 1); expect(f.pages.current).toBe(true); expect(f.roving.current).toBe('tag-' + index); expect(f.query.current).toEqual({ query: '', at: 0 }); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
  });
});
