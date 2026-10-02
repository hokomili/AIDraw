import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapObjectTypeSelect } from '../../src/renderer/components/MapObjectTypeSelect';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps: [...deps], cleanup }; if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; });
function fixture() {
  const onChange = vi.fn(), onInvalid = vi.fn();
  const object = { id: 'existing', type: 'rectangle' as const, x: -2.5, y: 3, width: 16, height: 8, properties: JSON.parse('{"numericText":"0012","solid":true,"__proto__":"own"}') };
  const props: Parameters<typeof MapObjectTypeSelect>[0] & { pending?: boolean } = { object, label: 'Collision type', disabled: false, creationAction: '+ Shape', onChange, onInvalid };
  const render = () => { hooks.cursor = 0; return MapObjectTypeSelect(props).props; };
  const change = (view: ReturnType<typeof render>, type: string) => view.onChange({ target: { value: type } });
  return { props, object, onChange, onInvalid, render, change };
}
describe('map object type committed availability', () => {
  it('blocks valid and invalid old callbacks after incoming pending commits', () => {
    const f = fixture(); const old = f.render(); f.props.pending = true; f.render(); f.change(old, 'ellipse'); f.change(old, 'polygon'); expect(f.onChange).not.toHaveBeenCalled(); expect(f.onInvalid).not.toHaveBeenCalled(); expect(f.object.type).toBe('rectangle');
  });
  it('keeps incoming type choice focusable and guards pointer/non-Tab keys', () => {
    const f = fixture(); f.props.pending = true; const view = f.render(); expect(view.disabled).toBe(false); expect(view['aria-disabled']).toBe(true); expect(view['aria-busy']).toBe(true);
    const preventDefault = vi.fn(); view.onPointerDown({ preventDefault }); view.onKeyDown({ key: 'ArrowDown', preventDefault }); view.onKeyDown({ key: 'Tab', preventDefault }); expect(preventDefault).toHaveBeenCalledTimes(2);
  });
  it('blocks an old callback after current native protection commits', () => {
    const f = fixture(); const old = f.render(); f.props.disabled = true; expect(f.render().disabled).toBe(true); f.change(old, 'ellipse'); expect(f.onChange).not.toHaveBeenCalled(); expect(f.onInvalid).not.toHaveBeenCalled();
  });
  it('retires old valid/invalid callbacks after unmount', () => {
    const f = fixture(); const old = f.render(); hooks.cleanups.forEach(cleanup => cleanup()); f.change(old, 'ellipse'); f.change(old, 'polygon'); expect(f.onChange).not.toHaveBeenCalled(); expect(f.onInvalid).not.toHaveBeenCalled();
  });
  it('permits a deliberate same-source change after incoming release', () => {
    const f = fixture(); f.props.pending = true; f.render(); f.props.pending = false; f.change(f.render(), 'ellipse'); expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ ...f.object, type: 'ellipse' }); expect(f.onInvalid).not.toHaveBeenCalled(); expect(f.object.type).toBe('rectangle');
  });
  it('retains native disabled behavior for initially protected objects', () => {
    const f = fixture(); f.props.disabled = true; const view = f.render(); f.change(view, 'ellipse'); f.change(view, 'polygon'); expect(view.disabled).toBe(true); expect(f.onChange).not.toHaveBeenCalled(); expect(f.onInvalid).not.toHaveBeenCalled();
  });
  it('retains ordinary invalid-conversion guidance and exact source content', () => {
    const f = fixture(); const before = structuredClone(f.object); f.change(f.render(), 'polygon'); expect(f.onChange).not.toHaveBeenCalled(); expect(f.onInvalid).toHaveBeenCalledWith(expect.stringContaining('Use + Shape')); expect(f.object).toEqual(before);
  });
  it('retains exact ordinary dimensions, properties and identity on valid conversion', () => {
    const f = fixture(); const before = structuredClone(f.object); f.change(f.render(), 'ellipse'); expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ ...before, type: 'ellipse' }); expect(f.object).toEqual(before); expect(f.onInvalid).not.toHaveBeenCalled();
  });
});
