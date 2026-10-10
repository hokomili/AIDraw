import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetTileBrowser, type TilesetTileBrowserProps } from '../../src/renderer/components/TilesetTileBrowser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { dependencies, cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
const kinds = ['atlas', 'image-collection'] as const;
const retirements = ['detached', 'unregistered', 'connected replacement', 'changed source', 'unmounted'] as const;
function fixture(sourceKind: typeof kinds[number]) {
  const onSelect = vi.fn<(tileId: number) => void>();
  const props: TilesetTileBrowserProps = { sourceKey: 'document/tileset/revision-0/tile-0', sourceKind, tileCount: 600, collectionTileIds: [0, 3, 9], selectedTileId: 0, onSelect };
  const ownerDocument = { hasFocus: () => true, activeElement: undefined as unknown };
  let source = { isConnected: true, value: '', ownerDocument }; ownerDocument.activeElement = source;
  const render = () => { hooks.cursor = 0; const elements = descendants(TilesetTileBrowser(props)), input = elements.find(element => element.type === 'input')?.props; input?.ref?.(source); return { input, choose: elements.find(element => element.type === 'button' && element.props.children === 'Choose tile')?.props }; };
  const change = (view: ReturnType<typeof render>, value: string, currentTarget = source, target = { value: '4' }) => { currentTarget.value = value; view.input!.onChange({ currentTarget, target }); };
  const key = (view: ReturnType<typeof render>, value: string, currentTarget = source, flags: Record<string, unknown> = {}) => { const event = { key: value, currentTarget, target: currentTarget, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags }; view.input!.onKeyDown(event); return event; };
  const replace = () => { source = { isConnected: true, value: '', ownerDocument }; ownerDocument.activeElement = source; return source; };
  const retire = (mode: typeof retirements[number], view: ReturnType<typeof render>) => { if (mode === 'detached') source.isConnected = false; else if (mode === 'unregistered') view.input!.ref?.(null); else if (mode === 'connected replacement') { replace(); render(); } else if (mode === 'changed source') { props.sourceKey = 'document/tileset/revision-1/tile-0'; render(); } else hooks.cleanups.forEach(cleanup => cleanup()); };
  return { props, onSelect, render, change, key, replace, retire, get source() { return source; } };
}

describe('tileset browser exact native input ownership', () => {
  for (const kind of kinds) {
    for (const delivery of ['change', 'Enter', 'Escape'] as const) {
      it.each(retirements)(`refuses ${kind} ${delivery} from a %s input`, retirement => {
        const f = fixture(kind), old = f.render(), source = f.source; f.change(old, '3'); f.retire(retirement, old); const writes = hooks.writes;
        if (delivery === 'change') { f.change(old, '9', source); expect(hooks.writes).toBe(writes); }
        else { const event = f.key(old, delivery, source); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); }
        expect(f.onSelect).not.toHaveBeenCalled();
      });
    }
    it(`chooses the latest ${kind} exact ID before repaint through Enter`, () => {
      const f = fixture(kind), view = f.render(); f.change(view, '3'); f.change(view, '0009'); const event = f.key(view, 'Enter');
      expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(9); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); view.choose!.onClick(); expect(f.onSelect).toHaveBeenCalledOnce(); expect(f.render().input!.value).toBe('0');
    });
    it(`resets a current ${kind} draft with Escape`, () => {
      const f = fixture(kind), view = f.render(); f.change(view, '3'); const event = f.key(view, 'Escape'); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.render().input!.value).toBe('0'); expect(f.onSelect).not.toHaveBeenCalled();
    });
    it(`reads registered ${kind} currentTarget instead of a nested target`, () => {
      const f = fixture(kind), view = f.render(); f.change(view, '9'); view.choose!.onClick(); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(9);
    });
    it(`keeps retained ${kind} callbacks live on the same input and source key`, () => {
      const f = fixture(kind), old = f.render(); f.props.selectedTileId = 3; f.props.tileCount = 800; f.render(); f.change(old, '9'); const event = f.key(old, 'Enter'); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(9); expect(event.preventDefault).toHaveBeenCalledOnce();
    });
    it(`preserves a successor ${kind} registration after older null cleanup`, () => {
      const f = fixture(kind), old = f.render(); const current = f.render(); old.input!.ref?.(null); f.change(current, '9'); f.key(current, 'Enter'); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(9);
    });
    it(`preserves a replacement ${kind} registration after older null cleanup`, () => {
      const f = fixture(kind), old = f.render(); f.replace(); const current = f.render(); old.input!.ref?.(null); f.change(current, '9'); f.key(current, 'Enter'); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(9);
    });
    it(`leaves current ${kind} Tab and handled, composing or modified keys alone`, () => {
      const f = fixture(kind), view = f.render(); f.change(view, '3'); const writes = hooks.writes;
      for (const [key, flags] of [['Tab', {}], ['Enter', { defaultPrevented: true }], ['Escape', { nativeEvent: { isComposing: true } }], ...['altKey', 'ctrlKey', 'metaKey', 'shiftKey'].map(flag => ['Enter', { [flag]: true }])] as [string, Record<string, unknown>][]) { const event = f.key(view, key, f.source, flags); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
      expect(hooks.writes).toBe(writes); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.render().input!.value).toBe('3');
    });
    it(`lets current ${kind} null cleanup retire its own registration`, () => {
      const f = fixture(kind), old = f.render(), current = f.render(); old.input!.ref?.(null); current.input!.ref?.(null); const writes = hooks.writes; f.change(current, '9'); expect(hooks.writes).toBe(writes); const event = f.key(current, 'Enter'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
    });
    it(`retires the ${kind} input when no tile IDs remain`, () => {
      const f = fixture(kind), old = f.render(); f.change(old, '3'); f.props.tileCount = 0; f.props.collectionTileIds = []; const empty = f.render(); old.input!.ref?.(null); const writes = hooks.writes;
      expect(empty.input).toBeUndefined(); f.change(old, '9'); expect(hooks.writes).toBe(writes); const event = f.key(old, 'Enter'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
    });
  }
});
