import { afterEach, describe, expect, it, vi } from 'vitest';
import { useDialogFocusReturn as mountFocusReturn } from '../../src/renderer/use-dialog-focus-return';

const hooks = vi.hoisted(() => ({ effects: [] as Array<() => void | (() => void)> }));
vi.mock('react', () => ({
  useState: (initial: () => unknown) => [initial(), vi.fn()],
  useEffect: (effect: () => void | (() => void)) => hooks.effects.push(effect),
}));
afterEach(() => { hooks.effects = []; vi.unstubAllGlobals(); });

class Element {
  isConnected = true;
  focus = vi.fn();
  children = new Set<unknown>();
  contains = (target: unknown) => this.children.has(target);
  ownerDocument: any;
}
function fixture(fallbackEnabled = false) {
  vi.stubGlobal('HTMLElement', Element);
  const body = new Element(); const opener = new Element(); const surface = new Element(); const input = new Element(); const fallback = new Element();
  surface.children.add(input);
  const doc = { activeElement: opener, body }; for (const node of [body, opener, surface, input, fallback]) node.ownerDocument = doc;
  vi.stubGlobal('document', doc);
  // The optional fallback is an editor control stable across source deletion.
  mountFocusReturn({ current: surface as unknown as HTMLElement }, fallbackEnabled ? { current: fallback as unknown as HTMLElement } : undefined);
  doc.activeElement = input;
  const cleanup = hooks.effects.at(-1)!()!;
  const close = () => { surface.isConnected = false; input.isConnected = false; doc.activeElement = body; cleanup(); };
  return { body, opener, surface, input, fallback, doc, cleanup, close };
}

describe('dialog focus return ownership', () => {
  it('does not steal focus from a newer connected control or another dialog', () => {
    const f = fixture(); f.surface.isConnected = false;
    const newer = new Element(); f.doc.activeElement = newer; f.cleanup();
    expect(f.opener.focus).not.toHaveBeenCalled();
  });
  it('returns to a stable fallback when deleting the opener', () => {
    const f = fixture(true); f.opener.isConnected = false; f.close();
    expect(f.fallback.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.opener.focus).not.toHaveBeenCalled();
  });
  it('captures the opener before autofocus and restores it after ordinary close', () => {
    const f = fixture(true); f.close();
    expect(f.opener.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.fallback.focus).not.toHaveBeenCalled();
  });
  it('does nothing during Strict Mode replay while the surface is still mounted', () => {
    const f = fixture(); f.cleanup(); expect(f.opener.focus).not.toHaveBeenCalled();
  });
  it('permits return when the removed dialog control remains the active element', () => {
    const f = fixture(); f.surface.isConnected = false; f.input.isConnected = false; f.cleanup();
    expect(f.opener.focus).toHaveBeenCalledOnce();
  });
  it('ignores disconnected fallback controls and respects newer focus even with a fallback', () => {
    const f = fixture(true); f.opener.isConnected = false; f.fallback.isConnected = false; f.close(); expect(f.fallback.focus).not.toHaveBeenCalled();
    f.fallback.isConnected = true; f.doc.activeElement = new Element(); f.cleanup(); expect(f.fallback.focus).not.toHaveBeenCalled();
  });
});
