import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { WangTerrainSetEditor } from '../../src/renderer/components/WangTerrainManager';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => ({ current: initial }),
  useLayoutEffect: () => undefined,
}));

const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const parentSubject = process.env.AIDRAW_WANG_RGB_SUBJECT === 'parent';
function fixture(alpha: '' | '00' | '80', pending = false) {
  const reply = true, onChangeColor = vi.fn(() => reply);
  const props: Parameters<typeof WangTerrainSetEditor>[0] = {
    set: { id: 'land', name: 'Land', type: 'mixed', colors: [
      { id: 7, name: 'Sibling', color: '#abcdef40', tileId: 0, probability: 1 },
      { id: 12, name: 'Selected', color: '#123456' + alpha, tileId: 0, probability: 0.75 },
    ], tiles: [] },
    children: null, onRename: vi.fn(), onChangeType: vi.fn(), onChangeColor, onDeleteColor: vi.fn(), pending,
  };
  const input = elements(WangTerrainSetEditor(props)).find(element => element.type === 'input' && element.props['aria-label'] === 'Wang color 12 value')!;
  const reads: string[] = []; let rgb = '#876543';
  const source = { isConnected: true, disabled: false, get value() { reads.push('value'); return rgb; } };
  input.props.ref(source);
  const change = (options: { currentTarget?: unknown; defaultPrevented?: boolean; rgb?: string } = {}) => {
    rgb = options.rgb ?? '#876543';
    return input.props.onChange({ currentTarget: options.currentTarget ?? source, target: { value: '#ffffff' }, defaultPrevented: options.defaultPrevented ?? false });
  };
  return { input, source, props, onChangeColor, reads, change, reply };
}

describe('Wang RGB disabled source admission', () => {
  for (const alpha of ['', '00', '80'] as const) {
    const label = alpha || 'opaque RGB';
    it(`refuses a disabled registered source before reading RGB with alpha ${label}`, () => {
      const f = fixture(alpha), before = structuredClone(f.props.set); f.source.disabled = true;
      expect(f.change()).toBeUndefined();
      expect(f.onChangeColor.mock.calls).toEqual(parentSubject ? [[1, { color: '#876543' + alpha }, 'Change Wang color']] : []);
      expect(f.reads).toEqual(parentSubject ? ['value'] : []);
      expect(f.props.set).toEqual(before);
    });
    it.each(['current', 're-enabled'] as const)(`admits the %s registered RGB source with alpha ${label}`, admission => {
      const f = fixture(alpha), before = structuredClone(f.props.set);
      if (admission === 're-enabled') { f.source.disabled = true; f.source.disabled = false; }
      expect(f.change()).toBeUndefined();
      expect(f.onChangeColor).toHaveBeenCalledExactlyOnceWith(1, { color: '#876543' + alpha }, 'Change Wang color');
      expect(f.reads).toEqual(['value']); expect(f.props.set).toEqual(before);
      expect(f.input.props.value).toBe('#123456'); expect(f.input.props.disabled).not.toBe(true); expect(f.input.props.tabIndex).not.toBe(-1);
    });
    it.each(['handled', 'pending', 'unchanged', 'foreign'] as const)(`retains %s RGB refusal with alpha ${label}`, refusal => {
      const f = fixture(alpha, refusal === 'pending'), before = structuredClone(f.props.set);
      const foreign = { isConnected: true, disabled: false, get value() { throw new Error('Foreign RGB must not be read'); } };
      expect(f.change({ defaultPrevented: refusal === 'handled', rgb: refusal === 'unchanged' ? '#123456' : undefined, currentTarget: refusal === 'foreign' ? foreign : undefined })).toBeUndefined();
      expect(f.onChangeColor).not.toHaveBeenCalled(); expect(f.props.set).toEqual(before);
      expect(f.reads).toEqual(refusal === 'unchanged' ? ['value'] : []);
    });
  }
});
