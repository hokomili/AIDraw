import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorDialog } from '../../src/renderer/components/EditorDialog';

const state = vi.hoisted(() => ({ cleanups: [] as Array<() => void>, focusReturn: vi.fn() }));
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useId: () => 'dialog-title',
  useRef: () => ({ current: null }),
  useEffect: (setup: () => (() => void) | undefined) => {
    const cleanup = setup(); if (cleanup) state.cleanups.push(cleanup);
  },
}));
vi.mock('../../src/renderer/use-dialog-focus-return', () => ({ useDialogFocusReturn: state.focusReturn }));

afterEach(() => {
  for (const cleanup of state.cleanups.splice(0)) cleanup();
  state.focusReturn.mockClear();
  vi.unstubAllGlobals();
});

function mountListener() {
  const target = new EventTarget();
  vi.stubGlobal('window', target); vi.stubGlobal('document', { activeElement: null });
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
