import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { WangSignatureFields } from '../../src/renderer/components/WangSignatureEditor';
import { WANG_SIGNATURE_SLOTS, withWangSignatureSlot, type WangSignatureSlotIndex } from '../../src/renderer/wang-signature';
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture(slot: WangSignatureSlotIndex, pending = false, reply: unknown = undefined) {
  const initial: Parameters<typeof WangSignatureFields>[0]['wangId'] = [7, 0, 12, 7, 0, 12, 7, 0];
  let next = initial;
  const onChange = vi.fn((index: WangSignatureSlotIndex, colorId: number) => { next = withWangSignatureSlot(next, index, colorId); return reply; });
  const props: Parameters<typeof WangSignatureFields>[0] = {
    tileId: 300, wangId: initial, colors: [
      { id: 7, name: 'Selected terrain', color: '#12345680', tileId: 0, probability: 1 },
      { id: 12, name: 'Sibling terrain', color: '#abcdef', tileId: 0, probability: 0.75 },
    ], pending, onChange,
  };
  const input = elements(WangSignatureFields(props)).filter(element => element.type === 'select')[slot];
  const reads: string[] = [];
  // The select only accepts changes from its own mounted element, as in the browser.
  let selected = '';
  const element = { isConnected: true, disabled: false, get value() { reads.push('value'); return selected; } };
  input.props.ref(element);
  const change = (value: string, canceled = false) => { selected = value; return input.props.onChange({
    defaultPrevented: canceled,
    get currentTarget() { reads.push('currentTarget'); return element; },
    get target() { throw new Error('Wang slots must read currentTarget'); },
  }); };
  return { input, props, initial, next: () => next, onChange, reads, change };
}

describe('Wang signature change cancellation', () => {
  for (const slot of WANG_SIGNATURE_SLOTS) {
    it(`respects an earlier canceled change at slot ${slot.index + 1}, ${slot.label}`, () => {
      const f = fixture(slot.index), before = structuredClone({ wangId: f.props.wangId, colors: f.props.colors }), colorId = f.initial[slot.index] === 12 ? 7 : 12;
      expect(f.change(String(colorId), true)).toBeUndefined();
      expect(f.onChange.mock.calls).toEqual([]);
      expect(f.reads).toEqual([]);
      expect(f.next()).toEqual(f.initial);
      expect(f.props.wangId).toEqual(before.wangId); expect(f.props.colors).toEqual(before.colors);
    });
    it.each([false, true])(`retains pending refusal for canceled=%s at slot ${slot.index + 1}`, canceled => {
      const f = fixture(slot.index, true);
      expect(f.change('12', canceled)).toBeUndefined(); expect(f.onChange).not.toHaveBeenCalled(); expect(f.reads).toEqual([]); expect(f.next()).toBe(f.initial);
      expect(f.input.props['aria-disabled']).toBe(true); expect(f.input.props.disabled).not.toBe(true); expect(f.input.props.tabIndex).not.toBe(-1);
    });
    it.each(['0', '7', '12'])(`keeps current choice %s at slot ${slot.index + 1} exact and discards its delegate reply`, value => {
      const reply = value === '0' ? false : value === '7' ? Promise.resolve(true) : undefined, f = fixture(slot.index, false, reply);
      const before = structuredClone({ wangId: f.props.wangId, colors: f.props.colors });
      expect(f.change(value)).toBeUndefined(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith(slot.index, Number(value)); expect(f.reads.filter((read) => read === 'value')).toEqual(['value']);
      expect(f.next()).toEqual(f.initial.map((id, index) => index === slot.index ? Number(value) : id)); expect(f.props.wangId).toEqual(before.wangId); expect(f.props.colors).toEqual(before.colors);
      expect(f.input.props.value).toBe(f.initial[slot.index]); expect(f.input.props['aria-label']).toBe(`Tile 300, slot ${slot.index + 1}, ${slot.label}, Wang color`); expect(f.input.props.disabled).not.toBe(true); expect(f.input.props.tabIndex).not.toBe(-1);
      const options = elements(f.input).filter(element => element.type === 'option'); expect(options.map(option => option.props.value)).toEqual([0, 7, 12]); expect(options.map(option => option.props.children)).toEqual(['None', 'Selected terrain · color 7', 'Sibling terrain · color 12']);
    });
  }
});
