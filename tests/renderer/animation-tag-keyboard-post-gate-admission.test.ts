import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'tag keyboard post gate admission',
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
function fixture(selected = true) {
  const spans: PixelAnimationTagSpan[] = Array.from({ length: 130 }, (_, ordinal) => ({ tag: { id: 'tag-' + ordinal, name: ordinal === 64 ? 'Idle' : 'Tag ' + ordinal, fromFrameId: 'frame-0', toFrameId: 'frame-0', direction: 'forward', color: '#123456' }, order: ordinal, fromIndex: 0, toIndex: 0, frameCount: 1 }));
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const props = { spans, activeFrameIndex: 0, selectedTagId: selected ? 'tag-63' : undefined, onSelect: vi.fn(), onEdit: vi.fn() };
  const nodes = new Map<string, any>();
  const makeNode = () => { const node: any = { isConnected: true, ownerDocument: dom, focus: vi.fn(() => { dom.activeElement = node; }), scrollIntoView: vi.fn() }; return node; };
  const render = () => {
    hooks.cursor = 0; const tags = new Map<string, any>();
    for (const e of descendants(AnimationTagStrip(props))) if (e.type === 'button' && e.props.onKeyDown) tags.set(String(e.key), e.props);
    for (const [id, button] of tags) { if (!nodes.has(id)) nodes.set(id, makeNode()); button.ref(nodes.get(id)); }
    hooks.effects.splice(0).forEach(effect => effect()); return tags;
  };
  let view = render();
  if (!selected) { const firstNode = nodes.get('tag-0'); dom.activeElement = firstNode; view.get('tag-0').onFocus({ currentTarget: firstNode }); const roving = hooks.values.find(value => value?.state && value.current === 'tag-0'); if (!roving) throw new Error('Missing initial roving state'); roving.current = 'tag-63'; view = render(); }
  const node = nodes.get('tag-63'); dom.activeElement = node; view.get('tag-63').onFocus({ currentTarget: node });
  nodes.forEach(value => { value.focus.mockClear(); value.scrollIntoView.mockClear(); }); dom.hasFocus.mockClear();
  const query = hooks.values.find(value => typeof value?.current?.query === 'string'), pages = hooks.values.find(value => value?.current === false), roving = hooks.values.find(value => value?.state && value.current === 'tag-63');
  if (!query || !pages || !roving) throw new Error('Missing navigation state');
  return { props, dom, nodes, node, view, render, query, pages, roving };
}
const source = readFileSync(new URL('../../src/renderer/components/AnimationTagTimeline.tsx', import.meta.url), 'utf8');
const guarded = source.includes('if (!isCurrent() || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;\n    if (!isCurrent()) return;');
const gates = ['defaultPrevented', 'nativeEvent', 'isComposing', 'altKey', 'ctrlKey', 'metaKey'] as const;
type Gate = typeof gates[number];
const reasons = ['unmounted', 'spans refreshed'] as const;
const keys = ['ArrowLeft', 'PageDown', 'i', 'F2'] as const;
type Key = typeof keys[number];
const destinations: Partial<Record<Key, string>> = { ArrowLeft: 'tag-62', PageDown: 'tag-127', i: 'tag-64' };
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) { if (reason === 'unmounted') hooks.values.forEach(value => value?.cleanup?.()); else { f.props.spans = structuredClone(f.props.spans); f.render(); } }
function probe(f: ReturnType<typeof fixture>, key: Key, gate: Gate, kind: 'ordinary' | 'blocked' | 'throwing', during?: () => void, sourceFault = false) {
  const reads: string[] = [], fault = new Error('event gate ' + gate), payloadFault = new Error('stale keyboard source');
  const read = (name: Gate) => { reads.push(name); if (name === gate) { during?.(); if (kind === 'throwing') throw fault; return kind === 'blocked' && gate !== 'nativeEvent'; } return false; };
  const native = { get isComposing() { return read('isComposing'); } };
  const event = {
    key, shiftKey: false, timeStamp: 1000, target: f.node, preventDefault: vi.fn(), stopPropagation: vi.fn(),
    get defaultPrevented() { return read('defaultPrevented'); }, get nativeEvent() { read('nativeEvent'); return native; },
    get altKey() { return read('altKey'); }, get ctrlKey() { return read('ctrlKey'); }, get metaKey() { return read('metaKey'); },
    get currentTarget() { reads.push('currentTarget'); if (sourceFault) throw payloadFault; return f.node; },
  };
  return { event, reads, fault, payloadFault };
}
function deliver(handler: (event: any) => void, p: ReturnType<typeof probe>) { let thrown: unknown; try { handler(p.event); } catch (error) { thrown = error; } return thrown; }
function quiet(f: ReturnType<typeof fixture>, writes: number, query: unknown, pages = false) {
  expect(hooks.writes).toBe(writes); expect(f.query.current).toEqual(query); expect(f.pages.current).toBe(pages);
  expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.roving.current).toBe('tag-63');
  expect([...f.nodes.values()].every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
}
function accepted(f: ReturnType<typeof fixture>, key: Key, p: ReturnType<typeof probe>, writes: number) {
  expect(p.event.preventDefault).toHaveBeenCalledOnce(); expect(p.event.stopPropagation).toHaveBeenCalledOnce();
  expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.roving.current).toBe(destinations[key] ?? 'tag-63');
  if (key === 'F2') expect(f.props.onEdit).toHaveBeenCalledExactlyOnceWith('tag-63'); else expect(f.props.onEdit).not.toHaveBeenCalled();
  expect(hooks.writes).toBe(writes + (key === 'F2' ? 0 : key === 'PageDown' ? 2 : 1)); expect(f.pages.current).toBe(key === 'PageDown');
}
describe('animation tag keyboard post gate admission', () => {
  it.each(reasons.flatMap(reason => gates.flatMap(gate => keys.map(key => [reason, gate, key] as const))))('retires %s after %s gate for %s before source evaluation', (reason, gate, key) => {
    const f = fixture(), handler = f.view.get('tag-63').onKeyDown; let writes = hooks.writes, query = structuredClone(f.query.current);
    const p = probe(f, key, gate, 'ordinary', () => { retire(f, reason); writes = hooks.writes; query = structuredClone(f.query.current); }, true);
    expect(deliver(handler, p)).toBe(guarded ? undefined : p.payloadFault); expect(p.reads).toEqual([...gates, ...(!guarded ? ['currentTarget'] : [])]);
    expect(p.event.preventDefault).not.toHaveBeenCalled(); expect(p.event.stopPropagation).not.toHaveBeenCalled(); quiet(f, writes, query);
  });
  it.each(reasons.flatMap(reason => gates.flatMap(gate => keys.map(key => [reason, gate, key] as const))))('retires %s after %s gate for %s before keyboard actions', (reason, gate, key) => {
    const f = fixture(), handler = f.view.get('tag-63').onKeyDown; let writes = hooks.writes, query = structuredClone(f.query.current);
    const p = probe(f, key, gate, 'ordinary', () => { retire(f, reason); writes = hooks.writes; query = structuredClone(f.query.current); });
    expect(deliver(handler, p)).toBeUndefined(); expect(p.reads.slice(0, gates.length)).toEqual(gates); if (guarded) expect(p.reads).toEqual(gates); else expect(p.reads.length).toBeGreaterThan(gates.length);
    expect(p.event.preventDefault.mock.calls.length).toBe(guarded ? 0 : 1); expect(p.event.stopPropagation.mock.calls.length).toBe(guarded ? 0 : 1);
    if (guarded) quiet(f, writes, query);
    else if (key === 'F2') quiet(f, writes, { query: '', at: 0 });
    else {
      expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.roving.current).toBe(destinations[key]);
      expect(hooks.writes).toBe(writes + (key === 'PageDown' ? 2 : 1)); expect(f.pages.current).toBe(key === 'PageDown');
      expect(f.query.current).toEqual(key === 'i' ? { query: 'i', at: 1000 } : { query: '', at: 0 });
    }
  });
  it.each(gates.flatMap(gate => [false, true].flatMap(selected => keys.map(key => [gate, selected, key] as const))))('preserves current %s gate with selected %s for %s', (gate, selected, key) => {
    const f = fixture(selected), writes = hooks.writes, before = structuredClone(f.props.spans), p = probe(f, key, gate, 'ordinary');
    expect(deliver(f.view.get('tag-63').onKeyDown, p)).toBeUndefined(); expect(p.reads.slice(0, gates.length)).toEqual(gates); expect(p.reads.length).toBeGreaterThan(gates.length);
    accepted(f, key, p, writes); expect(f.props.spans).toEqual(before); expect(f.props.selectedTagId).toBe(selected ? 'tag-63' : undefined); expect(f.props.activeFrameIndex).toBe(0);
  });
  it.each([...gates.filter(gate => gate !== 'nativeEvent').flatMap(gate => (['blocked', 'throwing'] as const).map(kind => [gate, kind] as const)), ['nativeEvent', 'throwing'] as const])('retains original %s %s short circuit', (gate, kind) => {
    const f = fixture(), writes = hooks.writes, query = structuredClone(f.query.current), p = probe(f, 'PageDown', gate, kind);
    expect(deliver(f.view.get('tag-63').onKeyDown, p)).toBe(kind === 'throwing' ? p.fault : undefined); expect(p.reads).toEqual(gates.slice(0, gates.indexOf(gate) + 1));
    expect(p.event.preventDefault).not.toHaveBeenCalled(); expect(p.event.stopPropagation).not.toHaveBeenCalled(); quiet(f, writes, query);
  });
  it.each([...reasons.flatMap(reason => gates.filter(gate => gate !== 'nativeEvent').flatMap(gate => (['blocked', 'throwing'] as const).map(kind => [reason, gate, kind] as const))), ...reasons.map(reason => [reason, 'nativeEvent', 'throwing'] as const)])('preserves %s retirement during %s %s short circuit', (reason, gate, kind) => {
    const f = fixture(), handler = f.view.get('tag-63').onKeyDown; let writes = hooks.writes, query = structuredClone(f.query.current);
    const p = probe(f, 'PageDown', gate, kind, () => { retire(f, reason); writes = hooks.writes; query = structuredClone(f.query.current); });
    expect(deliver(handler, p)).toBe(kind === 'throwing' ? p.fault : undefined); expect(p.reads).toEqual(gates.slice(0, gates.indexOf(gate) + 1)); quiet(f, writes, query);
  });
  it.each(reasons.flatMap(reason => gates.map(gate => [reason, gate] as const)))('declines already %s before %s gate reads', (reason, gate) => {
    const f = fixture(), handler = f.view.get('tag-63').onKeyDown; retire(f, reason); const writes = hooks.writes, query = structuredClone(f.query.current), p = probe(f, 'PageDown', gate, 'throwing');
    expect(deliver(handler, p)).toBeUndefined(); expect(p.reads).toEqual([]); quiet(f, writes, query);
  });
  it.each(['held', 'reentrant'].flatMap(kind => gates.flatMap(gate => [false, true].map(selected => [kind, gate, selected] as const))))('keeps same spans %s after %s gate with selected %s', (kind, gate, selected) => {
    const f = fixture(selected), handler = f.view.get('tag-63').onKeyDown, refresh = () => { f.props.selectedTagId = 'tag-62'; f.render(); };
    if (kind === 'held') refresh(); const writes = hooks.writes, p = probe(f, 'ArrowLeft', gate, 'ordinary', kind === 'reentrant' ? refresh : undefined);
    expect(deliver(handler, p)).toBeUndefined(); expect(p.reads.slice(0, gates.length)).toEqual(gates); accepted(f, 'ArrowLeft', p, writes); expect(f.props.selectedTagId).toBe('tag-62'); expect(f.props.activeFrameIndex).toBe(0);
  });
  it.each(['detached', 'replaced', 'unregistered', 'background', 'body', 'source throw', 'missing native event', 'missing event', 'unknown key'] as const)('preserves current %s refusal or exception', kind => {
    const f = fixture(), writes = hooks.writes, query = structuredClone(f.query.current), handler = f.view.get('tag-63').onKeyDown;
    if (kind === 'detached') f.node.isConnected = false; if (kind === 'replaced') f.view.get('tag-63').ref({ isConnected: true }); if (kind === 'unregistered') f.view.get('tag-63').ref(null);
    if (kind === 'background') f.dom.hasFocus.mockReturnValue(false); if (kind === 'body') f.dom.activeElement = f.dom.body;
    const p = probe(f, 'PageDown', 'metaKey', 'ordinary', undefined, kind === 'source throw'); let thrown: unknown;
    try { handler(kind === 'missing event' ? undefined : kind === 'missing native event' ? { defaultPrevented: false } : kind === 'unknown key' ? { ...p.event, key: 'Escape' } : p.event); } catch (error) { thrown = error; }
    if (kind === 'source throw') expect(thrown).toBe(p.payloadFault); else if (kind === 'missing event' || kind === 'missing native event') expect(thrown).toBeInstanceOf(TypeError); else expect(thrown).toBeUndefined();
    expect(p.event.preventDefault).not.toHaveBeenCalled(); expect(p.event.stopPropagation).not.toHaveBeenCalled(); quiet(f, writes, query);
  });
});
