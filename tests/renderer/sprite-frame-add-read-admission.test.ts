import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'Add read admission',
  useRef: (initial: unknown) => { const i = hooks.cursor++; return hooks.values[i] ?? (hooks.values[i] = { current: initial }); },
  useState: (initial: any) => {
    const i = hooks.cursor++, slot = hooks.values[i] ?? (hooks.values[i] = { current: typeof initial === 'function' ? initial() : initial });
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
function fixture(editPending = false) {
  const sprite = createPixelSprite('Walk', 16, 16), palette = createPixelDocument().palette;
  const props = { sprite, palette, memberships: [], editPending, onSelect: vi.fn(), onEditProperties: vi.fn(), onAdd: vi.fn() };
  const render = () => {
    hooks.cursor = 0;
    const elements = descendants(SpriteFrameStrip(props)), add = elements.find(e => e.props['aria-label'] === 'Add frame')!.props;
    hooks.effects.splice(0).forEach(effect => effect()); return add;
  };
  const first = render(); return { props, first, render };
}
const source = readFileSync(new URL('../../src/renderer/components/SpriteFrameStrip.tsx', import.meta.url), 'utf8');
const guarded = source.includes('if (!isCurrent() || editPending) return; if (!event?.defaultPrevented && isCurrent() && !editPending) { pendingFocus.current = undefined; onAdd(event.altKey, event.currentTarget); }');
const inactive = ['unmounted', 'sprite refreshed', 'current pending', 'held pending'] as const;
const probes = ['false', 'true', 'throw'] as const;
function delivery(kind: typeof probes[number], linked = false) {
  let cancellation = 0, payload = 0; const fault = new Error('Add cancellation getter'), button = { isConnected: true };
  const event = { get defaultPrevented() { cancellation++; if (kind === 'throw') throw fault; return kind === 'true'; }, get altKey() { payload++; return linked; }, get currentTarget() { payload++; return button; } };
  return { event, fault, button, reads: () => ({ cancellation, payload }) };
}
function inactiveHandler(reason: typeof inactive[number]) {
  const f = fixture(reason.endsWith('pending')); let handler = f.first.onClick;
  if (reason === 'unmounted') hooks.values.forEach(value => value?.cleanup?.());
  else if (reason === 'sprite refreshed') { f.props.sprite = structuredClone(f.props.sprite); f.render(); }
  else if (reason === 'held pending') { f.props.editPending = false; f.render(); }
  else handler = f.render().onClick;
  return { f, handler };
}
describe('sprite frame Add read admission', () => {
  it.each(inactive.flatMap(reason => probes.map(kind => [reason, kind] as const)))('inactive %s declines %s before cancellation', (reason, kind) => {
    const { f, handler } = inactiveHandler(reason), p = delivery(kind), before = structuredClone(f.props.sprite), writes = hooks.writes;
    let thrown: unknown; try { handler(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toEqual({ cancellation: guarded ? 0 : 1, payload: 0 }); expect(thrown).toBe(!guarded && kind === 'throw' ? p.fault : undefined);
    expect(f.props.onAdd).not.toHaveBeenCalled(); expect(f.props.sprite).toEqual(before); expect(hooks.writes).toBe(writes);
  });
  it.each(inactive)('keeps quiet %s Add delivery inert', reason => {
    const { f, handler } = inactiveHandler(reason), before = structuredClone(f.props.sprite), writes = hooks.writes;
    handler({}); expect(f.props.onAdd).not.toHaveBeenCalled(); expect(f.props.sprite).toEqual(before); expect(hooks.writes).toBe(writes);
  });
  it.each(probes.flatMap(kind => [false, true].map(linked => [kind, linked] as const)))('preserves current %s cancellation for linked %s Add', (kind, linked) => {
    const f = fixture(), p = delivery(kind, linked), before = structuredClone(f.props.sprite), writes = hooks.writes;
    let thrown: unknown; try { f.first.onClick(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toEqual({ cancellation: 1, payload: kind === 'false' ? 2 : 0 }); expect(thrown).toBe(kind === 'throw' ? p.fault : undefined);
    if (kind === 'false') expect(f.props.onAdd).toHaveBeenCalledExactlyOnceWith(linked, p.button); else expect(f.props.onAdd).not.toHaveBeenCalled();
    expect(f.props.sprite).toEqual(before); expect(hooks.writes).toBe(writes);
  });
  it.each([false, true])('keeps empty current sprite linked %s Add available', linked => {
    const f = fixture(); f.props.sprite = { ...f.props.sprite, frameIds: [], frames: {} }; const current = f.render(), p = delivery('false', linked);
    current.onClick(p.event); expect(p.reads()).toEqual({ cancellation: 1, payload: 2 }); expect(f.props.onAdd).toHaveBeenCalledExactlyOnceWith(linked, p.button);
  });
  it.each(['altKey', 'currentTarget'])('preserves current synchronous %s payload faults', name => {
    const f = fixture(), fault = new Error(name), event = { defaultPrevented: false, altKey: false, currentTarget: {} };
    Object.defineProperty(event, name, { get: () => { throw fault; } });
    expect(() => f.first.onClick(event)).toThrow(fault); expect(f.props.onAdd).not.toHaveBeenCalled();
  });
  it('preserves current missing-event payload fault', () => {
    const f = fixture(); expect(() => f.first.onClick()).toThrow(TypeError); expect(f.props.onAdd).not.toHaveBeenCalled();
  });
  it.each(['unmounted', 'sprite refreshed'].flatMap(reason => probes.map(kind => [reason, kind] as const)))('preserves current %s retirement during %s cancellation', (reason, kind) => {
    const f = fixture(), handler = f.first.onClick, fault = new Error('reentrant Add cancellation');
    let reads = 0, payload = 0, writes = 0, afterRead: typeof f.props.sprite | undefined;
    const event = { get defaultPrevented() {
      reads++;
      if (reason === 'unmounted') hooks.values.forEach(value => value?.cleanup?.());
      else { f.props.sprite = structuredClone(f.props.sprite); f.render(); }
      writes = hooks.writes; afterRead = structuredClone(f.props.sprite);
      if (kind === 'throw') throw fault;
      return kind === 'true';
    }, get altKey() { payload++; return false; }, get currentTarget() { payload++; return {}; } };
    let thrown: unknown; try { handler(event); } catch (error) { thrown = error; }
    expect(reads).toBe(1); expect(payload).toBe(0); expect(thrown).toBe(kind === 'throw' ? fault : undefined);
    expect(f.props.onAdd).not.toHaveBeenCalled(); expect(f.props.sprite).toEqual(afterRead); expect(hooks.writes).toBe(writes);
  });
});
