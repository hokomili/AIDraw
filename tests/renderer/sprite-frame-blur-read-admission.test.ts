import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'frame blur read admission',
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
  const sprite = createPixelSprite('Walk', 16, 16), original = sprite.frames[sprite.frameIds[0]], palette = createPixelDocument().palette;
  sprite.frameIds = ['a', 'b', 'c']; sprite.frames = Object.fromEntries(sprite.frameIds.map(id => [id, { ...structuredClone(original), id }]));
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const props = { sprite, palette, memberships: [], editPending, activeFrameId: 'b', onSelect: vi.fn(), onEditProperties: vi.fn(), onAdd: vi.fn() };
  const nodes = sprite.frameIds.map(() => ({ isConnected: true, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() }));
  const render = () => {
    hooks.cursor = 0; const all = descendants(SpriteFrameStrip(props)), frames = all.filter(e => e.type === 'button' && e.props.onKeyDown).map(e => e.props);
    frames.forEach((f, i) => f.ref(nodes[i])); hooks.effects.splice(0).forEach(effect => effect()); return frames;
  };
  const first = render(); first[1].onFocus({ currentTarget: nodes[1] }); const focused = hooks.values.find(value => value?.current === nodes[1]); if (!focused) throw new Error('Missing focused frame tracking ref'); dom.hasFocus.mockClear(); return { props, dom, nodes, first, render, focused };
}
function pendingFrom(f: ReturnType<typeof fixture>) {
  f.dom.activeElement = f.nodes[1]; f.nodes[2].isConnected = false;
  const frames = f.render();
  frames[1].onKeyDown({ currentTarget: f.nodes[1], defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, key: 'ArrowRight', preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const slot = hooks.values.find(value => value?.current?.source === f.nodes[1]);
  if (!slot) throw new Error('Missing pending frame focus ref');
  f.props.onSelect.mockClear(); f.dom.hasFocus.mockClear(); return { slot, frames };
}
const source = readFileSync(new URL('../../src/renderer/components/SpriteFrameStrip.tsx', import.meta.url), 'utf8');
const guarded = source.includes('if (!isCurrent()) return; if (event.currentTarget.isConnected) { if (focusedButton.current === event.currentTarget) focusedButton.current = null; if (pendingFocus.current?.source === event.currentTarget) pendingFocus.current = undefined; }');
const reasons = ['unmounted', 'sprite refreshed'] as const, kinds = ['connected', 'detached', 'target throw', 'connection throw'] as const;
function prepare(pending = false) { const f = fixture(), current = pendingFrom(f), slot = current.slot; if (!pending) slot.current = undefined; return { ...f, slot, currentFrames: current.frames, pending }; }
function retire(f: ReturnType<typeof prepare>, reason: typeof reasons[number]) {
  if (reason === 'unmounted') hooks.values.forEach(value => value?.cleanup?.());
  else { f.props.sprite = structuredClone(f.props.sprite); f.render(); if (f.pending) { const current = pendingFrom(f); expect(current.slot).toBe(f.slot); f.currentFrames = current.frames; } }
  f.props.onSelect.mockClear(); f.dom.hasFocus.mockClear();
}
function probe(f: ReturnType<typeof prepare>, kind: typeof kinds[number]) {
  let targetReads = 0, connectionReads = 0; const fault = new Error('frame blur source'), node = f.nodes[1];
  Object.defineProperty(node, 'isConnected', { configurable: true, get() { connectionReads++; if (kind === 'connection throw') throw fault; return kind !== 'detached'; } });
  const event = { get currentTarget() { targetReads++; if (kind === 'target throw') throw fault; return node; } };
  return { event, fault, reads: () => ({ targetReads, connectionReads }) };
}
describe('sprite frame blur read admission', () => {
  it.each(reasons.flatMap(reason => kinds.flatMap(kind => [false, true].map(pending => [reason, kind, pending] as const))))('inactive %s declines %s source reads with pending %s', (reason, kind, pending) => {
    const f = prepare(pending), handler = f.first[1].onBlur; retire(f, reason); const p = probe(f, kind), focus = f.focused.current, request = f.slot.current, writes = hooks.writes;
    let thrown: unknown; try { handler(p.event); } catch (error) { thrown = error; }
    const delivered = !guarded && kind === 'connected';
    expect(p.reads()).toEqual({ targetReads: guarded ? 0 : kind === 'connected' ? 3 : 1, connectionReads: guarded || kind === 'target throw' ? 0 : 1 });
    expect(thrown).toBe(!guarded && kind.includes('throw') ? p.fault : undefined);
    expect(f.focused.current).toBe(delivered ? null : focus); expect(f.slot.current).toBe(delivered ? undefined : request); expect(hooks.writes).toBe(writes);
    expect(f.dom.hasFocus).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it.each(reasons.flatMap(reason => [false, true].map(pending => [reason, pending] as const)))('inactive %s declines missing source reads with pending %s', (reason, pending) => {
    const f = prepare(pending), handler = f.first[1].onBlur; retire(f, reason); const focus = f.focused.current, request = f.slot.current, writes = hooks.writes;
    let thrown: unknown; try { handler(); } catch (error) { thrown = error; }
    expect(thrown instanceof TypeError).toBe(!guarded); expect(f.focused.current).toBe(focus); expect(f.slot.current).toBe(request); expect(hooks.writes).toBe(writes);
  });
  it.each(kinds.flatMap(kind => [false, true].map(pending => [kind, pending] as const)))('preserves current %s cleanup with pending %s', (kind, pending) => {
    const f = prepare(pending), p = probe(f, kind), focus = f.focused.current, request = f.slot.current, writes = hooks.writes;
    let thrown: unknown; try { f.first[1].onBlur(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toEqual({ targetReads: kind === 'connected' ? 3 : 1, connectionReads: kind === 'target throw' ? 0 : 1 });
    expect(thrown).toBe(kind.includes('throw') ? p.fault : undefined); expect(f.focused.current).toBe(kind === 'connected' ? null : focus);
    expect(f.slot.current).toBe(kind === 'connected' ? undefined : request); expect(hooks.writes).toBe(writes); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it.each([false, true])('preserves current missing-event faults with pending %s', pending => {
    const f = prepare(pending), focus = f.focused.current, request = f.slot.current, writes = hooks.writes;
    expect(() => f.first[1].onBlur()).toThrow(TypeError); expect(f.focused.current).toBe(focus); expect(f.slot.current).toBe(request); expect(hooks.writes).toBe(writes);
  });
  it.each(['unregistered', 'replaced', 'other source'].flatMap(reason => [false, true].map(pending => [reason, pending] as const)))('preserves current %s cleanup identity with pending %s', (reason, pending) => {
    const f = prepare(pending); if (reason !== 'other source') f.currentFrames[1].ref(reason === 'unregistered' ? null : { isConnected: true });
    const node = reason === 'other source' ? f.nodes[0] : f.nodes[1], focus = f.focused.current, request = f.slot.current, writes = hooks.writes;
    f.first[1].onBlur({ currentTarget: node }); expect(f.focused.current).toBe(reason === 'other source' ? focus : null); expect(f.slot.current).toBe(reason === 'other source' ? request : undefined); expect(hooks.writes).toBe(writes);
  });
  it.each(reasons.flatMap(reason => [false, true].flatMap(pending => ['node', 'throw'].map(kind => [reason, pending, kind] as const))))('preserves %s retirement with pending %s during %s source delivery', (reason, pending, kind) => {
    const f = prepare(pending), handler = f.first[1].onBlur, fault = new Error('retiring blur source'); let reads = 0, focus: unknown, request: unknown, writes = 0;
    const event = { get currentTarget() { reads++; if (reads === 1) { retire(f, reason); focus = f.focused.current; request = f.slot.current; writes = hooks.writes; if (kind === 'throw') throw fault; } return f.nodes[1]; } };
    let thrown: unknown; try { handler(event); } catch (error) { thrown = error; }
    expect(reads).toBe(kind === 'throw' ? 1 : 3); expect(thrown).toBe(kind === 'throw' ? fault : undefined); expect(f.focused.current).toBe(kind === 'throw' ? focus : null);
    expect(f.slot.current).toBe(kind === 'throw' ? request : undefined); expect(hooks.writes).toBe(writes); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it.each([false, true])('keeps same-sprite held blur cleanup available with pending %s', pending => {
    const f = prepare(pending), handler = f.first[1].onBlur; f.props.activeFrameId = 'c'; f.render(); if (pending) pendingFrom(f); const writes = hooks.writes;
    handler({ currentTarget: f.nodes[1] }); expect(f.focused.current).toBe(null); expect(f.slot.current).toBeUndefined(); expect(hooks.writes).toBe(writes); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
});
