import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'frame click read admission',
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
  const first = render(); return { props, dom, nodes, first, render };
}
const source = readFileSync(new URL('../../src/renderer/components/SpriteFrameStrip.tsx', import.meta.url), 'utf8');
const guarded = ["if (!isCurrent()) return; if (!event?.defaultPrevented && isFrameButton(id, event?.currentTarget)) select(id);","if (!isCurrent()) return; if (!event?.defaultPrevented && isFrameButton(id, event?.currentTarget)) edit(id);"].every(text => source.includes(text));
const methods = ['onClick', 'onDoubleClick'] as const, reasons = ['unmounted', 'sprite refreshed'] as const, kinds = ['false', 'true', 'throw'] as const;
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) { if (reason === 'unmounted') hooks.values.forEach(value => value?.cleanup?.()); else { f.props.sprite = structuredClone(f.props.sprite); f.render(); } }
function probe(f: ReturnType<typeof fixture>, kind: typeof kinds[number]) {
  let cancellation = 0, payload = 0; const fault = new Error('frame cancellation');
  const event = { get defaultPrevented() { cancellation++; if (kind === 'throw') throw fault; return kind === 'true'; }, get currentTarget() { payload++; return f.nodes[0]; } };
  return { event, fault, reads: () => ({ cancellation, payload }) };
}
describe('sprite frame click read admission', () => {
  it.each(reasons.flatMap(reason => kinds.flatMap(kind => methods.map(method => [reason, kind, method] as const))))('inactive %s declines %s cancellation for %s', (reason, kind, method) => {
    const f = fixture(), handler = f.first[0][method], p = probe(f, kind), before = structuredClone(f.props.sprite); retire(f, reason); const writes = hooks.writes;
    let thrown: unknown; try { handler(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toEqual({ cancellation: guarded ? 0 : 1, payload: !guarded && kind === 'false' ? 1 : 0 }); expect(thrown).toBe(!guarded && kind === 'throw' ? p.fault : undefined);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(f.props.sprite).toEqual(before); expect(hooks.writes).toBe(writes);
  });
  it.each(reasons.flatMap(reason => methods.map(method => [reason, method] as const)))('keeps quiet %s %s inert', (reason, method) => {
    const f = fixture(), handler = f.first[0][method]; retire(f, reason); const writes = hooks.writes;
    handler({}); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it.each(kinds.flatMap(kind => [false, true].flatMap(pending => methods.map(method => [kind, pending, method] as const))))('preserves current %s pending %s %s cancellation', (kind, pending, method) => {
    const f = fixture(pending), p = probe(f, kind), writes = hooks.writes; let thrown: unknown; try { f.first[0][method](p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toEqual({ cancellation: 1, payload: kind === 'false' ? 1 : 0 }); expect(thrown).toBe(kind === 'throw' ? p.fault : undefined);
    const selected = method === 'onClick' ? f.props.onSelect : f.props.onEditProperties, other = method === 'onClick' ? f.props.onEditProperties : f.props.onSelect;
    if (kind === 'false') expect(selected).toHaveBeenCalledExactlyOnceWith('a'); else expect(selected).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled(); expect(f.props.onAdd).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it.each(reasons.flatMap(reason => kinds.flatMap(kind => methods.map(method => [reason, kind, method] as const))))('preserves %s retirement during current %s %s cancellation', (reason, kind, method) => {
    const f = fixture(), handler = f.first[0][method], fault = new Error('retiring frame cancellation'); let cancellation = 0, payload = 0, writes = 0;
    const event = { get defaultPrevented() { cancellation++; retire(f, reason); writes = hooks.writes; if (kind === 'throw') throw fault; return kind === 'true'; }, get currentTarget() { payload++; return f.nodes[0]; } };
    let thrown: unknown; try { handler(event); } catch (error) { thrown = error; }
    expect(cancellation).toBe(1); expect(payload).toBe(kind === 'false' ? 1 : 0); expect(thrown).toBe(kind === 'throw' ? fault : undefined);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it.each(['detached', 'unregistered', 'replaced'].flatMap(reason => methods.map(method => [reason, method] as const)))('preserves current %s source refusal for %s', (reason, method) => {
    const f = fixture(), p = probe(f, 'false'); if (reason === 'detached') f.nodes[0].isConnected = false; else f.first[0].ref(reason === 'unregistered' ? null : { isConnected: true });
    const writes = hooks.writes; f.first[0][method](p.event); expect(p.reads()).toEqual({ cancellation: 1, payload: 1 });
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it.each(methods)('preserves current %s synchronous source faults', method => {
    const f = fixture(), fault = new Error('source getter'), event = { defaultPrevented: false, get currentTarget() { throw fault; } };
    expect(() => f.first[0][method](event)).toThrow(fault); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled();
  });
  it.each(methods)('keeps current missing-event %s quiet', method => {
    const f = fixture(), writes = hooks.writes; f.first[0][method](); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it.each(methods)('keeps same-sprite held %s available after selection commit', method => {
    const f = fixture(), handler = f.first[0][method]; f.props.activeFrameId = 'c'; f.render(); const p = probe(f, 'false'), writes = hooks.writes; handler(p.event);
    expect(p.reads()).toEqual({ cancellation: 1, payload: 1 }); expect(method === 'onClick' ? f.props.onSelect : f.props.onEditProperties).toHaveBeenCalledExactlyOnceWith('a'); expect(hooks.writes).toBe(writes);
  });
});
