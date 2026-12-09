import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { WangSet } from '@aidraw/core';
import {
  WangSignatureEditor,
  WangSignatureFields,
} from '../../src/renderer/components/WangSignatureEditor';
import { WANG_SIGNATURE_SLOTS, withWangSignatureSlot } from '../../src/renderer/wang-signature';

const longColorName = 'Ancient moss-covered upper courtyard transition with rain-darkened stone';
const colors: WangSet['colors'] = [
  { id: 1, name: longColorName, color: '#456b3fff', tileId: 300, probability: 1 },
  { id: 2, name: 'Dry path', color: '#b58b5a', tileId: 301, probability: 0.5 },
];
const signature: WangSet['tiles'][number]['wangId'] = [1, 0, 2, 1, 0, 2, 1, 0];

function descendantElements(node: ReactNode): ReactElement[] {
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<{ children?: ReactNode }>;
  return [element, ...Children.toArray(element.props.children).flatMap(descendantElements)];
}

function changeRegisteredSignature(input: ReactElement<any>, event: { currentTarget: { value: string }; nativeEvent?: { type: string } }) {
  const source = { isConnected: true, disabled: false, value: event.currentTarget.value };
  if (typeof input.props.ref === 'function') input.props.ref(source);
  input.props.onChange({ ...event, currentTarget: source });
}

describe('Wang signature editor', () => {
  it('keeps the canonical eight-slot clockwise order and changes only the addressed slot', () => {
    expect(WANG_SIGNATURE_SLOTS.map(({ index, label, kind, position }) => ({ index, label, kind, position }))).toEqual([
      { index: 0, label: 'Top edge', kind: 'edge', position: 'top' },
      { index: 1, label: 'Top-right corner', kind: 'corner', position: 'top-right' },
      { index: 2, label: 'Right edge', kind: 'edge', position: 'right' },
      { index: 3, label: 'Bottom-right corner', kind: 'corner', position: 'bottom-right' },
      { index: 4, label: 'Bottom edge', kind: 'edge', position: 'bottom' },
      { index: 5, label: 'Bottom-left corner', kind: 'corner', position: 'bottom-left' },
      { index: 6, label: 'Left edge', kind: 'edge', position: 'left' },
      { index: 7, label: 'Top-left corner', kind: 'corner', position: 'top-left' },
    ]);
    const source: WangSet['tiles'][number]['wangId'] = [1, 1, 1, 1, 1, 1, 1, 1];
    expect(withWangSignatureSlot(source, 5, 2)).toEqual([1, 1, 1, 1, 1, 2, 1, 1]);
    expect(source).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it('renders a non-color-only spatial diagram, eight exact native controls, None, and unabridged authored names', () => {
    const markup = renderToStaticMarkup(createElement(WangSignatureEditor, {
      tileId: 300,
      wangId: signature,
      colors,
      onChange: () => undefined,
    }));
    expect(markup).toContain('Tile 300 Wang signature');
    expect(markup).toContain('Line markers identify edges; diamond markers identify corners. Slots 1–8 run clockwise from the top edge.');
    expect(markup).toContain('aria-label="Tile 300 Wang signature diagram. Line markers are edges, diamond markers are corners, and slots 1 through 8 run clockwise from the top edge."');
    expect(markup.match(/<select/g)).toHaveLength(8);
    expect(markup.match(/<option value="0"(?: selected="")?>None<\/option>/g)).toHaveLength(8);
    expect(markup).toContain('aria-label="Tile 300, slot 1, Top edge, Wang color"');
    expect(markup).toContain('aria-label="Tile 300, slot 8, Top-left corner, Wang color"');
    expect(markup).toContain(`${longColorName} · color 1`);
    expect(markup).toContain(`Current: ${longColorName} · color 1`);
    expect(markup).toContain('Current: None');
    expect(markup.indexOf('1. Top edge')).toBeLessThan(markup.indexOf('2. Top-right corner'));
    expect(markup.indexOf('7. Left edge')).toBeLessThan(markup.indexOf('8. Top-left corner'));
  });

  it('routes pointer and keyboard selection through the same naturally focusable exact-slot controls', () => {
    const changes: Array<[number, number]> = [];
    const fields = WangSignatureFields({
      tileId: 300,
      wangId: signature,
      colors,
      onChange: (slot, colorId) => changes.push([slot, colorId]),
    });
    const selects = descendantElements(fields).filter((element) => element.type === 'select') as Array<ReactElement<{
      'aria-label': string;
      disabled?: boolean;
      tabIndex?: number;
      onChange(event: { currentTarget: { value: string }; nativeEvent?: { type: string } }): void;
    }>>;
    expect(selects).toHaveLength(8);
    expect(selects.every((select) => select.props.disabled !== true && select.props.tabIndex !== -1)).toBe(true);
    changeRegisteredSignature(selects[0], { currentTarget: { value: '2' }, nativeEvent: { type: 'click' } });
    changeRegisteredSignature(selects[7], { currentTarget: { value: '0' }, nativeEvent: { type: 'keydown' } });
    expect(changes).toEqual([[0, 2], [7, 0]]);
    expect(selects.map((select) => select.props['aria-label'])).toEqual([
      'Tile 300, slot 1, Top edge, Wang color',
      'Tile 300, slot 2, Top-right corner, Wang color',
      'Tile 300, slot 3, Right edge, Wang color',
      'Tile 300, slot 4, Bottom-right corner, Wang color',
      'Tile 300, slot 5, Bottom edge, Wang color',
      'Tile 300, slot 6, Bottom-left corner, Wang color',
      'Tile 300, slot 7, Left edge, Wang color',
      'Tile 300, slot 8, Top-left corner, Wang color',
    ]);
  });
});


describe('Wang field pending controls', () => {
  it('keeps all pending signature slots reachable and prevents exact-slot dispatch through both levels', () => {
    const changes: unknown[] = []; const props = { tileId: 300, wangId: signature, colors, pending: true, onChange: (...args: unknown[]) => { changes.push(args); } };
    const fields = WangSignatureFields(props as any); const controls = descendantElements(fields).filter(element => element.type === 'select'); expect(controls).toHaveLength(8);
    for (const element of controls) { const p = element.props as Record<string, any>; p.onChange({ currentTarget: { value: '2' } }); expect(p.disabled).not.toBe(true); expect(p['aria-disabled']).toBe(true); }
    expect(changes).toEqual([]);
    const markup = renderToStaticMarkup(createElement(WangSignatureEditor, props as any)); expect(markup.match(/aria-disabled="true"/g)).toHaveLength(8); expect(markup).not.toContain('disabled=""');
  });
});
