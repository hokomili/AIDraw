import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLayerListFocus } from '../../src/renderer/use-layer-list-focus';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });

function fixture() {
  const body = {}; const dom = { body, activeElement: body as unknown }; vi.stubGlobal('document', dom);
  const node = () => ({ isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() });
  const nodes = new Map(['a', 'b', 'c'].map((id) => [id, node()]));
  const buttons = { current: nodes as unknown as Map<string, HTMLButtonElement> };
  const props = { scope: JSON.stringify(['document', 'sprite']), ids: ['a', 'b', 'c'], selected: 'b' as string | undefined };
  const Harness = () => useLayerListFocus(props.scope, props.ids, props.selected, buttons);
  const render = () => { hooks.cursor = 0; return Harness(); };
  const flush = () => hooks.effects.splice(0).forEach((effect) => effect());
  const first = render(); const old = nodes.get('b')!;
  first('b').onFocusCapture({ target: old } as any); dom.activeElement = old; flush();
  const remove = () => { old.isConnected = false; dom.activeElement = body; nodes.delete('b'); props.ids = ['a', 'c']; props.selected = undefined; };
  return { dom, nodes, props, old, first, remove, render, flush, node };
}

describe('pixel layer-list removal focus', () => {
  it('recovers to the adjacent surviving row and retires the old request', () => {
    const f = fixture(); f.remove(); f.render(); f.flush();
    expect(f.nodes.get('c')!.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(f.nodes.get('c')!.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    f.render(); f.flush(); expect(f.nodes.get('c')!.focus).toHaveBeenCalledOnce(); expect(f.props.selected).toBeUndefined();
  });
  it('prefers the current selected row when deletion completion chose one', () => {
    const f = fixture(); f.remove(); f.props.selected = 'a'; f.render(); f.flush();
    expect(f.nodes.get('a')!.focus).toHaveBeenCalledOnce(); expect(f.nodes.get('c')!.focus).not.toHaveBeenCalled();
  });
  it('recovers from a removed quick-action control to the same surviving layer name', () => {
    const f = fixture(); const control = f.node(); f.first('b').onFocusCapture({ target: control } as any);
    control.isConnected = false; f.dom.activeElement = f.dom.body; f.props.selected = undefined;
    f.render(); f.flush(); expect(f.old.focus).toHaveBeenCalledOnce();
  });
  it('clamps recovery to the last row when the old position is gone', () => {
    const f = fixture(); f.remove(); f.props.ids = ['a']; f.nodes.delete('c'); f.render(); f.flush();
    expect(f.nodes.get('a')!.focus).toHaveBeenCalledOnce();
  });
  it.each(['another control', 'deliberate blur', 'connected row', 'new document', 'new asset', 'no rows', 'disconnected target'] as const)('does not reclaim focus for %s', (condition) => {
    const f = fixture();
    if (condition === 'deliberate blur') f.first('b').onBlurCapture({ target: f.old } as any);
    if (condition !== 'connected row') f.remove();
    if (condition === 'another control') f.dom.activeElement = {};
    if (condition === 'new document') f.props.scope = JSON.stringify(['other', 'sprite']);
    if (condition === 'new asset') f.props.scope = JSON.stringify(['document', 'other']);
    if (condition === 'no rows') f.props.ids = [];
    if (condition === 'disconnected target') f.nodes.get('c')!.isConnected = false;
    f.render(); f.flush();
    for (const value of f.nodes.values()) expect(value.focus).not.toHaveBeenCalled();
    f.dom.activeElement = f.dom.body; f.props.scope = JSON.stringify(['document', 'sprite']); f.render(); f.flush();
    for (const value of f.nodes.values()) expect(value.focus).not.toHaveBeenCalled();
  });
});
