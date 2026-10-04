import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteSymmetrySettingsPanel } from '../../src/renderer/components/SpriteSymmetrySettingsPanel';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && dependencies.every((value, position) => value === previous[position])) return; hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const inputEvent = (value: string) => ({ target: { value }, currentTarget: { value } });
const keyEvent = (key: string, override: Record<string, unknown> = {}) => ({ key, nativeEvent: { isComposing: false }, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...override });
function fixture() {
  const props = { mode: 'both' as const, horizontalAxis: 3.5, verticalAxis: 2, width: 8, height: 6, source: 'saved' as const, onModeChange: vi.fn(), onAxesChange: vi.fn(() => true), onClose: vi.fn() };
  const nodes = new Map<'X' | 'Y', { isConnected: boolean; value: string }>(), registeredRefs: Array<(source: any) => void> = [];
  const currentInputs = new Map<'X' | 'Y', any>();
  const render = () => {
    registeredRefs.splice(0).forEach(ref => ref(null));
    hooks.cursor = 0; const elements = descendants(SpriteSymmetrySettingsPanel(props));
    for (const axis of ['X', 'Y'] as const) {
      const input = elements.find((entry) => entry.type === 'input' && entry.props['aria-label'] === (axis === 'X' ? 'Horizontal symmetry axis X' : 'Vertical symmetry axis Y'))!.props;
      const source = nodes.get(axis) ?? { isConnected: true, value: '' }; nodes.set(axis, source); currentInputs.set(axis, input);
      if (typeof input.ref === 'function') { input.ref(source); registeredRefs.push(input.ref); }
    }
    const input = (axis: 'X' | 'Y') => {
      const displayed = elements.find((entry) => entry.type === 'input' && entry.props['aria-label'] === (axis === 'X' ? 'Horizontal symmetry axis X' : 'Vertical symmetry axis Y'))!.props;
      return { ...displayed, onChange: (event: ReturnType<typeof inputEvent>) => {
        const source = nodes.get(axis)!; source.value = event.currentTarget.value;
        currentInputs.get(axis).onChange({ ...event, target: source, currentTarget: source });
      }, onKeyDown: (event: ReturnType<typeof keyEvent>) => {
        const source = nodes.get(axis)!; currentInputs.get(axis).onKeyDown({ ...event, target: source, currentTarget: source });
      } };
    };
    const button = (name: string) => elements.find((entry) => entry.type === 'button' && (entry.props.children === name || entry.props['aria-label'] === name))?.props;
    return { input, button, error: elements.find((entry) => entry.props.role === 'alert')?.props.children, panel: elements[0].props };
  };
  return { props, render };
}
describe('sprite symmetry axis drafts', () => {
  it('retains empty and fractional text until deliberate confirmation', () => {
    const f = fixture(); const view = f.render(); const empty = inputEvent(''); view.input('X').onChange(empty);
    expect(empty.currentTarget.value).toBe(''); expect(f.props.onAxesChange).not.toHaveBeenCalled(); expect(f.render().input('X').value).toBe('');
    view.input('X').onChange(inputEvent('1.5')); view.input('Y').onChange(inputEvent('4.5'));
    expect(f.props.onAxesChange).not.toHaveBeenCalled(); f.render().button('Apply axes')!.onClick(); expect(f.props.onAxesChange).toHaveBeenCalledExactlyOnceWith(1.5, 4.5);
  });
  it('refuses invalid half-pixel or out-of-bounds drafts and leaves them editable', () => {
    const f = fixture(); const view = f.render(); view.input('X').onChange(inputEvent('1.25'));
    const invalid = f.render(); expect(invalid.input('X').value).toBe('1.25'); expect(invalid.button('Apply axes')!['aria-disabled']).toBe(true); invalid.button('Apply axes')!.onClick(); expect(f.props.onAxesChange).not.toHaveBeenCalled(); expect(f.render().error).toBeTruthy();
    view.input('X').onChange(inputEvent('8')); f.render().button('Apply axes')!.onClick(); expect(f.props.onAxesChange).not.toHaveBeenCalled();
  });
  it('preserves original drafts through a source refresh until explicitly reset', () => {
    const f = fixture(); f.render().input('X').onChange(inputEvent('1.5')); f.props.horizontalAxis = 4; const changed = f.render();
    expect(changed.input('X').value).toBe('1.5'); changed.button('Apply axes')!.onClick(); expect(f.props.onAxesChange).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/changed/);
    changed.button('Reset draft')!.onClick(); expect(f.render().input('X').value).toBe(4);
  });
  it('retains refused confirmation and resets a draft with plain Escape without closing', () => {
    const f = fixture(); f.props.onAxesChange.mockReturnValue(false); const view = f.render(); view.input('X').onChange(inputEvent('1.5')); f.render().button('Apply axes')!.onClick();
    expect(f.render().input('X').value).toBe('1.5'); const escape = keyEvent('Escape'); f.render().input('X').onKeyDown(escape);
    expect(escape.preventDefault).toHaveBeenCalledOnce(); expect(escape.stopPropagation).toHaveBeenCalledOnce(); expect(f.props.onClose).not.toHaveBeenCalled(); expect(f.render().input('X').value).toBe(3.5);
  });
  it('leaves handled and modified confirmation keys untouched, while Enter reads both latest fields', () => {
    const f = fixture(); const view = f.render(); view.input('X').onChange(inputEvent('1.5')); view.input('Y').onChange(inputEvent('4'));
    for (const overrides of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) { const key = keyEvent('Enter', overrides); f.render().input('X').onKeyDown(key); expect(key.preventDefault).not.toHaveBeenCalled(); }
    expect(f.props.onAxesChange).not.toHaveBeenCalled(); const key = keyEvent('Enter'); f.render().input('X').onKeyDown(key); expect(f.props.onAxesChange).toHaveBeenCalledExactlyOnceWith(1.5, 4); expect(key.stopPropagation).toHaveBeenCalledOnce();
  });
  it('holds Center during a draft and retires controls after Close', () => {
    const f = fixture(); const view = f.render(); view.input('X').onChange(inputEvent('1.5')); const editing = f.render(); expect(editing.button('Center both axes')!['aria-disabled']).toBe(true);
    editing.button('Center both axes')!.onClick(); expect(f.props.onAxesChange).not.toHaveBeenCalled(); editing.button('Close symmetry settings')!.onClick(); editing.button('Close symmetry settings')!.onClick(); editing.button('Apply axes')!.onClick();
    expect(f.props.onClose).toHaveBeenCalledOnce(); expect(f.props.onAxesChange).not.toHaveBeenCalled();
  });
  it('clears a no-op draft and retains an uncertain change without replay', () => {
    const f = fixture(); f.render().input('X').onChange(inputEvent('3.50')); f.render().button('Apply axes')!.onClick();
    expect(f.props.onAxesChange).not.toHaveBeenCalled(); expect(f.render().button('Apply axes')!['aria-disabled']).toBe(true);
    f.props.onAxesChange.mockImplementation(() => { throw new Error('Reply unavailable'); }); f.render().input('X').onChange(inputEvent('1.5')); f.render().button('Apply axes')!.onClick();
    expect(f.render().error).toMatch(/could not be confirmed/); expect(f.render().input('X').value).toBe('1.5'); expect(f.props.onAxesChange).toHaveBeenCalledOnce();
  });
  it('retires inputs and confirmation after layout cleanup', () => {
    const f = fixture(); f.render().input('X').onChange(inputEvent('1.5')); const view = f.render(); hooks.cleanups.splice(0).forEach((cleanup) => cleanup());
    view.button('Apply axes')!.onClick(); view.input('Y').onChange(inputEvent('4')); view.button('Center both axes')!.onClick(); expect(f.props.onAxesChange).not.toHaveBeenCalled();
  });
});


describe('symmetry draft action availability', () => {
  it('keeps idle actions focusable while refusing an axis write', () => {
    const f=fixture();const idle=f.render();for(const name of ['Apply axes','Reset draft']){expect(idle.button(name)!.disabled).toBeUndefined();expect(idle.button(name)!['aria-disabled']).toBe(true);idle.button(name)!.onClick();}expect(f.props.onAxesChange).not.toHaveBeenCalled();
  });
  it('retires a successfully applied draft immediately and refuses repeat activation', () => {
    const f=fixture();const old=f.render();old.input('X').onChange(inputEvent('1.5'));old.input('Y').onChange(inputEvent('4.5'));const ready=f.render().button('Apply axes')!;expect(ready.disabled).toBeUndefined();expect(ready['aria-disabled']).toBe(false);ready.onClick();ready.onClick();expect(f.props.onAxesChange).toHaveBeenCalledExactlyOnceWith(1.5,4.5);expect(f.render().button('Apply axes')!['aria-disabled']).toBe(true);
  });
  it.each(['','1.25','8'])('keeps unavailable Apply focusable for invalid axis %s without saving', value => {
    const f=fixture();f.render().input('X').onChange(inputEvent(value));const action=f.render().button('Apply axes')!;expect(action.disabled).toBeUndefined();expect(action['aria-disabled']).toBe(true);action.onClick();expect(f.props.onAxesChange).not.toHaveBeenCalled();expect(f.render().input('X').value).toBe(value);
  });
  it('retires a reset invalid draft and refuses a retained Apply callback', () => {
    const f=fixture();f.render().input('X').onChange(inputEvent('1.25'));const view=f.render();expect(view.button('Reset draft')!.disabled).toBeUndefined();expect(view.button('Reset draft')!['aria-disabled']).toBe(false);view.button('Reset draft')!.onClick();view.button('Apply axes')!.onClick();expect(f.props.onAxesChange).not.toHaveBeenCalled();expect(f.render().input('X').value).toBe(3.5);expect(f.render().button('Reset draft')!['aria-disabled']).toBe(true);
  });
  it('does not let unavailable Reset clear a refused centering notice', () => {
    const f=fixture();f.props.onAxesChange.mockReturnValue(false);f.render().button('Center both axes')!.onClick();const before=f.render();expect(before.button('Reset draft')!['aria-disabled']).toBe(true);before.button('Reset draft')!.onClick();expect(f.render().error).toBe(before.error);expect(f.props.onAxesChange).toHaveBeenCalledOnce();
  });
  it('retains action guards after the panel has retired', () => {
    const f=fixture();f.render().input('X').onChange(inputEvent('1.5'));const old=f.render();expect(old.button('Apply axes')!.disabled).toBeUndefined();expect(old.button('Apply axes')!['aria-disabled']).toBe(false);hooks.cleanups.splice(0).forEach(cleanup=>cleanup());old.button('Apply axes')!.onClick();old.button('Reset draft')!.onClick();expect(f.props.onAxesChange).not.toHaveBeenCalled();expect(f.render().input('X').value).toBe('1.5');
  });
});

describe('symmetry Center availability and current source', () => {
  it('keeps Center focusable after centering and refuses a retained repeat', () => {
    const f = fixture(); const center = f.render().button('Center both axes')!;
    expect(center.disabled).toBeUndefined(); expect(center['aria-disabled']).toBe(false);
    center.onClick(); f.props.horizontalAxis = 3.5; f.props.verticalAxis = 2.5; f.render(); center.onClick();
    expect(f.props.onAxesChange).toHaveBeenCalledExactlyOnceWith(3.5, 2.5);
    expect(f.render().button('Center both axes')!['aria-disabled']).toBe(true);
  });
  it('keeps already-centered inspection focusable without a preference write', () => {
    const f = fixture(); f.props.verticalAxis = 2.5; const center = f.render().button('Center both axes')!;
    expect(center.disabled).toBeUndefined(); expect(center['aria-disabled']).toBe(true); center.onClick();
    expect(f.props.onAxesChange).not.toHaveBeenCalled();
  });
  it('keeps drafted Center focusable without clearing or saving invalid text', () => {
    const f = fixture(); f.render().input('X').onChange(inputEvent('1.25'));
    const view = f.render(); expect(view.button('Center both axes')!.disabled).toBeUndefined(); expect(view.button('Center both axes')!['aria-disabled']).toBe(true);
    view.button('Center both axes')!.onClick(); expect(f.props.onAxesChange).not.toHaveBeenCalled(); expect(f.render().input('X').value).toBe('1.25');
  });
  it('uses committed dimensions and callback for a retained Center', () => {
    const f = fixture(); const oldCommit = f.props.onAxesChange, old = f.render().button('Center both axes')!;
    f.props.width = 7; f.props.height = 5; f.props.onAxesChange = vi.fn(() => true); f.render(); old.onClick();
    expect(oldCommit).not.toHaveBeenCalled(); expect(f.props.onAxesChange).toHaveBeenCalledExactlyOnceWith(3, 2);
  });
  it('refuses a retained Center after external axes become centered', () => {
    const f = fixture(); const old = f.render().button('Center both axes')!; f.props.verticalAxis = 2.5; f.render(); old.onClick();
    expect(f.props.onAxesChange).not.toHaveBeenCalled();
  });
});

describe('symmetry panel close source and retired key ownership', () => {
  it.each(['button', 'panel'])('forwards the %s close source to its parent', kind => {
    const f = fixture(), view = f.render(), source = { isConnected: true }, event = keyEvent('Escape', { currentTarget: source });
    if (kind === 'button') view.button('Close symmetry settings')!.onClick(event); else view.panel.onKeyDown(event);
    expect(f.props.onClose).toHaveBeenCalledExactlyOnceWith(source); expect(f.props.onAxesChange).not.toHaveBeenCalled(); expect(f.props.onModeChange).not.toHaveBeenCalled();
  });
  it.each(['close', 'unmount'])('leaves a retained Escape unclaimed after %s', retirement => {
    const f = fixture(), view = f.render(); if (retirement === 'close') view.button('Close symmetry settings')!.onClick(); else hooks.cleanups.splice(0).forEach(cleanup => cleanup());
    const before = f.props.onClose.mock.calls.length, event = keyEvent('Escape'); view.panel.onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.props.onClose).toHaveBeenCalledTimes(before); expect(f.props.onAxesChange).not.toHaveBeenCalled(); expect(f.props.onModeChange).not.toHaveBeenCalled();
  });
});
