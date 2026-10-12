import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'tag focus post document admission',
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
    tags: all.filter(element => element.type === 'button' && element.props.onKeyDown),
    button: (direction: string) => all.find(element => element.props['aria-label'] === direction + ' animation tags')!.props,
  }; };
  let view = render();
  const roving = hooks.values.find(value => value?.state && typeof value.current === 'string'), pages = hooks.values.find(value => value?.state && typeof value.current === 'boolean'), query = hooks.values.find(value => typeof value?.current?.query === 'string');
  if (!roving || !pages || !query) throw new Error('Missing browsing state');
  if (!selected) { roving.current = 'tag-' + index; view = render(); }
  query.current = { query: 'ta', at: 990 };
  const source: any = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn(), ownerDocument: dom }; const button = view.tags.find(e => String(e.key) === 'tag-' + index)!.props; button.ref(source); const focused = hooks.values.find(v => v?.current === null); if (!focused) throw new Error('Missing focused button ref');
  return { props, raw, spans, dom, access, view, render, roving, pages, query, index, source, button, focused };
}

const sourceText = readFileSync(new URL('../../src/renderer/components/AnimationTagTimeline.tsx', import.meta.url), 'utf8');
const guarded = sourceText.includes('document.hasFocus() && isCurrent()');
const reasons = ['unmounted', 'spans refreshed'] as const;
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) {
  if (reason === 'unmounted') hooks.values.forEach(v => v?.cleanup?.());
  else { f.props.spans = structuredClone(f.raw); f.render(); }
}
function focusProbe(f: ReturnType<typeof fixture>, during?: () => void, focused = true, throwing = false, failTargetAfter = false) {
  const reads: string[] = [], fault = new Error('document focus'), targetFault = new Error('retired focus target'); let after = false;
  f.dom.hasFocus.mockImplementation(() => { reads.push('document.hasFocus'); during?.(); after = true; if (throwing) throw fault; return focused; });
  const event = { get currentTarget() { reads.push('currentTarget'); if (after && failTargetAfter) throw targetFault; return f.source; } };
  const deliver = (handler: (e: any) => void) => { let thrown: unknown; try { handler(event); } catch (e) { thrown = e; } return thrown; };
  return { reads, fault, targetFault, deliver };
}
function quiet(f: ReturnType<typeof fixture>, writes: number, focused: unknown, query: unknown) {
  expect(hooks.writes).toBe(writes); expect(f.focused.current).toBe(focused); expect(f.query.current).toEqual(query); expect(f.roving.current).toBe('tag-' + f.index); expect(f.pages.current).toBe(false);
  expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.props.activeFrameIndex).toBe(0); expect(f.dom.activeElement).toBe(f.dom.body);
}
describe('animation tag focus post document admission', () => {

  it.each(reasons.flatMap(reason => [false, true].flatMap(selected => [5, 70].map(index => [reason, selected, index] as const))))('retires %s after document focus with selected %s at tag %s before target reevaluation', (reason, selected, index) => {
    const f = fixture(index, selected), handler = f.button.onFocus; let writes = hooks.writes, focused = f.focused.current, query = structuredClone(f.query.current);
    const p = focusProbe(f, () => { retire(f, reason); writes = hooks.writes; focused = f.focused.current; query = structuredClone(f.query.current); }, true, false, true);
    expect(p.deliver(handler)).toBe(guarded ? undefined : p.targetFault); expect(p.reads).toEqual(guarded ? ['currentTarget', 'document.hasFocus'] : ['currentTarget', 'document.hasFocus', 'currentTarget']); quiet(f, writes, focused, query);
  });
  it.each(reasons.flatMap(reason => [false, true].flatMap(selected => [5, 70].map(index => [reason, selected, index] as const))))('retires %s after document focus with selected %s at tag %s before focused state', (reason, selected, index) => {
    const f = fixture(index, selected), handler = f.button.onFocus; let writes = hooks.writes, focused = f.focused.current, query = structuredClone(f.query.current);
    const p = focusProbe(f, () => { retire(f, reason); writes = hooks.writes; focused = f.focused.current; query = structuredClone(f.query.current); });
    expect(p.deliver(handler)).toBeUndefined(); expect(p.reads).toEqual(guarded ? ['currentTarget', 'document.hasFocus'] : ['currentTarget', 'document.hasFocus', 'currentTarget']);
    if (guarded) quiet(f, writes, focused, query); else { expect(hooks.writes).toBe(writes + 1); expect(f.focused.current).toBe(f.source); expect(f.roving.current).toBe('tag-' + index); expect(f.query.current).toEqual(query); }
  });

  it.each([false, true].flatMap(selected => [5, 70].flatMap(index => (['focused', 'background', 'throwing'] as const).map(kind => [selected, index, kind] as const))))('preserves current selected %s tag %s under %s document focus', (selected, index, kind) => {
    const f = fixture(index, selected), writes = hooks.writes, focused = f.focused.current, query = structuredClone(f.query.current), p = focusProbe(f, undefined, kind !== 'background', kind === 'throwing');
    expect(p.deliver(f.button.onFocus)).toBe(kind === 'throwing' ? p.fault : undefined); expect(p.reads).toEqual(kind === 'focused' ? ['currentTarget', 'document.hasFocus', 'currentTarget'] : ['currentTarget', 'document.hasFocus']);
    if (kind === 'focused') { expect(hooks.writes).toBe(writes + 1); expect(f.focused.current).toBe(f.source); expect(f.query.current).toEqual(query); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); } else quiet(f, writes, focused, query);
  });
  it.each(reasons.flatMap(reason => [false, true].flatMap(selected => [5, 70].flatMap(index => ['background', 'throwing'].map(kind => [reason, selected, index, kind] as const)))))('retains %s selected %s tag %s under %s document focus', (reason, selected, index, kind) => {
    const f = fixture(index, selected), handler = f.button.onFocus; let writes = hooks.writes, focused = f.focused.current, query = structuredClone(f.query.current);
    const p = focusProbe(f, () => { retire(f, reason); writes = hooks.writes; focused = f.focused.current; query = structuredClone(f.query.current); }, kind !== 'background', kind === 'throwing');
    expect(p.deliver(handler)).toBe(kind === 'throwing' ? p.fault : undefined); expect(p.reads).toEqual(['currentTarget', 'document.hasFocus']); quiet(f, writes, focused, query);
  });
  it.each(reasons.flatMap(reason => [false, true].map(selected => [reason, selected] as const)))('declines already %s with selected %s before document focus', (reason, selected) => {
    const f = fixture(5, selected), handler = f.button.onFocus; retire(f, reason); const writes = hooks.writes, focused = f.focused.current, query = structuredClone(f.query.current), p = focusProbe(f, undefined, true, true);
    expect(p.deliver(handler)).toBeUndefined(); expect(p.reads).toEqual(['currentTarget']); quiet(f, writes, focused, query);
  });

  it.each(['held', 'reentrant'].flatMap(kind => [false, true].flatMap(selected => [5, 70].map(index => [kind, selected, index] as const))))('keeps same spans %s selected %s at tag %s', (kind, selected, index) => {
    const f = fixture(index, selected), handler = f.button.onFocus, refresh = () => { f.props.selectedTagId = 'tag-' + (index + 1); f.render(); };
    if (kind === 'held') refresh(); const writes = hooks.writes, p = focusProbe(f, kind === 'reentrant' ? refresh : undefined);
    expect(p.deliver(handler)).toBeUndefined(); expect(p.reads).toEqual(['currentTarget', 'document.hasFocus', 'currentTarget']); expect(hooks.writes).toBe(writes + 1); expect(f.focused.current).toBe(f.source); expect(f.props.spans).toBe(f.spans); expect(f.props.selectedTagId).toBe('tag-' + (index + 1)); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
  });
  it.each(['detached', 'replaced', 'unregistered'].flatMap(reason => [false, true].map(selected => [reason, selected] as const)))('preserves %s refusal with selected %s before document focus', (reason, selected) => {
    const f = fixture(5, selected), writes = hooks.writes, focused = f.focused.current, query = structuredClone(f.query.current);
    if (reason === 'detached') f.source.isConnected = false; else f.button.ref(reason === 'replaced' ? { isConnected: true } : null);
    const p = focusProbe(f, undefined, true, true); expect(p.deliver(f.button.onFocus)).toBeUndefined(); expect(p.reads).toEqual(['currentTarget']); quiet(f, writes, focused, query);
  });
});
