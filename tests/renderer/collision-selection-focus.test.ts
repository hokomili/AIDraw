import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import type { CollisionShape } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { CollisionShapeManager } from '../../src/renderer/components/CollisionShapeManager';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => ({ current: initial }),
  useLayoutEffect: () => undefined,
}));

function elements(node: ReactNode): ReactElement<Record<string, any>>[] {
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<Record<string, any>>;
  return [element, ...Children.toArray(element.props.children).flatMap(elements)];
}
const cases = [
  { name: 'empty tile', count: 0, selected: [], pending: false },
  { name: 'unselected shapes', count: 3, selected: [], pending: false },
  { name: 'partial selection', count: 3, selected: ['a'], pending: false },
  { name: 'all selected', count: 3, selected: ['a', 'b', 'c'], pending: false },
  { name: 'stale selection', count: 3, selected: ['missing'], pending: false },
  { name: 'pending deletion with a newer selection available', count: 3, selected: ['a'], pending: true },
];
describe('collision selection keyboard stops', () => {
  it.each(cases)('$name keeps each toolbar stop reachable and guards only unavailable activation', ({ count, selected, pending }) => {
    const shapes: CollisionShape[] = ['a', 'b', 'c'].slice(0, count).map(id => ({ id, type: 'rectangle', x: 0, y: 0, width: 4, height: 4, properties: {} }));
    const before = structuredClone({ shapes, selected }); const onSelect = vi.fn(); const onDeleteSelected = vi.fn();
    const tree = CollisionShapeManager({ tileId: 0, shapes, selectedIds: selected, pending, fallbackWidth: 16, fallbackHeight: 16, children: null, onSelect, onDeleteSelected, onChange: () => undefined, onInvalid: () => undefined, onDelete: () => undefined });
    const buttons = elements(tree).filter(element => element.type === 'button' && /^(Select all collision|Clear collision|Delete \d+ selected collision)/.test(element.props['aria-label']));
    expect(buttons).toHaveLength(3);
    const active = selected.filter(id => shapes.some(shape => shape.id === id));
    const unavailable = [count === 0 || active.length === count, active.length === 0, active.length === 0 || pending];
    for (const [index, button] of buttons.entries()) { expect(button.props.disabled).not.toBe(true); expect(button.props.tabIndex).not.toBe(-1); expect(Boolean(button.props['aria-disabled'])).toBe(unavailable[index]); expect(button.props['data-selection-unavailable']).toBe(index === 2 ? active.length === 0 : unavailable[index]); button.props.onClick(); }
    const expectedSelections = []; if (!unavailable[0]) expectedSelections.push(shapes.map(shape => shape.id)); if (!unavailable[1]) expectedSelections.push([]);
    expect(onSelect.mock.calls).toEqual(expectedSelections.map(ids => [ids])); expect(onDeleteSelected.mock.calls).toEqual(unavailable[2] ? [] : [[active]]); expect({ shapes, selected }).toEqual(before);
  });
});
