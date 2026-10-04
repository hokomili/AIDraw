import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileVariantSeedControl } from '../../src/renderer/components/TileVariantSeedControl';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { dependencies, cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
const deliveries = ['change', 'blur', 'Enter', 'Escape'] as const;
type Delivery = typeof deliveries[number];
const retirements = ['detached', 'unregistered', 'connected replacement', 'foreign input', 'unmounted'] as const;
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function fixture() {
  let resolve!: (value: boolean) => void;
  const original = vi.fn<(seed: number) => Promise<boolean>>(() => new Promise<boolean>(done => { resolve = done; })), newer = vi.fn<(seed: number) => Promise<boolean>>(async () => false), onNewStroke = vi.fn(async () => false);
  const props: Parameters<typeof TileVariantSeedControl>[0] = { group: 'ground', candidateCount: 2, seed: 7, sourceRevision: 0, onSeedBlur: original, onNewStroke };
  let source = { isConnected: true, value: '' };
  const render = () => { hooks.cursor = 0; const elements = descendants(TileVariantSeedControl(props)), input = elements.find(element => element.type === 'input')!.props; input.ref?.(source); return { input, button: elements.find(element => element.type === 'button')!.props }; };
  const change = (view: ReturnType<typeof render>, value: string, currentTarget = source, targetValue = value) => { currentTarget.value = value; view.input.onChange({ currentTarget, target: { value: targetValue } }); };
  const deliver = (view: ReturnType<typeof render>, delivery: Delivery, currentTarget = source) => { const event = { key: delivery, currentTarget, target: currentTarget, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() }; if (delivery === 'change') change(view, '-13', currentTarget); else if (delivery === 'blur') view.input.onBlur(event); else view.input.onKeyDown(event); return event; };
  const replace = () => { source = { isConnected: true, value: '' }; return source; };
  const retire = (mode: typeof retirements[number], view: ReturnType<typeof render>) => { let currentTarget = source; if (mode === 'detached') source.isConnected = false; if (mode === 'unregistered') view.input.ref?.(null); if (mode === 'connected replacement') { replace(); render(); } if (mode === 'foreign input') currentTarget = { isConnected: true, value: '' }; if (mode === 'unmounted') hooks.cleanups.forEach(cleanup => cleanup()); return currentTarget; };
  return { props, original, newer, onNewStroke, render, change, deliver, replace, retire, resolve: (value: boolean) => resolve(value), get source() { return source; } };
}

describe('weighted tile seed exact native input ownership', () => {
  for (const delivery of deliveries) {
    it.each(retirements)(`refuses ${delivery} from a %s seed input`, retirement => {
      const f = fixture(), old = f.render(); f.change(old, '-27.9'); const source = f.retire(retirement, old), writes = hooks.writes, event = f.deliver(old, delivery, source);
      if (delivery === 'change') expect(hooks.writes).toBe(writes); else if (delivery === 'blur') expect(f.original).not.toHaveBeenCalled(); else { expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); }
      expect(f.original).not.toHaveBeenCalled(); expect(f.newer).not.toHaveBeenCalled(); expect(f.onNewStroke).not.toHaveBeenCalled();
    });
    it(`keeps retained ${delivery} bound to the initiating edit on the same input across source refresh`, async () => {
      const f = fixture(), old = f.render(); f.change(old, '-27.9'); f.props.seed = 19; f.props.sourceRevision = 1; f.props.onSeedBlur = f.newer; f.render(); const event = f.deliver(old, delivery);
      if (delivery === 'Escape') { expect(event.preventDefault).toHaveBeenCalledOnce(); expect(f.render().input.value).toBe(19); expect(f.original).not.toHaveBeenCalled(); }
      else { if (delivery === 'change') f.deliver(old, 'blur'); expect(f.original).toHaveBeenCalledExactlyOnceWith(delivery === 'change' ? -13 : -27); f.resolve(false); await flush(); }
      expect(f.newer).not.toHaveBeenCalled(); expect(f.onNewStroke).not.toHaveBeenCalled();
    });
    it.each(['reply pending', 'confirmed before publication'] as const)(`keeps ${delivery} inert while the shared seed lane is %s`, async phase => {
      const f = fixture(), view = f.render(); f.change(view, '-27.9'); f.deliver(view, 'Enter'); if (phase === 'confirmed before publication') { f.resolve(true); await flush(); } const writes = hooks.writes; f.deliver(view, delivery); expect(hooks.writes).toBe(writes); expect(f.original).toHaveBeenCalledExactlyOnceWith(-27); expect(f.onNewStroke).not.toHaveBeenCalled(); expect(f.render().input.readOnly).toBe(true);
      if (phase === 'reply pending') { f.resolve(false); await flush(); }
    });
  }
  it('lets current null cleanup retire its own input registration', () => { const f = fixture(), old = f.render(), current = f.render(); old.input.ref?.(null); current.input.ref?.(null); const writes = hooks.writes; f.change(current, '-27.9'); expect(hooks.writes).toBe(writes); f.deliver(current, 'blur'); expect(f.original).not.toHaveBeenCalled(); });
  it.each(['surviving input', 'connected replacement'] as const)('preserves a successor registration on a %s after older null cleanup', async physical => { const f = fixture(), old = f.render(); if (physical === 'connected replacement') f.replace(); const current = f.render(); old.input.ref?.(null); f.change(current, '-27.9'); f.deliver(current, 'blur'); expect(f.original).toHaveBeenCalledExactlyOnceWith(-27); f.resolve(false); await flush(); });
  it('reads currentTarget and retains signed truncation through explicit blur', async () => { const f = fixture(), view = f.render(); f.change(view, '-27.9', f.source, '999'); f.deliver(view, 'blur'); expect(f.original).toHaveBeenCalledExactlyOnceWith(-27); f.resolve(false); await flush(); expect(f.render().input.value).toBe('-27.9'); });
  it('adopts a confirmed published seed and releases the current input once', async () => { const f = fixture(), view = f.render(); f.change(view, '-27.9'); f.deliver(view, 'Enter'); f.resolve(true); await flush(); expect(f.render().input.readOnly).toBe(true); f.props.seed = -27; f.props.sourceRevision = 1; f.render(); const current = f.render(); expect(current.input.readOnly).toBe(false); expect(current.input.value).toBe(-27); expect(f.original).toHaveBeenCalledExactlyOnceWith(-27); expect(f.onNewStroke).not.toHaveBeenCalled(); });
});
