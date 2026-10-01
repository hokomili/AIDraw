import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CopyTextButton } from '../../src/renderer/components/CopyTextButton';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useMemo: (factory: () => unknown, deps: unknown[]) => { const index = hooks.cursor++; const prior = hooks.values[index]; if (!prior || deps.some((value, i) => !Object.is(value, prior.deps[i]))) hooks.values[index] = { deps, value: factory() }; return hooks.values[index].value; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++; const prior = hooks.values[index]; if (prior && deps.every((value, i) => Object.is(value, prior.deps[i]))) return; hooks.effects.push(() => { prior?.cleanup?.(); hooks.values[index] = { deps, cleanup: setup() }; }); },
}));
const unmount = () => { for (const value of hooks.values) value?.cleanup?.(); };
afterEach(() => { unmount(); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.writes = 0; vi.unstubAllGlobals(); });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function fixture() {
  let resolve!: () => void; let reject!: (error: Error) => void;
  const writeClipboardText = vi.fn<(text: string) => Promise<void>>(() => new Promise((done, fail) => { resolve = done; reject = fail; })); vi.stubGlobal('window', { aidraw: { writeClipboardText } });
  const render = (text = 'font A', disabled = false) => {
    hooks.cursor = 0; const elements = descendants(CopyTextButton({ text, disabled, label: 'Copy font JSON' })); hooks.effects.splice(0).forEach((effect) => effect());
    return { button: elements.find((element) => element.type === 'button')!.props, copied: elements.some((element) => element.props.role === 'status'), error: elements.find((element) => element.props.role === 'alert')?.props.children };
  };
  return { render, writeClipboardText, resolve: () => resolve(), reject: () => reject(new Error('Clipboard unavailable')) };
}
describe('copy text source ownership', () => {
  it('admits one request until it settles, including disabled callback guards', async () => {
    const f = fixture(); f.render('font A', true).button.onClick(); expect(f.writeClipboardText).not.toHaveBeenCalled();
    const button = f.render().button; button.onClick(); button.onClick(); expect(f.writeClipboardText).toHaveBeenCalledExactlyOnceWith('font A'); expect(f.render().button['aria-disabled']).toBe(true);
    f.resolve(); await flush(); expect(f.render().copied).toBe(true); expect(f.render().button['aria-disabled']).toBe(false);
  });

  it('does not call new text copied when an older request completes, even after returning', async () => {
    const f = fixture(); const old = f.render().button; old.onClick(); expect(f.render('font B').button['aria-disabled']).toBe(true);
    f.render('font A'); f.resolve(); await flush(); expect(f.render().copied).toBe(false); expect(f.render().button['aria-disabled']).toBe(false);
    old.onClick(); expect(f.writeClipboardText).toHaveBeenCalledOnce(); f.render().button.onClick(); f.resolve(); await flush(); expect(f.render().copied).toBe(true);
    expect(f.render('font B').copied).toBe(false);
  });

  it('keeps failures with the submitted text and ignores replies after unmount', async () => {
    const f = fixture(); f.render().button.onClick(); f.reject(); await flush(); expect(f.render().error).toBe('Clipboard unavailable'); expect(f.render('font B').error).toBeUndefined();
    const button = f.render('font B').button; button.onClick(); unmount(); const writes = hooks.writes; f.resolve(); await flush(); button.onClick();
    expect(hooks.writes).toBe(writes); expect(f.writeClipboardText).toHaveBeenCalledTimes(2);
  });
});

describe('copy text keyboard availability', () => {
  const reachable = (button: any, unavailable: boolean) => { expect(button.disabled).toBeUndefined(); expect(button['aria-disabled']).toBe(unavailable); };
  it('keeps a disabled copy reachable and guards activation', () => {
    const f = fixture(), view = f.render('', true); reachable(view.button, true); view.button.onClick(); expect(f.writeClipboardText).not.toHaveBeenCalled();
  });
  it('keeps an available copy reachable with exact submitted text', async () => {
    const f = fixture(), view = f.render(); reachable(view.button, false); view.button.onClick(); expect(f.writeClipboardText).toHaveBeenCalledExactlyOnceWith('font A'); f.resolve(); await flush(); reachable(f.render().button, false); expect(f.render().copied).toBe(true);
  });
  it('keeps pending copy reachable while serializing repeated callbacks', async () => {
    const f = fixture(), view = f.render(); view.button.onClick(); reachable(f.render().button, true); view.button.onClick(); f.render().button.onClick(); expect(f.writeClipboardText).toHaveBeenCalledOnce(); f.resolve(); await flush(); reachable(f.render().button, false);
  });
  it('keeps a failed copy reachable for a deliberate exact-text retry', async () => {
    const f = fixture(); f.render().button.onClick(); f.reject(); await flush(); reachable(f.render().button, false); expect(f.render().error).toBe('Clipboard unavailable'); f.render().button.onClick(); f.resolve(); await flush();
    expect(f.writeClipboardText.mock.calls).toEqual([['font A'], ['font A']]); expect(f.render().error).toBeUndefined(); expect(f.render().copied).toBe(true);
  });
  it('guards a retained available callback after committed same-text disabling', () => {
    const f = fixture(), old = f.render().button; f.render('font A', true); old.onClick(); expect(f.writeClipboardText).not.toHaveBeenCalled();
  });
  it('admits a retained disabled callback after committed same-text enabling', async () => {
    const f = fixture(), old = f.render('font A', true).button; f.render('font A', false); old.onClick(); expect(f.writeClipboardText).toHaveBeenCalledExactlyOnceWith('font A'); f.resolve(); await flush(); expect(f.render().copied).toBe(true);
  });
  it('keeps committed disabled copy reachable after its earlier request settles', async () => {
    const f = fixture(), old = f.render().button; old.onClick(); f.render('font A', true); f.resolve(); await flush(); reachable(f.render('font A', true).button, true); old.onClick(); expect(f.writeClipboardText).toHaveBeenCalledOnce();
  });
});
