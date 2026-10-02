import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCanvasPan } from '../../src/renderer/canvas/use-canvas-pan';

const hooks = vi.hoisted(() => ({ stored: undefined as any, committed: undefined as any, layout: undefined as any }));
vi.mock('react', () => ({
  useCallback: (callback: unknown) => callback,
  useRef: (initial: unknown) => hooks.committed ?? (hooks.committed = { current: initial }),
  useLayoutEffect: (setup: () => (() => void), dependencies: unknown[]) => {
    if (hooks.layout && dependencies.every((value, i) => Object.is(value, hooks.layout.dependencies[i]))) return;
    hooks.layout?.cleanup(); hooks.layout = { setup, dependencies: [...dependencies], cleanup: setup() };
  },
  useState: (initialize: () => unknown) => {
    hooks.stored ??= initialize();
    return [hooks.stored, (value: any) => { hooks.stored = typeof value === 'function' ? value(hooks.stored) : value; }];
  },
}));
afterEach(() => { hooks.layout?.cleanup(); hooks.stored = undefined; hooks.committed = undefined; hooks.layout = undefined; });

const scope = (document = 'document-a', asset = 'asset-a', source = 'sprite-a') => JSON.stringify([document, asset, source]);

describe('canvas pan visit state', () => {
  it('starts centered and keeps current panning through ordinary rerenders', () => {
    const [initial, setPan] = useCanvasPan(scope()); expect(initial).toEqual({ x: 0, y: 0 });
    setPan({ x: 90, y: -30 }); expect(useCanvasPan(scope())[0]).toEqual({ x: 90, y: -30 });
    setPan({ x: 15, y: 22 }); expect(useCanvasPan(scope())[0]).toEqual({ x: 15, y: 22 });
  });
  it('retains each functional wheel update before repaint', () => {
    const [, setPan] = useCanvasPan(scope());
    setPan((pan) => ({ x: pan.x - 7, y: pan.y - 12 }));
    setPan((pan) => ({ x: pan.x + 2, y: pan.y - 4 }));
    expect(useCanvasPan(scope())[0]).toEqual({ x: -5, y: -16 });
  });
  it.each([
    { label: 'document', next: scope('document-b') },
    { label: 'active asset', next: scope('document-a', 'asset-b') },
    { label: 'tileset source sprite', next: scope('document-a', 'asset-a', 'sprite-b') },
  ])('centers a new $label without accepting the retired visit setter', ({ next }) => {
    const [, old] = useCanvasPan(scope()); old({ x: -2000, y: -3000 });
    expect(useCanvasPan(next)[0]).toEqual({ x: 0, y: 0 });
    const updater = vi.fn(() => ({ x: 300, y: 400 })); old(updater);
    expect(updater).not.toHaveBeenCalled(); expect(useCanvasPan(next)[0]).toEqual({ x: 0, y: 0 });
  });
  it('treats a return to the same asset as a new visit and rejects both prior setters', () => {
    const [, first] = useCanvasPan(scope()); first({ x: -2000, y: -3000 });
    const [, second] = useCanvasPan(scope('document-a', 'asset-b')); second({ x: 500, y: 100 });
    const [returned, fresh] = useCanvasPan(scope()); expect(returned).toEqual({ x: 0, y: 0 });
    fresh({ x: 7, y: 9 }); first({ x: 200, y: 300 }); second({ x: -99, y: -99 });
    expect(useCanvasPan(scope())[0]).toEqual({ x: 7, y: 9 });
  });
  it('rejects a setter after unmount without even evaluating its update', () => {
    const [, setPan] = useCanvasPan(scope()); setPan({ x: 8, y: 10 });
    hooks.layout.cleanup(); const stored = hooks.stored, updater = vi.fn(() => ({ x: 50, y: 60 })); setPan(updater);
    expect(updater).not.toHaveBeenCalled(); expect(hooks.stored).toBe(stored);
  });
  it('keeps current pan through development effect cleanup and replay', () => {
    const [, setPan] = useCanvasPan(scope()); setPan({ x: 3, y: 4 });
    hooks.layout.cleanup(); hooks.layout.cleanup = hooks.layout.setup();
    setPan((pan) => ({ x: pan.x + 5, y: pan.y + 6 }));
    expect(useCanvasPan(scope())[0]).toEqual({ x: 8, y: 10 });
  });
});
