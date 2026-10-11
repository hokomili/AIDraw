import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapSetupDisclosure } from '../../src/renderer/components/MapSetupDisclosure';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void | (() => void), deps: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous?.length === deps.length && previous.every((value: unknown, i: number) => Object.is(value, deps[i]))) return; hooks.values[index] = deps; hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); vi.unstubAllGlobals(); });
const labels = ['Map setup', 'Named color cycles', 'Tileset setup'] as const;
const variants = labels.flatMap(label => [false, true].map(expanded => [label, expanded] as const));
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

function disclosure(label: string, expanded: boolean, commitInitial = true) {
  const body = {}, inside = {}, dom = { activeElement: body as unknown }, trace: unknown[] = [], changes = vi.fn();
  const trigger = { isConnected: true, ownerDocument: dom, focus: vi.fn(() => { dom.activeElement = trigger; trace.push('focus'); }) };
  const content = { isConnected: true, contains: (target: unknown) => target === inside };
  const child = createElement('input', { key: 'retained-draft', defaultValue: 'unfinished draft' });
  const props = { label, idPrefix: 'current-disclosure', expanded, summary: 'Live authored summary', children: child, onExpandedChange: (next: boolean) => { trace.push(next); changes(next); } };
  vi.stubGlobal('document', dom);
  const render = (source = trigger, commit = true) => {
    hooks.cursor = 0;
    const tree = MapSetupDisclosure(props), all = elements(tree), button = all.find(element => element.type === 'button')!, region = all.find(element => element.type === 'div' && element.props.ref)!;
    button.props.ref.current = source; region.props.ref.current = content;
    if (commit) hooks.effects.splice(0).forEach(effect => effect());
    return { button: button.props, region: region.props, all };
  };
  const event = (source: unknown = trigger, defaultPrevented = false, target: unknown = source) => ({ currentTarget: source, target, defaultPrevented });
  return { props, dom, inside, body, trigger, content, child, changes, trace, render, event, first: render(trigger, commitInitial) };
}

const currentCommittedAdmission = readFileSync(new URL('../../src/renderer/components/MapSetupDisclosure.tsx', import.meta.url), 'utf8').includes("if (!current) return;");
const reasons = ['before commit', 'unmounted', 'remounted', 'between commits'] as const;
type Reason = typeof reasons[number];
type ProbeKind = 'counting' | 'source throws' | 'prevented throws' | 'connected throws';
function retired(label: string, expanded: boolean, reason: Reason) {
  const f = disclosure(label, expanded, reason !== 'before commit');
  if (reason !== 'before commit') hooks.cleanups.forEach(cleanup => cleanup());
  if (reason === 'remounted') { hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); disclosure(label, expanded); }
  if (reason === 'between commits') { f.props.onExpandedChange = vi.fn(); f.render(f.trigger, false); }
  f.dom.activeElement = f.inside; return f;
}
function probe(f: ReturnType<typeof disclosure>, kind: ProbeKind, source = f.trigger, prevented = false) {
  const reads = { source: 0, prevented: 0, connected: 0 }, fault = new Error('disclosure read sentinel'), connected = source.isConnected;
  Object.defineProperty(source, 'isConnected', { configurable: true, get() { reads.connected++; if (kind === 'connected throws') throw fault; return connected; } });
  const event = { get currentTarget() { reads.source++; if (kind === 'source throws') throw fault; return source; }, get defaultPrevented() { reads.prevented++; if (kind === 'prevented throws') throw fault; return prevented; } };
  return { event, reads, fault };
}
describe('disclosure committed read admission', () => {
  it.each(variants.flatMap(([label, expanded]) => reasons.flatMap(reason => (['counting', 'source throws', 'prevented throws'] as const).map(kind => ({ label, expanded, reason, kind })))))('declines absent $reason $label state expanded=$expanded before $kind click fields', ({ label, expanded, reason, kind }) => {
    const f = retired(label, expanded, reason), e = probe(f, kind);
    if (currentCommittedAdmission || kind === 'counting') expect(() => f.first.button.onClick(e.event)).not.toThrow(); else expect(() => f.first.button.onClick(e.event)).toThrow(e.fault);
    expect(e.reads).toEqual(currentCommittedAdmission ? { source: 0, prevented: 0, connected: 0 } : { source: 1, prevented: kind === 'source throws' ? 0 : 1, connected: 0 });
    expect(f.changes).not.toHaveBeenCalled(); expect(f.trigger.focus).not.toHaveBeenCalled(); expect(f.trace).toEqual([]);
  });
  it.each(variants.flatMap(([label, expanded]) => reasons.map(reason => ({ label, expanded, reason }))))('keeps quiet $reason $label refusal expanded=$expanded without intent or focus', ({ label, expanded, reason }) => {
    const f = retired(label, expanded, reason); f.first.button.onClick(f.event()); expect(f.changes).not.toHaveBeenCalled(); expect(f.trigger.focus).not.toHaveBeenCalled(); expect(f.trace).toEqual([]);
  });
  it.each(variants.flatMap(([label, expanded]) => (['accepted', 'prevented', 'detached', 'foreign'] as const).map(policy => ({ label, expanded, policy }))))('keeps current $label $policy policy expanded=$expanded and click read order', ({ label, expanded, policy }) => {
    const f = disclosure(label, expanded); f.dom.activeElement = f.inside; if (policy === 'detached') f.trigger.isConnected = false;
    const source = policy === 'foreign' ? { ...f.trigger, focus: vi.fn() } : f.trigger, e = probe(f, 'counting', source, policy === 'prevented');
    f.first.button.onClick(e.event); expect(e.reads).toEqual({ source: 1, prevented: 1, connected: policy === 'prevented' ? 0 : 1 });
    expect(f.changes).toHaveBeenCalledTimes(policy === 'accepted' ? 1 : 0); expect(f.trigger.focus).toHaveBeenCalledTimes(policy === 'accepted' && expanded ? 1 : 0);
    expect(f.trace).toEqual(policy === 'accepted' ? expanded ? ['focus', false] : [true] : []);
  });
  it.each(variants.flatMap(([label, expanded]) => (['source throws', 'prevented throws', 'connected throws'] as const).map(kind => ({ label, expanded, kind }))))('retains current $label $kind getter fault expanded=$expanded before focus or intent', ({ label, expanded, kind }) => {
    const f = disclosure(label, expanded); f.dom.activeElement = f.inside; const e = probe(f, kind);
    expect(() => f.first.button.onClick(e.event)).toThrow(e.fault); expect(e.reads).toEqual({ source: 1, prevented: kind === 'source throws' ? 0 : 1, connected: kind === 'connected throws' ? 1 : 0 });
    expect(f.changes).not.toHaveBeenCalled(); expect(f.trigger.focus).not.toHaveBeenCalled(); expect(f.trace).toEqual([]);
  });
  it.each(variants)('keeps latest committed %s callback and expanded=%s state through the saved handler', (label, expanded) => {
    const f = disclosure(label, expanded), latest = vi.fn(); f.props.expanded = !expanded; f.props.onExpandedChange = latest; f.render(); f.dom.activeElement = f.inside;
    const e = probe(f, 'counting'); f.first.button.onClick(e.event); expect(e.reads).toEqual({ source: 1, prevented: 1, connected: 1 });
    expect(f.changes).not.toHaveBeenCalled(); expect(latest).toHaveBeenCalledExactlyOnceWith(expanded); expect(f.trigger.focus).toHaveBeenCalledTimes(expanded ? 0 : 1);
  });
  it.each(variants)('keeps two immediate %s intents from expanded=%s before repaint', (label, expanded) => {
    const f = disclosure(label, expanded), e = probe(f, 'counting'); f.first.button.onClick(e.event); f.first.button.onClick(e.event);
    expect(e.reads).toEqual({ source: 2, prevented: 2, connected: 2 }); expect(f.changes.mock.calls).toEqual([[!expanded], [expanded]]); expect(f.first.region.children).toBe(f.child);
  });
});
