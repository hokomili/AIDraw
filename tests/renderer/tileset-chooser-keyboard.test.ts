import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TilesetTileChooser } from '../../src/renderer/components/TilesetTileChooser';

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useRef: (value: unknown) => ({ current: value }),
  useLayoutEffect: () => undefined,
}));

function descendants(node: ReactNode): ReactElement<Record<string, any>>[] {
  const result: ReactElement<Record<string, any>>[] = [];
  Children.forEach(node, (child) => { if (isValidElement<Record<string, any>>(child)) { result.push(child); result.push(...descendants(child.props.children)); } }); return result;
}
function fixture(ids = [0, 1, 9, 12, 19, 28, 30, 100, 104, 201, 400], columns = 5, selected = ids[3]) {
  const dom = { activeElement: undefined as unknown, hasFocus: () => true };
  const onSelect = vi.fn(); const tree = TilesetTileChooser({ sourceKind: 'image-collection', tileIds: ids, selectedTileId: selected, onSelect });
  const buttons = descendants(tree).filter((entry) => entry.type === 'button').map((entry, index) => {
    const node = { isConnected: true, ownerDocument: dom, closest: () => tree.props.ref.current, props: entry.props, offsetTop: Math.floor(index / columns) * 40, focus: vi.fn(), scrollIntoView: vi.fn() }, click = entry.props.onClick;
    node.props = { ...entry.props, onClick: (event: Record<string, any> = {}) => click({ ...event, currentTarget: event.currentTarget ?? node }) }; return node;
  });
  tree.props.ref.current = { querySelectorAll: () => buttons };
  const key = (index: number, value: string, overrides: Record<string, unknown> = {}) => {
    dom.activeElement = buttons[index];
    const event = { key: value, currentTarget: buttons[index], defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
    buttons[index].props.onKeyDown?.(event); return event;
  };
  return { buttons, key, onSelect };
}

describe('tileset chooser keyboard flow', () => {
  it('has one tab stop for a full sparse collection and a reachable fallback for an undisplayed selection', () => {
    const ids = Array.from({ length: 1023 }, (_, index) => index * 3); const f = fixture(ids, 5, 300);
    expect(f.buttons.filter((button) => (button.props.tabIndex ?? 0) === 0)).toHaveLength(1); expect(f.buttons[100].props.tabIndex).toBe(0);
    const hidden = fixture([0, 3, 9], 5, 100); expect(hidden.buttons[0].props.tabIndex).toBe(0); expect(hidden.onSelect).not.toHaveBeenCalled();
  });

  it.each([{ columns: 5, id: 104, index: 8 }, { columns: 3, id: 30, index: 6 }])('moves by displayed rows of $columns while preserving exact sparse IDs', ({ columns, id, index }) => {
    const f = fixture(undefined, columns); const event = f.key(3, 'ArrowDown'); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(id);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.buttons[index].focus).toHaveBeenCalledWith({ preventScroll: true }); expect(f.buttons[index].scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  });

  it('uses rendered order at row ends and the last partial row, with bounded Home/End', () => {
    const f = fixture();
    for (const [from, key, id] of [[4, 'ArrowRight', 28], [5, 'ArrowLeft', 19], [9, 'ArrowDown', 400], [6, 'ArrowUp', 1], [4, 'Home', 0], [4, 'End', 400]] as const) { f.key(from, key); expect(f.onSelect).toHaveBeenLastCalledWith(id); }
    f.onSelect.mockClear(); for (const [from, key] of [[0, 'ArrowLeft'], [10, 'ArrowRight'], [3, 'ArrowUp'], [10, 'ArrowDown']] as const) { expect(f.key(from, key).preventDefault).toHaveBeenCalledOnce(); expect(f.onSelect).not.toHaveBeenCalled(); }
  });

  it('leaves composition, handled/modifier keys and native activation with their owner', () => {
    const f = fixture();
    for (const override of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) expect(f.key(3, 'ArrowRight', override).preventDefault).not.toHaveBeenCalled();
    for (const key of ['Tab', 'Enter', ' ', 'a']) expect(f.key(3, key).preventDefault).not.toHaveBeenCalled();
    expect(f.onSelect).not.toHaveBeenCalled(); f.buttons[7].props.onClick(); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(100);
  });
});
