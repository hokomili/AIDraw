import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorDialog } from '../../src/renderer/components/EditorDialog';

const state = vi.hoisted(() => ({ cleanups: [] as Array<() => void>, focusReturn: vi.fn(), surface: null as any }));
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useId: () => 'dialog-title',
  useRef: () => ({ current: state.surface }),
  useEffect: (setup: () => (() => void) | undefined) => {
    const cleanup = setup(); if (cleanup) state.cleanups.push(cleanup);
  },
}));
vi.mock('../../src/renderer/use-dialog-focus-return', () => ({ useDialogFocusReturn: state.focusReturn }));

afterEach(() => {
  for (const cleanup of state.cleanups.splice(0)) cleanup();
  state.focusReturn.mockClear(); state.surface = null;
  vi.unstubAllGlobals();
});

function mountListener(activeElement: any = null) {
  const target = new EventTarget();
  vi.stubGlobal('window', target); vi.stubGlobal('document', { activeElement });
  const onClose = vi.fn(); EditorDialog({ title: 'Owned draft', onClose, children: null });
  return { target, onClose };
}

describe('editor dialog Escape ownership', () => {
  it('forwards the stable fallback for a removed opener', () => {
    mountListener();
    const fallback = { current: null };
    EditorDialog({ title: 'Owned draft', onClose: vi.fn(), returnFocusRef: fallback, children: null });
    expect(state.focusReturn).toHaveBeenLastCalledWith({ current: null }, fallback);
  });

  it('preserves the dialog when its field has already consumed Escape', () => {
    const { target, onClose } = mountListener();
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
    event.preventDefault(); target.dispatchEvent(event);
    expect(onClose).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('closes once for an unhandled Escape and consumes that event', () => {
    const { target, onClose } = mountListener();
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
    target.dispatchEvent(event);
    expect(onClose).toHaveBeenCalledOnce(); expect(event.defaultPrevented).toBe(true);
  });

  it('ignores ordinary keys and removes the listener on cleanup', () => {
    const { target, onClose } = mountListener();
    target.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Enter' }));
    for (const cleanup of state.cleanups.splice(0)) cleanup();
    target.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' }));
    expect(onClose).not.toHaveBeenCalled();
  });
});


const key = (name: string, flags: Record<string, unknown> = {}) => Object.assign(new Event('keydown', { cancelable: true }), { key: name, ...flags });
describe('editor dialog modified keyboard ownership', () => {
  it.each(['ctrlKey', 'metaKey', 'altKey', 'shiftKey'])('leaves %s Escape with its owner', (flag) => {
    const { target, onClose } = mountListener(); const event = key('Escape', { [flag]: true }); target.dispatchEvent(event); expect(onClose).not.toHaveBeenCalled(); expect(event.defaultPrevented).toBe(false);
  });

  it('preserves modified Tab and composing navigation without changing focus', () => {
    const first = { offsetParent: {}, focus: vi.fn() }; const last = { offsetParent: {}, focus: vi.fn() };
    state.surface = { contains: () => true, querySelector: () => first, querySelectorAll: () => [first, last] };
    const { target } = mountListener(last);
    for (const flag of ['ctrlKey', 'metaKey', 'altKey', 'isComposing']) { const event = key('Tab', { [flag]: true }); target.dispatchEvent(event); expect(event.defaultPrevented).toBe(false); expect(first.focus).not.toHaveBeenCalled(); }
  });

  it('consumes plain Escape and focus-loop Tab/Shift+Tab locally', () => {
    const first = { offsetParent: {}, focus: vi.fn() }; const last = { offsetParent: {}, focus: vi.fn() };
    state.surface = { contains: () => true, querySelector: () => first, querySelectorAll: () => [first, last] };
    const { target, onClose } = mountListener(last); const tab = key('Tab'); const tabStop = vi.spyOn(tab, 'stopPropagation'); target.dispatchEvent(tab); expect(tab.defaultPrevented).toBe(true); expect(tabStop).toHaveBeenCalledOnce(); expect(first.focus).toHaveBeenCalledOnce();
    vi.stubGlobal('document', { activeElement: first }); const back = key('Tab', { shiftKey: true }); const backStop = vi.spyOn(back, 'stopPropagation'); target.dispatchEvent(back); expect(backStop).toHaveBeenCalledOnce(); expect(last.focus).toHaveBeenCalledOnce();
    const escape = key('Escape'); const stop = vi.spyOn(escape, 'stopPropagation'); target.dispatchEvent(escape); expect(onClose).toHaveBeenCalledOnce(); expect(stop).toHaveBeenCalledOnce();
  });
});
