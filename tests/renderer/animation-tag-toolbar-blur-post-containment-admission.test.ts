import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'tag toolbar post containment admission',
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
function fixture(index = 5, selected = true) {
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
    root: all.find(element => element.props.role === 'toolbar')!,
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
const guarded = source.includes("!event.currentTarget.contains(event.relatedTarget) && isCurrent()");
const reasons = ['unmounted', 'spans refreshed'] as const;
type ReadStage = 'currentTarget' | 'contains' | 'relatedTarget' | 'containment';
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) {
  if (reason === 'unmounted') hooks.values.forEach(value => value?.cleanup?.());
  else { f.props.spans = structuredClone(f.raw); f.render(); }
}
function blurProbe(stage?: ReadStage, during?: () => void, inside = false, throws?: ReadStage) {
  const reads: string[] = [], fault = new Error('toolbar containment'), related = {}, target = {
    get contains() { mark('contains'); return function(this: unknown, candidate: unknown) { mark('containment'); expect(this).toBe(target); expect(candidate).toBe(related); return inside; }; },
  };
  function mark(part: ReadStage) { reads.push(part); if (part === stage) during?.(); if (part === throws) throw fault; }
  const event = { get currentTarget() { mark('currentTarget'); return target; }, get relatedTarget() { mark('relatedTarget'); return related; } };
  const deliver = (handler: (event: any) => void) => { let thrown: unknown; try { handler(event); } catch (error) { thrown = error; } return thrown; };
  return { reads, fault, deliver };
}
function quiet(f: ReturnType<typeof fixture>, writes: number, query: unknown) {
  expect(f.query.current).toEqual(query); expect(hooks.writes).toBe(writes); expect(f.pages.current).toBe(false); expect(f.roving.current).toBe('tag-' + f.index);
  expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.props.activeFrameIndex).toBe(0); expect(f.dom.activeElement).toBe(f.dom.body);
}
describe('animation tag toolbar blur post containment admission', () => {

  it.each(reasons.flatMap(reason => (['currentTarget', 'contains', 'relatedTarget', 'containment'] as const).flatMap(stage => [false, true].map(selected => [reason, stage, selected] as const))))('retires %s during %s containment with selected %s before prefix reset', (reason, stage, selected) => {
    const f = fixture(5, selected), handler = f.view.root.props.onBlur; let writes = hooks.writes, query = structuredClone(f.query.current);
    const p = blurProbe(stage, () => { retire(f, reason); writes = hooks.writes; query = structuredClone(f.query.current); });
    expect(p.deliver(handler)).toBeUndefined(); expect(p.reads).toEqual(['currentTarget', 'contains', 'relatedTarget', 'containment']);
    quiet(f, writes, guarded ? query : { query: '', at: 0 });
  });
  it.each(reasons.flatMap(reason => (['currentTarget', 'contains', 'relatedTarget', 'containment'] as const).flatMap(stage => [false, true].map(selected => [reason, stage, selected] as const))))('retains %s during %s contained destination with selected %s', (reason, stage, selected) => {
    const f = fixture(5, selected), handler = f.view.root.props.onBlur; let writes = hooks.writes, query = structuredClone(f.query.current);
    const p = blurProbe(stage, () => { retire(f, reason); writes = hooks.writes; query = structuredClone(f.query.current); }, true);
    expect(p.deliver(handler)).toBeUndefined(); expect(p.reads).toEqual(['currentTarget', 'contains', 'relatedTarget', 'containment']); quiet(f, writes, query);
  });
  it.each([false, true].flatMap(selected => [false, true].map(inside => [selected, inside] as const)))('preserves current selected %s contained %s result', (selected, inside) => {
    const f = fixture(5, selected), writes = hooks.writes, query = structuredClone(f.query.current), p = blurProbe(undefined, undefined, inside);
    expect(p.deliver(f.view.root.props.onBlur)).toBeUndefined(); expect(p.reads).toEqual(['currentTarget', 'contains', 'relatedTarget', 'containment']); quiet(f, writes, inside ? query : { query: '', at: 0 });
  });
  it.each(reasons.flatMap(reason => [false, true].map(selected => [reason, selected] as const)))('declines already %s with selected %s before event evaluation', (reason, selected) => {
    const f = fixture(5, selected), handler = f.view.root.props.onBlur; retire(f, reason); const writes = hooks.writes, query = structuredClone(f.query.current), p = blurProbe(undefined, undefined, false, 'currentTarget');
    expect(p.deliver(handler)).toBeUndefined(); expect(p.reads).toEqual([]); quiet(f, writes, query);
  });

  it.each([undefined, ...reasons].flatMap(reason => (['currentTarget', 'contains', 'relatedTarget', 'containment'] as const).flatMap(stage => [false, true].map(selected => [reason, stage, selected] as const))))('retains %s ownership under %s exception with selected %s', (reason, stage, selected) => {
    const f = fixture(5, selected), handler = f.view.root.props.onBlur; let writes = hooks.writes, query = structuredClone(f.query.current);
    const p = blurProbe(stage, reason ? () => { retire(f, reason); writes = hooks.writes; query = structuredClone(f.query.current); } : undefined, false, stage);
    expect(p.deliver(handler)).toBe(p.fault); expect(p.reads).toEqual(['currentTarget', 'contains', 'relatedTarget', 'containment'].slice(0, (['currentTarget', 'contains', 'relatedTarget', 'containment'] as const).indexOf(stage) + 1)); quiet(f, writes, query);
  });
  it.each(['held', 'reentrant'].flatMap(kind => [false, true].flatMap(selected => [false, true].map(inside => [kind, selected, inside] as const))))('preserves %s same spans with selected %s contained %s', (kind, selected, inside) => {
    const f = fixture(5, selected), handler = f.view.root.props.onBlur, refresh = () => { f.props.selectedTagId = 'tag-6'; f.render(); };
    if (kind === 'held') refresh(); const writes = hooks.writes, query = structuredClone(f.query.current), p = blurProbe('containment', kind === 'reentrant' ? refresh : undefined, inside);
    expect(p.deliver(handler)).toBeUndefined(); expect(p.reads).toEqual(['currentTarget', 'contains', 'relatedTarget', 'containment']); quiet(f, writes, inside ? query : { query: '', at: 0 }); expect(f.props.spans).toBe(f.spans); expect(f.props.selectedTagId).toBe('tag-6');
  });
});
