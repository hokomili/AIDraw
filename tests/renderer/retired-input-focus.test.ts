import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRetiredInputFocus } from '../../src/renderer/use-retired-input-focus';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps?: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (deps && previous?.deps?.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return;
    hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[index] = { deps: deps && [...deps], cleanup: setup() }; });
  },
}));
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; hooks.effects = []; });

function fixture() {
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) };
  const source = { isConnected: true, disabled: false, parentDisabled: false, ownerDocument: dom, matches: (selector: string) => selector === ':disabled' && (source.disabled || source.parentDisabled) };
  const target = { isConnected: true, disabled: false, parentDisabled: false, ownerDocument: dom, matches: (selector: string) => selector === ':disabled' && (target.disabled || target.parentDisabled), focus: vi.fn(() => { dom.activeElement = target; }), scrollIntoView: vi.fn() };
  const fallback = { current: target as unknown as HTMLButtonElement | null };
  const state = { scope: 'document/sprite' };
  function Harness() { return useRetiredInputFocus(state.scope, fallback); }
  const render = () => { hooks.cursor = 0; const handlers = Harness(); hooks.effects.splice(0).forEach(effect => effect()); return handlers; };
  const initial = render(); dom.activeElement = source;
  const event = { relatedTarget: null, currentTarget: source as unknown as HTMLInputElement } as unknown as Parameters<typeof initial.onFocus>[0];
  initial.onFocus(event);
  const remove = () => { source.isConnected = false; dom.activeElement = dom.body; };
  return { dom, source, target, fallback, state, initial, event, render, remove };
}

describe('retired input focus ownership', () => {
  it('returns a removed focused input to its surviving action once without changing the scope', () => {
    const f = fixture(); f.remove(); f.render(); f.render();
    expect(f.target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(f.target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(f.state.scope).toBe('document/sprite');
  });
  it('retains a surviving input through same-owner refreshes', () => {
    const f = fixture(); f.render(); expect(f.dom.activeElement).toBe(f.source); expect(f.target.focus).not.toHaveBeenCalled();
  });
  it('respects deliberate blur before input removal', () => {
    const f = fixture(); f.initial.onBlur(f.event); f.remove(); f.render(); expect(f.target.focus).not.toHaveBeenCalled();
  });
  it('preserves another focus owner and consumes recovery before that owner later blurs', () => {
    const f = fixture(); f.remove(); f.dom.activeElement = {}; f.render(); f.dom.activeElement = f.dom.body; f.render(); expect(f.target.focus).not.toHaveBeenCalled();
  });
  it('retires a document or sprite scope change even if the old scope returns', () => {
    const f = fixture(); f.state.scope = 'other/sprite'; f.render(); f.state.scope = 'document/sprite'; f.remove(); f.render(); expect(f.target.focus).not.toHaveBeenCalled();
  });
  it.each(['missing', 'disconnected', 'disabled', 'foreign-document'])('consumes an unavailable %s fallback without retrying later', kind => {
    const f = fixture(); f.remove();
    if (kind === 'missing') f.fallback.current = null;
    else if (kind === 'disconnected') f.target.isConnected = false;
    else if (kind === 'disabled') f.target.disabled = true;
    else f.target.ownerDocument = { ...f.dom };
    f.render(); f.fallback.current = f.target as unknown as HTMLButtonElement; f.target.isConnected = true; f.target.disabled = false; f.target.ownerDocument = f.dom; f.render();
    expect(f.target.focus).not.toHaveBeenCalled();
  });
  it('consumes recovery in a background document without reclaiming on return', () => {
    const f = fixture(); f.remove(); f.dom.hasFocus.mockReturnValue(false); f.render(); f.dom.hasFocus.mockReturnValue(true); f.render(); expect(f.target.focus).not.toHaveBeenCalled();
  });
  it('keeps captured input focus callbacks inert after disconnection or a scope change', () => {
    const f = fixture(); f.initial.onBlur(f.event); f.source.isConnected = false; f.dom.activeElement = f.source; f.initial.onFocus(f.event); f.dom.activeElement = f.dom.body; f.render();
    f.source.isConnected = true; f.dom.activeElement = f.source; f.state.scope = 'other/sprite'; f.render(); f.initial.onFocus(f.event); f.remove(); f.render(); expect(f.target.focus).not.toHaveBeenCalled();
  });
  it('clears the remembered input when the hook unmounts', () => {
    const f = fixture(); for (const value of hooks.values) value?.cleanup?.(); f.remove(); f.render(); expect(f.target.focus).not.toHaveBeenCalled();
  });
});


describe('disabled control focus ownership', () => {
  it.each([false, true])('recovers a disabled focused control once with native blur %s', blur => {
    const f = fixture(); f.source.disabled = true; f.dom.activeElement = f.dom.body;
    if (blur) f.initial.onBlur(f.event);
    f.render(); f.render();
    expect(f.target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(f.target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(f.source.isConnected).toBe(true);
  });
  it('recovers a still-active control disabled by its fieldset without reclaiming on refresh', () => {
    const f = fixture(); f.source.parentDisabled = true; f.render(); f.render();
    expect(f.source.disabled).toBe(false); expect(f.target.focus).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.target);
  });
  it('consumes a disabled control in a background document before later removal', () => {
    const f = fixture(); f.source.disabled = true; f.dom.activeElement = f.dom.body; f.dom.hasFocus.mockReturnValue(false); f.render();
    f.dom.hasFocus.mockReturnValue(true); f.source.disabled = false; f.remove(); f.render(); expect(f.target.focus).not.toHaveBeenCalled();
  });
  it('consumes a disabled control when another owner takes focus before later removal', () => {
    const f = fixture(); f.source.disabled = true; f.dom.activeElement = {}; f.render(); f.remove(); f.render(); expect(f.target.focus).not.toHaveBeenCalled();
  });
  it('respects an explicit new blur recipient even when the old source becomes disabled', () => {
    const f = fixture(); f.source.disabled = true; f.initial.onBlur({ ...f.event, relatedTarget: {} } as typeof f.event); f.dom.activeElement = f.dom.body; f.render(); f.remove(); f.render(); expect(f.target.focus).not.toHaveBeenCalled();
  });
  it('consumes a fallback disabled by its fieldset without retrying after re-enabling', () => {
    const f = fixture(); f.remove(); f.target.parentDisabled = true; f.render(); f.target.parentDisabled = false; f.render(); expect(f.target.disabled).toBe(false); expect(f.target.focus).not.toHaveBeenCalled();
  });
});
