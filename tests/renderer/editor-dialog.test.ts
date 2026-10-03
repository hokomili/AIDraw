import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorDialog } from '../../src/renderer/components/EditorDialog';

const state = vi.hoisted(() => ({ cleanups: [] as Array<() => void>, focusReturn: vi.fn(), surface: null as any, ref: undefined as { current: any } | undefined, cursor: 0, effects: [] as Array<{ setup: () => (() => void) | undefined; dependencies: unknown[]; cleanup?: () => void }> }));
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useId: () => { state.cursor = 0; return 'dialog-title'; },
  useRef: () => { state.ref ??= { current: state.surface }; state.ref.current = state.surface; return state.ref; },
  useEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => {
    const index = state.cursor++, previous = state.effects[index];
    if (previous && dependencies.every((value, i) => value === previous.dependencies[i])) return;
    previous?.cleanup?.();
    const cleanup = setup(); state.effects[index] = { setup, dependencies, cleanup: cleanup ?? undefined }; if (cleanup) state.cleanups.push(cleanup);
  },
}));
vi.mock('../../src/renderer/use-dialog-focus-return', () => ({ useDialogFocusReturn: state.focusReturn }));

afterEach(() => {
  for (const cleanup of state.cleanups.splice(0)) cleanup();
  state.focusReturn.mockClear(); state.surface = null; state.ref = undefined; state.cursor = 0; state.effects = [];
  vi.unstubAllGlobals();
});

describe('editor dialog opening focus lifetime', () => {
  it.each(['body', 'outside'])('preserves later %s focus when the close callback changes', (choice) => {
    const first = { focus: vi.fn() }, outside = {}, body = {}, doc = { activeElement: body as unknown };
    first.focus.mockImplementation(() => { doc.activeElement = first; }); state.surface = { contains: (node: unknown) => node === first, querySelector: () => first };
    const target = new EventTarget(); vi.stubGlobal('window', target); vi.stubGlobal('document', doc);
    const before = vi.fn(), after = vi.fn(); EditorDialog({ title: 'Draft', onClose: before, children: null }); expect(first.focus).toHaveBeenCalledOnce();
    doc.activeElement = choice === 'outside' ? outside : body; EditorDialog({ title: 'Draft', onClose: after, children: null });
    expect(doc.activeElement).toBe(choice === 'outside' ? outside : body); expect(first.focus).toHaveBeenCalledOnce();
    target.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' })); expect(before).not.toHaveBeenCalled(); expect(after).toHaveBeenCalledOnce();
  });
  it('keeps opening focus within its surface during Strict Mode effect replay', () => {
    const first = { focus: vi.fn() }, doc = { activeElement: {} as unknown }; first.focus.mockImplementation(() => { doc.activeElement = first; }); state.surface = { contains: (node: unknown) => node === first, querySelector: () => first };
    vi.stubGlobal('window', new EventTarget()); vi.stubGlobal('document', doc); EditorDialog({ title: 'Draft', onClose: vi.fn(), children: null });
    for (const effect of state.effects) { effect.cleanup?.(); effect.cleanup = effect.setup() ?? undefined; if (effect.cleanup) state.cleanups.push(effect.cleanup); } expect(first.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(doc.activeElement).toBe(first);
  });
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

describe('editor dialog backdrop focus ownership', () => {
  it('prevents the backdrop default before closing so it cannot blur restored focus', () => {
    vi.stubGlobal('window', new EventTarget()); vi.stubGlobal('document', { activeElement: null });
    const event = { target: {}, currentTarget: {} as object, preventDefault: vi.fn() }; event.target = event.currentTarget;
    const onClose = vi.fn(() => { expect(event.preventDefault).toHaveBeenCalledOnce(); });
    const view = EditorDialog({ title: 'Owned backdrop', onClose, children: null }); view.props.onMouseDown(event);
    expect(onClose).toHaveBeenCalledOnce();
  });
  it('leaves native field and label mouse actions inside the dialog untouched', () => {
    vi.stubGlobal('window', new EventTarget()); vi.stubGlobal('document', { activeElement: null });
    const onClose = vi.fn(), event = { target: {}, currentTarget: {}, preventDefault: vi.fn() };
    const view = EditorDialog({ title: 'Owned backdrop', onClose, children: null }); view.props.onMouseDown(event);
    expect(onClose).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

describe('editor dialog key listener lifetime', () => {
  function listenerFixture(name: string) {
    const first = { offsetParent: {}, focus: vi.fn() }, last = { offsetParent: {}, focus: vi.fn() };
    const doc = { activeElement: name === 'ShiftTab' ? first : last }, target = new EventTarget(), listeners: EventListener[] = [], add = target.addEventListener.bind(target);
    vi.spyOn(target, 'addEventListener').mockImplementation((type, listener, options) => { if (type === 'keydown' && typeof listener === 'function') listeners.push(listener); add(type, listener, options); });
    state.surface = { contains: () => true, querySelector: () => first, querySelectorAll: () => [first, last] }; vi.stubGlobal('window', target); vi.stubGlobal('document', doc);
    const before = vi.fn(), after = vi.fn(); EditorDialog({ title: 'Draft', onClose: before, children: null }); const saved = listeners[0];
    const event = key(name === 'ShiftTab' ? 'Tab' : name, { shiftKey: name === 'ShiftTab' }), stop = vi.spyOn(event, 'stopPropagation');
    return { first, last, target, before, after, saved, event, stop };
  }
  it.each(['Escape', 'Tab', 'ShiftTab'])('leaves %s unclaimed by a replaced listener', (name) => {
    const f = listenerFixture(name); EditorDialog({ title: 'Draft', onClose: f.after, children: null }); f.saved(f.event);
    expect(f.before).not.toHaveBeenCalled(); expect(f.after).not.toHaveBeenCalled(); expect(f.event.defaultPrevented).toBe(false); expect(f.stop).not.toHaveBeenCalled(); expect(f.first.focus).not.toHaveBeenCalled(); expect(f.last.focus).not.toHaveBeenCalled();
  });
  it.each(['Escape', 'Tab', 'ShiftTab'])('keeps current native %s after listener replacement', (name) => {
    const f = listenerFixture(name); EditorDialog({ title: 'Draft', onClose: f.after, children: null }); f.target.dispatchEvent(f.event);
    expect(f.before).not.toHaveBeenCalled(); expect(f.event.defaultPrevented).toBe(true); expect(f.stop).toHaveBeenCalledOnce();
    if (name === 'Escape') expect(f.after).toHaveBeenCalledOnce(); else { expect(f.after).not.toHaveBeenCalled(); expect(name === 'Tab' ? f.first.focus : f.last.focus).toHaveBeenCalledOnce(); }
  });
  it('leaves Escape unclaimed by an unmounted listener', () => {
    const f = listenerFixture('Escape'); for (const cleanup of state.cleanups.splice(0)) cleanup(); f.saved(f.event);
    expect(f.before).not.toHaveBeenCalled(); expect(f.event.defaultPrevented).toBe(false); expect(f.stop).not.toHaveBeenCalled(); expect(f.first.focus).not.toHaveBeenCalled(); expect(f.last.focus).not.toHaveBeenCalled();
  });
});
