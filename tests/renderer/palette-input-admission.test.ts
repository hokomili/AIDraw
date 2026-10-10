import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaletteControls, PaletteSwatch, type PaletteControlsProps } from '../../src/renderer/components/PaletteControls';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => {
    const index = hooks.cursor++, before = hooks.values[index];
    if (!before || !deps || deps.length !== before.deps.length || deps.some((value, position) => value !== before.deps[position])) {
      before?.cleanup?.(); hooks.values[index] = { deps: deps ? [...deps] : [], cleanup: effect() };
    }
  },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const parentSubject = process.env.AIDRAW_PALETTE_INPUT_ADMISSION_SUBJECT === 'parent';
const retirements = ['slot-id', 'order', 'removed', 'unmounted'] as const, renewals = ['color', 'alpha', 'selection', 'callback', 'pending', 'repaint'] as const;
const channels = ['key', 'click'] as const, deliveries = ['retired', 'current', 'none'] as const;
type Context = typeof retirements[number] | typeof renewals[number]; type Channel = typeof channels[number]; type Delivery = typeof deliveries[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

function fixture() {
  const originalSelect = vi.fn<(index: number, color: string) => void>(), body = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const props: PaletteControlsProps = {
    palette: [{ id: 'transparent', name: 'Transparent', color: '#00000000' }, { id: 'red', name: 'Red', color: '#ff0000ff' }, { id: 'green', name: 'Green', color: '#00ff00ff' }, { id: 'blue', name: 'Blue', color: '#0000ffff' }],
    selectedIndex: 2, importMode: 'replace-slots', replacementIndex: 1, selectedUsage: 0, hasCustomOverride: false, onSelect: originalSelect,
    onImportModeChange: vi.fn(), onImport: vi.fn(), onExportJson: vi.fn(), onExportGpl: vi.fn(), onColorChange: vi.fn(), onAlphaChange: vi.fn(() => false),
    onPrevious: vi.fn(), onNext: vi.fn(), onMoveEarlier: vi.fn(), onMoveLater: vi.fn(), onAdd: vi.fn(), onDeleteUnused: vi.fn(), onReplacementChange: vi.fn(), onReplaceAndDelete: vi.fn(),
  };
  const nodes = new Map<string, any>(); let buttons: any[] = [], rootProps: any, mounted = true;
  const grid = { querySelectorAll: () => buttons, querySelector: () => buttons.find(source => source.props.tabIndex === 0) };
  const render = () => {
    hooks.cursor = 0; const all = elements(PaletteControls(props));
    rootProps = all.find(element => element.props.className === 'palette-grid')!.props; rootProps.ref.current = grid;
    buttons = all.filter(element => element.type === PaletteSwatch).map((element, index) => {
      const id = element.props.entry.id; let source = nodes.get(id);
      if (!source) { source = { id, isConnected: true, ownerDocument: dom, props: undefined as any, closest: vi.fn(() => grid), offsetTop: 0, focus: vi.fn(), scrollIntoView: vi.fn() }; nodes.set(id, source); }
      source.props = PaletteSwatch(element.props).props; source.offsetTop = Math.floor(index / 3) * 40;
      source.focus.mockImplementation(() => { dom.activeElement = source; rootProps.onFocus({ target: source, currentTarget: grid }); }); return source;
    });
    return { key: buttons[1]?.props.onKeyDown, click: buttons[1]?.props.onClick, source: buttons[1] };
  };
  render(); const source = buttons[1], retired = { key: source.props.onKeyDown, click: source.props.onClick }; dom.activeElement = source; rootProps.onFocus({ target: source, currentTarget: grid });
  const callbacks = () => new Set([originalSelect, ...Object.entries(props).filter(([name]) => name.startsWith('on')).map(([, callback]) => callback)] as ReturnType<typeof vi.fn>[]);
  const data = () => Object.fromEntries(Object.entries(props).filter(([name]) => !name.startsWith('on')));
  const positions = () => buttons.map(node => [node.id, node.props.tabIndex]);
  const renew = (context: Context) => {
    if (context === 'unmounted') { for (const value of hooks.values) value?.cleanup?.(); mounted = false; }
    else {
      if (context === 'slot-id') props.palette = props.palette.map((entry, index) => index === 1 ? { ...entry, id: 'new-red' } : entry);
      else if (context === 'order') props.palette = [props.palette[0], props.palette[2], props.palette[1], props.palette[3]];
      else if (context === 'removed') props.palette = props.palette.filter(entry => entry.id !== source.id);
      else if (context === 'color') props.palette = props.palette.map((entry, index) => index === 1 ? { ...entry, color: '#123456ff' } : entry);
      else if (context === 'alpha') props.palette = props.palette.map((entry, index) => index === 1 ? { ...entry, color: '#ff000080' } : entry);
      else if (context === 'selection') props.selectedIndex = 3;
      else if (context === 'callback') props.onSelect = vi.fn<(index: number, color: string) => void>();
      else if (context === 'pending') { props.filePending = true; props.actionPending = true; }
      render();
    }
    nodes.forEach(node => { node.focus.mockClear(); node.scrollIntoView.mockClear(); node.closest.mockClear(); }); callbacks().forEach(callback => callback.mockClear());
    return mounted ? { key: buttons[1].props.onKeyDown, click: buttons[1].props.onClick, source: buttons[1] } : { ...retired, source };
  };
  return { props, originalSelect, dom, source, retired, renew, render, data, positions, callbacks, nodes, memory: () => hooks.values[5].current, currentButtons: () => buttons, mounted: () => mounted };
}
const event = (source: any) => ({ currentTarget: source, key: 'End', defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
function observe(context: Context, channel: Channel, delivery: Delivery) {
  const f = fixture(), current = f.renew(context), before = structuredClone(f.data()), positions = f.positions(), memory = f.memory();
  const source = delivery === 'current' ? current.source : f.source, input = event(source); f.dom.activeElement = source;
  const accepts = delivery !== 'none' && f.mounted() && (delivery === 'current' || !retirements.includes(context as typeof retirements[number]));
  const target = accepts && channel === 'key' ? f.currentButtons().at(-1) : undefined, index = accepts ? channel === 'key' ? f.props.palette.length - 1 : 1 : undefined;
  if (delivery !== 'none') (delivery === 'retired' ? f.retired[channel] : current[channel])(input);
  expect(input.preventDefault.mock.calls.length).toBe(target ? 1 : 0); expect(input.stopPropagation.mock.calls.length).toBe(target ? 1 : 0);
  for (const callback of f.callbacks()) expect(callback.mock.calls).toEqual(accepts && callback === f.props.onSelect ? [[index, f.props.palette[index!].color]] : []);
  for (const node of f.nodes.values()) { expect(node.focus.mock.calls).toEqual(node === target ? [[{ preventScroll: true }]] : []); expect(node.scrollIntoView.mock.calls).toEqual(node === target ? [[{ block: 'nearest', inline: 'nearest' }]] : []); }
  expect(f.dom.activeElement).toBe(target ?? source); expect(f.memory()).toBe(target ?? memory); expect(f.data()).toEqual(before);
  if (f.mounted()) f.render(); expect(f.positions()).toEqual(positions); expect(f.data()).toEqual(before);
}
describe('palette current input admission', () => {
  it.each(retirements.flatMap(context => channels.flatMap(channel => deliveries.map(delivery => ({ context, channel, delivery })))))('keeps $delivery $channel input after $context', ({ context, channel, delivery }) => { observe(context, channel, delivery); });
  it.each(renewals.flatMap(context => channels.flatMap(channel => deliveries.map(delivery => ({ context, channel, delivery })))))('keeps same-ID $delivery $channel after $context', ({ context, channel, delivery }) => { observe(context, channel, delivery); });
  it.each(retirements.flatMap(context => channels.flatMap(channel => (context === 'unmounted' ? ['defaultPrevented', 'currentTarget', 'closest'] : ['defaultPrevented', 'currentTarget', 'closest', 'isConnected']).map(field => ({ context, channel, field })))))('declines retained $context $channel $field reads', ({ context, channel, field }) => {
    const f = fixture(); f.renew(context); const before = structuredClone(f.data()), input = event(f.source), memory = f.memory(), object = field === 'closest' || field === 'isConnected' ? f.source : input, descriptor = Object.getOwnPropertyDescriptor(object, field)!;
    const getter = vi.fn(() => { throw new Error('retired palette input read'); }); Object.defineProperty(object, field, { get: getter, configurable: true });
    const send = () => f.retired[channel](input); if (parentSubject) expect(send).toThrow('retired palette input read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, field, descriptor);
    expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
    for (const callback of f.callbacks()) expect(callback).not.toHaveBeenCalled();
    for (const node of f.nodes.values()) { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); }
    expect(f.memory()).toBe(memory); expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(before);
  });
});
