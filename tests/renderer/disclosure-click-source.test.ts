import { createElement, type ReactElement } from 'react';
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

function disclosure(label: string, expanded: boolean) {
  const body = {}, inside = {}, dom = { activeElement: body as unknown }, trace: unknown[] = [], changes = vi.fn();
  const trigger = { isConnected: true, ownerDocument: dom, focus: vi.fn(() => { dom.activeElement = trigger; trace.push('focus'); }) };
  const content = { isConnected: true, contains: (target: unknown) => target === inside };
  const child = createElement('input', { key: 'retained-draft', defaultValue: 'unfinished draft' });
  const props = { label, idPrefix: 'current-disclosure', expanded, summary: 'Live authored summary', children: child, onExpandedChange: (next: boolean) => { trace.push(next); changes(next); } };
  vi.stubGlobal('document', dom);
  const render = (source = trigger) => {
    hooks.cursor = 0;
    const tree = MapSetupDisclosure(props), all = elements(tree), button = all.find(element => element.type === 'button')!, region = all.find(element => element.type === 'div' && element.props.ref)!;
    button.props.ref.current = source; region.props.ref.current = content;
    hooks.effects.splice(0).forEach(effect => effect());
    return { button: button.props, region: region.props, all };
  };
  const event = (source: unknown = trigger, defaultPrevented = false, target: unknown = source) => ({ currentTarget: source, target, defaultPrevented });
  return { props, dom, inside, body, trigger, content, child, changes, trace, render, event, first: render() };
}

describe('shared disclosure click source ownership', () => {
  it.each(variants)('accepts a registered connected %s trigger in expanded %s state with a nested click target', (label, expanded) => {
    const f = disclosure(label, expanded); f.first.button.onClick(f.event(f.trigger, false, {}));
    expect(f.changes).toHaveBeenCalledExactlyOnceWith(!expanded);
    expect(f.trace).toEqual([!expanded]);
  });
  it.each(variants)('refuses a detached registered %s trigger in expanded %s state before focus or preference intent', (label, expanded) => {
    const f = disclosure(label, expanded); f.dom.activeElement = f.inside; f.trigger.isConnected = false; f.first.button.onClick(f.event());
    expect(f.changes).not.toHaveBeenCalled();
    expect(f.trace).toEqual([]);
  });
  it.each(variants)('refuses an unregistered connected %s currentTarget in expanded %s state even when target names the trigger', (label, expanded) => {
    const f = disclosure(label, expanded), foreign = { ...f.trigger, focus: vi.fn() }; f.dom.activeElement = f.inside; f.first.button.onClick(f.event(foreign, false, f.trigger));
    expect(f.changes).not.toHaveBeenCalled();
    expect(f.trace).toEqual([]);
  });
  it.each(variants)('refuses an already prevented %s click in expanded %s state before focus or preference intent', (label, expanded) => {
    const f = disclosure(label, expanded); f.dom.activeElement = f.inside; f.first.button.onClick(f.event(f.trigger, true));
    expect(f.changes).not.toHaveBeenCalled();
    expect(f.trace).toEqual([]);
  });
  it.each(variants)('retains two accepted %s activations before the expanded %s controlled repaint', (label, expanded) => {
    const f = disclosure(label, expanded); f.first.button.onClick(f.event()); f.first.button.onClick(f.event());
    expect(f.changes.mock.calls).toEqual([[!expanded], [expanded]]);
    expect(f.first.region.children).toBe(f.child);
  });
  it.each(variants)('retires a connected saved %s trigger after unmount from expanded %s state', (label, expanded) => {
    const f = disclosure(label, expanded); f.dom.activeElement = f.inside; hooks.cleanups.forEach(cleanup => cleanup()); f.first.button.onClick(f.event());
    expect(f.changes).not.toHaveBeenCalled();
    expect(f.trace).toEqual([]);
  });
  it.each(labels)('keeps %s activation intent and collapse focus intact after a refused click', label => {
    const f = disclosure(label, true); f.dom.activeElement = f.inside; f.first.button.onClick(f.event(f.trigger, true)); f.first.button.onClick(f.event());
    expect(f.changes.mock.calls).toEqual([[false]]);
    expect(f.trace).toEqual(['focus', false]);
    expect(f.dom.activeElement).toBe(f.trigger);
  });
  it.each(labels)('uses the latest committed %s callback and state through a retained handler', label => {
    const f = disclosure(label, false), latest = vi.fn(); f.props.expanded = true; f.props.onExpandedChange = latest; f.render(); f.dom.activeElement = f.inside; f.first.button.onClick(f.event());
    expect(f.changes).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledExactlyOnceWith(false);
    expect(f.trace).toEqual(['focus']);
  });
  it.each(labels)('refuses a replaced connected %s trigger and admits the new registered source', label => {
    const f = disclosure(label, true), replacement = { ...f.trigger, focus: vi.fn() }; f.render(replacement); f.first.button.onClick(f.event());
    expect(f.changes).not.toHaveBeenCalled();
    f.first.button.onClick(f.event(replacement));
    expect(f.changes).toHaveBeenCalledExactlyOnceWith(false);
  });
  it.each(labels)('retains the %s native button, authored summary and mounted hidden draft', label => {
    const f = disclosure(label, false), view = f.first;
    expect(view.button.type).toBe('button');
    expect(view.button['aria-label']).toBe('Show ' + label.toLowerCase());
    expect(view.button['aria-controls']).toBe('current-disclosure-controls');
    expect(view.button['aria-describedby']).toBe('current-disclosure-summary');
    expect(view.button['aria-expanded']).toBe(false);
    expect(view.button.onKeyDown).toBeUndefined();
    expect(view.region.hidden).toBe(true);
    expect(view.region.children).toBe(f.child);
    expect(view.all.find(element => element.type === 'small')?.props.children).toBe('Live authored summary');
  });
});
