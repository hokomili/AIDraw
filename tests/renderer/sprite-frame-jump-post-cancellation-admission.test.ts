import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';
import { EntryDialog } from '../../src/renderer/components/EditorDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'jump post-cancellation admission',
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
  const sprite = createPixelSprite('Walk', 16, 16), first = sprite.frames[sprite.frameIds[0]], palette = createPixelDocument().palette;
  sprite.frameIds = Array.from({ length: 130 }, (_, i) => `frame-${i}`);
  sprite.frames = Object.fromEntries(sprite.frameIds.map(id => [id, { ...structuredClone(first), id }]));
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const trigger = { isConnected: true, ownerDocument: dom }, props = { sprite, palette, memberships: [], activeFrameId: sprite.frameIds[5], editPending, onSelect: vi.fn(), onEditProperties: vi.fn(), onAdd: vi.fn() };
  const render = () => {
    hooks.cursor = 0;
    const all = descendants(SpriteFrameStrip(props)), counter = all.find(e => e.props['aria-label'] === 'Go to animation frame')!.props;
    counter.ref.current = trigger; hooks.effects.splice(0).forEach(effect => effect());
    return { counter, entry: all.find(e => e.type === EntryDialog) };
  };
  const firstView = render(); return { props, dom, trigger, firstView, render };
}
const source = readFileSync(new URL('../../src/renderer/components/SpriteFrameStrip.tsx', import.meta.url), 'utf8');
const guarded = source.includes("if (!isCurrent() || currentJumpLease.current !== jumpLease || event.defaultPrevented || !sprite.frameIds.length || frameJumpRequest.current) return;\n    if (!isCurrent() || currentJumpLease.current !== jumpLease) return;");
const reasons = ['unmounted', 'sprite refreshed', 'selection committed'] as const;
const kinds = ['false', 'true', 'throw'] as const;
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) {
  if (reason === 'unmounted') hooks.values.forEach(value => value?.cleanup?.());
  else { if (reason === 'sprite refreshed') f.props.sprite = structuredClone(f.props.sprite); else f.props.activeFrameId = 'frame-20'; f.render(); }
}
describe('sprite frame jump post-cancellation admission', () => {
  it.each(reasons.flatMap(reason => kinds.map(kind => [reason, kind] as const)))('declines %s retirement during %s cancellation', (reason, kind) => {
    const f = fixture(), handler = f.firstView.counter.onClick, fault = new Error('jump cancellation'), before = structuredClone(f.props.sprite);
    let reads = 0, payload = 0, writesAtRetirement = 0, stateAfterRetirement: Array<{ slot: any; current: any }> = [];
    const event = { get defaultPrevented() {
      reads++; retire(f, reason); writesAtRetirement = hooks.writes;
      stateAfterRetirement = hooks.values.filter(value => value && Object.hasOwn(value, 'current')).map(slot => ({ slot, current: slot.current }));
      if (kind === 'throw') throw fault; return kind === 'true';
    }, get currentTarget() { payload++; return f.trigger; } };
    let thrown: unknown; try { handler(event); } catch (error) { thrown = error; }
    const opens = !guarded && kind === 'false';
    expect(reads).toBe(1); expect(payload).toBe(opens ? 1 : 0); expect(thrown).toBe(kind === 'throw' ? fault : undefined);
    expect(hooks.writes - writesAtRetirement).toBe(opens ? 2 : 0);
    if (!opens) stateAfterRetirement.forEach(({ slot, current }) => expect(slot.current).toBe(current));
    if (reason !== 'unmounted') expect(Boolean(f.render().entry)).toBe(opens);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onAdd).not.toHaveBeenCalled(); expect(f.props.sprite).toEqual(before);
  });
  it.each(reasons.flatMap(reason => kinds.map(kind => [reason, kind] as const)))('preserves already %s refusal before %s reads', (reason, kind) => {
    const f = fixture(), handler = f.firstView.counter.onClick; retire(f, reason);
    let reads = 0, payload = 0; const writes = hooks.writes, event = { get defaultPrevented() { reads++; if (kind === 'throw') throw Error('unreached'); return kind === 'true'; }, get currentTarget() { payload++; return f.trigger; } };
    handler(event); expect(reads).toBe(0); expect(payload).toBe(0); expect(hooks.writes).toBe(writes); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it.each(kinds.flatMap(kind => [false, true].map(editPending => [kind, editPending] as const)))('preserves current %s cancellation with pending %s', (kind, editPending) => {
    const f = fixture(editPending), fault = new Error('current jump cancellation'); let reads = 0, payload = 0;
    const event = { get defaultPrevented() { reads++; if (kind === 'throw') throw fault; return kind === 'true'; }, get currentTarget() { payload++; return f.trigger; } }, writes = hooks.writes;
    let thrown: unknown; try { f.firstView.counter.onClick(event); } catch (error) { thrown = error; }
    expect(reads).toBe(1); expect(payload).toBe(kind === 'false' ? 1 : 0); expect(thrown).toBe(kind === 'throw' ? fault : undefined);
    expect(hooks.writes - writes).toBe(kind === 'false' ? 2 : 0);
    const current = f.render(); expect(Boolean(current.entry)).toBe(kind === 'false');
    if (kind === 'false') expect(current.entry!.props).toMatchObject({ initialValue: '6', label: 'Frame number', submitLabel: 'Go' });
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onAdd).not.toHaveBeenCalled();
  });
  it.each(['detached', 'foreign', 'replaced'])('preserves current %s source refusal after cancellation', reason => {
    const f = fixture(), handler = f.firstView.counter.onClick; let reads = 0, payload = 0;
    const event = { get defaultPrevented() { reads++; return false; }, get currentTarget() { payload++; if (reason === 'detached') f.trigger.isConnected = false; else if (reason === 'foreign') (f.trigger as any).ownerDocument = {}; else f.firstView.counter.ref.current = {}; return f.trigger; } }, writes = hooks.writes;
    handler(event); expect(reads).toBe(1); expect(payload).toBe(1); expect(hooks.writes).toBe(writes); expect(f.render().entry).toBeUndefined(); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it('retains a single draft and does not read a second source', () => {
    const f = fixture(); f.firstView.counter.onClick({ defaultPrevented: false, currentTarget: f.trigger }); const opened = f.render(), key = opened.entry!.key, writes = hooks.writes;
    let reads = 0, payload = 0; opened.counter.onClick({ get defaultPrevented() { reads++; return false; }, get currentTarget() { payload++; return f.trigger; } });
    expect(reads).toBe(1); expect(payload).toBe(0); expect(hooks.writes).toBe(writes); expect(f.render().entry!.key).toBe(key); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
});
