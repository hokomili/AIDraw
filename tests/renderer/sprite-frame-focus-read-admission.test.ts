import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'frame focus read admission',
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
const source = readFileSync(new URL('../../src/renderer/components/SpriteFrameStrip.tsx', import.meta.url), 'utf8');
const guarded = source.includes('if (!isCurrent()) return; if (isFrameButton(id, event?.currentTarget) && document.hasFocus()) focusedButton.current = event.currentTarget;');
const reasons = ['unmounted', 'sprite refreshed'] as const, kinds = ['node', 'undefined', 'throw'] as const, focusKinds = ['true', 'false', 'throw'] as const;
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) { if (reason === 'unmounted') hooks.values.forEach(value => value?.cleanup?.()); else { f.props.sprite = structuredClone(f.props.sprite); f.render(); } }
function probe(f: ReturnType<typeof fixture>, kind: typeof kinds[number]) {
  let reads = 0; const fault = new Error('frame focus source');
  const event = { get currentTarget() { reads++; if (kind === 'throw') throw fault; return kind === 'node' ? f.nodes[0] : undefined; } };
  return { event, fault, reads: () => reads };
}
describe('sprite frame focus read admission', () => {
  it.each(reasons.flatMap(reason => kinds.map(kind => [reason, kind] as const)))('inactive %s declines %s source reads', (reason, kind) => {
    const f = fixture(), handler = f.first[0].onFocus; retire(f, reason); const p = probe(f, kind), before = f.focused.current, writes = hooks.writes;
    let thrown: unknown; try { handler(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toBe(guarded ? 0 : 1); expect(thrown).toBe(!guarded && kind === 'throw' ? p.fault : undefined);
    expect(f.dom.hasFocus).not.toHaveBeenCalled(); expect(f.focused.current).toBe(before); expect(hooks.writes).toBe(writes);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled();
  });
  it.each(reasons)('keeps inactive %s missing events quiet', reason => {
    const f = fixture(), handler = f.first[0].onFocus; retire(f, reason); const before = f.focused.current, writes = hooks.writes; handler();
    expect(f.dom.hasFocus).not.toHaveBeenCalled(); expect(f.focused.current).toBe(before); expect(hooks.writes).toBe(writes);
  });
  it.each(kinds.flatMap(kind => [false, true].map(pending => [kind, pending] as const)))('preserves current %s source with pending %s', (kind, pending) => {
    const f = fixture(pending), p = probe(f, kind), before = f.focused.current, writes = hooks.writes;
    let thrown: unknown; try { f.first[0].onFocus(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toBe(kind === 'node' ? 2 : 1); expect(thrown).toBe(kind === 'throw' ? p.fault : undefined);
    expect(f.dom.hasFocus).toHaveBeenCalledTimes(kind === 'node' ? 1 : 0); expect(f.focused.current).toBe(kind === 'node' ? f.nodes[0] : before); expect(hooks.writes).toBe(writes);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled();
  });
  it.each(focusKinds.flatMap(kind => [false, true].map(pending => [kind, pending] as const)))('preserves document focus %s with pending %s', (kind, pending) => {
    const f = fixture(pending), p = probe(f, 'node'), before = f.focused.current, writes = hooks.writes, fault = new Error('document focus');
    f.dom.hasFocus.mockImplementation(() => { if (kind === 'throw') throw fault; return kind === 'true'; });
    let thrown: unknown; try { f.first[0].onFocus(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toBe(kind === 'true' ? 2 : 1); expect(thrown).toBe(kind === 'throw' ? fault : undefined); expect(f.dom.hasFocus).toHaveBeenCalledTimes(1);
    expect(f.focused.current).toBe(kind === 'true' ? f.nodes[0] : before); expect(hooks.writes).toBe(writes);
  });
  it.each(['detached', 'unregistered', 'replaced'].flatMap(reason => [false, true].map(pending => [reason, pending] as const)))('preserves current %s source refusal with pending %s', (reason, pending) => {
    const f = fixture(pending), p = probe(f, 'node'); if (reason === 'detached') f.nodes[0].isConnected = false; else f.first[0].ref(reason === 'unregistered' ? null : { isConnected: true });
    const before = f.focused.current, writes = hooks.writes; f.first[0].onFocus(p.event);
    expect(p.reads()).toBe(1); expect(f.dom.hasFocus).not.toHaveBeenCalled(); expect(f.focused.current).toBe(before); expect(hooks.writes).toBe(writes);
  });
  it.each(reasons)('preserves %s retirement during source evaluation', reason => {
    const f = fixture(), handler = f.first[0].onFocus; let reads = 0, afterRetirement: unknown, writes = 0;
    const event = { get currentTarget() { reads++; retire(f, reason); afterRetirement = f.focused.current; writes = hooks.writes; return f.nodes[0]; } };
    handler(event); expect(reads).toBe(1); expect(f.dom.hasFocus).not.toHaveBeenCalled(); expect(f.focused.current).toBe(afterRetirement); expect(hooks.writes).toBe(writes);
  });
  it.each(reasons.flatMap(reason => focusKinds.map(kind => [reason, kind] as const)))('preserves %s retirement during %s document focus', (reason, kind) => {
    const f = fixture(), handler = f.first[0].onFocus, p = probe(f, 'node'), fault = new Error('retiring document focus'); let afterRetirement: unknown, writes = 0;
    f.dom.hasFocus.mockImplementation(() => { retire(f, reason); afterRetirement = f.focused.current; writes = hooks.writes; if (kind === 'throw') throw fault; return kind === 'true'; });
    let thrown: unknown; try { handler(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toBe(kind === 'true' ? 2 : 1); expect(f.dom.hasFocus).toHaveBeenCalledTimes(1); expect(thrown).toBe(kind === 'throw' ? fault : undefined);
    expect(f.focused.current).toBe(kind === 'true' ? f.nodes[0] : afterRetirement); expect(hooks.writes).toBe(writes);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled();
  });
  it.each([false, true])('keeps same-sprite held focus available with pending %s', pending => {
    const f = fixture(pending), handler = f.first[0].onFocus; f.props.activeFrameId = 'c'; f.render(); f.dom.hasFocus.mockClear(); const p = probe(f, 'node'), writes = hooks.writes;
    handler(p.event); expect(p.reads()).toBe(2); expect(f.dom.hasFocus).toHaveBeenCalledTimes(1); expect(f.focused.current).toBe(f.nodes[0]); expect(hooks.writes).toBe(writes);
  });
});
