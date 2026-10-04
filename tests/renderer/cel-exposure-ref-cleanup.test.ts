import type { ReactElement } from 'react';
import { createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CelExposureGrid } from '../../src/renderer/components/CelExposureGrid';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'cel-ref-help', useMemo: (create: () => unknown) => create(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous[i]))) return; hooks.values[index] = dependencies ? [...dependencies] : undefined; hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); vi.unstubAllGlobals(); });
const roles = ['gridcell', 'columnheader', 'rowheader'] as const;
type Role = typeof roles[number];
const lifetimes = ['selection refresh', 'canonical refresh', 'shared-ID sprite replacement'] as const;
const controlKey = (role: Role, frame = 'f0', layer = 'l0') => JSON.stringify(role === 'gridcell' ? [role, frame, layer] : role === 'columnheader' ? [role, frame] : [role, layer]);
function fixture() {
  const sprite = createPixelSprite('Cel refs', 4, 4), firstFrame = sprite.frames[sprite.frameIds[0]], firstLayer = sprite.layers[sprite.layerIds[0]];
  sprite.frameIds = ['f0', 'f1']; sprite.frames = Object.fromEntries(sprite.frameIds.map(id => [id, { ...firstFrame, id }]));
  sprite.layerIds = ['l1', 'l0']; sprite.layers = Object.fromEntries(['l0', 'l1'].map((id, index) => [id, { ...firstLayer, id, name: `Layer ${index}`, parentId: undefined }]));
  const onSelect = vi.fn<(frameId: string, layerId: string) => void>(), onToggleLink = vi.fn<(layerId: string, frameId: string) => Promise<boolean>>(async () => false), onClose = vi.fn();
  const props = { sprite, activeFrameId: 'f0', activeLayerId: 'l0', onSelect, onToggleLink, onClose };
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: () => true }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const node = () => { const source = { isConnected: true, focus: vi.fn(() => { dom.activeElement = source; }), scrollIntoView: vi.fn() }; return source; };
  const sources = new Map<string, ReturnType<typeof node>>();
  const render = () => {
    hooks.cursor = 0; const root = CelExposureGrid(props), controls = new Map<string, any>();
    const visit = (value: any, rowId?: string) => {
      if (Array.isArray(value)) { value.forEach(child => visit(child, rowId)); return; }
      if (!value?.props) return;
      const element = value as ReactElement<any>, role = element.props.role;
      if (element.type === 'button' && roles.includes(role)) {
        const key = controlKey(role, String(element.key), rowId), source = sources.get(key) ?? node(); sources.set(key, source); controls.set(key, element.props); element.props.ref?.(source);
      }
      visit(element.props.children, role === 'row' && element.key !== null ? String(element.key) : rowId);
    };
    visit(root); return { root, get: (role: Role, frame = 'f0', layer = 'l0') => controls.get(controlKey(role, frame, layer)) };
  };
  const flush = () => { hooks.effects.splice(0).forEach(effect => effect()); };
  const invoke = (view: ReturnType<typeof render>, role: Role, delivery: 'click' | 'Home', source = sources.get(controlKey(role))!, frame = 'f0', layer = 'l0') => { const event = { key: delivery, currentTarget: source, target: source, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() }; const control = view.get(role, frame, layer); if (delivery === 'click') control.onClick(event); else control.onKeyDown(event); return event; };
  const refresh = (lifetime: typeof lifetimes[number]) => { if (lifetime === 'selection refresh') { props.activeFrameId = 'f1'; props.activeLayerId = 'l1'; } else props.sprite = { ...structuredClone(props.sprite), revision: props.sprite.revision + 1, ...(lifetime === 'shared-ID sprite replacement' ? { id: 'new-sprite-with-shared-exposure-ids' } : {}) }; };
  const replace = (role: Role, detach = false) => { const key = controlKey(role); if (detach) sources.get(key)!.isConnected = false; const next = node(); sources.set(key, next); return next; };
  return { props, sources, dom, render, flush, invoke, refresh, replace, onSelect, onToggleLink, onClose };
}

describe('cel exposure registered ref cleanup ownership', () => {
  for (const role of roles) {
    for (const delivery of ['click', 'Home'] as const) {
      for (const source of ['surviving button', 'connected replacement'] as const) {
        it.each(lifetimes)(`keeps current ${role} ${delivery} after older null cleanup on a ${source} during %s`, lifetime => {
          const f = fixture(), old = f.render(); f.flush(); f.refresh(lifetime); if (source === 'connected replacement') f.replace(role); const current = f.render(); f.flush(); old.get(role).ref(null);
          const frame = delivery === 'click' && role === 'rowheader' ? f.props.activeFrameId : 'f0', layer = role === 'columnheader' ? f.props.activeLayerId : 'l0';
          const event = f.invoke(current, role, delivery); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(frame, layer);
          if (delivery === 'Home') { expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.sources.get(controlKey('gridcell', frame, layer))!.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); }
          else { expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
          expect(f.onToggleLink).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
        });
      }
    }
  }

  it.each(roles)('recovers focus after current %s focus and removal following an older cleanup', role => {
    const f = fixture(), old = f.render(); f.flush(); const current = f.render(); f.flush(); old.get(role).ref(null); const source = f.sources.get(controlKey(role))!;
    f.dom.activeElement = source; current.get(role).onFocus({ currentTarget: source }); f.replace(role, true); f.dom.activeElement = f.dom.body; f.refresh('canonical refresh'); f.render(); f.flush();
    const target = f.sources.get(controlKey('gridcell'))!; expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.dom.activeElement).toBe(target); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onToggleLink).not.toHaveBeenCalled();
  });

  it.each(roles)('lets current %s null cleanup retire its own registration', role => {
    const f = fixture(), current = f.render(); f.flush(); current.get(role).ref(null);
    for (const delivery of ['click', 'Home'] as const) { const event = f.invoke(current, role, delivery); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onToggleLink).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
  });

  it.each(roles)('keeps the neighboring %s registered when current cleanup retires its peer', role => {
    const f = fixture(), current = f.render(); f.flush(); current.get(role).ref(null);
    const frame = role === 'rowheader' ? 'f0' : 'f1', layer = role === 'columnheader' ? 'l0' : 'l1', source = f.sources.get(controlKey(role, 'f1', 'l1'))!;
    const event = f.invoke(current, role, 'click', source, 'f1', 'l1'); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(frame, layer); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onToggleLink).not.toHaveBeenCalled();
  });

  it.each(roles)('refuses a still-connected older %s after physical replacement', role => {
    const f = fixture(), old = f.render(); f.flush(); const source = f.sources.get(controlKey(role))!; f.replace(role); f.render(); f.flush();
    for (const delivery of ['click', 'Home'] as const) { const event = f.invoke(old, role, delivery, source); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onToggleLink).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
  });

  it.each(roles)('keeps current %s callbacks inert after unmount and older cleanup', role => {
    const f = fixture(), old = f.render(); f.flush(); const current = f.render(); f.flush(); hooks.cleanups.forEach(cleanup => cleanup()); old.get(role).ref(null);
    for (const delivery of ['click', 'Home'] as const) { const event = f.invoke(current, role, delivery); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onToggleLink).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
  });
});
